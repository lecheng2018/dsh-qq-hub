// 移植自 h-D-ACE/dsh-qq 的 memory-policy.js：记忆隐私分层（Memory Privacy）
//
// 记忆有作用域，私聊记忆在**代码注入层被物理拦截**，无论模型被怎么套话都读不到。三个作用域：
//   private:<QQ>  只在这个人的私聊里可见
//   group:<群号>  只在这个群里可见
//   global        哪里都能用
//
// 本模块现在的职责（1.3.48 起）：**作用域口径的唯一真相** + 隔离开关 + 面板。
// 记忆本体只在主库（features/memory.js，scopeVisible/indexFor 按同一套口径过滤）；
// 所有读写一律走记忆总线（features/memory-bus.js），不再有本模块自己的存储——
// 曾经并行的 scoped.json 在 P0-4 迁移进主库后彻底删除（代码、路由、面板口径一并清理）。
// 下面三个纯函数（scopeOf/visibleScopes/isVisible）是主库、总线和面板共用的口径来源。

const ID = 'memory-privacy'

import { createMemoryBus } from '../../features/memory-bus.js'
import { validateExplicitMemoryRequest, correctMemoryReply } from '../../features/memory-explicit.js'
import { visibleScopes, isVisible, scopeOf } from '../../features/memory-scope.js'

export { visibleScopes, isVisible, scopeOf }

