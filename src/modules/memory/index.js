// 内置模块：记忆。她自己记下值得记的事、聊天时想起相关的、每天把聊天流水整理进长期记忆，还有每个人的小档案、相处经验、说话方式。
// 导出 createMemoryStore 的返回值：add / addEvent / recall / list / contextFor / topicScore / consolidate ……
// 别的模块（空间日记、B 站）会往这里记她的经历；记忆模块关着时它们自己跳过。

import { createMemoryStore, memoryLine } from '../../features/memory.js'
import { createMemoryBus } from '../../features/memory-bus.js'
import { validateExplicitMemoryRequest } from '../../features/memory-explicit.js'
import { currentPersonaText, personaIdFor } from '../../persona/personas.js'
import { defineTool, str } from '../../tools/tools.js'

/**
 * T3.7：按会话解析人设文本（无 chat 时回落配置里的当前人设）。
 * @param {object|null} chat 会话（{ kind: 'group', groupId } / { kind: 'private', userId }）
 * @param {object} cfg 配置
 * @returns {string}
 */
export function memoryPersonaText(chat, cfg) {
  if (!chat) return currentPersonaText(cfg?.persona?.current)
  const personaId = personaIdFor(chat, cfg)
  return currentPersonaText(personaId || cfg?.persona?.current)
}

