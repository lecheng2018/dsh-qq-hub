// M3 回归：群只读联网检索 qq_web_lookup（默认关）。
//
// 计划书 v2.1 · M3 的硬约束逐条钉住：
//   ① 检索底座走**运行时探测** `dsh.get('web')`：绝不把 'web' 写进 src/host.js 的 inject
//      硬依赖（旧宿主/无 web 服务的宿主会让整个 qq-hub INACTIVE）；
//   ② enabled=false 或 QQHUB_GROUP_WEB_QA=off 时**不挂工具也不注规则**（零无意义 tool call）；
//      开启后按工具名常挂（不按轮动态增删，保 KV Cache）；
//   ③ 闸门在 execute 内部：每群每小时 perHour、单回合 perTurn 次已发起请求、AbortSignal 超时；
//   ④ query 先清洗再截断 ≤120 字，绝不把整段群聊流水外传；
//   ⑤ 底座缺失 / searchReady=false / WebError → 快速降级成人话，不抛给回合。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import webLookup, { readWebQaEnv, sanitizeLookupQuery, fenceLookupResults, LOOKUP_TOOL } from '../src/modules/web-lookup/index.js'
import { createModules } from '../src/core/modules.js'
import { createModularCore } from '../src/host/modular-core.js'
import { createReplyDelivery } from '../src/chat/reply-delivery.js'
import { createLookupTurns } from '../src/modules/web-lookup/turn-evidence.js'
import { createLookupStats } from '../src/modules/web-lookup/stats.js'
import { createFakeDsh } from './helpers/fake-dsh.js'

const noop = () => {}
const log = { info: noop, warn: noop, debug: noop, error: noop, child: () => log }
const ROOT = join(import.meta.dirname, '..')

/** 最小 api 桩：真跑模块 setup()，捕获工具提供者 / 规则 / 上下文。 */
function loadModule({ cfg, web, hub = {}, ask, envKeep = false } = {}) {
  const disposers = []
  const tools = []
  const rules = []
  const contexts = []
  const events = []
  const listeners = new Map()
  const routes = new Map()
  const api = {
    id: 'web-lookup',
    core: { hub: { modelFor: () => ({ provider: 'minimax', model: 'm-mix' }), ...hub }, onebot: { call: async () => ({}) }, http: { body: async (req) => (req && req.body) || {} } },
    dsh: { get: (name) => (name === 'web' ? web : null), on: (name, fn) => { listeners.set(name, fn); return () => listeners.delete(name) } },
    config: () => cfg,
    ask: ask || (async () => '学生认证资格需要看官方说明'),
    onDispose: (fn) => disposers.push(fn),
    log,
    tool: (fn) => tools.push(fn),
    rule: (fn) => rules.push(fn),
    context: (fn) => contexts.push(fn),
    on: (name, fn) => { events.push([name, fn]); return noop },
    route: (path, handler, opts) => { routes.set(path, { handler, opts: opts || {} }); return noop },
    lazy: () => ({ addEvent: noop }),
    use: () => null,
  }
  const offs = webLookup.setup(api, {}) || []
  const groupChat = { chatId: 'group:777', kind: 'group', groupId: '777', userId: '', nickname: '' }
  const tool = tools.map((fn) => fn({ chat: groupChat, level: 'group', sessionId: 's1' })).find((t) => t?.name === LOOKUP_TOOL)
  const ruleText = rules.map((fn) => (typeof fn === 'function' ? fn('social', cfg) : fn)).filter(Boolean).join('\n')
  const sessionEvent = (type, data) => listeners.get('session/event')?.({ id: 's1' }, { type, data })
  const moduleEvent = (name, ...args) => { for (const [eventName, fn] of events) if (eventName === name) fn(...args) }
  const start = (turn, extra = {}) => {
    moduleEvent('prompt', [], { chat: groupChat, sessionId: 's1', ...extra })
    sessionEvent('turn/start', { turn })
  }
  const complete = (text, turn) => {
    sessionEvent('assistant/message', { turn, message: { content: [{ type: 'text', text }] } })
    sessionEvent('turn/end', { turn, reason: { kind: 'completed' } })
  }
  start(1)
  return {
    api,
    tool,
    routes,
    ruleText,
    toolsCount: tools.length,
    emitEvent: (name, ...args) => listeners.get(name)?.(...args),
    sessionEvent, moduleEvent, start, complete,
    emitTurnEnd: () => sessionEvent('turn/end', { reason: { kind: 'completed' } }),
    emitReply: (text, info = {}) => {
      let cur = text
      for (const [name, fn] of events) {
        if (name !== 'reply') continue
        const r = fn(cur, { chatId: 'group:777', turnId: 'qq-turn-1', userText: '', ...info })
        if (r === null) return null
        if (typeof r === 'string') cur = r
      }
      return cur
    },
    offs,
    dispose: () => disposers.splice(0).reverse().forEach((fn) => fn()),
    envKeep,
  }
}

const cfgWith = (webQa) => ({
  ownerQQ: '10000001', /* pii-scan:ignore 测试假号 */
  botQQ: '20000002', /* pii-scan:ignore 测试假号 */
  group: { webQa },
})
// 默认按 DSH 真实返回形状给数据：WebSearchResult = { content?, sources[], truncated }
// （旧版 mock 直接给裸数组，把真实形状整条绕过了 —— P0 修正 2026-12-03 的根因）
const OK_WEB = (over = {}) => ({
  searchReady: async () => true,
  search: async () => ({
    content: '两条来源的综合摘要。',
    sources: [
      { title: 'iPhone 17e 二手行情', url: 'https://example.com/a', snippet: '85% 健康度的机器普遍比全新便宜两成左右。', summary: '近三个月成交价区间在 X 到 Y 之间，健康度是最主要变量。', publishedAt: '2026-11-28' },
      { title: '买二手怎么验机', url: 'https://example.com/b', snippet: '现场跑十分钟视频看掉电。' },
    ],
    truncated: false,
  }),
  ...over,
})

