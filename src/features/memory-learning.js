import { randomUUID } from 'node:crypto'
import { askModel } from '../core/llm.js'
import { readChatLogSource } from '../chat/chat-log.js'
import { consolidate as dreamConsolidateFacts } from './memory-dream.js'
import { createMemoryExtractor } from './memory-extractor.js'
import { similarity, whenText } from './memory-core.js'
import { findSelfEchoFacts } from '../modules/web-lookup/fact-guard.js'
import { createMemoryReflection } from './memory-reflection.js'
import { createMemoryStyle } from './memory-style.js'
import { characterName, resolveCharacterIdentity } from '../persona/identity-context.js'

export const CONSOLIDATION_MAX_ATTEMPTS = 3
export const CONSOLIDATION_RETRY_DELAYS_MS = Object.freeze([5 * 60_000, 15 * 60_000, 30 * 60_000])
export const CONSOLIDATION_COOLDOWN_RESET_MS = 4 * 60 * 60_000

const localDayOf = (ms) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function retryCycleExpired(retry, now = Date.now()) {
  const failedAt = Number(retry?.failedAt || 0)
  if (!failedAt) return false
  return localDayOf(failedAt) !== localDayOf(now) || (now - failedAt >= CONSOLIDATION_COOLDOWN_RESET_MS)
}

export function nextConsolidationRetry(previous, now, lastError) {
  const baseAttempts = retryCycleExpired(previous, now) ? 0 : Math.max(0, Math.floor(Number(previous?.attempts) || 0))
  const attempts = baseAttempts + 1
  const capped = attempts >= CONSOLIDATION_MAX_ATTEMPTS
  const delay = CONSOLIDATION_RETRY_DELAYS_MS[Math.min(attempts - 1, CONSOLIDATION_RETRY_DELAYS_MS.length - 1)]
  return {
    attempts,
    nextRetryAt: capped ? 0 : now + delay,
    failedAt: now,
    lastError: String(lastError || '整理失败').slice(0, 300),
  }
}

export function consolidationRetryBlocked(retry, now = Date.now()) {
  if (retryCycleExpired(retry, now)) return false
  const attempts = Math.max(0, Math.floor(Number(retry?.attempts) || 0))
  return attempts >= CONSOLIDATION_MAX_ATTEMPTS || Number(retry?.nextRetryAt || 0) > now
}

