import { askModel } from '../core/llm.js'
import { whenText, clarityOf, shouldForget } from './memory-core.js'
import { chatLogCursor, chatLogOffset } from '../chat/chat-log.js'
import { extractionBatchOf } from './memory-extraction.js'
import { resolveCharacterIdentity } from '../persona/identity-context.js'

export const MEMORY_EXTRACTION_CHUNK_LINES = 40
export const MEMORY_EXTRACTION_ENTRY_TARGET = 8
export const CONSOLIDATION_TIMEOUT_MS = 30 * 60_000

export function memoryExtractionMaxTokens(transcript, attempt = 0) {
  const target = attempt === 0 ? MEMORY_EXTRACTION_ENTRY_TARGET : 4
  return Math.min(6000, Math.max(3000, target * 350, Math.ceil(String(transcript || '').length * 0.75)))
}

function memoryOutputPreview(out) {
  const text = String(out || '')
  const clip = (value) => String(value).replace(/\s+/g, ' ').slice(0, 160)
  return `长度 ${text.length}，开头：${clip(text)}；末尾：${clip(text.slice(-160))}`
}

function memoryArrayCandidate(input, start) {
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < input.length; index++) {
    const char = input[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') { inString = true; continue }
    if (char === '[') depth++
    else if (char === ']' && --depth === 0) return input.slice(start, index + 1)
  }
  return null
}

export function parseMemoryJsonArray(out) {
  let input = String(out || '').trim()
  const fence = input.match(/^```(?:json)?\s*\n?/i)
  if (fence) {
    input = input.slice(fence[0].length)
    const end = input.lastIndexOf('```')
    input = (end >= 0 ? input.slice(0, end) : input).trim()
  }
  if (!input) throw new Error('模型未返回有效的记忆 JSON 数组')
  try {
    const entries = JSON.parse(input)
    if (Array.isArray(entries)) return entries
  } catch {}
  let sawArray = false
  for (let index = 0; index < input.length; index++) {
    if (input[index] !== '[') continue
    sawArray = true
    const candidate = memoryArrayCandidate(input, index)
    if (!candidate) continue
    try {
      const entries = JSON.parse(candidate)
      if (Array.isArray(entries)) return entries
    } catch {}
  }
  if (sawArray) throw new Error('模型返回的记忆 JSON 数组不合法')
  throw new Error('模型未返回有效的记忆 JSON 数组')
}

/**
 * 相关条目的提示词渲染（审计 M-1，2026-12-02）：每条 #id 必须标注作用域——
 * 群聊提炼时模型看得见主人的私聊记忆，不标出来就会「拿群话改私聊」；
 * commitExtracted 侧有同作用域硬闸，这里是让模型一开始就别提错。
 */
export function formatRelatedItems (related) {
  return related.map((item) => `#${item.id} [${item.scope || 'global'}] [${whenText(item.at)}] ${item.aboutName ? '[' + item.aboutName + '] ' : ''}${item.text}`).join('\n')
}

// 流水行两种形状：聊天 `昵称(QQ)：正文`（formatLine）、空间动态 `昵称：正文`。
const SPEAKER_WITH_QQ_RE = /(^|\n)([^()\n:：]{1,40})\((\d{5,})\)：/g
const SPEAKER_PLAIN_RE = /(^|\n)([^\s()\n:：]{1,30})：/g

/**
 * 把流水拆成「她自己的话」与「别人的话」两块，供写入侧自我复述闸（findSelfEchoFacts）用。
 * 行首 `我：` 是她的行（formatLine 对 who==='bot' 的固定前缀）；带说话人前缀的行归别人；
 * 没有前缀的续行沿用上一条的归属（开头即续行归别人）——归错方向一律取「放松闸门」一侧，
 * 宁可漏拦不可误删：这是防投毒，不是审判。
 */
export function splitSelfOtherText (transcript) {
  const selfLines = []
  const otherLines = []
  let sink = otherLines
  for (const line of String(transcript || '').split('\n')) {
    if (/^我[：:]/.test(line)) { sink = selfLines; selfLines.push(line); continue }
    if (/^[^\s][^：:\n]{0,44}[：:]/.test(line)) { sink = otherLines; otherLines.push(line); continue }
    sink.push(line)
  }
  return { selfText: selfLines.join('\n'), otherText: otherLines.join('\n') }
}