// ---------- ① inject 硬依赖红线 ----------
test('① web 服务只允许运行时探测：src/host.js 的 inject 数组里不得出现 web', () => {
  const host = readFileSync(join(ROOT, 'src/host.js'), 'utf8')
  const line = host.split('\n').find((l) => l.trim().startsWith('export const inject'))
  assert.ok(line, 'host.js 仍应有 inject 声明')
  assert.equal(/['"]web['"]/.test(line), false, `把 'web' 写进 inject 会让缺 web 服务的宿主整个 INACTIVE：${line}`)
  const mod = readFileSync(join(ROOT, 'src/modules/web-lookup/index.js'), 'utf8')
  assert.match(mod, /get\?\.\(['"]web['"]\)/, '模块必须用可选链运行时探测')
})

// ---------- ② 挂载开关 ----------
test('② 默认关（enabled 缺省或 false）：群工具集里没有 qq_web_lookup，也不注入规则', () => {
  for (const webQa of [undefined, { enabled: false }, null]) {
    const m = loadModule({ cfg: cfgWith(webQa), web: OK_WEB() })
    assert.equal(m.tool, undefined, `webQa=${JSON.stringify(webQa)} 时不该挂工具`)
    assert.equal(m.ruleText.includes('qq_web_lookup'), false, '关掉时规则里不该提这个工具')
  }
})

test('② kill switch QQHUB_GROUP_WEB_QA=off：即使 enabled=true 也不挂、也不给规则', () => {
  const prev = process.env.QQHUB_GROUP_WEB_QA
  process.env.QQHUB_GROUP_WEB_QA = 'off'
  try {
    const m = loadModule({ cfg: cfgWith({ enabled: true, perHour: 6, timeoutMs: 15000 }), web: OK_WEB() })
    assert.equal(m.tool, undefined, '环境变量硬覆盖优先于配置')
    assert.equal(m.ruleText.includes('qq_web_lookup'), false)
    assert.equal(readWebQaEnv({ QQHUB_GROUP_WEB_QA: 'off' }), false)
    assert.equal(readWebQaEnv({ QQHUB_GROUP_WEB_QA: 'OFF' }), false, '大小写不敏感')
    assert.equal(readWebQaEnv({}), true, '未设置 = 交给配置决定')
  } finally {
    if (prev === undefined) delete process.env.QQHUB_GROUP_WEB_QA
    else process.env.QQHUB_GROUP_WEB_QA = prev
  }
})

test('② 开启后常挂：同一会话重复取工具仍返回同一个（挂载缓存按工具名，不按轮增删）', async () => {
  const m = loadModule({ cfg: cfgWith({ enabled: true, perHour: 6, timeoutMs: 15000 }), web: OK_WEB() })
  assert.ok(m.tool, '开启后应挂上 qq_web_lookup')
  const res = await m.tool.execute({ query: 'iPhone 17e 二手怎么验机' }, {})
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.match(res.message, /example\.com/, '结果要带来源 URL')
})

// ---------- ③④ 预算与清洗 ----------
test('③ 每群每小时预算：超过 perHour 就拒，且不再打到底座', async () => {
  const calls = []
  const web = OK_WEB({ search: async (args) => { calls.push(args); return { sources: [{ title: 'x', url: 'https://example.com/x', snippet: 'y' }], truncated: false } } })
  const m = loadModule({ cfg: cfgWith({ enabled: true, perHour: 2, timeoutMs: 15000 }), web })
  for (let i = 0; i < 2; i++) {
    if (i > 0) {
      m.emitTurnEnd()
      m.start(i + 1)
    }
    const r = await m.tool.execute({ query: `问题 ${i}` }, {})
    assert.equal(r.ok, true, `前两次应放行：${JSON.stringify(r)}`)
  }
  m.emitTurnEnd()
  m.start(3)
  const denied = await m.tool.execute({ query: '问题 3' }, {})
  assert.equal(denied.ok, false, '超出每小时预算必须拒绝')
  assert.match(denied.message, /用完了|查太多|这会儿|没法核实/, '拒绝要成人话')
  assert.equal(calls.length, 2, '被拒绝的配额请求不该再打底座')
})

test('③ 单回合最多 2 次：同词拒、换词放行、第三次拒，turn/end 后重置', async () => {
  const calls = []
  const web = OK_WEB({ search: async (args) => { calls.push(args); return { sources: [{ title: 'x', url: 'https://example.com/x', snippet: 'y' }], truncated: false } } })
  const m = loadModule({ cfg: cfgWith({ enabled: true, perHour: 10, perTurn: 2, timeoutMs: 15000, cacheSeconds: 0 }), web })
  const first = await m.tool.execute({ query: '第一个问题' }, {})
  assert.equal(first.ok, true)
  const dup = await m.tool.execute({ query: '第一个问题' }, {})
  assert.equal(dup.ok, false, '同一回合同一关键词不许重复查')
  assert.match(dup.message, /同一个词|换个更具体/)
  assert.equal(calls.length, 1, '同词重复不该再打底座')
  const second = await m.tool.execute({ query: '第二个更具体的问题' }, {})
  assert.equal(second.ok, true, '换关键词应允许再查一次（第一次无关时的自救）')
  assert.equal(calls.length, 2)
  const third = await m.tool.execute({ query: '第三个问题' }, {})
  assert.equal(third.ok, false, '本回合已到 perTurn 上限')
  assert.equal(calls.length, 2, '到顶后不许再打底座')
  m.emitTurnEnd()
  m.start(2)
  const fourth = await m.tool.execute({ query: '第四个问题' }, {})
  assert.equal(fourth.ok, true, 'turn/end 之后下一回合可以查')
})

test('④ query 清洗并截断到 ≤120 字（不把整段群聊流水外传）', async () => {
  const seen = []
  const web = OK_WEB({ search: async (args) => { seen.push(args.query); return { sources: [], truncated: false } } })
  const m = loadModule({ cfg: cfgWith({ enabled: true, perHour: 6, timeoutMs: 15000 }), web })
  const flood = Array.from({ length: 40 }, (_, i) => `群友${i}：这一句是水群流水第 ${i} 条`).join('\n')
  m.emitTurnEnd()
  m.start(2)
  const privateResult = await m.tool.execute({ query: flood }, {})
  assert.equal(privateResult.code, 'privacy', '群聊流水不得外传')
  assert.equal(seen.length, 0)
  const longPublic = 'OpenAI latest model release notes ' + 'public information '.repeat(20)
  const publicResult = await m.tool.execute({ query: longPublic }, {})
  assert.equal(publicResult.code, 'empty')
  assert.equal(seen.length, 1)
  assert.ok(seen[0].length <= 120, `query 必须截断到 120 字以内，实际 ${seen[0].length}`)
  assert.equal(sanitizeLookupQuery('   很多   空格\n换行  '), '很多 空格 换行', '空白折叠成单空格')
  assert.equal(sanitizeLookupQuery(''), '')
  assert.equal(sanitizeLookupQuery(null), '')
  assert.equal(sanitizeLookupQuery('账号政策公开说明'), '账号政策公开说明')
  assert.equal(sanitizeLookupQuery('api_key=secret-value'), '')
  assert.equal(sanitizeLookupQuery('邮箱 test@example.com'), '')
})

test('③ maxResults=8 与当前会话 llmProvider 一起透传给底座', async () => {
  const seen = []
  const readyArgs = []
  const web = {
    searchReady: async (p) => { readyArgs.push(p); return true },
    search: async (args, signal) => { seen.push({ args, hasSignal: Boolean(signal) }); return { sources: [], truncated: false } },
  }
  const m = loadModule({ cfg: cfgWith({ enabled: true, perHour: 6, timeoutMs: 15000 }), web, hub: { modelFor: () => ({ provider: 'qwen', model: 'qwen-x' }) } })
  await m.tool.execute({ query: '测试' }, {})
  assert.deepEqual(readyArgs, ['qwen'], '先按当前会话所选模型的 provider 探活')
  assert.equal(seen[0].args.maxResults, 8)
  assert.equal(seen[0].args.llmProvider, 'qwen')
  assert.equal(seen[0].hasSignal, true, '必须带 AbortSignal 进底座')
  assert.match(m.tool.parameters?.properties?.query?.description || '', /年份必须看消息「【现在】」里的公历年份[\s\S]*纯英文关键词/, 'query 参数提示应防猜去年与中文搜全球科技问题')
})

// ---------- ⑤ 降级 ----------
test('⑤ 底座缺失 / 未就绪 / 抛 WebError / 超时：全部降级成人话，不抛异常', async () => {
  const noWeb = loadModule({ cfg: cfgWith({ enabled: true, perHour: 6, timeoutMs: 15000 }), web: null })
  const r1 = await noWeb.tool.execute({ query: '随便问' }, {})
  assert.equal(r1.ok, false)
  assert.match(r1.message, /没配好联网检索|先不瞎编/)

  const notReady = loadModule({ cfg: cfgWith({ enabled: true, perHour: 6, timeoutMs: 15000 }), web: { searchReady: async () => false, search: async () => [] } })
  const r2 = await notReady.tool.execute({ query: '随便问' }, {})
  assert.equal(r2.ok, false, 'searchReady=false 必须降级')
  assert.match(r2.message, /没配好联网检索|先不瞎编/)

  const boom = loadModule({
    cfg: cfgWith({ enabled: true, perHour: 6, timeoutMs: 15000 }),
    web: { searchReady: async () => true, search: async () => { const e = new Error('WEB_PROVIDER_UNAVAILABLE'); e.code = 'WEB_PROVIDER_UNAVAILABLE'; throw e } },
  })
  const r3 = await boom.tool.execute({ query: '随便问' }, {})
  assert.equal(r3.ok, false, 'WebError 不许冒泡到回合')
  assert.match(r3.message, /没配好联网检索|先不瞎编|查不了/)

  const slow = loadModule({
    cfg: cfgWith({ enabled: true, perHour: 6, timeoutMs: 300 }),
    web: { searchReady: async () => true, search: (_args, signal) => new Promise((resolve, reject) => { signal?.addEventListener?.('abort', () => reject(new Error('aborted'))) }) },
  })
  const t0 = Date.now()
  const r4 = await slow.tool.execute({ query: '慢慢查' }, {})
  assert.equal(r4.ok, false, '超时必须降级')
  assert.ok(Date.now() - t0 < 4000, `超时不该拖死回合，实际耗时 ${Date.now() - t0}ms`)
})

test('⑤ 空命中：明确告诉她没查到，别编', async () => {
  const m = loadModule({ cfg: cfgWith({ enabled: true, perHour: 6, timeoutMs: 15000 }), web: OK_WEB({ search: async () => ({ sources: [], truncated: false }) }) })
  const r = await m.tool.execute({ query: '今天哪只股票涨' }, {})
  assert.equal(r.ok, true)
  assert.match(r.message, /没查到|不知道/, '空命中要如实说没查到')
})

// ---------- 规则层 ----------
test('② 开启后才注入规则，且规则要求「只按带来源的摘要答」并避免汇报腔', () => {
  const on = loadModule({ cfg: cfgWith({ enabled: true, perHour: 6, timeoutMs: 15000 }), web: OK_WEB() })
  assert.match(on.ruleText, /qq_web_lookup/)
  assert.match(on.ruleText, /来源|出处/)
  assert.match(on.ruleText, /拿不准|不知道|别编/)
  assert.match(on.ruleText, /别写「刚查的」「我查了下」/)
  assert.equal(on.ruleText.includes('说结论时带上来源'), false, '避免与群人设「不贴来源、不写我查了下」冲突')
  const priv = on.ruleText
  assert.equal(priv.includes('每轮都查'), false, '规则应约束用量，不是鼓励每轮查')
})


test('⑦ M3 配置项默认值与归一化范围', async () => {
  const { normalize } = await import('../src/core/config.js')
  const cfg = normalize({})
  assert.equal(cfg.group.webQa.enabled, false, '总开关默认关')
  assert.equal(cfg.group.webQa.perHour, 6)
  assert.equal(cfg.group.webQa.perTurn, 2, '单回合默认 2 次（换词自救）')
  assert.equal(cfg.group.webQa.timeoutMs, 15000)
  assert.equal(cfg.group.webQa.factGuard.enabled, true, '溯源守卫默认开')
  assert.equal(cfg.group.webQa.factGuard.mode, 'guard')
  assert.equal(normalize({ group: { webQa: { enabled: true } } }).group.webQa.enabled, true)
  assert.equal(normalize({ group: { webQa: { perHour: 999 } } }).group.webQa.perHour, 60)
  assert.equal(normalize({ group: { webQa: { perHour: -5 } } }).group.webQa.perHour, 0, '0 = 一分都不给查')
  assert.equal(normalize({ group: { webQa: { timeoutMs: 10 } } }).group.webQa.timeoutMs, 3000)
  assert.equal(normalize({ group: { webQa: { timeoutMs: 999999 } } }).group.webQa.timeoutMs, 60000)
  assert.equal(normalize({ group: { webQa: { perTurn: 99 } } }).group.webQa.perTurn, 3)
  assert.equal(normalize({ group: { webQa: { perTurn: 0 } } }).group.webQa.perTurn, 1, 'perTurn 最低 1')
  assert.equal(normalize({ group: { webQa: { factGuard: { mode: 'log' } } } }).group.webQa.factGuard.mode, 'log')
  assert.equal(normalize({ group: { webQa: { factGuard: '坏值' } } }).group.webQa.factGuard.enabled, true, '坏值回落默认开')
  assert.equal(normalize({ group: { webQa: '坏值' } }).group.webQa.enabled, false, '坏值回落默认（fail-closed）')
})

// ---------- ⑧ DSH 真实返回形状（WebSearchResult）----------
// 审计 P0（2026-12-03）：`ctx.web.search()` 返回 { content?, sources[], truncated }，
// 单条是 { url, title?, snippet?, summary?, publishedAt? }；旧实现只认裸数组与 snippet，
// 真实形状进来会整体退化成「没查到」，而 mock 给的是数组 → 测试全绿、线上必瞎。
test('⑧ DSH WebSearchResult：sources/summary/content/truncated/publishedAt 都被用起来', async () => {
  const seen = []
  const web = {
    searchReady: async () => true,
    search: async (args) => {
      seen.push(args)
      return {
        content: '这台机器二手价主要看电池健康度与是否原装配件。',
        sources: [
          { url: 'https://example.com/long', summary: '只有 summary 的长摘录：建议等打折，八折以下再考虑。' },
          { url: 'https://example.com/title-only', title: '只有标题的来源', publishedAt: '2026-11-30' },
          { url: 'https://example.com/both', snippet: '短摘录', summary: '长摘录', title: '两个都有' },
        ],
        truncated: true,
      }
    },
  }
  const m = loadModule({ cfg: cfgWith({ enabled: true, perHour: 6, timeoutMs: 15000 }), web })
  const r = await m.tool.execute({ query: '这台二手多少钱合适' }, {})
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.notEqual(r.message.indexOf('没有拿到带可核验链接的来源'), 0, '真实形状不许退化成「没查到」')
  assert.match(r.message, /example\.com\/long[\s\S]*等打折/, 'summary 要当摘录用上（旧实现只读 snippet 会丢）')
  assert.match(r.message, /example\.com\/title-only[\s\S]*2026-11-30/, '只有 title 的来源也要保留，并带上发布时间')
  assert.match(r.message, /example\.com\/both[\s\S]*短摘录/, 'snippet 优先于 summary')
  assert.match(r.message, /二手价主要看电池健康度/, '顶层 content 概览要附上')
  assert.match(r.message, /被底座截断/, 'truncated=true 要如实提示')
  assert.equal(seen[0].maxResults, 8)
})

test('⑧ 兼容旧形状：裸数组与 results/items/data 仍然认', () => {
  const one = { title: 't', url: 'https://example.com/x', snippet: 's' }
  for (const shape of [[one], { results: [one] }, { items: [one] }, { data: [one] }]) {
    const out = fenceLookupResultsSafe(shape)
    assert.match(out, /example\.com\/x/, `形状没被认出来：${JSON.stringify(shape)}`)
  }
  // 没有 sources 也没有列表 → 如实说没查到
  assert.match(fenceLookupResultsSafe({ truncated: false }), /没有拿到带可核验链接的来源|没查到/)
  // Note: enginesUsed 诊断信息不能混进检索概览
  const diag = fenceLookupResultsSafe({ content: 'Note: enginesUsed: [bing, anysearch]', sources: [one], truncated: false })
  assert.equal(diag.includes('enginesUsed'), false, '引擎诊断备注不能占检索概览')
})

function fenceLookupResultsSafe(x) { return fenceLookupResults(x) }

// ---------- ⑥ 装配点（「模块写好了但没接进生产装配」是老病，这里追到真链路） ----------
async function pipelineFixture({ webQa, web, brain, modelAnswer } = {}) {
  const seen = []
  const sent = []
  let answer = '好'
  const fake = createFakeDsh({ brain: async (input) => {
    seen.push({ text: input.text, toolNames: input.toolNames || [] })
    if (brain) return brain(input)
    const info = input.text.match(/(?:上一条群聊消息|之前在聊|\[1\])[\s\S]{0,280}/i)?.[0] || input.text
    if (/Gemini[\s\S]{0,100}(?:学生|认证|资格)|学生[\s\S]{0,100}(?:Gemini|认证|资格)/i.test(info) && input.toolNames.includes(LOOKUP_TOOL)) {
      const result = await input.callTool(LOOKUP_TOOL, { query: 'Google Gemini student verification eligibility expiration official support' })
      answer = result.ok ? '学生资格会不会失效要看官方条款，具体判定我再看看。' : '我没研究过这个机制，不瞎编'
    }
    return answer
  } })
  const cfg = {
    enabled: true, dryRun: false, botQQ: '20000002', /* pii-scan:ignore 测试假号 */ ownerQQ: '10000001', /* pii-scan:ignore 测试假号 */
    allow: { private: ['10000001'], groups: ['777'] }, /* pii-scan:ignore 测试假号 */
    merge: { waitSec: 0.01, maxSec: 0.05, groupWaitSec: 0.01, groupMaxSec: 0.05 },
    group: { interjectChance: 0, webQa },
    security: { identityGuard: { enabled: false } },
    voice: { enabled: false, autoChance: 0 },
    stickers: { enabled: false, faces: false, autoChance: 0 },
    reply: {},
  }
  const dshCtx = {
    ...fake.ctx,
    get: (name) => (name === 'web' ? web : fake.ctx.get(name)),
    logger: log,
  }
  const mods = createModules({
    ctx: dshCtx,
    core: { ask: modelAnswer || (async () => { throw new Error('fixture_missing_model_answer') }), hub: {}, onebot: { call: async () => ({}) }, logger: log },
    getConfig: () => cfg,
    setConfig: () => {},
    logger: log,
    version: '1.5.3',
    builtins: [webLookup],
  })
  await mods.boot()
  const core = createModularCore({
    dsh: fake.ctx,
    onebot: { async call(action, params) { if (action === 'send_group_msg') sent.push(params); return { message_id: sent.length || 1 } } },
    mods,
    moduleHooks: {
      prompt: (content, info) => mods.filter('prompt', content, info),
      reply: (text, info) => mods.filter('reply', text, info),
      groupResult: (result) => mods.emit('group/result', result),
    },
    getConfig: () => cfg,
    logger: log,
    log,
    buildTools: (where) => mods.buildTools(where),
    toolsGeneration: () => mods.generation(),
  })
  const grp = (mid, uid, text, at = false) => ({
    post_type: 'message', message_type: 'group', sub_type: 'normal', self_id: 20000002, group_id: 777, /* pii-scan:ignore 测试假号 */
    user_id: Number(uid), message_id: mid, time: Math.floor(Date.now() / 1000),
    sender: { user_id: Number(uid), nickname: '群友' }, /* pii-scan:ignore 测试假号 */
    message: at ? [{ type: 'at', data: { qq: 20000002 } }, { type: 'text', data: { text: ' ' + text } }] : [{ type: 'text', data: { text } }], /* pii-scan:ignore 测试假号 */
  })
  return { core, fake, mods, seen, sent, grp, cfg }
}

test('⑥ 模块登记进 BUILTINS，且真实链路里只有 enabled 才把工具挂到群会话', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'web-lookup-wire-'))
  const prev = process.env.DSH_QQ_HUB_DATA_DIR
  process.env.DSH_QQ_HUB_DATA_DIR = dir
  const web = { searchReady: async () => true, search: async () => ({ sources: [{ title: 't', url: 'https://example.com/x', snippet: 's' }], truncated: false }) }
  try {
    const { BUILTINS } = await import('../src/modules/index.js')
    assert.ok(BUILTINS.some((m) => m?.id === 'web-lookup'), 'M3 必须接进内置模块清单，不能只写好模块')

    // 关着：群会话的 agent 上不该出现 qq_web_lookup
    const off = await pipelineFixture({ webQa: { enabled: false, perHour: 6, timeoutMs: 15000 }, web })
    try {
      await off.core.dispatchLegacyEventSettled(off.grp(9001, '555', '在吗', true))
      assert.ok(off.seen.length >= 1, '群回合应跑起来')
      assert.equal(off.seen.some((t) => t.toolNames.includes(LOOKUP_TOOL)), false, 'enabled=false 时真链路上不许挂工具')
    } finally { await off.core.dispose(); off.mods.dispose(); off.fake.dispose() }

    // 开着：同一个装配点必须挂上
    const on = await pipelineFixture({ webQa: { enabled: true, perHour: 6, timeoutMs: 15000 }, web })
    try {
      await on.core.dispatchLegacyEventSettled(on.grp(9002, '555', '在吗', true))
      assert.ok(on.seen.some((t) => t.toolNames.includes(LOOKUP_TOOL)), `enabled=true 时应挂上 ${LOOKUP_TOOL}（实际 ${JSON.stringify(on.seen.at(-1)?.toolNames)}）`)
    } finally { await on.core.dispose(); on.mods.dispose(); on.fake.dispose() }

    // kill switch：env 关掉时即便配置开着也不挂
    const prevEnv = process.env.QQHUB_GROUP_WEB_QA
    process.env.QQHUB_GROUP_WEB_QA = 'off'
    const killed = await pipelineFixture({ webQa: { enabled: true, perHour: 6, timeoutMs: 15000 }, web })
    try {
      await killed.core.dispatchLegacyEventSettled(killed.grp(9003, '555', '在吗', true))
      assert.equal(killed.seen.some((t) => t.toolNames.includes(LOOKUP_TOOL)), false, 'QQHUB_GROUP_WEB_QA=off 必须真的不挂')
    } finally {
      if (prevEnv === undefined) delete process.env.QQHUB_GROUP_WEB_QA
      else process.env.QQHUB_GROUP_WEB_QA = prevEnv
      await killed.core.dispose(); killed.mods.dispose(); killed.fake.dispose()
    }
  } finally {
    if (prev === undefined) delete process.env.DSH_QQ_HUB_DATA_DIR
    else process.env.DSH_QQ_HUB_DATA_DIR = prev
    rmSync(dir, { recursive: true, force: true })
  }
})

test('活动证据保留完整主回合超时，结束证据五分钟清理并中止 controller', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 })
  const turns = createLookupTurns()
  const record = turns.begin('long', 'group:long', 'hub-long', 600_000)
  record.queries.add('public query')
  turns.observe({ id: 'long' }, { type: 'turn/start', data: { turn: 1 } })
  t.mock.timers.tick(5 * 60_000 + 1)
  assert.equal(turns.active(record), true, '主模型静默超过旧五分钟窗口仍保留')
  turns.observe({ id: 'long' }, { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: 'answer' }] } } })
  turns.observe({ id: 'long' }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  const recovery = { chatId: 'group:long', turnId: 'hub-long', sessionId: 'long' }
  t.mock.timers.tick(5 * 60_000 - 1)
  assert.equal(turns.forRecovery(recovery), record, '结束证据在五分钟前仍保留')
  t.mock.timers.tick(1)
  assert.equal(turns.forRecovery(recovery), null, '结束证据到五分钟后清理')
  assert.equal(record.controller.signal.aborted, true)
  turns.dispose()
})