export function createMemoryLearning({
  dsh, getConfig, hub, chatLog = hub, log, personaText,
  isActive, createGenerationSignal, generationOf,
  load, save, mutate, health, relatedTo,
  add, addMany, revise, supersede, invalidate, invalidateMany, mergeEnrich, scopeFromChatId, listFor,
  profileOf, setDerivedProfile, profileKeyOf,
  insightsOf, setDerivedInsights, styleOf, setDerivedStyle, personKey,
  reflectImpl, styleImpl,
}) {
  const sourceLog = chatLog?.listDays ? chatLog : { listDays: () => hub?.chatLogDays?.() || [], readDay: (day) => hub?.chatLogOf?.(day) || [] }
  const chatLogDays = () => sourceLog.listDays()
  const chatLogSnapshot = (day) => readChatLogSource(sourceLog, day)
  let batchRecoveryError = ''
  let inMemoryRetry = null

  /**
   * T3.8：状态写入统一走 mutate()（CAS 自愈）——读到的版本已被别人改过就重试，
   * 而不是用 load()+save() 把对方的改动覆盖掉。未注入 mutate（老调用方）时退回旧路径。
   */
  const persist = (apply) => {
    if (typeof mutate === 'function') return mutate((s) => { apply(s); return true })
    const s = load()
    apply(s)
    save(s)
    return true
  }

  /** 导入旧档案第一步：让模型从一大段文字里挑出值得记的，返回候选（不直接存）。 */
  async function importCandidates(text) {
    const task = generationOf(null)
    const genSignal = task.signal
    try {
      const src = String(text || '').trim()
      if (!src) return []
      const chunks = []
      for (let i = 0; i < src.length && chunks.length < 6; i += 5000) chunks.push(src.slice(i, i + 5000))
      const out = []
      for (const part of chunks) {
        const r = await askModel(dsh, {
          cfg: getConfig(),
          system: `你帮一个叫「${characterName('', getConfig())}」的聊天角色从旧档案（设定、聊天笔记、以前的记忆文件）里挑出值得长期记住的事：别人的名字/称呼、喜好、身份、约定、重要经历、和她的关系。不要记她自己的人设和外貌（那些在人格里），不要记无关的说明文字。每条一句话、主语写清楚。只输出 JSON 数组，例如 [{"text":"小明喜欢吃辣","about":"小明","importance":0.6}]。`, 
          text: part,
          maxTokens: 2500,
          temperature: 0.2,
          signal: genSignal.signal,
        })
        const m = String(r).match(/\[[\s\S]*\]/)
        try { for (const x of m ? JSON.parse(m[0]) : []) if (x && x.text) out.push({ text: String(x.text).slice(0, 200), aboutName: String(x.about || ''), importance: Math.max(0, Math.min(1, Number(x.importance) || 0.5)) }) } catch (error) {}
      }
      const have = load().items
      const uniq = []
      for (const c of out) if (!have.some((m) => similarity(m.text, c.text) >= 0.6) && !uniq.some((u) => similarity(u.text, c.text) >= 0.6)) uniq.push(c)
      return uniq.slice(0, 80)
    } catch (error) {
      if (!genSignal.isValid()) return []
      throw error
    } finally {
      task.cleanup()
    }
  }


  /** 按这个人的记忆重写小档案（记忆少于 3 条的不写）。scope 限定只用哪个作用域的记忆来写。 */
  async function buildProfile(qq, scope = '', genSignal = null) {
    const task = generationOf(genSignal)
    genSignal = task.signal
    try {
      if (!isActive()) return false
      if (genSignal && !genSignal.isValid()) return false
    const cfg = getConfig()
    // 只用「这个作用域自己的」记忆写档案。
    // 以前还会把 global 记忆也喂进来（`|| scope === 'global'`），后果是：
    // 在陌生群里给主人写档案时，会把主人私聊里的私事混进去，提炼成一条 global 档案，
    // 于是「私事 → global → 哪里都能读」—— 等于绕过了所有隔离。
    // global 档案该由 global 自己那条线维护，不该由别的聊天代写。
    // scope 为空必须拒绝（fail-closed）：兜不住空 scope 就退化成全库，跨域污染重演。
    if (!String(scope || '').trim()) throw new Error('没说清用哪个作用域的记忆（private:/group:/global），拒绝重写')
    const sourceState = load()
    const sourceRev = sourceState.rev || 0
    const mine = sourceState.items
      .filter((m) => !m.invalidAt && String(m.about) === String(qq))
      .filter((m) => String(m.scope || '') === String(scope))
      // 传闻不进人物档案（上游 607090a 语义，fail-closed 加固）：听来的话不塑造对一个人的印象，
      // 但仍留在普通记忆召回里（memoryLine 带「听X说」标注，模型自己知道分寸）。
      .filter((m) => m.status !== 'hearsay')
      .sort((a, b) => a.at - b.at)
    if (mine.length < 3) return false
    const name = mine.filter((m) => m.aboutName).at(-1)?.aboutName || ''
    const old = profileOf(qq, scope)?.text || ''
    const identity = resolveCharacterIdentity(scope, cfg)
    const charName = identity.name
    let out = ''
    try {
      out = await askModel(dsh, {
        cfg,
        system: `你是「${charName}」。根据你记得的关于一个人的事，写一张给自己看的人物小档案：TA 是谁、怎么称呼、和你什么关系、性格和喜好、最近在忙什么。只写记忆里明确有的，不要推测性格、不要编，也不要写「应该」「可能」这种猜的话；旧档案和新记忆矛盾时以新记忆为准。用第三人称，一段话，100 字以内，不要标题和列表。`,
        text: `【后台离线任务：生成人物小档案（非编程任务，切勿作为编码助手回复）】\n你是「${charName}」，请根据下方事实用第三人称写一段 100 字以内的人物小档案（TA 是谁、怎么称呼、关系、明确提到的喜好与近况；不猜测不编造，新记忆与旧档案矛盾时以新记忆为准；不要标题、不要列表，直接输出档案正文）。\n\n` +
          `${String(qq) === String(cfg.ownerQQ) ? `这是你的${cfg.ownerName || '主人'}。\n` : ''}旧档案：${old || '（还没有）'}\n\n记得的事（越往下越新）：\n${mine.slice(-40).map((m) => `- [${whenText(m.at)}] ${m.text}`).join('\n')}\n\n【任务要求】直接输出 100 字以内的第三人称档案正文，不要任何解释或反问。`,
        maxTokens: 1500,
        temperature: 0.3,
        signal: genSignal?.signal,
      })
    } catch (err) {
      if (genSignal && !genSignal.isValid()) return false
      throw err
    }
    if (!isActive() || (genSignal && !genSignal.isValid())) return false
    const text = String(out || '').trim().replace(/^[「"]|[」"]$/g, '')
    if (!text) throw new Error('模型没写出东西，等会儿再试')
    if (/编程助手|请告诉我你要|需要我帮你做什么|没有收到具体的/.test(text)) {
      throw new Error('模型未按要求生成人物小档案')
    }
      return setDerivedProfile(qq, text, name, scope, mine, sourceRev, identity.id || '')
    } finally {
      task.cleanup()
    }
  }



  const defaultStyle = createMemoryStyle({
    dsh, getConfig, personaText, log,
    styles: () => load().styles || {}, styleOf, setDerivedStyle,
    createGenerationSignal, generationOf, isActive,
  })
  const defaultReflection = createMemoryReflection({
    dsh, getConfig, personaText, log,
    insightsOf, setDerivedInsights, styleOf,
    setStyle: (key, list, { sourceFingerprint }) => defaultStyle.noteStyle(key, list, sourceFingerprint),
    createGenerationSignal, generationOf, isActive,
  })
  function reflect(chat, transcript, genSignal = null) {
    return reflectImpl ? reflectImpl(chat, transcript, genSignal) : defaultReflection.reflect(chat, transcript, genSignal)
  }

  function commitExtracted(x, { chatId, cfg, known, about, batch = null, selfText = '', otherText = '' }) {
    const op = String(x.op || 'add')
    const target = known.get(String(x.id || '').replace(/^#/, ''))
    // 写入侧自我复述闸（2026-12-03 记忆投毒复盘）：候选条目里的型号/日期若在这段流水里
    // **只有她自己的「我：」行**提过、没有任何别人/外部输入佐证，拒落——那可能是她编的，
    // 落库后会被注入回她的上下文、复读、再被「确认」，形成自证据循环（真机：6.1 Sol 那条）。
    // 与 findUnsourcedFacts 共用提取口径；缺 self/other 文本时不生效（宁可漏拦不误删）。
    const echoes = findSelfEchoFacts(String(x.text || ''), selfText, otherText)
    if (echoes.length) {
      log?.debug?.(`自我复述，不记为聊天事实：${echoes.join('、')}｜${String(x.text || '').slice(0, 80)}`)
      return false
    }
    if (op === 'update' && target && target.source !== 'panel') {
      // 审计 M-1（2026-12-02）：跨作用域禁改——群聊提炼拿得到主人的私聊相关条目，
      // 不拦的话「群友起哄」能直接改写主人私聊记忆（outdated 分支由 supersede
      // 内部同作用域校验兜底，update 没有那道闸，在这补）。
      if (String(target.scope || '') !== String(scopeFromChatId(chatId) || '')) return false
      return revise(target.id, x.text, x.importance)
    }
    if (op === 'outdated' && target) {
      // 审计整改（#293 review）：outdated 与 update 同口径的显式同作用域校验——
      // 不能把兜底交给 supersede 内部的 scope 回退（scopeFromChatId 推不出时传空串，
      // supersede 会拿 target.scope 当新事实作用域，等于放行跨域改写）。
      const expectedScope = String(scopeFromChatId(chatId) || '')
      if (!expectedScope || String(target.scope || '') !== expectedScope) return false
      return supersede({
        oldId: target.id,
        text: x.text,
        aboutName: x.about || target.aboutName || '',
        about: about || target.about || '',
        importance: x.importance ?? target.importance ?? 0.5,
        source: 'auto',
        status: target.status || 'guess',
        chatId,
        scope: scopeFromChatId(chatId),
        evidence: x.evidence,
        entity: x.entity,
        topic: x.topic,
      }).ok
    }
    const tags = Array.isArray(x.tags) ? x.tags.map((tag) => String(tag).slice(0, 8)).slice(0, 2) : []
    const entry = {
      text: x.text,
      aboutName: x.about || '',
      about,
      tags,
      importance: x.importance ?? 0.5,
      source: 'auto',
      status: 'guess',
      chatId,
      scope: scopeFromChatId(chatId),
      evidence: x.evidence,
      entity: x.entity,
      topic: x.topic,
    }
    // 批量模式（整理路径）：纯新增只入队、不立刻落盘，由调用方最后一次性 addMany。
    // update / outdated 仍然即时执行 —— 它们要读旧条目、语义上是「改这一条」，不能攒。
    if (batch) { batch.push(entry); return true }
    const result = add(entry)
    return result.ok && (result.id || result.updated)
  }

  const batchState = {
    get: (id) => load().extractionBatches?.[id],
    start: (batch, scope) => {
      // T3.8：统一走 persist（mutate CAS 自愈），别再用 load()+save() 覆盖别人的并发写入。
      // start() 发生在提交任何事实之前：落盘失败不代表事实状态不一致，不得设置 batchRecoveryError 永久熔断
      persist((state) => {
        state.extractionBatches = { ...(state.extractionBatches || {}) }
        state.extractionBatches[batch.id] = { fingerprint: batch.fingerprint, scope, status: 'running', added: 0, at: Date.now() }
      })
    },
    fail: (batch, scope, error) => {
      try {
        persist((state) => {
          state.extractionBatches = { ...(state.extractionBatches || {}) }
          state.extractionBatches[batch.id] = {
            fingerprint: batch.fingerprint,
            scope,
            status: error.factsCommitted ? 'pending' : 'failed',
            added: Number(error.factsCommitted) || 0,
            error: error.message,
            at: Date.now(),
          }
        })
      } catch (saveError) {
        batchRecoveryError = `提炼批次 ${batch.id} 无法记录失败状态，自动整理已暂停：${saveError.message}`
        throw saveError
      }
    },
    done: (batch, scope, added) => {
      try {
        persist((state) => {
          state.extractionBatches = { ...(state.extractionBatches || {}) }
          state.extractionBatches[batch.id] = { fingerprint: batch.fingerprint, scope, status: 'done', added, at: Date.now() }
        })
      } catch (error) {
        batchRecoveryError = `提炼批次 ${batch.id} 已提交事实但进度未确认，自动整理已暂停：${error.message}`
        throw error
      }
    },
  }
  const extractor = createMemoryExtractor({
    dsh, getConfig, relatedTo, commit: commitExtracted, isActive, addMany,
    reflect, batchState, scopeOf: scopeFromChatId, recoveryError: () => batchRecoveryError, log,
    consolidation: {
      health, load, save, chatLogDays, chatLogSnapshot,
      learnSelfStyle, buildProfile, profileKeyOf, createGenerationSignal,
    },
  })
  function extractFacts(chatId, transcript, genSignal = null) {
    return extractor.extractFacts(chatId, transcript, genSignal)
  }
  function extractLines(chatId, lines, genSignal = null) {
    return extractor.extractLines(chatId, lines, genSignal)
  }

  const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  function consolidate(o = {}) {
    return extractor.consolidate(o).then((r) => {
      if (r?.ok) inMemoryRetry = null
      return r
    })
  }

  function learnSelfStyle(genSignal = null) {
    return styleImpl ? styleImpl(genSignal) : defaultStyle.learnSelfStyle(genSignal)
  }

  /**
   * 闲时梦境巩固（US-016 / 计划书 §八.1）：把已存事实去重、证伪、归纳成经验条目。
   *
   * 红线：**物理 Markdown 事实源只增不改**。被合并/证伪的条目只产出 supersede 墓碑，
   * 由内存档案落盘为 invalidAt + supersededBy + supersededFrom，绝不删除行。
   * 归纳出的经验条目写进「派生洞察」，与事实源分离（可回滚、可重建）。
   *
   * 非致命：梦境出问题只记日志，不影响每日提炼本身的成功率。
   */
  async function dreamConsolidate({ scopes = [], options = {} } = {}) {
    try {
      if (!isActive()) return { ok: false, message: '记忆模块未启用' }
      // listFor 空 scopes 会 fail-closed 返回 []（直接空转）。调用方常常拿不到
      // "当前有哪些作用域"，所以这里从实际存储里推导：显式传了 scopes 就只处理那些，
      // 没传就覆盖全部非空作用域。
      let want = Array.isArray(scopes) ? scopes.map((x) => String(x ?? '').trim()).filter(Boolean) : []
      if (!want.length) {
        try {
          const all = load()?.items || []
          want = [...new Set(all.filter((m) => !m.invalidAt).map((m) => String(m.scope || '').trim()).filter(Boolean))]
        } catch { want = [] }
      }
      const rows = typeof listFor === 'function' && want.length ? listFor(want, { limit: 2000 }) : []
      const facts = (Array.isArray(rows) ? rows : [])
        .filter((f) => f && f.id && f.text && !f.invalidAt)
        .map((f) => ({
          id: String(f.id),
          text: String(f.text),
          scope: String(f.scope || ''),
          topic: String(f.topic || ''),
          entity: String(f.entity || ''),
          about: String(f.about || ''),
          // 审计整改（#295 review）：evidence 必须随 facts 进梦境——丢了它，
          // 合并代表条的 evidence 拼接就是空串，mergeEnrich 无从落盘。
          evidence: String(f.evidence || ''),
          aboutName: String(f.aboutName || ''),
          at: Number(f.at) || 0,
          importance: Number(f.importance) || 0.5,
          tags: Array.isArray(f.tags) ? f.tags : [],
          pinned: Boolean(f.pinned),
          // T3.8：轨道与归属透传给梦境整理，否则两个轨道的同主题事实会被合到一起
          kind: String(f.kind || 'fact'),
          personaId: String(f.personaId || ''),
          selfView: f.selfView === true,
          perspective: String(f.perspective || ''),
        }))
      if (!facts.length) return { ok: true, skipped: 'no-facts' }

      const out = dreamConsolidateFacts(facts, options)
      if (!out.ok) return out

      // 墓碑落盘：已在库中的条目被合并/证伪时只立墓碑（优先 invalidateMany 一次批量落盘），绝不凭空插入第三条副本造成膨胀
      let applied = 0
      const tombs = Array.isArray(out.supersede) ? out.supersede : []
      if (tombs.length && typeof invalidateMany === 'function') {
        try {
          applied = invalidateMany(tombs.map((tomb) => ({ oldId: String(tomb.oldId), newId: String(tomb.newId) })))
        } catch (error) {
          log?.warn?.('梦境墓碑批量落盘失败（不删事实）：', error?.message || error)
        }
      } else {
        for (const tomb of tombs) {
          try {
            if (typeof invalidate === 'function') {
              if (invalidate(String(tomb.oldId), String(tomb.newId))) applied += 1
            } else if (typeof supersede === 'function') {
              const merged = (out.facts || []).find((f) => String(f.id) === String(tomb.newId))
              if (merged) {
                supersede({
                  oldId: String(tomb.oldId),
                  text: String(merged.text || ''),
                  about: String(merged.entity || ''),
                  tags: Array.isArray(merged.tags) ? merged.tags : [],
                  importance: Number(merged.importance) || 0.5,
                  entity: String(merged.entity || ''),
                  topic: String(merged.topic || ''),
                  source: 'dream',
                  // T3.8：合并出的新条目继承被并条目的轨道与人设，别把 self 视角写回普通事实轨道
                  kind: String(merged.kind || 'fact'),
                  personaId: String(merged.personaId || ''),
                  selfView: merged.selfView === true,
                  perspective: String(merged.perspective || ''),
                })
                applied += 1
              }
            }
          } catch (error) {
            log?.warn?.('梦境墓碑落盘失败（跳过该条，不删事实）：', error?.message || error)
          }
        }
      }

      // 审计 M-6（2026-12-02）：合并后的代表条增补（evidence 合并串、tags 并集、
      // importance 取最大、mergedFrom/mergedCount 统计）落盘——此前只立被并方墓碑，
      // 增补只活在返回值里，档案下次读回来还是旧样子。
      let enriched = 0
      if (typeof mergeEnrich === 'function') {
        for (const mg of Array.isArray(out.merges) ? out.merges : []) {
          const repFact = (out.facts || []).find((f) => String(f.id) === String(mg.representative))
          if (!repFact) continue
          try {
            if (mergeEnrich(String(mg.representative), {
              evidence: String(repFact.evidence || ''),
              tags: Array.isArray(repFact.tags) ? repFact.tags : [],
              importance: repFact.importance,
              mergedFrom: Array.isArray(repFact.mergedFrom) && repFact.mergedFrom.length ? repFact.mergedFrom : mg.merged,
              mergedCount: repFact.mergedCount,
            })) enriched += 1
          } catch (error) { log?.warn?.('梦境合并增补落盘失败：', error?.message || error) }
        }
      }

      // 归纳出的经验条目写进派生洞察，使经验真正落地生效
      if (Array.isArray(out.experiences) && out.experiences.length && typeof setDerivedInsights === 'function') {
        const byPerson = new Map()
        for (const exp of out.experiences) {
          const sc = String(exp.scope || 'global')
          if (sc.startsWith('group:')) continue
          const key = sc.startsWith('private:') ? `qq:${sc.slice(8)}` : sc
          if (!byPerson.has(key)) byPerson.set(key, [])
          byPerson.get(key).push({
            id: `exp_${randomUUID().slice(0, 6)}`,
            text: String(exp.summary || exp.text || '').trim(),
            at: Date.now(),
          })
        }
        for (const [key, list] of byPerson) {
          try {
            // 追加合并而非整桶覆盖（缺陷：梦境覆盖反思经验）：保留既有相处经验、按正文/标签去重；
            // name 传空不覆盖人名（旧版把 insightNames[key] 改成「梦境归纳」污染面板人名）。
            setDerivedInsights(key, list, '', { sourceFingerprint: 'dream-consolidate', merge: true })
          } catch (err) {
            log?.warn?.('梦境经验保存失败（跳过）：', err?.message || err)
          }
        }
      }
      log?.info?.(`梦境巩固：输入 ${facts.length} 条，合并 ${out.merges?.length || 0}（代表条增补落盘 ${enriched}），证伪 ${out.conflicts?.length || 0}，经验 ${out.experiences?.length || 0}，墓碑落地 ${applied}`)
      return { ...out, applied, enriched }
    } catch (error) {
      log?.warn?.('梦境巩固失败（不影响每日提炼）：', error?.message || error)
      return { ok: false, message: String(error?.message || error) }
    }
  }

  /** 每分钟调一次：一天几个整理时间点（默认 04:00 / 16:00），到点且这个点今天还没跑过就整理。 */
  async function tick() {
    if (!isActive() || !health().ok) return
    const cfg = getConfig().memory
    if (!cfg.enabled || !cfg.dailyConsolidate) return
    const s = load()
    const today = dayKey()
    const now = new Date()
    const mins = now.getHours() * 60 + now.getMinutes()
    const runs = s.runs || {}
    const due = (cfg.consolidateTimes || []).filter((t) => {
      const [hh, mm] = String(t).split(':').map(Number)
      return mins >= hh * 60 + mm && runs[t] !== today
    })
    if (!due.length) return
    const nowMs = now.getTime()
    if (consolidationRetryBlocked(s.lastConsolidate?.retry, nowMs) || consolidationRetryBlocked(inMemoryRetry, nowMs)) return
    // 连今天到目前为止的聊天一起提炼；记着整理到第几行，下一次只处理新的
    const r = await consolidate({ includeToday: true })
    if (!isActive()) return
    if (r.ok) {
      inMemoryRetry = null
      try {
        // T3.8：CAS 自愈式落盘 —— 整理进度与其它写入并发时不要互相覆盖
        persist((s2) => {
          s2.runs = { ...(s2.runs || {}) }
          for (const t of due) s2.runs[t] = today
        })
      } catch (error) {
        inMemoryRetry = nextConsolidationRetry(inMemoryRetry || s.lastConsolidate?.retry, Date.now(), error?.message || '保存每日整理进度失败')
        log?.warn?.('保存每日整理完成状态失败（已启用内存退避）：', error?.message || error)
        return
      }
      // 提炼成功后接一次闲时梦境巩固（US-016）。失败不影响上面的成功记录：
      // 梦境只是把已存事实去重/证伪/归纳，是可重建的派生层。
      //
      // 依赖契约：**故意不传 scopes**。consolidate() 的返回值只有
      // { ok, added, insights, days, forgot, blurred, profiles, failed, message } ——
      // 它既不回传 scopes，也没有 committed 字段，所以这里永远拿不到「刚刚新增了哪些作用域」。
      // 而 dreamConsolidate() 在自己内部就有推导：不传 scopes 时它从实际存储
      // （load().items 里所有非空 scope）取全量作用域。让调用方再猜一次只会多一个断点
      // —— 本缺陷的根因就是这里按不存在的 r.scopes / r.committed 推导，结果恒为 []，
      // 于是 `if (scopes.length)` 永远为假，梦境一次都没跑过。
      try {
        const dream = await dreamConsolidate()
        // 没有可巩固的事实是正常情况（例如本次整理只更新了旧条目），不打日志。
        if (dream?.ok && !dream.skipped) {
          log?.info?.(`梦境巩固完成：合并 ${dream.merges?.length || 0}、证伪 ${dream.conflicts?.length || 0}、经验 ${dream.experiences?.length || 0}`)
        }
      } catch (error) {
        log?.warn?.('梦境巩固异常（已忽略）：', error?.message || error)
      }
    } else if (r.message !== '正在整理中') {
      const failNow = Date.now()
      let s2 = null
      try { s2 = load() } catch {}
      const diskRetry = s2?.lastConsolidate?.retry
      const pickActive = (a, b) => {
        const va = a && !retryCycleExpired(a, failNow) ? a : null
        const vb = b && !retryCycleExpired(b, failNow) ? b : null
        if (!va) return vb
        if (!vb) return va
        return (Number(vb.attempts) || 0) > (Number(va.attempts) || 0) ? vb : va
      }
      const retry = nextConsolidationRetry(pickActive(diskRetry, inMemoryRetry), failNow, r.message)
      // 先写内存退避：即使下方 save(s2) 失败，退避窗口与上限依然生效，切断每 60 秒无限重跑风暴
      inMemoryRetry = retry
      try {
        if (s2) {
          persist((disk) => {
            disk.lastConsolidate = { ...(disk.lastConsolidate || {}), retry }
          })
        }
      } catch (saveError) {
        log?.warn?.('保存每日整理退避状态失败（已启用内存退避）：', saveError?.message || saveError)
      }
      if (retry.attempts >= CONSOLIDATION_MAX_ATTEMPTS) {
        log?.warn?.(`每日整理连续失败 ${retry.attempts} 次，自动重试已暂停；请修复后手动整理一次以解除`)
      }
    }
  }


  function extractionBatches() {
    return structuredClone(load().extractionBatches || {})
  }

  function resolveExtractionBatch(id, action) {
    const state = load()
    const batch = state.extractionBatches?.[String(id || '')]
    if (!batch) return { ok: false, message: '找不到这个提炼批次' }
    if (!['running', 'pending'].includes(batch.status)) return { ok: false, message: `批次当前是 ${batch.status}，不需要恢复` }
    if (!['done', 'retry'].includes(action)) return { ok: false, message: '恢复动作只支持 done 或 retry' }
    if (action === 'done' && batch.status !== 'pending') return { ok: false, message: 'running 的事实提交情况未知，只能标记重试' }
    const recoveredAt = Date.now()
    const next = {
      ...batch,
      status: action === 'done' ? 'done' : 'failed',
      recoveredAt,
      recovery: action === 'done' ? 'manual-confirmed' : 'manual-retry',
    }
    if (action === 'retry') next.error = `人工标记重试：${batch.error || '事实提交状态未确认'}`
    persist((disk) => {
      disk.extractionBatches = { ...(disk.extractionBatches || {}), [String(id)]: next }
    })
    return { ok: true, batch: structuredClone(next) }
  }

  return {
    api: {
      importCandidates,
      buildProfile, reflect, learnSelfStyle, consolidate, tick,
      extractionBatches, resolveExtractionBatch,
      dreamConsolidate,
      // 审计 M-1：契约测试入口（archive 不向外转发，运行面不变）。
      commitExtracted,
    },
    reload: () => { batchRecoveryError = ''; inMemoryRetry = null },
  }
}