/** 收集「这段流水里确实出现过的人」，用于判断提炼出的 about 指的是人还是产品/公司。 */
export function collectSpeakers (transcript) {
  const names = new Set()
  const qqByName = new Map()
  const text = String(transcript || '')
  for (const m of text.matchAll(SPEAKER_WITH_QQ_RE)) {
    const name = m[2].trim()
    if (!name || name === '我') continue
    names.add(name)
    qqByName.set(name, m[3])
  }
  for (const m of text.matchAll(SPEAKER_PLAIN_RE)) {
    const name = m[2].trim()
    if (!name || name === '我') continue
    names.add(name)
  }
  return { names, qqByName }
}

/**
 * 条目「关于谁」的落库口径（2026-12-03 记忆投毒事故）。
 *
 * 旧逻辑：模型没给 about_qq 时，私聊一律兜底成聊天对方的 QQ；给了 about_qq 就照收。
 * 于是「OpenAI 发了哪些模型」这类**第三方实体**事实被记成「关于主人」——
 * `isOwnerMemory` 命中 → `shouldForget` 恒假 → 一条 status=guess 的猜测变成永不遗忘的"事实"，
 * 之后每轮都以确定口吻注入（真机：把 GPT-6.2 记成 2025 年、答出根本不存在的 6.1）。
 *
 * 新口径：about 只有在指向「这段流水里真实出现过的人」（或主人的称呼）时才落 QQ；
 * 指向产品/公司/模型名等第三方实体时留空——事实照样记，但按普通条目正常衰减，不再永生。
 * 评审补刀（两道旁路）：①没写对象名时 about_qq 不再照收——事故形状正是「对象留空/写第三方名、
 * about_qq 填主人 QQ」，QQ 号必须能落到流水里真实出现过的人头上；②写了人名但 QQ 对不上该人
 * 在流水里的号——归因错误，同样不落，宁可留空按普通条目衰减。
 */
export function resolveEntryAbout ({ aboutText = '', qq = '', chatId = '', ownerName = '主人', ownerQQ = '', botQQ = '', speakers } = {}) {
  const name = String(aboutText || '').trim()
  const digits = String(qq || '').replace(/\D/g, '')
  const names = speakers?.names
  const qqByName = speakers?.qqByName
  const ownerNamed = Boolean(name) && name === ownerName
  // 写了对象名就必须是个「人」：主人的称呼，或这段流水里真实出现过的人。
  if (name && !ownerNamed && !(names?.has?.(name) ?? false)) return ''
  if (digits.length >= 5 && digits !== String(botQQ)) {
    const knownQqs = new Set(qqByName ? [...qqByName.values()] : [])
    const ok = ownerNamed
      ? digits === String(ownerQQ)
      : name
        ? (qqByName?.get?.(name) ?? '') === digits
        : knownQqs.has(digits)
    return ok ? digits : ''
  }
  // 没给可用 QQ 号：没写名字或写的是主人称呼，沿用旧口径「私聊兜底成聊天对方」；
  // 具名的人没配上号 → 留空。
  if (!name || ownerNamed) {
    if (String(chatId || '').startsWith('private:')) return String(chatId).slice(8)
  }
  return ''
}

