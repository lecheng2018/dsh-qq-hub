import { askModel } from '../core/llm.js'
import { memoryLine, clarityOf, shouldForget, isProfileFact, profileSourcesTrusted, similarity } from './memory-core.js'
import { chatLogCursor, chatLogOffset } from '../chat/chat-log.js'
import { extractionBatchOf } from './memory-extraction.js'
import { validateAutomaticMemoryCandidate, isLowSignalConversation } from './memory-quality.js'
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
  return related.map((item) => `#${item.id} [${item.scope || 'global'}] ${memoryLine(item)}`).join('\n')
}

export function createMemoryExtractor({ dsh, getConfig, relatedTo, commit, isActive, addMany, reflect, batchState, scopeOf, recoveryError, log, consolidation, validateCandidate = validateAutomaticMemoryCandidate }) {
  let consolidationBusy = false
  const dayKey = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  async function extractFacts(chatId, transcript, genSignal = null, sourceLines = null) {
    if (!isActive()) return 0
    if (genSignal && !genSignal.isValid()) return 0
    const cfg = getConfig()
    // 角色名走身份中枢：面板换卡后提炼也得跟着换，否则记下来的事全是旧名字的口吻。
    const identity = resolveCharacterIdentity(chatId, cfg)
    const source = chatId === 'qzone' ? '下面是 QQ 空间里的动态（好友发的说说、别人给你的评论、你的回复）' : '下面是一段聊天'
    const related = relatedTo(chatId, transcript)
    const known = new Map(related.map((item) => [item.id, item]))
    let entries = null
    let parseError = null
    for (let attempt = 0; attempt < 2; attempt++) {
      let out = ''
      try {
      out = await askModel(dsh, {
        cfg,
        system: `你帮一个叫「${identity.name}」的聊天角色整理长期记忆。${source}，说话人后面括号里是 QQ 号。QQ 号是 ${cfg.ownerQQ} 的人是她的${cfg.ownerName || '主人'}。

自动提炼的准入原则（优先于模型判断）：只记录本段对话中**当前说话人本人**明确表达的稳定事实，例如长期偏好/禁忌、关系身份、持续约定、反复验证的经验。每条必须给出 evidence：从当前说话人的原话中逐字复制、长度 4~200 字；不得跨消息拼接，不得从机器人回复取证。

不自动记录：第三方传闻或替别人推断（包括群友、关于主人或其他人的信息）、计划/猜测/性格推断、一次性状态和问答、日常流水、寒暄、附和与笑话。没有可引用的本人原话就输出 []。模型给出的 about_qq 和 importance 都只是待校验候选，不能改变证据来源；自动提炼不会更新/废弃旧记忆，冲突内容留给用户确认。

怎么写：
- 一条 30 到 60 字，写成一句自然的话，带一个具体细节（数字、店名、原话片段、命令、路径）。
- 句子本身要说清是谁说的、关于谁，不许用「有人」「群友」「他们」这种模糊主语。别人转述的写清转述关系。
- 不要字段标签（gist=、detail=、why=）、不要小标题、不要分点，就是一句人话。
- 正例：说话人原话「我不吃香菜」，输出 {"op":"add","text":"我不吃香菜","evidence":"我不吃香菜","about":"说话人称呼","about_qq":"说话人 QQ"}
- 不要记录第三方知识、转述、浏览内容或仅由上下文推断的结论。` +
        (related.length ? '\n每条候选先和「已经记得的事」比一比，只能使用当前对话同一作用域的条目；与已有事实相似或重复就跳过。若发现矛盾或旧事实可能过时，也不要更新/废弃任何旧记忆，留给用户确认。' : '') +
        `只输出 JSON 数组，最多输出 ${attempt === 0 ? MEMORY_EXTRACTION_ENTRY_TARGET : 4} 条，元素格式：{"op":"add","text":"一句本人明确表达的稳定事实","evidence":"本段逐字原话","about":"说话人称呼","about_qq":"说话人 QQ"}。evidence 必填；不要输出 importance、tags、update 或 outdated。没有合格内容输出 []。` + (attempt === 0 ? '' : '\n上一次输出被截断或不是合法 JSON。请根据同一段聊天重新作答，只输出闭合的 JSON 数组，最多 4 条，不要解释。'),
        text: `【后台离线任务：长期记忆事实提取（非编程任务，切勿作为编码助手或聊天角色回复）】\n` +
          `你是「${identity.name}」的记忆整理模块。只从当前说话人明确表达的原话中提取值得长期记住的稳定事实（本人长期偏好/禁忌、关系身份、持续约定）；不得提炼第三方传闻、浏览知识、计划或短期状态。主人 QQ 为 ${cfg.ownerQQ}（称呼：${cfg.ownerName || '主人'}）。\n` +
          `只输出合法 JSON 数组（最多 ${attempt === 0 ? MEMORY_EXTRACTION_ENTRY_TARGET : 4} 条），元素格式：{"op":"add","text":"一句本人自述事实","evidence":"逐字复制的原话","about":"说话人称呼","about_qq":"说话人 QQ"}；没有符合条件的原话就只输出 []。\n\n` +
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
      for (const candidate of entries.slice(0, 12)) {
        if (!candidate || !String(candidate.text || '').trim()) continue
        let item = candidate
        // 「关于她自己」的条目不该落成关于别人的事实：自称正则和唤醒词都由身份中枢给。
        const aboutText = String(item.about || '').trim()
        if (identity.selfRefRegex.test(aboutText) || identity.wakeWords.includes(aboutText)) continue
        if (String(item.op || 'add') !== 'add') {
          log?.debug?.('自动记忆不执行模型提出的 update/outdated，冲突需用户确认')
          continue
        }
        const validation = validateCandidate(item, transcript, cfg, sourceLines)
        if (!validation.ok) {
          log?.debug?.(`记忆候选未通过准入，已跳过：${validation.reason}`)
          continue
        }
        item = { ...item, evidence: validation.evidence, about_qq: validation.speakerId }
        const rawQQ = item.about_qq
        if (aboutText === (String(cfg.ownerName || '').trim() || '主人')) {
          // 缺号时 update 会沿用旧条目的归属，add 也可能去重到对方名下。在提交前核对主人身份。
          if (typeof rawQQ !== 'string' && !Number.isSafeInteger(rawQQ)) continue
          const claimed = String(rawQQ).trim()
          if (!/^\d{5,}$/.test(claimed) || claimed !== String(cfg.ownerQQ || '').trim() || claimed === String(cfg.botQQ || '').trim()) continue
        }
        const qq = String(rawQQ ?? '').replace(/\D/g, '')
        const about = qq.length >= 5 && qq !== String(cfg.botQQ) ? qq : chatId.startsWith('private:') ? chatId.slice(8) : ''
        const evidence = validation.evidence
        const importance = 0.5
        item = { ...item, about: aboutText, about_qq: validation.speakerId, status: validation.status, evidence, importance }
        const possibleDuplicate = [...known.values()].some((existing) => String(existing.about || '') === String(validation.speakerId) && similarity(existing.text, item.text) >= 0.6)
        if (possibleDuplicate) {
          log?.debug?.('自动记忆与已有事实相似，留待显式更新或人工确认')
          continue
        }
        const before = batch ? batch.length : 0
        const committed = await commit(item, { chatId, cfg, known, about, batch })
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
    if (!isQzone && isLowSignalConversation(nonBot)) {
      return { ok: true, skipped: true, message: '都是寒暄或短期流水，没什么可记', added: 0, insights: 0 }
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
          const facts = part.filter((line) => line.who !== 'bot' && line.uid).map(({ uid, who, text }) => ({ uid, who, text }))
          count = await extractFacts(chatId, part.map(formatLine).join('\n'), genSignal, facts)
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
      // 相处经验和风格属于主观推断，目前没有逐条原话证据校验；自动流水整理不得生成并注入。
      // 手动确认的 insights/styles 仍可用，事实提炼单独受 evidence 准入规则控制。
      return { ok: true, added, insights: 0 }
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
        .filter((item) => item.about && ((isProfileFact(item) && item.at >= startedAt) || (item.invalidAt || 0) >= startedAt))
        .map((item) => consolidation.profileKeyOf(item.about, String(item.scope || 'global'))))]
      const count = new Map()
      for (const item of live.items) {
        if (!item.about || !isProfileFact(item)) continue
        const key = consolidation.profileKeyOf(item.about, String(item.scope || 'global'))
        count.set(key, (count.get(key) || 0) + 1)
      }
      const missing = [...count]
        .filter(([key, n]) => {
          if (n < 3 || touched.some((item) => item === key)) return false
          const existing = (live.profiles || {})[key]
          return !existing || (existing.stale && existing.origin !== 'manual') || !profileSourcesTrusted(existing, live.items)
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