test('失败的已发起 search 消耗小时和单轮次数', async () => {
  let calls = 0
  const m = loadModule({
    cfg: cfgWith({ enabled: true, perHour: 2, perTurn: 3, cacheSeconds: 0 }),
    web: OK_WEB({ search: async () => { calls++; throw Object.assign(new Error('unavailable'), { code: 'ECONNRESET' }) } }),
  })
  assert.equal((await m.tool.execute({ query: 'first public query' })).code, 'network')
  assert.equal((await m.tool.execute({ query: 'second public query' })).code, 'network')
  assert.equal((await m.tool.execute({ query: 'third public query' })).code, 'quota')
  assert.equal(calls, 2, '失败请求不得突破 perHour')
  m.dispose()
  const limited = loadModule({
    cfg: cfgWith({ enabled: true, perHour: 6, perTurn: 1, cacheSeconds: 0 }),
    web: OK_WEB({ search: async () => { throw new Error('unavailable') } }),
  })
  assert.equal((await limited.tool.execute({ query: 'first public query' })).code, 'network')
  assert.equal((await limited.tool.execute({ query: 'second public query' })).code, 'perTurn')
  limited.dispose()
})

test('查询隐私固定失败码且 web.search 从未收到私密输入', async () => {
  const seen = []
  const m = loadModule({
    cfg: cfgWith({ enabled: true, perHour: 6, perTurn: 3 }),
    web: OK_WEB({ search: async (args) => { seen.push(args.query); return { sources: [], truncated: false } } }),
  })
  for (const query of [
    '联系 test@example.com',
    '打开 https://example.com/path?token=abc123',
    '验证码 13800138000', // pii-scan:ignore 测试假号
    '账号密码=abc123secret',
    '2026-12-22 13800138000 群友：今晚开黑', // pii-scan:ignore 测试假号
    '群友1：在吗\n群友2：在',
    '公开产品查询 ' + 'keyword '.repeat(20) + 'test@example.com',
    '号码 ' + '1'.repeat(9),
  ]) assert.equal((await m.tool.execute({ query })).code, 'privacy', query)
  assert.equal((await m.tool.execute({ query: '公开账号政策怎么规定' })).ok, true)
  assert.deepEqual(seen, ['公开账号政策怎么规定'])
  m.dispose()
})