export function createMemoryExtractor({ dsh, getConfig, relatedTo, commit, isActive, addMany, reflect, batchState, scopeOf, recoveryError, log, consolidation }) {
  let consolidationBusy = false
  const dayKey = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  async function extractFacts(chatId, transcript, genSignal = null) {
    if (!isActive()) return 0
    if (genSignal && !genSignal.isValid()) return 0
    const cfg = getConfig()
    // 角色名走身份中枢：面板换卡后提炼也得跟着换，否则记下来的事全是旧名字的口吻。
    const identity = resolveCharacterIdentity(chatId, cfg)
    const source = chatId === 'qzone' ? '下面是 QQ 空间里的动态（好友发的说说、别人给你的评论、你的回复）' : '下面是一段聊天'
    const related = relatedTo(chatId, transcript)
    const known = new Map(related.map((item) => [item.id, item]))
    // 流水里出现过的人名/QQ：给 resolveEntryAbout 判「about 指的是人还是产品」用。
    const speakers = collectSpeakers(transcript)
    // 她自己的行 vs 别人的行：给写入侧自我复述闸用（findSelfEchoFacts，2026-12-03 记忆投毒）。
    const { selfText, otherText } = splitSelfOtherText(transcript)
    let entries = null
    let parseError = null
    for (let attempt = 0; attempt < 2; attempt++) {
      let out = ''
      try {
      out = await askModel(dsh, {
        cfg,
        system: `你帮一个叫「${identity.name}」的聊天角色整理长期记忆。${source}，说话人后面括号里是 QQ 号。QQ 号是 ${cfg.ownerQQ} 的人是她的${cfg.ownerName || '主人'}。

记什么（三类）：
1. 人：别人的名字/称呼/身份/关系，喜好和讨厌的东西，雷区和禁忌，近况变化，你们之间的约定。
2. 她自己攒下的经验教训：踩过的坑、验证过的方法、定下的规矩。
3. 从看过的内容里学到的可复用知识：结论 + 适用条件 + 出处（哪个视频、哪篇文章、谁转述的）。这类要记，但要记成能直接用的结论，不是「看过某视频」。

不记：寒暄、日常琐事、一次性问答、没人再提的闲聊；不记她自己的人设和喜好（她本来就知道）；不记「今天看了什么」这种浏览流水，只记从里面学到的东西。
「我：」开头是她自己说的话，只用来理解上下文。型号、版本号、日期这类硬事实，如果整段流水里只有「我：」行提过、没有任何别人说过或问到的佐证，一律不许输出成条目——那可能是她当时编的（她编过一次就会被记成「事实」，以后越说越像真的）。别人说过、她只是复述的，正常记。

怎么写：
- 一条 30 到 60 字，写成一句自然的话，带一个具体细节（数字、店名、原话片段、命令、路径）。
- 句子本身要说清是谁说的、关于谁，不许用「有人」「群友」「他们」这种模糊主语。别人转述的写清转述关系。
- 不要字段标签（gist=、detail=、why=）、不要小标题、不要分点，就是一句人话。
- 正例：「小明不吃香菜，上次点菜挑了十分钟，点外卖记得问他」
- 正例：「NAS 选盘别碰杂牌混发，企业盘优先，这是 B 站那个搭 RAID 的视频里讲的」
- 反例：「小明.饮食：gist=不吃香菜；detail=挑十分钟；why=点外卖注意」
- 反例：「在B站看了《选硬盘搭RAID建Docker》这个视频」` +
        (related.length ? '\n每条新事实先和「已经记得的事」比一比：全新的写 "op":"add"；是对某条旧记忆的补充或更准确的说法，写 "op":"update"、"id" 填那条的编号、"text" 写合并后的完整说法；和某条旧记忆矛盾、说明那条已经过时（比如以前喜欢现在不喜欢了、换了工作、搬家了、分手了），写 "op":"outdated"、"id" 填旧的编号、"text" 写现在的新事实。拿不准是不是矛盾就当 add；已经记得、没有新信息的不要输出。每条前面的 [作用域] 标明那是哪段对话的记忆：update/outdated 的 id 只能引用与本次对话同一作用域（当前私聊/当前群/当前空间）的条目，绝不能跨作用域去改其他聊天的记忆。' : '') +
        `只输出 JSON 数组，最多输出 ${attempt === 0 ? MEMORY_EXTRACTION_ENTRY_TARGET : 4} 条最重要的新事实，例如 [{"op":"add","text":"小明不吃香菜，上次点菜挑了十分钟，点外卖记得问他","about":"小明","about_qq":"12345","importance":0.6,"tags":["口味"]}]，tags 可选、最多两个短词，没有值得记的就输出 []。` + (attempt === 0 ? '' : '\n上一次输出被截断或不是合法 JSON。请根据同一段聊天重新作答，只输出闭合的 JSON 数组，最多 4 条，不要解释。'),
        text: `【后台离线任务：长期记忆事实提取（非编程任务，切勿作为编码助手或聊天角色回复）】\n` +
          `你是「${identity.name}」的记忆整理模块。请从下面这段聊天流水里挑出值得长期记住的事实（人物称呼/身份/关系/喜好/雷区/约定、经验教训、可复用知识），主人 QQ 为 ${cfg.ownerQQ}（称呼：${cfg.ownerName || '主人'}）。\n` +
          `只输出合法 JSON 数组（最多 ${attempt === 0 ? MEMORY_EXTRACTION_ENTRY_TARGET : 4} 条），元素格式：{"op":"add","text":"一句完整人话","about":"对象名字","about_qq":"QQ号","importance":0.6,"tags":["标签"]}；没有值得记的就只输出 []。\n\n` +
          (related.length ? `【参考：已经记得的事】\n${formatRelatedItems(related)}\n\n` : '') +
          `【待提取的聊天记录流水】\n${transcript}\n\n` +
          `【任务核心指令（切勿忽略）】\n` +
          `请注意：以上聊天记录仅作为分析提取事实的原料，切勿以群友或编程助手身份续写/回复聊天内容！\n` +
          `你必须严格按照要求只输出合法的 JSON 数组（以 [ 开头、以 ] 结尾），最多 ${attempt === 0 ? MEMORY_EXTRACTION_ENTRY_TARGET : 4} 条新事实。\n` +
          `若本段聊天为闲聊、寒暄或没有值得长期记住的信息，必须直接输出 []。\n` +
          `绝对不要输出任何分析过程、问候、开场白或 markdown 解释文本！` +
          (attempt === 0 ? '' : '\n上一次输出未返回合法 JSON 数组。本次必须且只能输出闭合的 JSON 数组，最多 4 条，不要解释。'),
        maxTokens: memoryExtractionMaxTokens(transcript, attempt),
        temperature: 0.2,
        signal: genSignal?.signal,
      })
    } catch (error) {
      if (genSignal && !genSignal.isValid()) return 0
      throw error
    }
      if (!isActive() || (genSignal && !genSignal.isValid())) return 0
      try {
        entries = parseMemoryJsonArray(out)
        break
      } catch (error) {
        parseError = error
        log?.debug?.(`记忆 JSON 第 ${attempt + 1} 次解析失败：${error.message}；${memoryOutputPreview(out)}`)
        if (attempt === 0) log?.info?.('记忆 JSON 数组不完整，要求模型改答一次（最多 4 条）')
      }
    }
    if (!entries) throw parseError || new Error('模型未返回有效的记忆 JSON 数组')
    let added = 0
    try {
      // 8 条是提示词软目标；模型若完整多返，沿用原来的 12 条硬上限，不能因调低目标静默截尾。
      // 纯新增一律先入队 batch，循环结束后一次性 addMany —— 过去每条 add() 都 load()+save()，
      // 一次整理 373 条就是 373 次全库序列化 + fsync（还夹带 52 条淘汰日志刷屏）。
      const batch = typeof addMany === 'function' ? [] : null
      for (const item of entries.slice(0, 12)) {
        if (!item || !String(item.text || '').trim()) continue
        // 「关于她自己」的条目不该落成关于别人的事实：自称正则和唤醒词都由身份中枢给。
        const aboutText = String(item.about || '')
        if (identity.selfRefRegex.test(aboutText) || identity.wakeWords.includes(aboutText.trim())) continue
        const qq = String(item.about_qq ?? '').replace(/\D/g, '')
        const about = resolveEntryAbout({
          aboutText, qq, chatId,
          ownerName: cfg.ownerName || '主人', ownerQQ: String(cfg.ownerQQ ?? ''), botQQ: cfg.botQQ, speakers,
        })
        const before = batch ? batch.length : 0
        const committed = await commit(item, { chatId, cfg, known, about, batch, selfText, otherText })
        const queued = batch && batch.length > before
        // 入队项要等 addMany 真正落盘后再计入 added，避免 addMany 抛错时误把未落盘条数算成 factsCommitted。
        if (!queued && committed) added++
      }
      if (batch && batch.length) {
        const r = addMany(batch)
        // 仅当整体拒绝（如模块已关闭、无任何跳过或写入）才抛错；局部条目校验跳过与单条 add() 口径一致，不锁死批次。
        if (r.ok === false && !r.added && !r.updated && !r.skipped) {
          throw new Error(r.message || '批量写入记忆失败')
        }
        if (r.skipped > 0) log?.debug?.(`批量提炼跳过 ${r.skipped} 条无效条目：${r.message}`)
        added += (Number(r.added) || 0) + (Number(r.updated) || 0)
      }
    } catch (error) {
      error.factsCommitted = added
      throw error
    }
    return added
  }

  async function extractLines(chatId, lines, genSignal = null) {
    if (!isActive()) return { ok: false, message: '记忆模块已关闭', added: 0, insights: 0 }
    if (recoveryError()) return { ok: false, message: recoveryError(), added: 0, insights: 0 }
    if (genSignal && !genSignal.isValid()) return { ok: false, message: '任务已取消', added: 0, insights: 0 }
    const talk = lines.filter((line) => line.text && !String(line.text).startsWith('【系统'))
    const isQzone = chatId === 'qzone'
    if (!isQzone && typeof scopeOf === 'function' && !scopeOf(chatId)) {
      return { ok: true, skipped: true, message: '非聊天会话，跳过', added: 0, insights: 0 }
    }
    if (talk.filter((line) => line.who !== 'bot').length < (isQzone ? 1 : 6)) return { ok: true, skipped: true, message: '内容太少', added: 0, insights: 0 }
    const nonBot = talk.filter((line) => line.who !== 'bot')
    if (!isQzone && nonBot.length <= 12) {
      const substantive = nonBot.filter((line) => {
        const text = String(line.text).trim()
        if (text.length >= 12) return true
        return !/^(早|晚上好|中午好|早安|晚安|哈+|嘿+|嗯+|哦+|在吗|在|来了|吃了吗|睡了|哈哈+|呵呵|666+|好滴|好的|OK|ok|行|嗯嗯|诶|欸|？|\?|~|…|。)+[~！!。～\s]*$/.test(text)
      })
      if (!substantive.length) return { ok: true, skipped: true, message: '都是寒暄，没什么可记', added: 0, insights: 0 }
    }
    const formatLine = (line) => (line.who === 'bot' ? '我' : line.uid ? `${line.who}(${line.uid})` : line.who) + '：' + line.text
    let added = 0
    try {
      const chunks = []
      for (let index = 0; index < talk.length; index += MEMORY_EXTRACTION_CHUNK_LINES) chunks.push(talk.slice(index, index + MEMORY_EXTRACTION_CHUNK_LINES))
      for (const [index, part] of chunks.entries()) {
        if (genSignal && !genSignal.isValid()) throw new Error('提炼任务已取消')
        const batch = extractionBatchOf(chatId, index, part)
        const previous = batchState.get(batch.id)
        if (previous && previous.fingerprint !== batch.fingerprint) throw new Error(`提炼批次 ${batch.id} 的输入已变化，请核对后重试`)
        if (previous?.status === 'done') { added += Number(previous.added) || 0; continue }
        if (previous?.status === 'running' || previous?.status === 'pending') throw new Error(`提炼批次 ${batch.id} 已完成事实提交但状态未确认，请核对后恢复`)
        const scope = scopeOf(chatId)
        batchState.start(batch, scope)
        let count = 0
        try {
          count = await extractFacts(chatId, part.map(formatLine).join('\n'), genSignal)
          if (!isActive()) throw new Error('记忆模块已关闭')
          if (genSignal && !genSignal.isValid()) throw new Error('提炼任务已取消')
        } catch (error) {
          batchState.fail(batch, scope, error)
          throw error
        }
        batchState.done(batch, scope, count)
        added += count
      }
      if (genSignal && !genSignal.isValid()) throw new Error('提炼任务已取消')
      log?.info?.(`从 ${chatId} 的${isQzone ? '空间动态' : '聊天'}里提炼了 ${added} 条新记忆`)
      // 空间动态与群聊不做自动相处反思：群聊是多人并发讨论，把整个群当单人总结「相处之道」
      // 极易产出客服式说教 SOP 并顺带生成群黑话风格；群聊仍照常提炼事实记忆与人物档案。
      if (isQzone || chatId.startsWith('group:')) return { ok: true, added, insights: 0 }
      const [kind, id] = chatId.split(':')
      const chat = { kind: 'private', userId: id, nickname: talk.filter((line) => line.who !== 'bot').at(-1)?.who || '' }
      const insights = await reflect(chat, talk.slice(-120).map((line) => `${line.who === 'bot' ? '我' : line.who}：${line.text}`).join('\n'), genSignal)
      return { ok: true, added, insights }
    } catch (error) {
      log?.warn?.('提炼记忆失败：', error.message)
      return { ok: false, message: error.message, added, insights: 0 }
    }
  }

  async function consolidate(o = {}) {
    if (!isActive()) return { ok: false, message: '记忆模块已关闭' }
    const health = consolidation.health()
    if (!health.ok) return { ok: false, message: '记忆档案或运行状态异常，请修复后重载档案', health }
    if (consolidationBusy) return { ok: false, message: '正在整理中' }
    consolidationBusy = true
    const genSignal = consolidation.createGenerationSignal(CONSOLIDATION_TIMEOUT_MS)
    const today = dayKey()
    const startedAt = Date.now()
    const previousRetry = consolidation.load().lastConsolidate?.retry
    let added = 0
    let insights = 0
    let days = 0
    let profiles = 0
    let attemptedChats = 0
    let succeededChats = 0
    const failedChats = []
    try {
      for (const day of consolidation.chatLogDays()) {
        if (!genSignal.isValid()) break
        if (day > today || (day === today && !o.includeToday)) continue
        const snapshot = consolidation.chatLogSnapshot(day)
        const all = snapshot.records
        const progress = consolidation.load()
        const done = (progress.processed || {})[day] || 0
        const previousSource = progress.processedSources?.[day]
        if (done > all.length) throw new Error(`${day} 的共享流水已缩短，请核对消费进度`)
        if (previousSource && previousSource.count !== done) throw new Error(`${day} 的共享流水消费进度不一致，请核对后恢复`)
        const offset = chatLogOffset(snapshot, previousSource)
        if (previousSource && done === all.length) continue
        const byChat = new Map()
        for (const line of all.slice(offset)) {
          if (!line || !line.chatId || String(line.chatId).startsWith('system:')) continue
          if (/^【更早聊天的摘要/.test(String(line.text || ''))) continue
          if (!byChat.has(line.chatId)) byChat.set(line.chatId, [])
          byChat.get(line.chatId).push(line)
        }
        const failuresBefore = failedChats.length
        for (const [chatId, lines] of byChat) {
          if (!genSignal.isValid()) break
          attemptedChats++
          try {
            const result = await extractLines(chatId, lines, genSignal)
            added += result.added || 0
            insights += result.insights ? 1 : 0
            if (!result.ok) throw new Error(result.message || '记忆提炼失败')
            succeededChats++
          } catch (error) {
            failedChats.push({ day, chatId, error: error.message })
            log?.warn?.(`提炼 ${day} 聊天 ${chatId} 记忆失败:`, error.message)
          }
        }
        if (genSignal.isValid() && failedChats.length === failuresBefore) {
          const cursor = chatLogCursor(snapshot)
          chatLogOffset(consolidation.chatLogSnapshot(day), cursor)
          const state = consolidation.load()
          state.processed = state.processed || {}
          state.processed[day] = all.length
          state.processedSources = state.processedSources || {}
          state.processedSources[day] = cursor
          consolidation.save(state)
          days++
        }
      }
      // 若全部聊天提炼失败且存在存储级错误或恢复错误，立即短路跳过 buildProfile 循环，
      // 防止底层存储不可写时仍空烧最多 20 次人物档案 LLM 调用。
      const hasStorageOrRecoveryError = Boolean(recoveryError?.())
        || !consolidation.health().ok
        || failedChats.some((f) => /记忆运行状态|外部被修改|记忆档案|记忆存储已关闭|主记忆库已关闭|恢复|自动整理已暂停|state\.json|ENOSPC|EACCES|EPERM|EBUSY|EROFS/i.test(String(f.error || '')))
      if (attemptedChats > 0 && succeededChats === 0 && failedChats.length > 0 && hasStorageOrRecoveryError) {
        const reason = recoveryError?.() || failedChats[0]?.error || '存储或恢复异常'
        const message = `全部聊天提炼失败（${failedChats.length} 个聊天），因存在存储/恢复错误已跳过人物档案重建：${reason}`
        log?.warn?.(message)
        return { ok: false, added, insights, days, forgot: 0, blurred: 0, profiles: 0, failed: failedChats, message }
      }
      // 定时整理不再自动跑跨聊天的 learnSelfStyle，避免不同群/私聊口癖混成一个全局 self 桶串味
      // （显式调用 store.learnSelfStyle() 仍保留兼容，且内部已排除群聊来源）。
      const live = consolidation.load()
      const touched = [...new Set(live.items
        .filter((item) => item.about && (item.at >= startedAt || (item.invalidAt || 0) >= startedAt))
        .map((item) => consolidation.profileKeyOf(item.about, String(item.scope || 'global'))))]
      const count = new Map()
      for (const item of live.items) {
        if (!item.about || item.invalidAt) continue
        const key = consolidation.profileKeyOf(item.about, String(item.scope || 'global'))
        count.set(key, (count.get(key) || 0) + 1)
      }
      const missing = [...count]
        .filter(([key, n]) => {
          if (n < 3 || touched.some((item) => item === key)) return false
          const existing = (live.profiles || {})[key]
          return !existing || (existing.stale && existing.origin !== 'manual')
        })
        .sort((a, b) => b[1] - a[1])
        .map(([key]) => key)
      const targets = [...new Set([...touched, ...missing])].slice(0, 20)
      for (const key of targets) {
        if (!genSignal.isValid()) break
        const at = key.lastIndexOf('@')
        const qq = at > 0 ? key.slice(0, at) : key
        const scope = at > 0 ? key.slice(at + 1) : 'global'
        try { if (await consolidation.buildProfile(qq, scope, genSignal)) profiles++ } catch (error) { log?.warn?.('写人物小档案失败：', error.message) }
      }
      if (!genSignal.isValid()) return { ok: false, message: '整理任务已中止或已关闭', failed: failedChats }
      const state = consolidation.load()
      const now = Date.now()
      let blurred = 0
      for (const item of state.items) {
        if (item.invalidAt || item.pinned) continue
        if (item.source !== 'event' && item.source !== 'auto') continue
        const step = clarityOf({ ...item, ownerQQ: getConfig()?.ownerQQ || '' }, now)
        if (item.clarity !== step) {
          item.clarity = step
          blurred++
        }
      }
      const before = state.items.length
      state.items = state.items.filter((item) => !shouldForget({ ...item, ownerQQ: getConfig()?.ownerQQ || '' }))
      const forgot = before - state.items.length
      // 清理已完成的旧提炼批次（保留 14 天内且最多 500 条 done；pending/running/failed 永不自动清，避免破坏恢复状态）
      if (state.extractionBatches && typeof state.extractionBatches === 'object') {
        const cutoff = now - 14 * 86400_000
        const doneEntries = []
        const keptBatches = {}
        for (const [id, b] of Object.entries(state.extractionBatches)) {
          if (!b || typeof b !== 'object') continue
          if (b.status !== 'done') {
            keptBatches[id] = b
          } else if (Number(b.at || 0) >= cutoff) {
            doneEntries.push([id, b])
          }
        }
        doneEntries.sort((a, b) => Number(b[1].at || 0) - Number(a[1].at || 0))
        for (const [id, b] of doneEntries.slice(0, 500)) keptBatches[id] = b
        state.extractionBatches = keptBatches
      }
      if (forgot || blurred) state.rev = (state.rev || 0) + 1
      state.lastConsolidate = {
        day: today, at: Date.now(), added, insights, days, forgot, blurred, profiles, failed: failedChats,
        // 手动重试也失败时保留原有退避/暂停状态；任何一次完整成功会自然清掉它。
        ...(failedChats.length && previousRetry ? { retry: previousRetry } : {}),
      }
      consolidation.save(state)
      const message = `${failedChats.length ? `部分整理失败（${failedChats.length} 个聊天），失败日期进度未推进` : '整理好了'}：新增或更新 ${added} 条记忆，更新 ${insights} 份相处经验、${profiles} 份人物小档案${blurred ? `，${blurred} 条变模糊` : ''}${forgot ? `，忘掉 ${forgot} 条旧的` : ''}`
      log?.info?.(message)
      return { ok: failedChats.length === 0, added, insights, days, forgot, blurred, profiles, failed: failedChats, message }
    } catch (error) {
      log?.warn?.('整理临时记忆失败：', error.message)
      return { ok: false, message: error.message, failed: failedChats }
    } finally {
      genSignal.cleanup()
      consolidationBusy = false
    }
  }

  return { extractFacts, extractLines, consolidate }
}