export default {
  id: 'memory',
  name: '记忆',
  version: '1.0.0',
  description: '长期记忆：记事、想起、每日整理、小档案和相处经验',
  tab: 'memory',
  files: ['features/memory.js', 'features/memory-archive.js', 'features/memory-learning.js', 'features/memory-extractor.js', 'features/memory-quality.js'],
  provides: ['memory-store'], // 伴生模块经 api.use('memory') 读记忆（SDK 能力声明）
  // 向量通道面板设置（1.4.4）：存 ext.memory.vector*，由 memory-archive 桥接进向量通道
  //（面板填了接口地址即为 source of truth，config.json 的 memory.embeddings 兜底）。
  // apiKey 用 password 类型：加载时自动登记为密钥字段（面板不回显原文、留空保存不清空）。
  defaults: {
    vectorEnabled: false,
    vectorUrl: '',
    vectorApiKey: '',
    vectorModel: 'BAAI/bge-m3',
    vectorDim: 1024,
    // Cross-encoder 精排（1.4.4）：RRF 融合后的可选第二级排序，存 ext.memory.rerank*
    rerankEnabled: false,
    rerankUrl: '',
    rerankApiKey: '',
    rerankModel: 'BAAI/bge-reranker-v2-m3',
    rerankTopN: 20,
    rerankMinScore: 0.05,
  },
  settings: [
    { key: 'vectorEnabled', label: '语义召回（向量通道）', type: 'switch', hint: 'BM25 检不出「没有共同字词」的提问时，用 embedding 语义兜底并融合排序。需要自备 OpenAI 兼容 /embeddings 端点（如 SiliconFlow 的 BAAI/bge-m3）。保存后立即生效，无需重启；开启后存量记忆在下次写入或点「补全向量」时自动补齐' },
    { key: 'vectorUrl', label: 'Embeddings 接口地址', type: 'text', placeholder: 'https://api.siliconflow.cn/v1/embeddings', hint: '填了这里就以面板为准；留空则用配置文件 memory.embeddings（两边都没配就保持纯 BM25）' },
    { key: 'vectorApiKey', label: 'API Key', type: 'password', hint: '保存在配置文件里（面板不回显，留空保存不会清掉已填的）' },
    { key: 'vectorModel', label: '模型名', type: 'text', placeholder: 'BAAI/bge-m3' },
    { key: 'vectorDim', label: '向量维度', type: 'number', min: 64, max: 4096, step: 1, hint: '必须和模型实际输出一致（BAAI/bge-m3 是 1024）。改维度后旧向量自动失效重算' },
    { key: 'rerankEnabled', label: '记忆精排（reranker）', type: 'switch', hint: '语义召回的进阶排序：RRF 融合后用 cross-encoder 对候选精排（只重排、不扩可见性）。需要 OpenAI 兼容 /rerank 端点（如 SiliconFlow 的 BAAI/bge-reranker-v2-m3），且先开启上面的语义召回。失败自动退回 RRF 顺序，保存即生效' },
    { key: 'rerankUrl', label: 'Rerank 接口地址', type: 'text', placeholder: 'https://api.siliconflow.cn/v1/rerank', hint: '留空默认 SiliconFlow /rerank' },
    { key: 'rerankApiKey', label: 'Rerank API Key', type: 'password', hint: '保存在配置文件里（面板不回显，留空保存不会清掉已填的）' },
    { key: 'rerankModel', label: 'Rerank 模型名', type: 'text', placeholder: 'BAAI/bge-reranker-v2-m3' },
    { key: 'rerankTopN', label: '精排候选数', type: 'number', min: 2, max: 50, step: 1, hint: 'RRF 融合后取前 N 条送精排，其余保持原顺序' },
    { key: 'rerankMinScore', label: '精排相关性阈值', type: 'number', min: -20, max: 20, step: 0.01, hint: '低于此分的候选在精排后剔除（BGE 默认 0.05；输出原始 logits 的模型可按需调整）' },
  ],
  setup(api) {
    const { hub, http } = api.core
    const memory = createMemoryStore({
      dsh: api.dsh, getConfig: api.config, hub, chatLog: api.core.chatLog, log: api.log,
      // T3.7：人设文本必须按**当前会话**解析（群 → 该群人设，私聊 → 当前人设）。
      // 只读 config.persona.current 会让分群人设的反思/风格/整理全部按主 persona 落库。
      personaText: (chat) => memoryPersonaText(chat, api.config()),
      reflectionContext: false,
      styleContext: false,
      reflectImpl: (chat, transcript, genSignal) => {
        try { return api.use('reflection')?.reflect(chat, transcript, genSignal) || 0 } catch { return 0 }
      },
      styleImpl: (genSignal) => {
        try { return api.use('style')?.learnSelfStyle(genSignal) } catch { return undefined }
      },
    })

    api.context(({ chat, sessionId }) => (chat.kind === 'system' ? '' : memory.contextFor(chat, sessionId)))
    // #79：随消息变化的相关记忆放在「交给她的内容」里，不放进每轮都会追加的运行时上下文快照
    api.on('prompt', async (content, info) => {
      try {
        if (!info || !info.chat || info.chat.kind === 'system' || !Array.isArray(content)) return content
        // 向量通道（1.4.4）开着走融合召回（modules 层 filter 会 await 异步 handler）；
        // 没开或半路挂了都退回同步 recallHint —— 与 1.4.3 行为一致。融合只重排、不扩可见性。
        const hint = typeof memory.recallHintFused === 'function' && memory.vectorEnabled?.()
          ? await memory.recallHintFused(info.chat, info.queryText || '', info.prevText || '', { sessionId: info.sessionId })
          : memory.recallHint(info.chat, info.queryText || '', info.prevText || '', { sessionId: info.sessionId })
        if (!hint) return content
        return [{ type: 'text', text: hint }, ...content]
      } catch (error) { return content }
    })
    // 召回负反馈：用户说「记错了」，90 秒内注入过的记忆降权（BM25 检索补不上的反馈环）
    api.on('activity', (a) => {
      try {
        if (!a || a.kind !== 'in' || !a.text) return
        memory.reportMiss(a.chatId, a.text)
      } catch (error) {}
    })
    api.every(60_000, () => memory.tick(), '整理记忆')

    api.tool(({ chat, sessionId }) => {
      if (!api.config().memory.enabled || chat.kind === 'system') return []
      const current = chat.chatId
      return [
        defineTool({
          name: 'remember',
          description: '记录本轮用户本人明确说出的稳定事实，支持“帮我记住”等请求。只保存原话支持的事实，不记录猜测、第三方传闻或短期状态；失败必须告知未保存，不得承诺记下了。',
          properties: {
            text: str('根据原话概括的一条稳定事实，主语写清楚，不能增加事实'),
            evidence: str('可选的本轮原话提示；系统仍独立核验真实输入，不采信编造引文'),
          },
          required: ['text'],
          execute: async ({ text }) => {
            const receipt = { sessionId, chatId: current, text }
            api.emit?.('memory/write-start', receipt)
            const finish = (result) => receipt.finish ? receipt.finish(result) : result
            const refuse = (message) => finish({ ok: false, message: `${message}；请明确告知未保存，不要说“记下了”` })
            const input = String(api.core?.hub?.lastTextOf?.(sessionId) || '')
            const turnSpeakers = chat.kind === 'private' ? [String(chat.userId || '')] : [...new Set((api.core?.hub?.speakersOf?.(sessionId) || []).map(String).filter(Boolean))]
            const botQQ = String(api.config().botQQ || '')
            const speakers = turnSpeakers.filter((uid) => uid && uid !== botQQ)
            if (speakers.length !== 1 || !input) return refuse('本轮有多位发言者或无法确认原话与发言者，未保存')
            const uid = speakers[0]
            const config = api.config()
            const validation = validateExplicitMemoryRequest({ text, transcript: input, config, speakerId: uid })
            if (!validation.ok) return refuse('这条记忆没有通过原话/稳定性核验，未保存')
            const activeMem = api.use('memory')?.store || globalThis.qqHub?.modules?.use('memory')?.store || memory
            try {
              const result = await activeMem.add({
                text: validation.text,
                aboutName: uid === String(config.ownerQQ || '') ? String(config.ownerName || '主人') : uid,
                about: uid,
                evidence: validation.evidence,
                importance: /必须|过敏|严重|禁忌|约定|答应过|请记得|长期|allergic|must|never|promise|remember/i.test(validation.evidence) ? 0.65 : 0.5,
                source: 'tool',
                status: 'direct',
                chatId: current,
                scope: activeMem.scopeOfChat(chat),
              })
              if (!result || result.ok !== true || (!result.id && !result.updated)) return refuse(result?.message || '记忆库未确认保存结果，未保存')
              return finish(result)
            } catch (error) {
              return refuse(`记忆写入失败：${error?.message || error}`)
            }
          },
        }),
        defineTool({
          name: 'recall_memory',
          description: '翻一翻记忆库：想不起对方以前说过什么、喜欢什么、约过什么时用。query 写关键词或一句话。',
          properties: { query: str('想找什么') },
          required: ['query'],
          execute: async ({ query }) => {
            // chat 一定要传：不传就跨作用域召回，群里能把私聊记的事翻出来
            const activeMem = api.use('memory')?.store || globalThis.qqHub?.modules?.use('memory')?.store || memory
            const q = String(query || '')
            const opts = { about: chat.userId, limit: 8, where: current + '（翻记忆）', chat }
            const hits = typeof activeMem.recallFused === 'function' && activeMem.vectorEnabled?.()
              ? await activeMem.recallFused(q, opts)
              : activeMem.recall(q, opts)
            return hits.length ? { ok: true, message: hits.map((h) => memoryLine(h.it)).join('；') } : { ok: true, message: '没想起相关的事' }
          },
        }),
      ]
    })

    api.route('/memories', async (req) => ({ ok: true, items: memory.list(http.query(req).q || '').slice(0, 300), stats: memory.stats(), health: memory.health() }), { sideEffect: false })
    api.route('/memory/reload', async (req) => {
      if (req.method !== 'POST') return { ok: false, message: '请使用 POST 重新载入档案' }
      return memory.reload()
    }, { sideEffect: true })
    api.route('/memory/batches', async () => ({ ok: true, batches: memory.extractionBatches() }), { sideEffect: false })
    api.route('/memory/batches/resolve', async (req) => {
      if (req.method !== 'POST') return { ok: false, message: '请使用 POST 恢复提炼批次' }
      const b = await http.body(req)
      return memory.resolveExtractionBatch(String(b.id || ''), String(b.action || ''))
    }, { sideEffect: true })
    api.route('/memory/add', async (req) => {
      const b = await http.body(req)
      return memory.add({ text: b.text, aboutName: b.aboutName || '', about: b.about || '', importance: b.importance ?? 0.6, tags: b.tags || [], source: 'panel' })
    }, { sideEffect: true })
    api.route('/memory/update', async (req) => {
      const b = await http.body(req)
      return memory.update(b.id, b)
    }, { sideEffect: true })
    api.route('/memory/delete', async (req) => {
      const b = await http.body(req)
      return memory.remove(b.id)
    }, { sideEffect: true })
    // 主人换号迁移：旧号名下的私聊记忆整体搬到新号（scope/about 一起改）
    api.route('/memory/reassign-owner', async (req) => {
      const b = await http.body(req)
      return memory.reassignOwner(b.from, b.to)
    }, { sideEffect: true })
    api.route('/insights', async () => ({ ok: true, items: memory.insights(), styles: memory.styles() }), { sideEffect: false })
    api.route('/memory/recalls', async () => ({ ok: true, list: memory.recalls() }), { sideEffect: false })
    // 向量通道（1.4.4）：状态 + 手动补全。补全只 embed 缺失/文本变更的条目；要全量重建先删各作用域的 vectors.bin。
    api.route('/memory/vector', async () => ({ ok: true, status: (typeof memory.vectorStatus === 'function' ? memory.vectorStatus() : { enabled: false }), rerank: (typeof memory.rerankStatus === 'function' ? memory.rerankStatus() : { enabled: false }) }), { sideEffect: false })
    api.route('/memory/vector/backfill', async (req) => {
      if (req.method !== 'POST') return { ok: false, message: '请使用 POST 补全向量' }
      if (!memory.vectorEnabled?.()) return { ok: false, message: '向量通道未启用：在面板「记忆」页的记忆模块设置里开启，或配置 memory.embeddings' }
      return memory.vectorBackfill(memory.list(''))
    }, { sideEffect: true })
    api.route('/memory/restore', async (req) => memory.restore((await http.body(req)).id), { sideEffect: true })
    api.route('/profiles', async () => ({ ok: true, list: memory.profiles() }), { sideEffect: false })
    api.route('/profiles/save', async (req) => {
      const b = await http.body(req)
      memory.setProfile(String(b.qq || ''), String(b.text || ''), '', String(b.scope || ''))
      return { ok: true, message: b.text ? '小档案已保存' : '小档案已清空' }
    }, { sideEffect: true })
    api.route('/profiles/rebuild', async (req) => {
      const b = await http.body(req)
      try {
        return (await memory.buildProfile(String(b.qq || ''), String(b.scope || ''))) ? { ok: true, message: '按记忆重写好了' } : { ok: false, message: '关于 TA 的记忆还太少（至少 3 条）' }
      } catch (error) {
        return { ok: false, message: error.message }
      }
    }, { sideEffect: true })
    api.route('/memory/import', async (req) => {
      const b = await http.body(req)
      try { return { ok: true, list: await memory.importCandidates(String(b.text || '').slice(0, 30000)) } } catch (error) { return { ok: false, message: error.message, list: [] } }
    }, { sideEffect: true })
    api.route('/memory/import/commit', async (req) => {
      const b = await http.body(req)
      const n = memory.importCommit(b.items || [], { scope: b.scope === 'global' ? 'global' : 'private' })
      return { ok: true, message: `存进记忆库 ${n} 条${b.scope === 'global' ? '（所有聊天可见）' : ''}` }
    }, { sideEffect: true })
    api.route('/style/save', async (req) => {
      const b = await http.body(req)
      memory.setStyle(String(b.key || ''), (b.list || []).map((t) => String(t).trim()).filter(Boolean))
      return { ok: true, message: '说话方式已保存' }
    }, { sideEffect: true })
    api.route('/insights/save', async (req) => {
      const b = await http.body(req)
      memory.setInsights(String(b.key || ''), (b.list || []).map((t) => String(t).trim()).filter(Boolean))
      return { ok: true, message: '相处经验已保存' }
    }, { sideEffect: true })
    // 单条删除（2026-11-04 面板只有「保存/按记忆重写」，删不掉单条）
    api.route('/insights/delete', async (req) => {
      const b = await http.body(req)
      const ok = memory.removeInsight(String(b.key || ''), String(b.id || ''))
      return ok ? { ok: true, message: '这条相处经验已删除' } : { ok: false, message: '没找到这条记录（可能已被删过）' }
    }, { sideEffect: true })
    api.route('/profiles/delete', async (req) => {
      const b = await http.body(req)
      memory.removeProfile(String(b.qq || ''), String(b.scope || ''))
      return { ok: true, message: '小档案已删除' }
    }, { sideEffect: true })
    api.route('/memory/extract', async (req) => {
      const b = await http.body(req)
      // 共享流水只读消费，整理进度由记忆模块独立记录。
      return memory.consolidate({ includeToday: b.includeToday !== false })
    }, { sideEffect: true })

    // 记忆总线（1.3.48）：模块返回值在主库之上叠一层总线。其他模块拿到的
    // api.use('memory') 从此是总线——add/addEvent/recall/listFor/recentEventsFor
    // 都收拢到统一入口；面板路由继续直接调 store 的管理接口（list/remove/insights…）。
    const bus = createMemoryBus({ store: memory, log: api.log })

    return Object.assign(Object.create(memory), bus, {
      /** 底下那层主库：面板统计、consolidate、小档案这类管理接口还在它身上 */
      store: memory,
    })
  },
}
