// M3 回归：群只读联网检索 qq_web_lookup（默认关）。
//
// 计划书 v2.1 · M3 的硬约束逐条钉住：
//   ① 检索底座走**运行时探测** `dsh.get('web')`：绝不把 'web' 写进 src/host.js 的 inject
//      硬依赖（旧宿主/无 web 服务的宿主会让整个 qq-hub INACTIVE）；
//   ② enabled=false 或 QQHUB_GROUP_WEB_QA=off 时**不挂工具也不注规则**（零无意义 tool call）；
//      开启后按工具名常挂（不按轮动态增删，保 KV Cache）；
//   ③ 闸门在 execute 内部：每群每小时 perHour、单回合 1 次（turn/end 后解锁）、AbortSignal 超时；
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
import { createFakeDsh } from './helpers/fake-dsh.js'

const noop = () => {}
const log = { info: noop, warn: noop, debug: noop, error: noop, child: () => log }
const ROOT = join(import.meta.dirname, '..')

/** 最小 api 桩：真跑模块 setup()，捕获工具提供者 / 规则 / 上下文。 */
function loadModule({ cfg, web, hub = {}, envKeep = false } = {}) {
  const tools = []
  const rules = []
  const contexts = []
  const events = []
  const listeners = new Map()
  const api = {
    id: 'web-lookup',
    core: { hub: { modelFor: () => ({ provider: 'minimax', model: 'm-mix' }), ...hub }, onebot: { call: async () => ({}) } },
    dsh: { get: (name) => (name === 'web' ? web : null), on: (name, fn) => { listeners.set(name, fn); return () => listeners.delete(name) } },
    config: () => cfg,
    log,
    tool: (fn) => tools.push(fn),
    rule: (fn) => rules.push(fn),
    context: (fn) => contexts.push(fn),
    on: (name, fn) => { events.push([name, fn]); return noop },
    lazy: () => ({ addEvent: noop }),
    use: () => null,
  }
  const offs = webLookup.setup(api, {}) || []
  const groupChat = { chatId: 'group:777', kind: 'group', groupId: '777', userId: '', nickname: '' }
  const tool = tools.map((fn) => fn({ chat: groupChat, level: 'group', sessionId: 's1' })).find((t) => t?.name === LOOKUP_TOOL)
  const ruleText = rules.map((fn) => (typeof fn === 'function' ? fn('social', cfg) : fn)).filter(Boolean).join('\n')
  return {
    api,
    tool,
    ruleText,
    toolsCount: tools.length,
    emitEvent: (name, ...args) => listeners.get(name)?.(...args),
    emitTurnEnd: () => listeners.get('session/event')?.({ id: 's1' }, { type: 'turn/end', data: { reason: { kind: 'completed' } } }),
    emitReply: (text, info = {}) => {
      let cur = text
      for (const [name, fn] of events) {
        if (name !== 'reply') continue
        const r = fn(cur, { chatId: 'group:777', userText: '', ...info })
        if (r === null) return null
        if (typeof r === 'string') cur = r
      }
      return cur
    },
    offs,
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
    m.emitTurnEnd() // 每回合解锁一次
    const r = await m.tool.execute({ query: `问题 ${i}` }, {})
    assert.equal(r.ok, true, `前两次应放行：${JSON.stringify(r)}`)
  }
  m.emitTurnEnd()
  const denied = await m.tool.execute({ query: '问题 3' }, {})
  assert.equal(denied.ok, false, '超出每小时预算必须拒绝')
  assert.match(denied.message, /查太多|这会儿/, '拒绝要成人话')
  assert.equal(calls.length, 2, '被拒绝的配额请求不该再打底座')
})

test('③ 单回合最多 2 次：同词拒、换词放行、第三次拒，turn/end 后重置', async () => {
  const calls = []
  const web = OK_WEB({ search: async (args) => { calls.push(args); return { sources: [{ title: 'x', url: 'https://example.com/x', snippet: 'y' }], truncated: false } } })
  const m = loadModule({ cfg: cfgWith({ enabled: true, perHour: 10, perTurn: 2, timeoutMs: 15000 }), web })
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
  const fourth = await m.tool.execute({ query: '第四个问题' }, {})
  assert.equal(fourth.ok, true, 'turn/end 之后下一回合可以查')
})

