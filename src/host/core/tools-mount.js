// 工具挂载 + 回合入站补水 + 按会话图片额度。
//
// 从 host/modular-core.js 原样搬出（纯结构重构，行为逐行一致）：函数体按行切片搬运，
// 只做一处最小闭包改写 —— 原根作用域的 `outbox` 改成 `getOutbox()` 延迟读取
// （outbox 在装配根里比本模块晚装配，运行时才解析，与拆分前的时序相同）。
//
// 状态表（mountedTools / slowNoticeSent / imageBudget）随实现一起搬进来，但仍以**活引用**
// 交回装配根：session-lifecycle 的 cleanupSession 与核心的 dispose / stats 读写同一份，
// 拆走的是实现，不是状态副本。

import { levelFor } from '../../chat/access.js'
import { readInboundFiles, inboundFileBlocks, inboundFileMaxBytes } from '../../chat/inbound-files.js'
import { neutralizeInboundDsl } from '../../chat/inbound.js'
import { workspaceDirOf } from '../../chat/workspace.js'
import { aclMsgFromInbound } from './inbound-prep.js'

export function createToolsMount({
  getConfig, debug, log, onebot, chatViewFor, buildTools, toolsGeneration, moduleHooks,
  getOutbox, replyIdOf, quotedInfo, quoteNote,
}) {
  /** 每个会话挂一次模块工具（= legacy hub.mount 的工具部分；名字清单变了就整套重挂）。 */
  const mountedTools = new Map() // sessionId -> { agent, key, offs }
  const slowNoticeSent = new Set()

  // ---------- 图片进历史的预算（按会话累计） ----------
  // 服务端对「会话累计上下文 + 图片字节」有硬上限（真机 2026-11-19：413 plugin_request_too_large，
  // 请求约 5.8 MiB、插件内存上限 64 MiB）。关键点：图片块一旦进历史，**之后每一轮都会重新发一遍**，
  // 所以额度得按会话累加着算 —— 每轮重置等于没管。
  //
  // 图片登记后先预留会话额度；DSH 确认收到用户输入时提交，未接纳输入的失败则回滚。
  // 状态按 sessionId 保存在内存里，插件重启后仍会从 0 重新估算历史图片用量。
  const imageBudget = new Map() // sessionId → { images, bytes, reservedImages, reservedBytes }
  const IMAGE_BLOCK_DEFAULT_BYTES = 400 * 1024 // 只有 http(s) 地址、还没下载的图，按 400 KB 估
  const imageBlockBytes = (block) => {
    // 未下载的入站图分两种：已带 data（测试/本地已取字节）、url 是 base64://（内联）。两者都能算准；
    // http(s) 地址此刻还没取字节，只能估 —— 真实字节由 inbound-images 下载后才知道，这里不追着改。
    const encoded = typeof block?.data === 'string' && block.data
      ? block.data
      : typeof block?.url === 'string' && block.url.startsWith('base64://')
        ? block.url.slice('base64://'.length)
        : ''
    if (encoded) return Math.ceil(encoded.length * 3 / 4)
    const n = Number(block?.bytes)
    return Number.isFinite(n) && n > 0 ? n : IMAGE_BLOCK_DEFAULT_BYTES
  }
  /** 按会话额度预留本轮图片；未进入 DSH 输入的 reservation 可回滚。 */
  function trimToImageBudget(content, sessionId, cfg) {
    const budgetCfg = cfg?.imageBudget
    if (!sessionId || budgetCfg?.enabled === false) return { content, reservation: null }
    if (!Array.isArray(content) || !content.some((b) => b?.type === 'image')) return { content, reservation: null }
    const id = String(sessionId)
    const maxImages = budgetCfg?.maxImages === undefined ? 24 : Math.max(0, Number(budgetCfg.maxImages) || 0)
    const maxMiB = budgetCfg?.maxMiB === undefined ? 12 : Math.max(0, Number(budgetCfg.maxMiB) || 0)
    const maxBytes = maxMiB * 1024 * 1024
    let used = imageBudget.get(id)
    if (!used) {
      used = { images: 0, bytes: 0, reservedImages: 0, reservedBytes: 0 }
      imageBudget.set(id, used)
    }
    let images = used.images + used.reservedImages
    let bytes = used.bytes + used.reservedBytes
    let dropped = 0
    const kept = []
    const entries = []
    for (const block of content) {
      if (block?.type !== 'image') { kept.push(block); continue }
      const cost = imageBlockBytes(block)
      if (images + 1 > maxImages || bytes + cost > maxBytes) { dropped++; continue }
      images++
      bytes += cost
      entries.push({ block, bytes: cost })
      kept.push(block)
    }
    const reservation = entries.length ? { sessionId: id, state: used, entries, active: true } : null
    if (reservation) {
      used.reservedImages += entries.length
      used.reservedBytes += entries.reduce((sum, entry) => sum + entry.bytes, 0)
    }
    if (dropped) kept.push({ type: 'text', text: `（这一轮有 ${dropped} 张图没带进上下文：本会话的图片额度用完了，只看得到文字。想让她看新图，可以让她重开一个会话。）` })
    return { content: kept, reservation }
  }
  function releaseReservation(reservation, { commit = false } = {}) {
    if (!reservation?.active) return
    reservation.active = false
    if (imageBudget.get(reservation.sessionId) !== reservation.state) return
    const images = reservation.entries.length
    const bytes = reservation.entries.reduce((sum, entry) => sum + entry.bytes, 0)
    reservation.state.reservedImages = Math.max(0, reservation.state.reservedImages - images)
    reservation.state.reservedBytes = Math.max(0, reservation.state.reservedBytes - bytes)
    if (commit) {
      reservation.state.images += images
      reservation.state.bytes += bytes
    }
  }
  /** 图片登记可能部分失败：未进入最终 prompt 的图片立即退回额度。 */
  function settleImageAdmission(reservation, admittedBlocks, { uncertainSources = new Set() } = {}) {
    if (!reservation?.active) return
    const admitted = new Set(admittedBlocks || [])
    const retained = reservation.entries.filter((entry) => admitted.has(entry.block) || uncertainSources.has(entry.block))
    const released = reservation.entries.filter((entry) => !admitted.has(entry.block) && !uncertainSources.has(entry.block))
    if (imageBudget.get(reservation.sessionId) === reservation.state) {
      reservation.state.reservedImages = Math.max(0, reservation.state.reservedImages - released.length)
      reservation.state.reservedBytes = Math.max(0, reservation.state.reservedBytes - released.reduce((sum, entry) => sum + entry.bytes, 0))
    }
    reservation.entries = retained
    if (!retained.length) reservation.active = false
  }
  /** DSH 接受图片输入时提交额度，或回滚未接受的 reservation。 */
  function settleImageReservation(reservation, commit = false) {
    releaseReservation(reservation, { commit })
  }
  /** 让一个会话的图片额度归零（换会话/重置时调用）。 */
  function resetImageBudget(sessionId) { if (sessionId) imageBudget.delete(String(sessionId)) }

  async function hydrateQuotes(members, chatKey) {
    const out = []
    for (const member of Array.isArray(members) ? members : []) {
      const replyId = replyIdOf(member)
      if (!replyId) { out.push(member); continue }
      const quoted = await quotedInfo(replyId, chatKey)
      // M4：群内的转述不写「主人」（口径与入站合流处一致，见 modular-core.quoteNote）
      const note = quoteNote(quoted, { inGroup: String(chatKey || '').startsWith('group:') })
      out.push({
        ...member,
        quoteNote: note,
        segments: [...(member.segments || []), { type: 'text', data: { text: `\n${note}` } }, ...quoted.media],
      })
    }
    return out
  }

  function mountTools(agent, chatKey, sessionId) {
    slowNoticeSent.delete(sessionId)
    if (typeof buildTools !== 'function') return
    const cfg = getConfig()
    const level = levelFor(cfg, aclMsgFromInbound({ chatKey }))
    if (level === 'chat') return // 系统会话不挂业务工具（同 legacy）
    const parts = String(chatKey).split(':')
    const chat = parts[0] === 'group'
      ? { chatId: chatKey, kind: 'group', groupId: parts[1], userId: '', nickname: '' }
      : { chatId: chatKey, kind: 'private', userId: parts[1], groupId: '', nickname: cfg.ownerName || '' }
    let tools = []
    try { tools = buildTools({ chat, level, sessionId }) || [] } catch (error) { debug(`工具生成失败：${error?.message || error}`); return }
    let gen = 0
    try { gen = typeof toolsGeneration === 'function' ? Number(toolsGeneration()) || 0 : 0 } catch { gen = 0 }
    let denied = []
    try { denied = moduleHooks?.deniedTools?.() || [] } catch {}
    const key = `${tools.map((t) => t.name).sort().join(',')}|gen:${gen}|deny:${[...denied].sort().join(',')}`
    const prev = mountedTools.get(sessionId)
    if (prev && prev.agent === agent && prev.key === key) return
    if (prev) for (const off of prev.offs) { try { off?.() } catch {} }
    const offs = []
    let mounted = 0 // 真正新挂上的工具数：restrict 的 disposer 不计入（否则日志「新挂 N」虚高）
    if (denied.length > 0) {
      // T3.6：deny 为空时不挂 restrict —— 一次多余的作用域层会让「已注册」判定进入
      // 热重载 hack 分支；且多个 restrict 层叠加还会互相覆盖前面模块的屏蔽清单。
      try {
        const off = agent.ctx?.tools?.restrict?.({ deny: denied })
        if (typeof off === 'function') offs.push(off)
      } catch (error) { debug(`联动工具屏蔽失败：${error?.message || error}`) }
    }
    let already = 0
    let failed = 0
    for (const tool of tools) {
      let registration = tool
      if (tool.slow) {
        const { slow, ...base } = tool
        const notice = typeof slow === 'string' ? slow : '好，我这就去做，做完跟你说一声。'
        registration = {
          ...base,
          async execute(args, exec) {
            let fired = false
            const timer = setTimeout(() => {
              if (fired || slowNoticeSent.has(sessionId)) return
              fired = true
              slowNoticeSent.add(sessionId)
              Promise.resolve(getOutbox().request({
                chatKey, sourceModuleId: 'core',
                segments: [{ type: 'text', data: { text: notice } }],
              })).catch((error) => debug(`慢工具提示没发出去：${error?.message || error}`))
            }, 1500)
            timer.unref?.()
            try { return await tool.execute(args, exec) } finally { clearTimeout(timer) }
          },
        }
      }
      try {
        const off = agent.ctx?.tools?.register?.(registration)
        if (typeof off === 'function') {
          offs.push(off)
          mounted++
        }
      } catch (error) {
        const msg = String(error?.message || error)
        if (msg.includes('already registered')) {
          // T3.6：旧实现靠 `agent.ctx._scope` + `tools.layers.peek()` 私有结构硬删同名工具，
          // DSH 0.2.x 已无这些字段 → 这段永远空转，还可能在别的宿主上写坏作用域。
          // 统一按「已存在」跳过：真正的重挂由上面的 offs disposer 在下次挂载前释放。
          already++
        } else {
          failed++
          debug(`工具 ${tool?.name} 挂载失败：${msg}`)
        }
      }
    }
    mountedTools.set(sessionId, { agent, key, offs })
    debug(`模块工具 → ${chatKey}：新挂 ${mounted}、已存在 ${already}、失败 ${failed}（清单 ${tools.length} 个）`)
  }

  async function hydrateInboundFiles(members, chatKey) {
    const out = []
    // 入站单文件上限跟随面板里的 files.maxMB（和出站发文件同一个开关，默认 50MB）。
    // 原先这里吃 readInboundFiles 写死的 20MB 默认值，而面板只调得到出站，于是主人发个
    // 37MB 的包会被直接挡在下载前（2026-11-22 实测：「文件太大了（37MB > 20MB）」）。
    const inboundMaxBytes = inboundFileMaxBytes(getConfig())
    for (const member of members) {
      const fileSegments = (member.segments || []).filter((segment) => segment?.type === 'file')
      if (!fileSegments.length) { out.push(member); continue }
      const memberChat = chatViewFor(chatKey, [member])
      const files = await readInboundFiles({
        kind: memberChat.kind, userId: memberChat.userId, groupId: memberChat.groupId, files: fileSegments,
      }, { onebot, workspaceDir: workspaceDirOf(getConfig()), log, maxBytes: inboundMaxBytes })
      if (files.length) log.info(`${chatKey} 收到 ${files.length} 个文件：` + files.map((file) => file.name).join('、'))
      out.push({
        ...member,
        segments: [
          ...(member.segments || []).filter((segment) => segment?.type !== 'file'),
          // 文件块是「抬头 + 正文」一整段，正文是纯入站原文：必须在源头就整块中和，
          // 否则换个下游渲染点（如私聊 steer）就漏出裸 DSL。此处与 groupPromptContent 的
          // inboundFile 落点构成双保险（neutralizeInboundDsl 幂等，不会二次转义）。
          ...inboundFileBlocks(files, member.sender?.nickname || memberChat.userId).map((block) => ({ type: 'text', data: { text: neutralizeInboundDsl(block.text), inboundFile: true } })),
        ],
      })
    }
    return out
  }

  return {
    mountTools, hydrateInboundFiles, hydrateQuotes,
    trimToImageBudget, settleImageAdmission, settleImageReservation, resetImageBudget, mountedTools, slowNoticeSent,
  }
}