test('试搜探活和搜索都收到 lifetime/timeout AbortSignal', async () => {
  let readySignal, searchSignal
  const m = loadModule({
    cfg: cfgWith({ enabled: true, timeoutMs: 15000 }),
    web: OK_WEB({
      searchReady: async (_provider, signal) => { readySignal = signal; return true },
      search: async (_args, signal) => { searchSignal = signal; return { sources: [], truncated: false } },
    }),
  })
  await m.routes.get('/web-lookup/test').handler({ body: { query: 'public test' } })
  assert.ok(readySignal instanceof AbortSignal)
  assert.ok(searchSignal instanceof AbortSignal)
  m.dispose()
  assert.equal(readySignal.aborted, true)
  assert.equal(searchSignal.aborted, true)
})

test('统计重复 begin 幂等，finish 先结算在途搜索计时', () => {
  let now = 100
  const stats = createLookupStats(() => now)
  const first = { chatId: 'group:123456', turnId: 'same', plan: { query: 'public' }, searchTimers: new Set() }
  stats.begin(first)
  const timer = { started: now, settled: false, settle() { this.settled = true; first.counts.searchMs += now - this.started } }
  first.searchTimers.add(timer)
  now = 180
  const current = { chatId: first.chatId, turnId: first.turnId, plan: first.plan, searchTimers: new Set() }
  stats.begin(current)
  assert.equal(current.counts, first.counts)
  assert.equal(current.counts.eligible, 1)
  stats.finish({ chatId: first.chatId, turnId: first.turnId })
  assert.equal(stats.snapshot().total.turns, 1)
  assert.equal(stats.snapshot().total.searchMs, 80)
})