test('④ query 清洗并截断到 ≤120 字（不把整段群聊流水外传）', async () => {
  const seen = []
  const web = OK_WEB({ search: async (args) => { seen.push(args.query); return { sources: [], truncated: false } } })
  const m = loadModule({ cfg: cfgWith({ enabled: true, perHour: 6, timeoutMs: 15000 }), web })
  const flood = Array.from({ length: 40 }, (_, i) => `群友${i}：这一句是水群流水第 ${i} 条`).join('\n')
  m.emitTurnEnd()
  await m.tool.execute({ query: flood }, {})
  assert.equal(seen.length, 1)
  assert.ok(seen[0].length <= 120, `query 必须截断到 120 字以内，实际 ${seen[0].length}`)
  assert.equal(/\s/.test(seen[0].trim()), true)
  assert.equal(sanitizeLookupQuery('   很多   空格\n换行  '), '很多 空格 换行', '空白折叠成单空格')
  assert.equal(sanitizeLookupQuery(''), '')
  assert.equal(sanitizeLookupQuery(null), '')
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
async function pipelineFixture({ webQa, web }) {
  const seen = []
  const fake = createFakeDsh({ brain: async ({ text, toolNames }) => { seen.push({ text, toolNames: toolNames || [] }); return '好' } })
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
    effect: (fn) => { try { fn?.() } catch {}; return () => {} },
    on: () => () => {},
    webServer: { register: () => () => {} },
    get: (name) => (name === 'web' ? web : null),
    logger: log,
  }
  const mods = createModules({
    ctx: dshCtx,
    core: { hub: {}, onebot: { call: async () => ({}) }, logger: log },
    getConfig: () => cfg,
    setConfig: () => {},
    logger: log,
    version: '1.5.3',
    builtins: [webLookup],
  })
  await mods.boot()
  const core = createModularCore({
    dsh: fake.ctx,
    onebot: { async call() { return { message_id: 1 } } },
    mods: { contextFor: async () => '', commands: () => [], use: () => null, emit: () => {} },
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
  return { core, fake, mods, seen, grp, cfg }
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
  const out = m.emitReply('智谱 11月17日 发布了 GLM-4.6，主打agent能力', { userText: 'GLM最新是哪个' })
  assert.equal(out, '智谱 11月17日 发布了 GLM-4.6，主打agent能力', '型号和日期都在检索结果里，不该拦')
})

test('⑨ Claude Fable 幻觉（报告真实事故）：整条替换成诚实话', async () => {
  const m = loadModule({ cfg: FACT_CFG(), web: FACT_WEB() }) // 结果里只有 GLM，没有 Fable
  await m.tool.execute({ query: 'Claude 最新模型' }, {})
  const out = m.emitReply('Latest Claude model: Claude Fable 5.2 launched Nov 9, 2026', { userText: 'Claude最新模型' })
  assert.equal(out, '这个我没查到确切出处，怕给你说错，先不乱编', 'Fable 5.2 溯源不到，必须拦')
})

test('⑨ 复述用户输入里的型号：放行（用户自己提到的算证据）', async () => {
  const m = loadModule({ cfg: FACT_CFG(), web: FACT_WEB() })
  await m.tool.execute({ query: '对比' }, {})
  const out = m.emitReply('你说的 GPT-6.2 和 GLM-4.6 里，GLM-4.6 是 11月17日 发的', { userText: 'GPT-6.2 和 GLM-4.6 哪个新' })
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
  assert.equal(logMode.emitReply('Claude Fable 5.2', { userText: '' }), 'Claude Fable 5.2', 'log 模式只告警不拦截')

  const offMode = loadModule({ cfg: FACT_CFG({ enabled: false }), web: FACT_WEB() })
  await offMode.tool.execute({ query: 'Claude 最新' }, {})
  assert.equal(offMode.emitReply('Claude Fable 5.2', { userText: '' }), 'Claude Fable 5.2', 'enabled=false 关闭守卫')
})

test('⑨ [沉默] 与空文本不触发溯源', async () => {
  const m = loadModule({ cfg: FACT_CFG(), web: FACT_WEB() })
  await m.tool.execute({ query: 'Claude 最新' }, {})
  assert.equal(m.emitReply('[沉默]', { userText: '' }), '[沉默]')
})
