import { AsyncLocalStorage } from 'node:async_hooks'
import { stripInvisible } from './inbound.js'
import { parseReply, bubbleDelay, replyRules } from './reply.js'
import { updateClosureState } from './conversation-closure.js'
import { calculateTypingCadence, typingWaitAfter, typingCadenceEnabled } from './reply-cadence.js'
import { policyFor, resolveEngagedBudget } from './group-policy.js'
import { applyTextLiteRules } from './text-lite.js'
import { sanitizeOutbound } from './reply-sanitize.js'
import { isLongDocument } from './reply-document.js'

/**
 * M2（计划书 v2.1）灰度开关：群聊长回答投递保护。
 *
 * 与 `readAtmosphereGate` 反着来——这一层是「把被糊掉的排版还回去」，默认开启更安全，
 * 所以只有**显式**写了 off / 0 / false 才关掉（快速回滚用），其余（未设置、空串、乱码、
 * 非字符串）一律按开启处理。纯函数，不改 env。
 * @param {Record<string, unknown>} [env]
 * @returns {boolean}
 */
export function readQaDeliveryFlag(env = process.env) {
  let raw
  try { raw = env?.QQHUB_QA_DELIVERY } catch { raw = undefined }
  if (typeof raw === 'string') return !['off', '0', 'false'].includes(raw.trim().toLowerCase())
  return true
}

// AC-2 的字面要求：律动计算从投递模块表面也能直接取到。
// 真身仍然只有一份，定义在 reply-cadence.js（纯函数，便于单测与复用），这里只是 re-export。
export { calculateTypingCadence }