test('结束后的迟到工具调用不检索，也不消耗小时预算', async () => {
  const calls = []
  const m = loadModule({
    cfg: cfgWith({ enabled: true, perHour: 1, timeoutMs: 15000 }),
    web: OK_WEB({ search: async (args) => { calls.push(args); return { sources: [], truncated: false } } }),
  })
  m.emitTurnEnd()
  const late = await m.tool.execute({ query: '迟到查询' })
  assert.equal(late.ok, false)
  assert.match(late.message, /本轮已结束/)
  assert.deepEqual(calls, [])
  m.start(2)
  const current = await m.tool.execute({ query: '正常查询' })
  assert.equal(current.ok, true)
  assert.equal(calls.length, 1)
})

test('⑥ 内容型工具名单里包含 qq_web_lookup（让查完的回答走报告排版）', () => {
  const core = readFileSync(join(ROOT, 'src/host/modular-core.js'), 'utf8')
  const line = core.split('\n').find((l) => l.includes('const CONTENT_TOOL_RE'))
  assert.ok(line, 'CONTENT_TOOL_RE 仍然存在')
  assert.match(line, /qq_web_lookup/, 'M3 要把只读检索算进「内容型工具」，否则查完仍会被拆碎')
})

// ---------- ⑨ 溯源守卫（fact-guard）：检索后回复的硬事实必须能在结果或本轮用户输入里找到出处 ----------
const FACT_WEB = (over = {}) => ({
  searchReady: async () => true,
  search: async () => ({
    content: '',
    sources: [
      { title: 'GLM-4.6 发布', url: 'https://example.com/glm', snippet: '智谱于 11月17日 发布 GLM-4.6。', publishedAt: '2026-11-17' },
    ],
    truncated: false,
  }),
  ...over,
})
const FACT_CFG = (factGuard) => cfgWith({ enabled: true, perHour: 6, perTurn: 2, timeoutMs: 15000, ...(factGuard ? { factGuard } : {}) })

test('⑨ 有出处的型号/日期：原样放行', async () => {
  const m = loadModule({ cfg: FACT_CFG(), web: FACT_WEB() })
  const r = await m.tool.execute({ query: 'GLM 最新' }, {})
  assert.equal(r.ok, true)
  const raw = '智谱 11月17日 发布了 GLM-4.6，主打agent能力'
  m.complete(raw, 1)
  const out = m.emitReply(raw, { userText: 'GLM最新是哪个' })
  assert.equal(out, '智谱 11月17日 发布了 GLM-4.6，主打agent能力', '型号和日期都在检索结果里，不该拦')
})

test('⑨ Claude Fable 幻觉（报告真实事故）：整条替换成诚实话', async () => {
  const m = loadModule({ cfg: FACT_CFG(), web: FACT_WEB() }) // 结果里只有 GLM，没有 Fable
  await m.tool.execute({ query: 'Claude 最新模型' }, {})
  const raw = 'Latest Claude model: Claude Fable 5.2 launched Nov 9, 2026'
  m.complete(raw, 1)
  const out = m.emitReply(raw, { userText: 'Claude最新模型' })
  assert.equal(out, '这个我没查到确切出处，怕给你说错，先不乱编', 'Fable 5.2 溯源不到，必须拦')
})

test('⑨ 复述用户输入里的型号：放行（用户自己提到的算证据）', async () => {
  const m = loadModule({ cfg: FACT_CFG(), web: FACT_WEB() })
  await m.tool.execute({ query: '对比' }, {})
  const raw = '你说的 GPT-6.2 和 GLM-4.6 里，GLM-4.6 是 11月17日 发的'
  m.complete(raw, 1)
  const out = m.emitReply(raw, { userText: 'GPT-6.2 和 GLM-4.6 哪个新' })
  assert.match(out, /GPT-6.2/, 'GPT-6.2 来自用户输入，不该误判为幻觉')
})

test('⑨ 本轮没检索：不启用溯源（避免误伤无关回合）', () => {
  const m = loadModule({ cfg: FACT_CFG(), web: FACT_WEB() })
  const out = m.emitReply('随便提一嘴 Fable 5.2', { userText: '' })
  assert.equal(out, '随便提一嘴 Fable 5.2', '没检索时守卫不该生效')
})

test('⑨ mode=log 只记日志不拦截；enabled=false 关闭', async () => {
  const logMode = loadModule({ cfg: FACT_CFG({ mode: 'log' }), web: FACT_WEB() })
  await logMode.tool.execute({ query: 'Claude 最新' }, {})
  logMode.complete('Claude Fable 5.2', 1)
  assert.equal(logMode.emitReply('Claude Fable 5.2', { userText: '' }), 'Claude Fable 5.2', 'log 模式只告警不拦截')

  const offMode = loadModule({ cfg: FACT_CFG({ enabled: false }), web: FACT_WEB() })
  await offMode.tool.execute({ query: 'Claude 最新' }, {})
  offMode.complete('Claude Fable 5.2', 1)
  assert.equal(offMode.emitReply('Claude Fable 5.2', { userText: '' }), 'Claude Fable 5.2', 'enabled=false 关闭守卫')
})

test('⑨ [沉默] 与空文本不触发溯源', async () => {
  const m = loadModule({ cfg: FACT_CFG(), web: FACT_WEB() })
  await m.tool.execute({ query: 'Claude 最新' }, {})
  m.complete('[沉默]', 1)
  assert.equal(m.emitReply('[沉默]', { userText: '' }), '[沉默]')
  assert.equal(m.emitReply('Fable 5.2'), 'Fable 5.2')
})

const latestQuestion = { userText: '目前最新模型是哪一个？' }

test('20:46 报告顺序冲突：依执行轨迹回放 T3 两查、T4 未查、T5 再查，分别核对原文和实发', async () => {
  // open-issues 摘要将 T3 记为未查；执行报告有两次工具返回。night 汇总记录了旧版 T3 网关实发兜底。
  // Queries 按执行报告原文回放；搜索结果只显示了截断摘录，因此下方带 URL 的摘要为合成最小来源，非底座原文。
  const replay = [
    { turn: 3, question: 'openai有什么模型？现在还可以用的', queries: [
      'OpenAI latest models December 2026 GPT lineup available',
      'ChatGPT 现有模型 GPT-6 Luna Astra 2026年12月 怎么选',
    ], sources: [
      'GPT-6 Astra、Sol、Luna 可用。',
      'GPT-Image-2 是图像模型。',
    ], raw: '现在主力就是 GPT-6 一家：Astra 干硬活旗舰，Sol 日常高效款，Luna 免费默认|||图像那边是 GPT-Image-2|||老模型像 4o、o1 那些都在陆续退场了',
      historicalDelivery: '这个我没查到确切出处，怕给你说错，先不乱编' },
    { turn: 4, question: '6.几？', queries: [], sources: [], raw: '6.1 Sol 和 6 Astra|||Luna 是免费那个 不带小数' },
    { turn: 5, question: '才6.1吗？不对吧', queries: ['OpenAI newest model December 2026 GPT-6.2 GPT-7 release'],
      sources: ['GPT-6.2 Astra and Sol, ChatGPT Work and Codex'],
      raw: '行吧我记岔了 已经到 6.2 了|||Astra 是旗舰 Sol 是日常款 都在 ChatGPT Work 和 Codex 里|||GPT-7 那边听说在憋 但还没正式发' },
  ]
  const queries = []
  const web = FACT_WEB({ search: async ({ query }) => {
    queries.push(query)
    const source = replay.flatMap((step) => step.queries.map((q, index) => [q, step.sources[index]])).find(([q]) => q === query)?.[1]
    return { sources: source ? [{ title: 'OpenAI model information', url: 'https://example.com/releases', snippet: source }] : [] }
  } })
  const cfg = { ...FACT_CFG(), reply: { maxBubbles: 3, groupMaxChars: 240 } }
  const m = loadModule({ cfg, web })
  const sent = []
  const delivery = createReplyDelivery({
    getConfig: () => cfg, log, hooks: { reply: m.emitReply }, groups: { noteSpeak: noop, noteSpokeInGroup: noop }, sleep: noop,
    sendText: async (_chatId, text) => { sent.push(text); return { message_id: sent.length } },
  })
  const deliveries = []
  for (const { turn, question, queries: turnQueries, raw } of replay) {
    const turnId = `qq-turn-${turn}`
    m.start(turn, { turnId })
    for (const query of turnQueries) assert.ok((await m.tool.execute({ query })).ok)
    m.complete(raw, turn)
    const receipt = await delivery.deliverNow('group:777', raw, { userText: question, own: true, turnId, refs: {}, forceReport: turnQueries.length > 0 })
    assert.equal(receipt.state, 'sent')
    assert.equal(receipt.delivered, sent.length)
    deliveries.push(sent.splice(0))
    m.moduleEvent('group/result', { chatId: 'group:777', turnId, state: receipt.state })
  }
  assert.deepEqual(queries, replay.flatMap((step) => step.queries))
  assert.deepEqual(deliveries[0], replay[0].raw.split('|||'))
  assert.ok(!deliveries[0].includes(replay[0].historicalDelivery))
  assert.match(replay[1].raw, /6\.1 Sol/)
  assert.match(deliveries[1].join(' '), /还没查到/)
  assert.doesNotMatch(deliveries[1].join(' '), /6\.1 Sol/)
  assert.deepEqual(deliveries[2].slice(0, 2), replay[2].raw.split('|||').slice(0, 2))
  assert.match(deliveries[2].at(-1), /GPT-7.*没有确切出处/)
})