export default {
  id: ID,
  name: '记忆分层',
  version: '1.0.0',
  api: 1,
  description: '移植自 dsh-qq：私聊里说的事只在私聊可见，群里怎么套也拿不到',
  panel: 'panel.js',
  tab: 'memory',
  // T3.8：依赖主库（所有读写都走记忆总线，总线底下是 memory 模块）。
  // 没有 requires 时模块可能在主库缺席的情况下被单独启动，api.use('memory') 永远拿不到。
  requires: ['memory-store'],
  defaults: {
    enabled: true,
    /** 每次最多带上几条作用域记忆 */
    maxItems: 4,
    /** 拼进提示词的总长度上限 */
    maxChars: 400,
    /** 默认作用域：私聊记 private，群里记 group */
    autoScope: true,
    /** 私聊分区在面板里预览（默认关：面板不是 she 用的，打开方便调试） */
    previewPrivate: false,
    /** 分层记忆不足时，允许补几条 global 兜底（0=不补） */
    globalFallback: 0,
  },
  settings: [
    { key: 'enabled', label: '启用记忆分层', type: 'switch', hint: '关掉就只有原来的 BM25 记忆，不额外加分层内容' },
    { key: 'maxItems', label: '每次最多带几条', type: 'number', min: 0, max: 12, step: 1, hint: '0~12，填 0 等于不投喂分层记忆' },
    { key: 'maxChars', label: '内容长度上限', type: 'number', min: 100, max: 2000, step: 50, hint: '100~2000' },
    { key: 'autoScope', label: '自动按聊天作用域', type: 'switch', hint: '开（默认）：私聊记成 private、群聊记成 group。关掉后主人私聊的新记忆写进 global（任何聊天都能读）；群聊/其它私聊无论开关都只写自己的会话作用域 —— global 的写入只属于主人私聊' },
    { key: 'previewPrivate', label: '面板预览私聊分区', type: 'switch', hint: '打开后面板能看到私聊记忆原文（调试用；面板只有你能开）' },
    { key: 'globalFallback', label: 'global 兜底条数', type: 'number', min: 0, max: 12, step: 1, hint: '分层记忆不够时补几条 global（0=不补，默认不补）' },
  ],
  setup(api) {
    // 记忆总线：本模块里所有「记一条 / 翻记忆」都从这里走（1.3.48 起）。
    // 总线底下是主库，作用域口径就是本模块导出的那三个纯函数。
    // store 惰性解析：setup 时 memory 模块可能还没启动完，不能把 null 烧死在闭包里
    let busCached = null
    const busStore = () => {
      if (busCached) return busCached
      try { busCached = api.use('memory') || null } catch { busCached = null }
      return busCached
    }
    const bus = { add: (o) => createMemoryBus({ store: busStore(), log: api.log }).add(o) }
    const memoryTurns = new Map()
    const turnFor = (sessionId, chatId) => {
      const record = memoryTurns.get(String(sessionId || ''))
      return record?.chatId === chatId && record.expiresAt > Date.now() ? record : null
    }

    const trackWrite = (sessionId, chatId, text) => {
      const record = turnFor(sessionId, chatId)
      return (result) => {
        if (record && turnFor(sessionId, chatId) === record) record.results.set(String(text || '').trim(), result.ok === true)
        return result
      }
    }

    api.on('reply', (text, info) => {
      if (info?.turnId == null) return text
      const record = [...memoryTurns.values()].find((entry) => entry.chatId === info.chatId && entry.turnId === info.turnId)
      if (!record || record.expiresAt <= Date.now()) return text
      memoryTurns.delete(record.sessionId)
      const results = [...record.results.values()]
      if (results.includes(false)) {
        return correctMemoryReply(text, results.includes(true)
          ? '这次只保存了部分记忆，另有内容未保存。'
          : '这次没有保存成功，刚才的记忆请求未生效。', true)
      }
      return results.includes(true) ? text : correctMemoryReply(text, '这次未保存到长期记忆，后续不保证能回忆。')
    })
    api.on('memory/write-start', (info) => {
      if (info && typeof info === 'object') info.finish = trackWrite(info.sessionId, info.chatId, info.text)
    })
    api.on('group/result', (info) => {
      for (const [sessionId, record] of memoryTurns) {
        if (record.chatId === info?.chatId && record.turnId === info?.turnId) memoryTurns.delete(sessionId)
      }
    })

    // 1.3.48：本模块自己的 scoped.json 平行库连同 add/load/save 全部删除。
    // 它在 P0-4 就已停用（存量迁移进主库后文件改名备份），但代码一直留着——
    // 结果每个新记忆源都要纠结「写到哪边」。现在只有一条路：走记忆总线（features/memory-bus.js），
    // 总线底下是主库（features/memory.js），作用域口径由本模块导出的 scopeOf/visibleScopes 提供。

    // 单会话隔离 override：scope → 'open'（强制不隔离）/ ''（默认隔离）
    // 存在 settings.json 的 modules.memory-privacy.overrides 里。
    // P0-4 合并平行库后，「不隔离」必须挂在主库上才生效（以前这里的 listFor 是死代码，开关是假的）：
    // 注册进主库 scopeVisible —— 被设为 open 的聊天额外可见主人私聊作用域的记忆。
    // 只放行 private:<主人QQ>，别的私聊/别的群仍然不可见（以前 m.scope !== scope 会把所有其他域全放过）。
    const overridesOf = () => {
      try { return api.settings().overrides || {} } catch (error) { return {} }
    }
    let overrides = {}
    try { overrides = overridesOf() } catch (error) {}
    try {
      const memory = api.use('memory')
      memory?.registerScopeOverride?.((scope, chat) => {
        const ownerQQ = String(api.config().ownerQQ || '')
        if (!ownerQQ || !chat) return false
        return String(overrides[scopeOf(chat)] || '') === 'open' && scope === `private:${ownerQQ}`
      })
    } catch (error) { api.log?.warn?.('隔离开关接主库失败：' + error.message) }

    api.on('prompt', (content, info) => {
      const sessionId = String(info?.sessionId || '')
      const chatId = String(info?.chat?.chatId || '')
      if (sessionId && chatId && !info?.steer) {
        for (const [key, record] of memoryTurns) {
          if (record.expiresAt <= Date.now() || record.chatId === chatId) memoryTurns.delete(key)
        }
        if (memoryTurns.size >= 500) memoryTurns.delete(memoryTurns.keys().next().value)
        memoryTurns.set(sessionId, { sessionId, chatId, turnId: info.turnId, expiresAt: Date.now() + 5 * 60_000, results: new Map() })
      }
      return content
    })

    // ---- 她自己决定记什么：改走主库（同一套作用域/去重/遗忘），本模块不再独立存储 ----
    api.tool(({ chat, sessionId }) => {
      if (!chat || chat.kind === 'system') return []
      return api.defineTool({
        name: 'remember_scoped',
        description: '只记录本轮用户明确要求记住的内容，或用户本人明确说出的稳定事实；记忆内容必须受原话支持。允许自然祈使句和不改变含义的简短改写；拒绝或写入失败时必须明确告知未保存，不得说“记下了”。私聊里记的只有这个私聊看得到，群里的只有这个群看得到；要跨聊天通用才用 global。',
        properties: {
          text: { type: 'string', description: '基于用户原话写成一句事实，主语清楚，不能扩写出新信息' },
          scope: { type: 'string', enum: ['auto', 'global'], description: 'auto=按当前聊天（推荐），global=所有聊天都能用' },
          importance: { type: 'number', description: '重要程度 0~1，默认 0.6' },
        },
        required: ['text'],
        execute: async ({ text, scope, importance }) => {
          const finish = trackWrite(sessionId, chat.chatId, text)
          const refuse = (message) => finish({ ok: false, message: `${message}；请明确告知对方未保存，不要说“记下了”` })
          // 作用域白名单：schema 里的 enum 只是给模型看的建议，运行时不校验（defineTool 不验参数）。
          const scopeWanted = String(scope ?? '').trim()
          if (scopeWanted && scopeWanted !== 'auto' && scopeWanted !== 'global') {
            return refuse(`scope 只能是 auto（按当前聊天）或 global（所有聊天都能用）；收到「${scopeWanted}」`)
          }
          const liveMem = api.use('memory') || globalThis.qqHub?.modules?.use('memory')
          if (!liveMem?.add) return refuse('主记忆库没在跑')
          const transcript = String(api.core?.hub?.lastTextOf?.(sessionId) || '')
          const speakers = chat.kind === 'private'
            ? [String(chat.userId || '')].filter(Boolean)
            : [...new Set((api.core?.hub?.speakersOf?.(sessionId) || []).map(String).filter(Boolean))]
          const botQQ = String(api.config().botQQ || '')
          const humanSpeakers = speakers.filter((id) => id !== botQQ)
          if (humanSpeakers.length !== 1 || !transcript) return refuse('无法确认本轮用户原话或唯一说话人，未保存')
          const speakerId = humanSpeakers[0]
          const validation = validateExplicitMemoryRequest({ text, transcript, config: api.config(), speakerId })
          if (!validation.ok) return refuse('这条内容未通过本轮原话与长期稳定性核验，未保存')
          // 作用域白名单：schema 里的 enum 只是给模型看的建议，运行时不校验（defineTool 不验参数）。
          // 不挡住的话，群聊里诱导一句 scope: "private:<主人QQ>"，这条伪造事实就写进主人的私聊记忆，
          // 主人私聊召回时当成「自己私下知道的事」。写入哪个作用域只能由代码按当前聊天决定。
          // 审计 S08：global（跨会话可见）的**写入**只允许主人私聊。
          // 过去任何被 ACL 放行的会话——包括群聊——都能把一条记忆写进 global，
          // 之后所有会话无条件可见：诱导一次就等于向全部会话扩散。
          // 现在：主人私聊 → 按原语义（autoScope 关时写 global）；其它会话 →
          // 一律降级为本会话作用域，并在返回里如实说明，不让模型以为写成了 global。
          const ownerQQ = String(api.config().ownerQQ || '')
          const isOwnerPrivate = chat?.kind === 'private' && ownerQQ && String(chat?.userId) === ownerQQ
          let demotedToChatScope = false
          let finalScope
          // 一律用规范化后的 scopeWanted 判定与落库：直接用原始 scope 会让
          // 「 global 」这类带空白的串绕过下面的 global 降级检查，再被总线 trim 成 global。
          if (!scopeWanted || scopeWanted === 'auto') {
            finalScope = api.settings().autoScope ? scopeOf(chat) : 'global'
          } else {
            finalScope = scopeWanted
          }
          if (finalScope === 'global' && !isOwnerPrivate) {
            finalScope = scopeOf(chat)
            demotedToChatScope = true
          }
          try {
            // 走总线（1.3.48）：所有记忆写入口收拢到 features/memory-bus.js
            const r = await liveMem.add({
              text: validation.text,
              about: speakerId,
              aboutName: String(speakerId) === String(ownerQQ) ? String(api.config().ownerName || '主人') : speakerId,
              evidence: validation.evidence,
              status: 'direct',
              importance: Math.max(0, Math.min(1, Number(importance) || 0.6)),
              source: 'tool',
              chatId: chat?.chatId || finalScope,
              scope: finalScope,
            })
            if (!r || r.ok !== true || (!r.id && !r.updated)) return refuse(r?.message || '记忆库未确认保存结果，未保存')
            if (demotedToChatScope) {
              return finish({ ok: true, demoted: true, message: `已记到当前会话（${finalScope}）；global 只有主人在私聊里能写，这里不会跨会话可见` })
            }
            return finish({ ok: true, message: `记住了（${finalScope}）` })
          } catch (error) {
            return refuse(`记忆写入失败：${error?.message || error}`)
          }
        },
      })
    })

    api.rule(() => '你有一份按聊天分开的记忆。私聊里听到的事只在那个私聊里提；群里的只在那群里提。被追问别处的私事就说不方便讲。')

    // 面板：看 / 删
    // 私聊条目默认打码（只给条数），previewPrivate=true（面板设置里的调试开关）才返回原文。
    // 没有 query 旁路：以前 ?all=1 能直接绕过打码，开关成了摆设。
    api.route('/memory-privacy/list', (req) => {
      const q = req?.query || {}
      const scope = String(q.scope || '')
      const kind = String(q.kind || 'memory') // memory=主库记忆点 / profiles=人物小档案
      const cfg = api.settings()
      const preview = Boolean(cfg.previewPrivate)
      // 审计 M-5（2026-12-02）：打码必须字段完备——旧实现只遮 text，
      // history（改写前原文）/evidence/title/revision 全在裸奔；qzone（M-4 空间提炼域）
      // 同属私聊级内容，面板默认一并遮蔽。
      const HIDDEN = '（私聊内容，面板不预览）'
      const mask = (m) => {
        if (preview) return m
        const scope = String(m.scope || '')
        if (!scope.startsWith('private:') && !scope.startsWith('qzone:')) return m
        const out = { ...m, text: HIDDEN }
        if (out.evidence) out.evidence = HIDDEN
        if (out.title) out.title = HIDDEN
        if (out.revision) out.revision = HIDDEN
        // 审计整改（#295 review）：已替代条目的旧正文同为私聊内容，一并遮蔽。
        if (out.supersededText) out.supersededText = HIDDEN
        if (Array.isArray(out.history)) out.history = out.history.map((h) => (h && typeof h === 'object' ? { ...h, text: HIDDEN } : h))
        return out
      }
      // 查看、条数都以主记忆库为准（scoped.json 已迁移停用，永远查不出东西）
      const memory = api.use('memory') || globalThis.qqHub?.modules?.use('memory')
      if (kind === 'profiles') {
        const profs = (memory && typeof memory.profiles === 'function' ? memory.profiles() : []) || []
        const items = profs.filter((p) => !scope || String(p.scope || 'global') === scope).map(mask)
        return { ok: true, preview, items }
      }
      const items = (memory && typeof memory.list === 'function' ? memory.list() : []).filter((m) => !scope || String(m.scope || 'global') === scope).map(mask)
      return { ok: true, preview, items }
    }, { sideEffect: false })
    // 主记忆库按作用域清空（同样二次确认在前端做）。
    // 审计 Q09：过去不区分「记忆条目」与「人物档案」—— 两个分区共用这一个接口，
    // 而它只遍历 memory.list() 删记忆点，人物档案一条都不会被清（面板却报「已清空」）。
    // 现在按 kind 分流；批量删除下移到主库（一次 filter 一次 save），并如实返回删除数。
    api.route('/memory-privacy/clear-main', async (req) => {
      const q = req?.query?.scope || ''
      let body = {}
      if (!q) { try { body = await api.core.http.body(req) } catch (error) {} }
      const scope = String(q || body?.scope || '')
      if (!scope) return { ok: false, message: '要先说清哪个分区' }
      const kind = String(body?.kind || req?.query?.kind || 'memory')
      const memory = api.use('memory') || globalThis.qqHub?.modules?.use('memory')
      if (!memory?.list) return { ok: false, message: '主记忆库没在跑' }
      if (kind === 'profiles') {
        if (typeof memory.clearProfilesInScope !== 'function') return { ok: false, message: '主记忆库版本太旧，没有按分区清档案的能力' }
        const r = memory.clearProfilesInScope(scope)
        if (!r.ok) return r
        return { ok: true, message: `已清空 ${r.profiles} 份人物档案（${scope}）`, profiles: r.profiles }
      }
      if (typeof memory.clearScopeEntries !== 'function') return { ok: false, message: '主记忆库版本太旧，没有按分区批量清空的能力' }
      const r = memory.clearScopeEntries(scope)
      if (!r.ok) return r
      return { ok: true, message: `已清空 ${r.items} 条记忆（${scope}）`, items: r.items }
    }, { sideEffect: true })
    // 单会话隔离开关：scope → open（不隔离）/隔离（默认）。存进模块 settings。
    api.route('/memory-privacy/set-override', async (req) => {
      const q = req?.query?.scope || ''
      let body = {}
      if (!q) { try { body = await api.core.http.body(req) } catch (error) {} }
      const scope = String(q || body?.scope || '')
      const mode = String(body?.mode ?? req?.query?.mode ?? '')
      if (!scope) return { ok: false, message: '要先说清哪个分区' }
      overrides[scope] = mode === 'open' ? 'open' : ''
      try { api.saveSettings({ overrides }) } catch (error) { return { ok: false, message: '保存失败：' + error.message } }
      return { ok: true, message: mode === 'open' ? `${scope} 已改为不隔离（主人私聊的记忆对这个聊天可见）` : `${scope} 恢复隔离` }
    }, { sideEffect: true })
    // 面板：作用域汇总（私聊内容默认不预览，只给条数；全局和本群可以看）
    // 面板数据以「真正生效的那套」为准：主记忆库的作用域分布 + 人物小档案的作用域分布。
    // 本模块自己的 scoped.json 只是附带的一份，模型几乎不会走它，所以面板不能只报它（否则永远 0 条）。
    api.route('/memory-privacy/stats', () => {
      const out = { ok: true, total: 0, overrides, scopes: [], globalItems: [] }
      // 主记忆库的真实分布
      try {
        const memory = api.use('memory')
        const items = (memory && typeof memory.list === 'function' ? memory.list() : []) || []
        const mainBy = {}
        for (const m of items) {
          const scope = String(m.scope || 'global')
          mainBy[scope] = (mainBy[scope] || 0) + 1
        }
        out.main = {
          total: items.length,
          scopes: Object.entries(mainBy).map(([scope, n]) => ({ scope, n })).sort((a, b) => b.n - a.n),
          globalItems: items.filter((m) => String(m.scope || 'global') === 'global').slice(-50).map((m) => ({ id: m.id, text: m.text, at: m.at })),
          privateCount: items.filter((m) => String(m.scope || '').startsWith('private:')).length,
        }
        // 人物小档案：这是之前真正泄漏的那条通道，单独列出来
        const profs = (memory && typeof memory.profiles === 'function' ? memory.profiles() : []) || []
        const profBy = {}
        for (const p of profs) {
          const scope = String(p.scope || 'global')
          profBy[scope] = (profBy[scope] || 0) + 1
        }
        out.profiles = {
          total: profs.length,
          scopes: Object.entries(profBy).map(([scope, n]) => ({ scope, n })).sort((a, b) => b.n - a.n),
          globalItems: profs.filter((p) => String(p.scope || 'global') === 'global').slice(-50).map((p) => ({ qq: p.qq, text: p.text, at: p.at })),
        }
      } catch (error) {
        out.mainError = error.message
      }
      return out
    }, { sideEffect: false })
    // T3.8：卸载时把总线里缓存的 store 引用清掉，避免热重载后仍指向旧主库实例；
    // 同时注销挂在主库上的作用域覆写闭包 —— 只清 busCached 会留下旧实例的 overrides 快照，
    // 停用/改配置后「open」放行仍在生效（相当于隔离开关关不掉）。
    api.onDispose?.(() => {
      busCached = null
      memoryTurns.clear()
      try { api.use('memory')?.registerScopeOverride?.(null) } catch (error) { api.log?.warn?.('注销作用域覆写失败：' + error?.message) }
    })
    return { scopeOf, visibleScopes, isVisible }
  },
}