// 一轮回复的业务编排：拆条、群聊合并、富媒体与同会话投递顺序。
// 物理发送由注入的发送函数进入统一 Outbox，本模块不持有网关。
export function createReplyDelivery({
  getConfig, log, hooks, groups, stickers, interaction,
  sendText, sendVoice, sendSticker, sendImage, sendMixed, pokeBack,
  logChat, onActivity, onDelivered, outbox, isCaptured, sleep, deliveryContext = new AsyncLocalStorage(),
  // 随机源统一注入（缺陷：随机源不一致）：短回复变语音、补表情、打字律动三处过去各调
  // 各的 Math.random，测试无法固定序列。这里收成一个口子，默认仍是 Math.random，
  // 测试可注入固定序列；律动计算也透传同一个源（reply-cadence 本就支持 random 注入）。
  random = Math.random,
}) {
  const deliveryChains = new Map()
  // US-006 · 四态会话收尾：per-chat 状态。放这里而不是宿主，因为真正决定
  // 「这一轮说几条、要不要反问」的地方是 deliverNow 里的 rules —— 接在别处会被
  // 这里的 replyRules(cfg, inGroup) 重新算一遍而失效。
  const closureStates = new Map()
  const CLOSURE_LEN_WINDOW = 6
  const MAX_CLOSURE_STATES = 500
  const CLOSED_STATE = 'closed'

  /** 依据「对方这轮说的话」推出本轮发言处方。异常时退回 null（不施加约束）。 */
  function closurePlanFor(chatId, incomingText) {
    const key = String(chatId || '')
    if (!key) return null
    try {
      const prev = closureStates.get(key) || null
      const text = String(incomingText ?? '').trim()
      // 空 userText（主动发言/纯媒体/内部触发）不推进也不污染会话收尾状态
      if (!text) return prev ? { ...prev.state, closedAt: prev.closedAt } : null
      const prevLengths = Array.isArray(prev?.lengths) ? prev.lengths : []
      const nextLengths = [...prevLengths, Array.from(text).length].slice(-CLOSURE_LEN_WINDOW)
      const next = updateClosureState(prev?.state || null, { lengths: nextLengths, text })
      // CLOSED 的静默是有期限的（模块只给出时长 muteLockMs，不给时间戳），
      // 所以接线方必须自己记「什么时候关的」，否则一次「晚安」会把该会话永久锁死。
      const closedAt = next.state === CLOSED_STATE
        ? (prev?.state?.state === CLOSED_STATE ? (prev?.closedAt || Date.now()) : Date.now())
        : 0
      closureStates.delete(key)
      closureStates.set(key, { state: next, lengths: nextLengths, closedAt })
      if (closureStates.size > MAX_CLOSURE_STATES) {
        const oldest = closureStates.keys().next().value
        if (oldest !== undefined) closureStates.delete(oldest)
      }
      return { ...next, closedAt }
    } catch {
      return null
    }
  }
  const wait = sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))

  function deliver(chatId, text, opts = {}) {
    if (opts.simulate || isCaptured?.()) return deliverNow(chatId, text, opts)
    // 嵌套调用（本轮气泡里又触发了一次 deliver，比如戳回去、语音退回文字）：
    // 仅当外层上下文仍处于 active 时才复用外层的票、**不再 reserve**；
    // 若非 send hook 里的延迟回调（!reusing.inSendHook），不再挂回外层所在的 deliveryChains
    // （否则外层 await 内层、内层 await 外层 → 永久自死锁）。
    const outer = deliveryContext.getStore()
    const reusing = outer && outer.chatId === chatId && outer.active ? outer : null
    const reservation = reusing ? null : (outbox?.()?.reserve?.(chatId) || null)
    const run = () => {
      const context = { chatId, active: true, ticket: reusing ? reusing.ticket : reservation?.ticket, inSendHook: false }
      return deliveryContext.run(context, () => deliverNow(chatId, text, opts).finally(() => {
        context.active = false
        reservation?.release?.()
      }))
    }
    if (reusing && !reusing.inSendHook) return run()
    const previous = deliveryChains.get(chatId)
    const current = previous ? previous.catch(() => {}).then(run) : run()
    deliveryChains.set(chatId, current)
    const cleanup = () => { if (deliveryChains.get(chatId) === current) deliveryChains.delete(chatId) }
    current.then(cleanup, cleanup)
    return current
  }

  async function deliverNow(chatId, text, opts = {}) {
    // T3.11：早退分支统一返回结构化结果 —— 调用方（turn 记账/面板/测试）一律读
    // { state, attempted, delivered, failedCount, items }，过去返回 undefined 时
    // 会被当成「投递结果缺失」而报 sent，静默、被扩展模块拦下、重复表情都记成了「已发」。
    // 注意：必须定义在函数体最开头 —— hooks.reply 早退分支会先用到它。
    const skippedResult = (state, extra = {}) => ({
      missedAt: [], attempted: 0, delivered: 0, failedCount: 0, items: [], state, replyRaw: text, ...extra,
    })
    const cfg = getConfig()
    const inGroup = chatId.startsWith('group:')
    // T2.4：reply / reply/items 两个钩子共用同一份回合身份字段。
    // participation 是字符串级别（'full' | 'text_lite'），不把内部可变对象暴露给插件；
    // triggerMessageIds 传独立冻结拷贝，防跨群混淆或钩子篡改；整个 info 对象也冻结 ——
    // reply 监听器篡改 info.turnId / info.participation 不可能污染 reply/items 监听器。
    // 纵深守卫（must / engaged 永不降级）：非群聊或 must / engaged 时对外也只报 'full'。
    // 旧调用方未传新 opts 时 turnId / topicMode 为 undefined、participation 恒为 'full'。
    const textLiteApplies = inGroup
      && opts.participationLevel === 'text_lite'
      && opts.topicMode !== 'must'
      && opts.topicMode !== 'engaged'
    const hookInfo = Object.freeze({
      chatId,
      userText: opts.userText || '',
      turnId: opts.turnId,
      topicMode: opts.topicMode,
      participation: textLiteApplies ? 'text_lite' : 'full',
      triggerMessageIds: Object.freeze(Array.isArray(opts.triggerMessageIds) ? [...opts.triggerMessageIds] : []),
    })
    if (hooks?.reply) {
      try {
        const next = await hooks.reply(text, hookInfo)
        if (next === null) {
          log.info(`${chatId}：扩展模块拦下了这次回复`)
          return skippedResult('blocked')
        }
        if (typeof next === 'string') text = next
      } catch (error) {
        log.warn('扩展模块改写回复出错：', error.message)
      }
    }
    // 分条规则跟着配置走：她自己断的句优先，字数只当兜底（群里与私聊上限可以不同）
    // T2.3：text_lite 时会被收紧后的新对象替换，所以用 let（其余路径行为不变）
    let rules = replyRules(cfg, inGroup, random)
    // 报告兜底（1.3.48 第二层）：这一轮确实调过「内容型工具」（RSS、B 站、小黑盒这类查资料的），
    // 但她忘了写 <report> 标记 → 整轮按报告处理，不被拆碎。记忆型工具（recall_memory 等）不算。
    //
    // 审计 Q02：标记只从 opts.forceReport 来（由调用方按回合传入）。
    // 过去这里还兜一个聊天作用域的 Map 查询：那个 Map 在 turn/end 就被清掉，
    // 而投递发生在 turn/end 之后 —— 这条兜底从未生效过，还留下了
    // 「上一轮的标记污染下一轮」的跨回合泄漏。删掉，只留一条通路。
    if (opts.forceReport) rules.forceReport = true
    // T2.3 · TEXT_LITE：群聊 + 参与级别 text_lite 时收紧自动分条 / 群合包目标（只收紧不放宽）。
    // 位置关键：在 replyRules 之后（否则被重算覆盖）、parseReply 与 groupLimit 之前（群合包
    // 读到的就是收紧后的 rules.maxBubbles）。must / engaged / 私聊零影响。
    if (textLiteApplies) {
      rules = applyTextLiteRules(rules, opts.textLiteLimits)
    }
    // M2（计划书 v2.1）· 长回答投递保护：群里一段被认真提问的回答（净正文 ≥longAnswerMinChars，
    // 或者本身就是文档型长内容）不该被 40 字上限切成七八条再用空格糊回一坨。
    // 三道闸门缺一不可：
    //   · 先过 sanitizeOutbound 再判长度 —— <inner>/思考块残片会把字数撑虚（250 字独白 + 20 字正文）；
    //   · 显式 !textLiteApplies —— text_lite 是「只收紧不放宽」的闸（text-lite.js:4），长回答绝不放宽它；
    //   · 环境变量 / 配置双开关，关掉后逐字回到基线。
    const cleanForLen = sanitizeOutbound(text).trim()
    const qaEnabled = readQaDeliveryFlag(process.env) && cfg.reply?.qaGroupProtection !== false
    const minChars = Number(cfg.group?.longAnswerMinChars) || 200
    const longAnswer = Boolean(
      qaEnabled && inGroup && !textLiteApplies
      && (cleanForLen.length >= minChars || isLongDocument(cleanForLen)),
    )
    const joiner = longAnswer ? '\n' : ' '
    if (longAnswer) {
      // 单泡软上限抬到 qaGroupMaxChars（默认 160）：面板把 groupMaxChars 调大时以面板为准。
      rules.maxChars = Math.max(Number(rules.maxChars) || 0, Number(cfg.reply?.qaGroupMaxChars) || 160)
    }
    // 群上限不超过配置上限时，由群合并统一限制；避免解析时跨媒体合并文字并丢掉引用。
    // US-006 · 四态收尾：只收紧不放宽 —— 但收紧的是**自动切出来**的气泡数。
    // 她自己写的 ||| 是硬边界：软顶写进 softMaxBubbles（parseReply 里再与显式条数取大），
    // 所以礼让/收尾不会把她明确要分开说的几条用换行粘成一条。真机 2026-11-24 08:16 复现：
    // 对方回「我的意思是很冷」→ 趋势向下 → maxBubbles=1 → 三条变一条带换行的长消息，
    // 主人那边看到的就是「||| 不生效」（08:18、08:21 同款）。
    // 位置很关键 —— 必须在 replyRules 之后（否则被重算覆盖），在语音转换之前
    // （否则会改到语音路径，语音用例会整片挂掉）。
    // 群聊不套用私聊的四态紧缩：仅对私聊计算与推进 closureStates。
    const closurePlan = !inGroup ? closurePlanFor(chatId, opts.userText || '') : null
    // 触发门槛：单条短句不足以判「对方没劲」——中文 3~4 字（「好的」「第一句」）
    // 是正常回话，按模块默认的 lastLen<=4 会把大量正常轮次压成 1 条气泡。
    // 所以只有「连续 2 条以上附和/趋势向下」或「明确道别」才真正施加约束。
    const closureActive = Boolean(!inGroup && closurePlan && (
      closurePlan.state === 'closed'
      || Number(closurePlan.ackStreak) >= 2
      || String(closurePlan.trend || '') === 'down'
    ))
    // 注意：CLOSED 的 muteLockMs 是**主动搭话硬锁，不锁入站回复**（模块注释第 24 行）。
    // 用户说完「晚安」又来找她，她必须回；把 CLOSED 用在回复静默上是接错了语义。
    // 当本轮回复本身是长内容（≥260 字）时，解除 softMaxBubbles = 1 压制，避免把长答复硬焊成一坨糊脸。
    const rawReplyLen = String(text || '').trim().length
    if (closureActive && Number.isFinite(Number(closurePlan.maxBubbles)) && rawReplyLen < 260) {
      const soft = Math.max(1, Number(closurePlan.maxBubbles))
      rules.softMaxBubbles = Math.min(Number(rules.maxBubbles) || soft, soft)
    }
    // M2：长回答放宽到 qaGroupMaxBubbles，但**永远不超过面板硬顶** reply.maxBubbles
    // （主人手动设 2 就还是 2）。非长回答时 baseGroupCap=3，与旧公式逐字等价。
    // 位置在 parseRules 之前：群内 maxBubbles 被抬到 MAX_SAFE_INTEGER 交给合并阶段收，
    // 长文分页（M3 的 forceReport）要用这个真实上限当页数顶。
    const baseGroupCap = longAnswer ? (Number(cfg.reply?.qaGroupMaxBubbles) || 4) : 3
    const groupLimit = Math.max(1, Math.min(baseGroupCap, Number(rules.maxBubbles) || baseGroupCap))
    // M3：群内报告分页的页数上限 = 上面算出的气泡上限（旧写法会跟着 MAX_SAFE_INTEGER
    // 切出几十页，再被投递层合并压成带空格的一坨）。
    const parseRules = inGroup ? { ...rules, maxBubbles: Number.MAX_SAFE_INTEGER, reportHardLimit: groupLimit } : rules
    const r = parseReply(text, parseRules)
    // 对方没劲了（yielding）时不追问：把文字气泡末尾的问号改成句号，不删内容。
    if (closureActive && !inGroup && closurePlan.allowQuestion === false && Array.isArray(r.items)) {
      for (const it of r.items) {
        if (it && it.kind === 'text' && typeof it.value === 'string') {
          it.value = it.value.replace(/[?？]+\s*$/u, '。').replace(/[。]{2,}$/u, '。')
        }
      }
    }
    if (r.silent) {
      log.info(`${chatId}：她选择不说话`)
      if (chatId.startsWith('group:')) groups.leaveTopic(chatId.slice(6)) // 不想聊就退出这个话题
      // 静默也是一个回合终态：调用方要能区分「她选择不说」与「编排挂了」。
      return { missedAt: [], attempted: 0, delivered: 0, failedCount: 0, items: [], state: 'silent', replyRaw: text }
    }
    let items = r.items
    // 对方明确要语音、她却只打了字：整段改成语音发（模型偶尔会忘，这里兜底）
    if (opts.wantVoice && cfg.voice?.enabled && !items.some((i) => i.kind === 'voice')) {
      const spoken = items.filter((i) => i.kind === 'text').map((i) => i.value).join('，')
      if (spoken && spoken.length <= 300) items = [{ kind: 'voice', value: spoken }, ...items.filter((i) => i.kind !== 'text')]
    }
    // 短回复按概率整条变语音
    const texts = items.filter((i) => i.kind === 'text')
    if (cfg.voice?.enabled && items.length === texts.length && texts.length > 0) {
      const all = texts.map((t) => t.value).join('，')
      if (all.length <= cfg.voice.autoMaxChars && random() < cfg.voice.autoChance) items = [{ kind: 'voice', value: all }]
    }

    let needsGroupPacking = false
    if (inGroup && items.length > groupLimit) {
      const nonText = items.filter((i) => i.kind !== 'text' && i.kind !== 'voice')
      const keepNonText = nonText.slice(-groupLimit)
      const referenced = nonText.find((item) => item.replyTo)
      if (referenced && !keepNonText.includes(referenced)) keepNonText[0] = referenced
      items = items.filter((item) => item.kind === 'text' || item.kind === 'voice' || keepNonText.includes(item))
      while (items.length > groupLimit) {
        let mergeAt = -1
        for (let i = items.length - 2; i >= 0; i--) {
          const a = items[i]
          const b = items[i + 1]
          if (!['text', 'voice'].includes(a.kind) || a.kind !== b.kind || (a.replyTo && b.replyTo && a.replyTo !== b.replyTo)) continue
          if (mergeAt < 0) mergeAt = i
          if (!b.replyTo) { mergeAt = i; break }
        }
        if (mergeAt < 0) break
        const a = items[mergeAt]
        const b = items[mergeAt + 1]
        items.splice(mergeAt, 2, { ...a, value: `${a.value}${joiner}${b.value}`, ...(a.replyTo || b.replyTo ? { replyTo: a.replyTo || b.replyTo } : {}) })
      }
      needsGroupPacking = items.length > groupLimit
      log.info(`${chatId}：回复超过 ${groupLimit} 条，按原顺序合并相邻气泡`)
    }
    // 按概率补一张表情（群里已经有两条以上就不补了）；按群覆盖 + 冷却/每群额度
    const stickerPolicy = stickers?.policyFor?.(chatId) || cfg.stickers
    if (stickerPolicy?.enabled && !items.some((i) => i.kind === 'sticker') && !(inGroup && items.length >= 2) && random() < stickerPolicy.autoChance && stickers?.canAutoSend?.(chatId) !== false) {
      const pick = stickers?.pickForReply?.(texts.map((t) => t.value).join(' '))
      if (pick) items.push({ kind: 'sticker', value: pick })
    }
    if (hooks?.items) {
      try {
        const next = await hooks.items(items, Object.freeze({ ...hookInfo, text }))
        if (next === null) {
          log.info(`${chatId}：扩展模块拦下了这次回复`)
          return skippedResult('blocked')
        }
        if (Array.isArray(next)) items = next
      } catch (error) {
        log.warn('扩展模块改写回复出错：', error.message)
      }
    }
    // 同回合表情去重（真机 2026-11-23 15:01，群 900000001）：`qq_send_sticker` 是工具**立即直发**，
    // 模型随后又按回复协议写了 `<sticker:同一张>` —— 两条通路各发一次，群里就连着两张一样的表情。
    // 宿主把「本回合这个聊天已经直发过的表情 md5」传进来，这里把正文里重复的那张摘掉。
    const alreadyStickers = typeof opts.stickersSentThisTurn === 'function' ? opts.stickersSentThisTurn() : null
    if (alreadyStickers && alreadyStickers.size) {
      const before = items.length
      items = items.filter((item) => {
        if (item.kind !== 'sticker') return true
        const hit = item.value && typeof item.value === 'object' ? item.value : stickers?.match?.(item.value)
        return !(hit && alreadyStickers.has(String(hit.md5)))
      })
      if (items.length !== before) log.info(`${chatId}：本轮已经直发过这张表情，正文里重复的那张不再发`)
      // 整轮只剩这张重复表情：这轮本来就发过了，不再空跑一趟投递。
      if (!items.length) {
        log.info(`${chatId}：重复表情摘掉后没有别的内容，这轮不再投递`)
        return skippedResult('skipped')
      }
    }
    if (needsGroupPacking && items.length > groupLimit) {
      const packed = items.slice()
      const packable = (item) => ['text', 'voice', 'image', 'sticker', 'mixed'].includes(item.kind)
      while (packed.length > groupLimit) {
        let mergeAt = -1
        for (let i = packed.length - 2; i >= 0; i--) {
          const a = packed[i]
          const b = packed[i + 1]
          if (packable(a) && packable(b) && !(a.replyTo && b.replyTo && a.replyTo !== b.replyTo)) { mergeAt = i; break }
        }
        if (mergeAt < 0) break
        const a = packed[mergeAt]
        const b = packed[mergeAt + 1]
        const parts = [...(a.kind === 'mixed' ? a.parts : [a]), ...(b.kind === 'mixed' ? b.parts : [b])]
        const replyTo = a.replyTo || b.replyTo
        packed.splice(mergeAt, 2, { kind: 'mixed', parts, value: parts.filter((part) => part.kind === 'text').map((part) => part.value).join(joiner), ...(replyTo ? { replyTo } : {}) })
      }
      if (packed.length <= groupLimit) items = packed
      else {
        log.warn(`${chatId}：语音或戳一戳与其他内容交错，无法在 3 条内保留全部类型和顺序，沿用旧合并策略`)
        // T3.11：这里过去硬编码 3 —— groupLimit 被配置成 1/2 时兜底合并反而**超出上限**
        // （1 条非文字 + slots=2 → 3 条），配置形同虚设。规则与上面的合并段保持同一口径。
        const nonText = items.filter((item) => item.kind !== 'text' && item.kind !== 'voice').slice(-groupLimit)
        const textItems = items.filter((item) => item.kind === 'text' || item.kind === 'voice')
        const slots = Math.max(1, groupLimit - nonText.length)
        const merged = []
        for (let i = 0; i < textItems.length; i++) {
          const group = merged.length === slots - 1 ? textItems.slice(i) : [textItems[i]]
          const replyTo = group.find((item) => item.replyTo)?.replyTo
          merged.push({ kind: 'text', value: group.map((item) => item.value).join(joiner), ...(replyTo ? { replyTo } : {}) })
          if (group.length > 1) break
        }
        items = [...merged, ...nonText]
      }
    }
    // 一段只有一个人明确 @ / 引用她时，第一条回复引用并 @ 那个人；多人同时叫她不猜。
    // 模型明确选了引用编号时尊重它，不再自动引用另一条。
    const refs = inGroup ? (opts.refs || groups.refs(chatId.slice(6))) : {}
    // <reply:…> 的取值三选一：编号 / 昵称 / QQ 号（模型写哪个都行）。这里统一解析成
    // refs 里那一条；解析不出来（写了不存在的名字、坏标签）就当没写引用，照常发。
    // 真机根因：行内出现「↳转述自某人」时，模型常常把「谁说的」和「被转述的人」搞混，
    // 让它按昵称/QQ 号直接指名比让它数编号可靠得多。
    const cleanNick = (s) => stripInvisible(String(s ?? '')).trim()
    const ownerLabel = String(cfg.ownerName || '主人').trim()
    const resolveRef = (token) => {
      const want = String(token ?? '').trim()
      if (!want) return null
      if (refs[want]) return refs[want]
      const cleanWant = cleanNick(want)
      if (cleanWant && refs[cleanWant]) return refs[cleanWant]
      const lower = want.toLowerCase()
      const lowerClean = cleanWant.toLowerCase()
      const wantsOwner = want === '主人' || cleanWant === '主人' || (ownerLabel && (want === ownerLabel || cleanWant === ownerLabel))
      // 昵称：同一个昵称在一段里可能有多条，取**最后**一条（模型想回的是这个人最近那句）。
      let byNick = null
      // QQ 号：直接对 uid；对上就取该人最后一条。
      let byUid = null
      // 主人称呼（<reply:主人>）：按 ref.owner === true 兜底，解决群提示词里把主人显示为「主人」导致按昵称 100% 失配的问题。
      let byOwner = null
      for (const key of Object.keys(refs)) {
        const ref = refs[key]
        if (!ref) continue
        if (wantsOwner && ref.owner === true) byOwner = ref
        const uid = String(ref.uid ?? '').trim()
        const nick = String(ref.nick ?? '')
        const cNick = cleanNick(nick)
        if (uid && (uid === want || uid === cleanWant)) byUid = ref
        else if (nick && (nick === want || nick.toLowerCase() === lower)) byNick = ref
        else if (cNick && (cNick === cleanWant || cNick.toLowerCase() === lowerClean)) byNick = ref
      }
      return byUid || byNick || byOwner
    }
    // 「模型点了名」这件事按 replyTo 是否存在判定：写错的引用也照样算它点过名——
    // 于是它按普通消息发出去，绝不再退回 autoReply 挂到「本轮唯一 @ 她的人」身上
    // （那是另一种挂错人）。注意不要把对不上的 replyTo 删掉：下游合并/分条按它判断
    // 哪个气泡带引用，删了会让「引用句」在合并时被拆散（见 group-deliver-order 回归）。
    const explicit = items.some((item) => item.replyTo)
    const resolvedRef = (item) => {
      if (!item.replyTo) return null
      const hit = resolveRef(item.replyTo)
      if (!hit) log.debug(`${chatId}：引用的「${item.replyTo}」对不上群里的人，按普通消息发`)
      return hit
    }
    const sendable = (item) => item.kind === 'mixed' ? item.parts.some(sendable) : item.kind === 'text' || item.kind === 'voice' || item.kind === 'image' || (item.kind === 'sticker' && cfg.stickers?.enabled && Boolean(item.value && typeof item.value === 'object' ? item.value : stickers.match(item.value)))
    // 仿真打字律动：多条气泡时按「思考 + 逐字击键 + 呼吸间隙」拉长间隔。
    // 关闭开关或算不出来（条目非法）时退回既有的固定公式，行为与旧版一致。
    const cadence = typingCadenceEnabled(cfg) ? calculateTypingCadence(items.map((item) => ({ kind: item.kind, value: item.kind === 'text' || item.kind === 'voice' ? item.value : '' })), { random }) : null
    const cadenceUsable = Boolean(cadence?.valid)
    const waitBefore = (index) => {
      if (!cadenceUsable) return bubbleDelay(items[index].kind === 'text' ? items[index].value : '', random)
      return typingWaitAfter(cadence, index - 1)
    }
    const firstSendable = items.findIndex(sendable)
    const missedAt = [] // 写了 @ 却没对上群里人的名字
    // 试运行 / 总开关关闭：outbox 在出队时会把这些请求判成 cancelled 而不是 failed。
    // 两者语义不同 —— 「有意不发」不是「发失败」。这里先记下来，逐条回执循环里
    // 把这类结果排除在 failed 之外，否则试运行会满屏「全部没有拿到回执」的假告警，
    // 而且台账里会积一批 failed（审计 Q06 的分支不能把这种情况算成故障）。
    const dryRun = Boolean(opts.simulate) || cfg.dryRun === true || cfg.enabled === false
    // 逐条气泡如实记账（缺陷：轮次级谎报）。
    // outbound 的发送方法成功时返回 OneBot 的原始回执、失败时返回 null（它自己已经把
    // unknown/failed 写进台账了）。过去这里把返回值直接丢掉，于是「3 条里挂了 2 条」
    // 和「3 条全成功」在调用方看来一模一样，turn 一律报 state:'sent' —— 这就是谎报。
    // 现在统计 attempted / delivered，把差额作为 failedCount 交给调用方。
    // 注意 pokeBack 没有回执（戳一戳接口不返回消息 id），只计入 attempted，不算失败。
    let attempted = 0
    let delivered = 0
    let unconfirmed = 0
    // 流水只记实发（缺陷：部分失败仍记全量）：过去 said 由**全部** items 拼成，
    // 于是「3 条挂了 2 条」时聊天流水/旁白仍记满 3 条，仿佛都发出去了。现在只把
    // 真正拿到回执的气泡收进来，与 delivered 计数同口径（mixed 整泡拿到回执才算其全部 parts）。
    const deliveredParts = []
    try {
      for (let i = 0; i < items.length; i++) {
        const it = items[i]
        const selected = it.replyTo ? resolvedRef(it) : (!explicit && i === firstSendable ? opts.autoReply : null)
        const replyId = selected?.mid
        const userId = selected && opts.autoReply?.uid === selected.uid ? selected.uid : undefined
        if (it.replyTo && !replyId) log.debug(`${chatId}：引用的「${it.replyTo}」对不上，正常发`)
        // 每个分支都拿到返回值：真对象 = 网关确认；null = 没发出去（含「无内容可发」的空跳过，
        // 那种情况本来就极少，按「未确认」计也更诚实）。
        let receipt = null
        let counted = true
        if (it.kind === 'text') receipt = await sendText(chatId, it.value, replyId, missedAt, userId)
        else if (it.kind === 'voice') {
          if (cfg.voice?.enabled) receipt = await sendVoice(chatId, it.value, replyId, userId)
          else receipt = await sendText(chatId, it.value, replyId, missedAt, userId)
        } else if (it.kind === 'sticker') receipt = await sendSticker(chatId, it.value, replyId, userId)
        else if (it.kind === 'poke') { counted = false; if (!opts.simulate) await pokeBack(chatId) }
        else if (it.kind === 'image') receipt = await sendImage(chatId, it.value, replyId, userId)
        else if (it.kind === 'mixed') receipt = await sendMixed(chatId, it.parts, replyId, missedAt, userId)
        if (counted && !opts.simulate) {
          attempted += 1
          if (receipt) {
            delivered += 1
            for (const part of (it.kind === 'mixed' ? it.parts : [it])) {
              deliveredParts.push(part.kind === 'text' || part.kind === 'voice' ? part.value : `[${part.kind}]`)
            }
          } else if (!dryRun) {
            // 只有「本该发却拿不到回执」才算未确认；试运行/关闸是 cancelled，不算失败。
            unconfirmed += 1
          }
        }
        if (i < items.length - 1 && !opts.simulate) await wait(waitBefore(i + 1))
      }
      // 试运行 / 被捕获：什么都没真发，但编排结果（条目计划）仍然要交给调用方——
      // 面板预览、试运行日志、测试都靠它，不能因为「没发」就把计划丢了。
      // simulate / captured 仍然返回条目数组（既有契约：面板「模拟」与 6 个回归测试都按数组用）。
      if (opts.simulate) return items
      // 三态如实上报（缺陷：零尝试也曾记 sent）。
      //   skipped：这一轮根本没有可发条目（空回复、全是控制条目）—— 没发就是没发；
      //   failed ：有可发条目，但一条回执都没拿到；
      //   partial：拿到一部分回执；
      //   sent   ：可发条目全部拿到回执。
      // 关键点：**只有真发出去的状态才允许产生「已发」的副状态**（群活跃、出站事件、
      // 主人最近收到、插话配额）。过去这里无条件刷新，于是「网关全拒」也会让她在
      // 面板上显得刚说过话。
      const state = attempted === 0 ? 'skipped'
        // 试运行/关闸：请求被 outbox 判成 cancelled，属于「有意不发」，不报 failed。
        : dryRun && delivered === 0 ? 'skipped'
          : delivered === 0 ? 'failed'
            : unconfirmed > 0 ? 'partial'
              : 'sent'
      const wasSent = state === 'sent' || state === 'partial'
      if (wasSent && inGroup) {
        const gid = chatId.slice(6)
        groups.noteSpeak(gid)
        // 「正聊得起劲」的续聊不入场、不续期，只进连聊预算；
        // 若该群已把 engagedMaxReplies / engagedMaxMs 设为 0（关闭连聊），则根本不入场（不调 noteSpokeInGroup）。
        const gPol = policyFor(cfg.group, cfg.group?.overrides, gid)
        const { maxReplies, maxMs } = resolveEngagedBudget(gPol)
        if (opts.topicMode === 'engaged') groups.noteEngagedReply?.(gid)
        else if (maxReplies > 0 && maxMs > 0) {
          groups.noteSpokeInGroup(gid, Date.now(), maxMs, {
            entryMode: opts.topicMode || 'must',
            partnerUids: Array.isArray(opts.partnerUids) ? opts.partnerUids : [],
          })
        }
      }
      const said = deliveredParts.join(' ')
      // 一条都没实发就不记流水/旁白（没发出去的话不该出现在「她说过什么」里）。
      if (said) logChat?.(chatId, 'bot', said)
      // 不是这个聊天自己那一轮发的（主人在私聊里让她去群里说、扩展模块代发）：记下来，下次这个聊天交给她时告诉她自己说过什么
      if (!opts.own && said) interaction.queueAside(chatId, said)
      // 有气泡没拿到回执就必须让调用方知道（不是致命错误：剩下的已经发出去了，
      // 也不该重发——那会重复说话）。调用方据此把 turn 记成部分送达而不是 sent。
      if (unconfirmed > 0 && attempted > 0) {
        log.warn(`${chatId}：本轮 ${attempted} 条气泡里有 ${unconfirmed} 条没拿到网关回执（已发出的不回滚、不重发）`)
      }
      // 副状态只跟随「真的说出去了」：这两条分别是 presence（主人最近收到什么）
      // 与联动事件流（别的 AI 看到她说的话）。零尝试/全失败都不该写。
      if (wasSent) {
        onDelivered?.({ chatId, items, cfg })
        onActivity?.({ kind: 'out', chatId, reply: text, userText: opts.userText || '' })
      }
      return { missedAt, attempted, delivered, failedCount: unconfirmed, items, state, replyRaw: text }
    } catch (error) {
      if (error && typeof error === 'object' && delivered > 0) error.delivered = delivered
      throw error
    }
  }

  /**
   * 这个会话现在该不该被「主动开口」打扰（道别后的一小时静默期）。
   *
   * 为什么补这个：`conversation-closure` 的四态处方表里给了 `muteLockMs`（CLOSED 的静默时长），
   * `closurePlanFor` 也一直把 `closedAt` 记下来 —— 但**从来没有任何消费者读它**。
   * 于是「她说了晚安，一小时内不该自己再找你」这个设计意图在生产上根本没实现：
   * speakup 和 purpose 都不知道刚才道过别，照样按自己的空闲阈值开口。
   * 结果就是用户刚说完「睡了」，十分钟后又被她戳一下。
   *
   * 语义严格照模块注释：**只锁主动开口，不锁入站回复**。用户说完晚安又回来找她，
   * 照样必须回（deliverNow 完全不看这个函数）。
   *
   * @param {string} chatId
   * @param {number} [now] 注入时间便于测试
   * @returns {{muted: boolean, until: number, remainingMs: number, reason: string}}
   */
  function proactiveMuteState(chatId, now = Date.now()) {
    const key = String(chatId || '')
    const idle = { muted: false, until: 0, remainingMs: 0, reason: '' }
    if (!key) return idle
    try {
      const rec = closureStates.get(key)
      if (!rec || rec.state?.state !== CLOSED_STATE) return idle
      const lock = Math.max(0, Number(rec.state?.muteLockMs) || 0)
      if (lock <= 0) return idle
      // 没有 closedAt 就按「刚关」算：宁可少打扰一次，也不放她立刻去戳人。
      // （过期由时间自然解决，不会永久锁死 —— 这正是必须有时间戳的原因。）
      const since = Number(rec.closedAt) || Number(now)
      const until = since + lock
      const remainingMs = Math.max(0, until - Number(now))
      if (remainingMs <= 0) return idle
      return { muted: true, until, remainingMs, reason: '刚道别（CLOSED 静默期）' }
    } catch {
      // 任何异常都当成「没锁」：锁的存在是为了少打扰，不能因为内部状态坏掉就永久掐话。
      return idle
    }
  }

  /** 只回答「现在能不能主动开口」，方便调用方一行判断。 */
  const isProactivelyMuted = (chatId, now = Date.now()) => proactiveMuteState(chatId, now).muted

  return { deliver, deliverNow, proactiveMuteState, isProactivelyMuted }
}