test('错误、取消、空回复与跳过投递的群回合都释放证据', async () => {
  const raw = 'GLM-4.6 已经上线'
  for (const end of ['error', 'cancelled', 'empty-reply', 'reply-drift', 'reply-blocked', 'partial', 'unknown', 'sent']) {
    const m = loadModule({ cfg: FACT_CFG(), web: FACT_WEB() })
    await m.tool.execute({ query: 'GLM' })
    if (end === 'empty-reply') m.complete('', 1)
    else if (['error', 'cancelled'].includes(end)) m.sessionEvent('turn/end', { turn: 1, reason: { kind: end } })
    else {
      m.complete(raw, 1)
      if (end === 'sent') assert.equal(m.emitReply(raw, latestQuestion), raw, '成功投递先消费本轮来源')
      m.moduleEvent('group/result', { chatId: 'group:777', turnId: 'qq-turn-1', state: end === 'sent' ? 'sent' : ['partial', 'unknown'].includes(end) ? end : 'skipped', reason: end })
    }
    assert.match(m.emitReply(raw, latestQuestion), /还没查到/, end)
  }
})

test('检索在取消后返回，不能把旧来源写进新一轮', async () => {
  let resolveSearch, started
  const called = new Promise((resolve) => { started = resolve })
  const pending = new Promise((resolve) => { resolveSearch = resolve })
  let searchCount = 0
  const m = loadModule({ cfg: FACT_CFG(), web: FACT_WEB({ search: async () => {
    if (searchCount++ === 0) { started(); return pending }
    return { sources: [] }
  } }) })
  const lookup = m.tool.execute({ query: 'GLM' })
  await called
  m.sessionEvent('turn/end', { turn: 1, reason: { kind: 'aborted' } })
  m.start(2)
  resolveSearch({ sources: [{ title: 'GLM-4.6', url: 'https://example.com/old' }] })
  await lookup
  const next = await m.tool.execute({ query: 'GLM 最新版本' })
  assert.equal(next.ok, true, '新轮仍可用查询额度，旧轮请求不能占用它')
  m.complete('GLM-4.6 已上线', 2)
  assert.match(m.emitReply('GLM-4.6 已上线', latestQuestion), /还没查到/, '迟到来源不得挂到新轮')
})

test('带回合 ID 的宿主精确消费；错轮和无回合 ID 的旁路投递均不消耗来源', async () => {
  const m = loadModule({ cfg: FACT_CFG(), web: FACT_WEB() })
  m.start(2, { turnId: 'hub-2' })
  await m.tool.execute({ query: 'GLM' })
  m.complete('GLM-4.6 已上线', 2)
  m.moduleEvent('group/result', { chatId: 'group:777', turnId: 'hub-1', state: 'skipped', reason: 'reply-drift' })
  for (const turnId of [undefined, 'hub-1']) {
    assert.match(m.emitReply('GLM-4.6 已上线', { ...latestQuestion, turnId }), /还没查到/)
  }
  assert.equal(m.emitReply('GLM-4.6 已上线', { ...latestQuestion, turnId: 'hub-2' }), 'GLM-4.6 已上线')
})

test('回合证据按 session/chat 隔离，忽略旧 turn 事件，reply 仅消费一次', () => {
  const turns = createLookupTurns()
  const record = turns.begin('s1', 'group:1', 'hub-1')
  record.queries.add('first')
  turns.observe({ id: 's1' }, { type: 'turn/start', data: { turn: 8 } })
  turns.observe({ id: 's1' }, { type: 'assistant/message', data: { turn: 7, message: { content: [{ type: 'text', text: 'stale' }] } } })
  turns.observe({ id: 's1' }, { type: 'assistant/message', data: { turn: 8, message: { content: [{ type: 'text', text: 'answer' }] } } })
  turns.observe({ id: 's1' }, { type: 'turn/end', data: { turn: 7, reason: { kind: 'completed' } } })
  turns.observe({ id: 's1' }, { type: 'turn/end', data: { turn: 8, reason: { kind: 'completed' } } })
  assert.equal(turns.take({ chatId: 'group:2', turnId: 'hub-1' }, 'answer'), null, '不同 chat 不可消费')
  assert.equal(turns.take({ chatId: 'group:1', turnId: 'hub-2' }, 'answer'), null, '错的调度器 turn ID 不可消费')
  assert.equal(turns.take({ chatId: 'group:1', turnId: 'hub-1' }, 'paraphrase'), record, '带调度器 turn ID 时由身份精确关联，不依赖正文形状')
  assert.equal(turns.take({ chatId: 'group:1', turnId: 'hub-1' }, 'answer'), null, '同一来源不能重复消费')

  const legacy = turns.begin('s2', 'group:2')
  legacy.queries.add('legacy')
  turns.observe({ id: 's2' }, { type: 'turn/start', data: { turn: 3 } })
  turns.observe({ id: 's2' }, { type: 'assistant/message', data: { turn: 3, message: { content: [{ type: 'text', text: 'answer' }] } } })
  turns.observe({ id: 's2' }, { type: 'turn/end', data: { turn: 3, reason: { kind: 'completed' } } })
  assert.equal(turns.take({ chatId: 'group:2' }, 'a paraphrase ending in answer'), null, '旧宿主无 turn ID 时必须正文全等')
  assert.equal(turns.take({ chatId: 'group:2' }, 'answer'), legacy)
  const ended = turns.begin('s3', 'group:3', 'hub-3', 600_000)
  ended.plan = { query: 'public query' }
  const controller = ended.controller
  turns.observe({ id: 's3' }, { type: 'turn/start', data: { turn: 1 } })
  turns.observe({ id: 's3' }, { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: 'finished' }] } } })
  turns.observe({ id: 's3' }, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  assert.ok(turns.forRecovery({ chatId: 'group:3', turnId: 'hub-3', sessionId: 's3' }))
  assert.equal(controller.signal.aborted, false)
  turns.finish({ chatId: 'group:3', turnId: 'hub-3' })
  assert.equal(controller.signal.aborted, true, '结束清理关闭并中止 controller')

  turns.dispose()
})

test('同一 QQ 回合内的 DSH 子轮次保留限额和已收集来源', () => {
  const turns = createLookupTurns()
  const record = turns.begin('s1', 'group:1', 'hub-1')
  record.queries.add('first')
  record.sources.push('source one')
  turns.observe({ id: 's1' }, { type: 'turn/start', data: { turn: 8 } })
  turns.observe({ id: 's1' }, { type: 'assistant/message', data: { turn: 8, message: { content: [{ type: 'text', text: 'first step' }] } } })
  turns.observe({ id: 's1' }, { type: 'turn/start', data: { turn: 9 } })
  assert.equal(turns.forTool('s1', 'group:1'), record)
  assert.deepEqual([...record.queries], ['first'])
  assert.deepEqual(record.sources, ['source one'])
  turns.observe({ id: 's1' }, { type: 'assistant/message', data: { turn: 9, message: { content: [{ type: 'text', text: 'final answer' }] } } })
  turns.observe({ id: 's1' }, { type: 'turn/end', data: { turn: 9, reason: { kind: 'completed' } } })
  assert.equal(turns.take({ chatId: 'group:1', turnId: 'hub-1' }, 'final answer'), record)
  turns.dispose()
})

test('旧宿主含 tool-call 的中间 assistant 文本不作为投递候选，最终已提交正文仍可消费', () => {
  const turns = createLookupTurns()
  const record = turns.begin('s1', 'group:1')
  record.queries.add('lookup')
  turns.observe({ id: 's1' }, { type: 'turn/start', data: { turn: 8 } })
  turns.observe({ id: 's1' }, { type: 'tool/call', data: { turn: 8, name: 'web_lookup' } })
  turns.observe({ id: 's1' }, { type: 'assistant/message', data: { turn: 8, message: { content: [
    { type: 'text', text: '我查一下，稍等' },
    { type: 'tool-call', id: 'lookup-1', name: 'web_lookup', input: {} },
  ] } } })
  turns.observe({ id: 's1' }, { type: 'turn/start', data: { turn: 9 } })
  assert.equal(record.committedTexts.length, 0, '带工具调用的 step 正文不能作为旧宿主投递候选')
  assert.equal(turns.take({ chatId: 'group:1' }, '我查一下，稍等'), null, '中间工具步文本不能消耗来源')
  turns.observe({ id: 's1' }, { type: 'assistant/message', data: { turn: 9, message: { content: [{ type: 'text', text: '查到了，答案在这里' }] } } })
  turns.observe({ id: 's1' }, { type: 'turn/end', data: { turn: 9, reason: { kind: 'completed' } } })
  assert.equal(turns.take({ chatId: 'group:1' }, '我查一下，稍等'), null, '中间文本不能在完成后冒充最终正文')
  assert.equal(turns.take({ chatId: 'group:1' }, '查到了，答案在这里'), record, '拒绝中间文本后，最终已提交步骤仍应消费本轮来源')
  turns.dispose()
})

test('旧宿主同群回合串行时，只接受实际 DSH 子轮正文的精确拼接', () => {
  const turns = createLookupTurns()
  const record = turns.begin('s1', 'group:1')
  record.queries.add('first')
  turns.observe({ id: 's1' }, { type: 'turn/start', data: { turn: 8 } })
  turns.observe({ id: 's1' }, { type: 'assistant/message', data: { turn: 8, message: { content: [{ type: 'text', text: 'first step' }] } } })
  turns.observe({ id: 's1' }, { type: 'turn/start', data: { turn: 9 } })
  turns.observe({ id: 's1' }, { type: 'assistant/message', data: { turn: 9, message: { content: [{ type: 'text', text: 'answer' }] } } })
  turns.observe({ id: 's1' }, { type: 'turn/end', data: { turn: 9, reason: { kind: 'completed' } } })
  assert.equal(turns.take({ chatId: 'group:1' }, 'unrelated text'), null)
  assert.equal(turns.take({ chatId: 'group:1' }, 'steered text|||answer'), null, '旁路插入的正文不能消费来源')
  assert.equal(turns.take({ chatId: 'group:1' }, 'first step|||answer'), record)
  turns.dispose()
})

test('时效问题未查、无来源概览、日常闲聊和澄清问题', async () => {
  const m = loadModule({ cfg: FACT_CFG(), web: FACT_WEB({ search: async () => ({ content: 'GLM-4.6', sources: [] }) }) })
  assert.match(m.emitReply('GLM-4.6 已上线', latestQuestion), /还没查到/)
  assert.equal(m.emitReply('你想问哪家？', latestQuestion), '你想问哪家？')
  assert.equal(m.emitReply('我最近也在玩 GLM-4.6', { userText: '最近在忙什么？' }), '我最近也在玩 GLM-4.6')
  await m.tool.execute({ query: 'GLM' })
  m.complete('GLM-4.6 已上线', 1)
  assert.match(m.emitReply('GLM-4.6 已上线', latestQuestion), /还没查到/)
})

// ---------- 1.1.0：失败分档 + 同词短缓存 + 面板接口 ----------
// 背景：以前所有失败都塌成同一句「当前环境没配好联网检索」，模型分不清该换词重试
// 还是该闭嘴；群里同一个问题被几个人连着问时，每次都真打一次底座、每次都吃额度。

const counted = (seen) => OK_WEB({ search: async (args) => { seen.push(args); return OK_WEB().search() } })

test('⑩ 分档：每个闸门都带自己的 code', async () => {
  const off = loadModule({ cfg: cfgWith({ enabled: false }), web: OK_WEB() })
  assert.equal(off.tool, undefined, '总开关关着就不挂工具')

  const on = loadModule({ cfg: cfgWith({ enabled: true, perHour: 6, perTurn: 2, timeoutMs: 15000, cacheSeconds: 0 }), web: OK_WEB() })
  assert.equal((await on.tool.execute({ query: '   ' }, { })).code, 'blank')

  const first = await on.tool.execute({ query: 'iPhone 17e 二手' }, { })
  assert.equal(first.code, 'ok')
  const dup = await on.tool.execute({ query: 'iPhone 17e 二手' }, { })
  assert.equal(dup.code, 'dup', '同词第二次仍然被拦（缓存关掉时）')
  assert.equal((await on.tool.execute({ query: 'iPhone 17e 全新' }, { })).code, 'ok', '换词放行')
  assert.equal((await on.tool.execute({ query: '第三个词' }, { })).code, 'perTurn', '单轮 2 次用完')
})

test('⑩ 未就绪 / 超时 / 连不上 / 没服务：四种码，别再混成一句', async () => {
  const notReady = loadModule({ cfg: cfgWith({ enabled: true, perHour: 6, timeoutMs: 15000 }), web: OK_WEB({ searchReady: async () => false }) })
  assert.equal((await notReady.tool.execute({ query: '甲' }, { })).code, 'ready')

  const slow = loadModule({
    cfg: cfgWith({ enabled: true, perHour: 6, timeoutMs: 300 }),
    web: OK_WEB({ search: () => new Promise(() => { }) }),
  })
  assert.equal((await slow.tool.execute({ query: '乙' }, { })).code, 'timeout')

  const boom = loadModule({
    cfg: cfgWith({ enabled: true, perHour: 6, timeoutMs: 15000 }),
    web: OK_WEB({ search: async () => { const e = new Error('boom'); e.code = 'ECONNRESET'; throw e } }),
  })
  assert.equal((await boom.tool.execute({ query: '丙' }, { })).code, 'network')

  const noWeb = loadModule({ cfg: cfgWith({ enabled: true, perHour: 6, timeoutMs: 15000 }), web: null })
  assert.equal((await noWeb.tool.execute({ query: '丁' }, { })).code, 'setup')

  const noProvider = loadModule({
    cfg: cfgWith({ enabled: true, perHour: 6, timeoutMs: 15000 }),
    web: OK_WEB({ search: async () => { const e = new Error('x'); e.code = 'WEB_PROVIDER_NOT_CONFIGURED'; throw e } }),
  })
  assert.equal((await noProvider.tool.execute({ query: '戊' }, { })).code, 'setup', 'WebError 家族算没配好')
})

test('⑩ 额度用尽：quota 且明确要求「说没法核实」', async () => {
  const m = loadModule({ cfg: cfgWith({ enabled: true, perHour: 1, perTurn: 3, timeoutMs: 15000, cacheSeconds: 0 }), web: OK_WEB() })
  assert.equal((await m.tool.execute({ query: '一号' }, { })).ok, true)
  const r = await m.tool.execute({ query: '二号' }, { })
  assert.equal(r.code, 'quota')
  assert.match(r.message, /没法核实/)
})

test('⑪ 同词缓存：60 秒内复用，不打底座、不占额度、证据照样算本轮', async () => {
  const seen = []
  const m = loadModule({ cfg: cfgWith({ enabled: true, perHour: 1, perTurn: 3, timeoutMs: 15000 }), web: counted(seen) })

  const first = await m.tool.execute({ query: 'iPhone 17e 二手' }, { })
  assert.equal(first.code, 'ok')
  assert.equal(seen.length, 1)

  const again = await m.tool.execute({ query: 'iPhone 17e 二手' }, { })
  assert.equal(again.ok, true)
  assert.equal(again.code, 'cached')
  assert.equal(seen.length, 1, '命中缓存不许再打底座')
  assert.match(again.message, /刚才查过的同一个词/)
  assert.match(again.message, /example\.com\/a/, '复用上次的围栏结果')

  const other = await m.tool.execute({ query: '换个词' }, { })
  assert.equal(other.code, 'quota', '缓存命中不占额度：撞上限的是换词这一次')
})

test('⑪ cacheSeconds=0 关掉缓存：下一轮同一个词重新打底座', async () => {
  const seen = []
  const m = loadModule({ cfg: cfgWith({ enabled: true, perHour: 6, perTurn: 3, timeoutMs: 15000, cacheSeconds: 0 }), web: counted(seen) })
  await m.tool.execute({ query: '同词' }, { })
  m.emitTurnEnd()
  m.start(2)
  await m.tool.execute({ query: '同词' }, { })
  assert.equal(seen.length, 2, '缓存关着，换一轮同一个词还是要真查')
})

test('⑫ 面板 status：没 web 服务时说清楚，就绪时报限额', async () => {
  const off = loadModule({ cfg: cfgWith({ enabled: true }), web: null })
  const bad = await off.routes.get('/web-lookup/status').handler({ })
  assert.equal(bad.ok, true)
  assert.equal(bad.hasService, false)
  assert.equal(bad.ready, false)
  assert.match(bad.detail, /web 服务/)
  assert.equal(off.routes.get('/web-lookup/status').opts.sideEffect, false, '状态接口只读')

  const on = loadModule({ cfg: cfgWith({ enabled: true, perHour: 9, perTurn: 2, timeoutMs: 20000, cacheSeconds: 120 }), web: OK_WEB() })
  const ok = await on.routes.get('/web-lookup/status').handler({ })
  assert.equal(ok.ready, true)
  assert.equal(ok.perHour, 9)
  assert.equal(ok.cacheSeconds, 120)
})

test('⑫ 面板 test：未配置返回 setup；成功返回 items；不写缓存、不计额度', async () => {
  const off = loadModule({ cfg: cfgWith({ enabled: false }), web: null })
  const bad = await off.routes.get('/web-lookup/test').handler({ body: { query: '随便' } })
  assert.equal(bad.ok, false)
  assert.equal(bad.code, 'setup')

  const seen = []
  const m = loadModule({ cfg: cfgWith({ enabled: true, perHour: 1, timeoutMs: 15000 }), web: counted(seen) })
  const ok = await m.routes.get('/web-lookup/test').handler({ body: { query: 'iPhone 17e 二手' } })
  assert.equal(ok.ok, true)
  assert.equal(ok.code, 'ok')
  assert.equal(ok.items.length, 2)
  assert.equal(ok.items[0].url, 'https://example.com/a')
  assert.equal(m.routes.get('/web-lookup/test').opts.sideEffect, true, '试搜会花上游额度')

  // 试搜不写缓存：紧接着用同一个词走工具，仍然要真查一次
  await m.tool.execute({ query: 'iPhone 17e 二手' }, { })
  assert.equal(seen.length, 2)

  const blank = await m.routes.get('/web-lookup/test').handler({ body: { query: '   ' } })
  assert.equal(blank.code, 'blank')
  assert.equal(seen.length, 2, '空查询不打扰底座')
})

test('⑬ cacheSeconds 归一化：默认 60，范围 0~300', async () => {
  const { normalize } = await import('../src/core/config.js')
  assert.equal(normalize({ }).group.webQa.cacheSeconds, 60)
  assert.equal(normalize({ group: { webQa: { cacheSeconds: 0 } } }).group.webQa.cacheSeconds, 0)
  assert.equal(normalize({ group: { webQa: { cacheSeconds: 999 } } }).group.webQa.cacheSeconds, 300)
  assert.equal(normalize({ group: { webQa: { cacheSeconds: -3 } } }).group.webQa.cacheSeconds, 0)
})


test('群真实回合：均衡档短追问先检索，积极档单次补救后实际发送', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'web-lookup-intent-'))
  const prev = process.env.DSH_QQ_HUB_DATA_DIR
  process.env.DSH_QQ_HUB_DATA_DIR = dir
  try {
    for (const mode of ['balanced', 'proactive']) {
      const queries = []
      const asks = []
      const web = OK_WEB({ search: async ({ query }) => {
        queries.push(query)
        return { sources: [{ title: 'Google Gemini student offer', url: 'https://example.com/support', snippet: '学生优惠需要满足资格条件，资格有效期以官方条款为准。' }] }
      } })
      const f = await pipelineFixture({
        webQa: { enabled: true, mode, perHour: 1, perTurn: 2 },
        brain: mode === 'proactive' ? async () => '具体机制没研究过 不瞎编' : undefined,
        web,
        modelAnswer: async (input) => { asks.push(input); return '学生优惠需要满足资格条件，具体有效期看官方条款。' },
      })
      try {
        assert.equal(typeof f.mods.use('web-lookup').recover, 'function')
        await f.core.dispatchLegacyEventSettled(f.grp(9101, '555', 'Google Gemini 学生认证'))
        await f.core.dispatchLegacyEventSettled(f.grp(9102, '555', '啊，咋掉的，我了解一下', true))
        assert.ok(f.seen.some(({ text }) => text.includes('本轮查证提醒')), JSON.stringify(f.seen))
        assert.equal(queries.length, 1, mode)
        assert.equal(queries[0], 'Google Gemini student verification eligibility expiration official support')
        assert.ok(f.sent.length > 0, mode + ' 应实际投递')
        const status = await f.mods.handle('/qq-hub/api/web-lookup/status', {})
        if (mode === 'proactive') {
          assert.equal(asks.length, 1)
          assert.ok(f.sent.some(({ message }) => JSON.stringify(message).includes('具体有效期看官方条款')))
          assert.doesNotMatch(asks[0].text, /555|咋掉的/)
          assert.equal(status.stats.total.recoveries, 1)
          assert.equal(status.stats.total.corrected, 1)
        } else {
          assert.equal(asks.length, 0)
          assert.equal(status.stats.total.calls, 1)
        }
        assert.equal(status.stats.total.covered, 1)
        assert.doesNotMatch(JSON.stringify(status.stats), /group:777|咋掉的/)
      } finally { await f.core.dispose(); f.mods.dispose(); f.fake.dispose() }
    }
  } finally {
    if (prev === undefined) delete process.env.DSH_QQ_HUB_DATA_DIR
    else process.env.DSH_QQ_HUB_DATA_DIR = prev
    rmSync(dir, { recursive: true, force: true })
  }
})

test('小时额度在探活前预占，未就绪释放，取消立即中止且迟到结果不缓存', async () => {
  let ready, entered, resolveSearch
  const started = new Promise((resolve) => { entered = resolve })
  const gate = new Promise((resolve) => { ready = resolve })
  let calls = 0
  let readyCount = 0
  const m = loadModule({
    cfg: cfgWith({ enabled: true, perHour: 1, perTurn: 3 }),
    web: OK_WEB({
      searchReady: () => ++readyCount === 1 ? gate : true,
      search: (_args, signal) => {
        calls++
        assert.equal(signal.aborted, false)
        entered(signal)
        return new Promise((resolve) => { resolveSearch = resolve })
      },
    }),
  })
  try {
    const first = m.tool.execute({ query: 'first' })
    assert.equal((await m.tool.execute({ query: 'second' })).code, 'quota')
    ready(false)
    assert.equal((await first).code, 'ready')
    const second = m.tool.execute({ query: 'second' })
    const signal = await started
    m.sessionEvent('turn/cancel', { turn: 1 })
    assert.equal(signal.aborted, true)
    assert.equal((await second).code, 'closed')
    resolveSearch({ sources: [{ title: 'stale', url: 'https://example.com/stale' }] })
    await Promise.resolve()
    const status = await m.routes.get('/web-lookup/status').handler({})
    assert.equal(status.cacheSize, 0)
    assert.equal(calls, 1)
    m.start(2)
    assert.equal((await m.tool.execute({ query: 'after cancelled search' })).code, 'quota', '已发起后取消仍占小时次数')
  } finally { m.dispose() }
})

test('积极补救只执行一次，取消和热卸载均丢弃迟到重写', async () => {
  for (const finish of ['cancel', 'dispose']) {
    let started, release
    const entered = new Promise((resolve) => { started = resolve })
    const pending = new Promise((resolve) => { release = resolve })
    const cfg = { ...cfgWith({ enabled: true, mode: 'proactive', perHour: 6 }), enabled: true, allow: { groups: ['777'] } }
    const m = loadModule({ cfg, web: OK_WEB(), ask: async () => { started(); return pending } })
    const controller = new AbortController()
    const chat = { kind: 'group', groupId: '777', chatId: 'group:777', userId: '555' }
    const info = { chat, chatId: chat.chatId, sessionId: 's1', turnId: 'recovery', remainingMs: 15000, signal: controller.signal }
    try {
      m.start(2, { turnId: info.turnId, groupQuestion: { text: 'Gemini 学生认证会不会掉' } })
      m.complete('具体机制没研究过 不瞎编', 2)
      const recovery = m.offs.recover('具体机制没研究过 不瞎编', info)
      await entered
      assert.equal(await m.offs.recover('具体机制没研究过 不瞎编', info), undefined)
      if (finish === 'cancel') controller.abort()
      else m.dispose()
      release('学生优惠取决于资格条件')
      assert.equal(await recovery, undefined, finish)
    } finally { m.dispose() }
  }
})
