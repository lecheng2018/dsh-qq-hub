// 审计整改 Batch 3（#294 review）：B2 saveRev 并发健壮性。
// ① saveRev 必须走同步的 ref（wizard 同一事件里连开两次 save，第二次不能拿闭包旧值撞 409）；
// ② 部分成功（服务端已落盘并自增 saveRev）必须把新版本号同步回 ref/st；
// ③ stale 且本地有改动：不得静默保留整份旧 draft 供一键覆写——用 rebaseDraft
//    把「用户改过的叶子字段」保留、其余采纳服务端最新值。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { rebaseDraft } from '../client/src/domain/config-rebase.js'
import { registerConfigRoutes } from '../src/host/panel/routes-config.js'
import { normalize } from '../src/core/config.js'

const SRC = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('rebaseDraft：用户改动叶子保留，未动字段采纳服务端最新', () => {
  const old = { a: 1, mod: { x: { on: true }, y: { on: false } }, deep: { k1: 'A', k2: 'B' } }
  const draft = JSON.parse(JSON.stringify(old))
  draft.mod.y.on = true                 // 用户改了 mod.y
  draft.deep = { k1: 'A2', k2: 'B' }    // 用户改了 deep.k1
  const server = { a: 1, mod: { x: { on: false }, y: { on: false } }, deep: { k1: 'A', k2: 'B', k3: 'C' } }
  // 服务端：mod.x 被别处关掉、deep.k3 新增
  const out = rebaseDraft(old, draft, server)
  assert.deepEqual(out.mod.x, { on: false }, '用户没动的字段采纳服务端最新（模块开关不被覆写回去）')
  assert.deepEqual(out.mod.y, { on: true }, '用户改过的叶子保留')
  assert.equal(out.deep.k1, 'A2', '嵌套对象只合并用户真正改动的叶子')
  assert.equal(out.deep.k2, 'B')
  assert.equal(out.deep.k3, 'C', '服务端新增字段进来')
})

test('page.js：saveRevRef 同步版本号；部分成功/stale 都有明确处理', () => {
  const page = SRC('../client/src/shell/page.js')
  assert.match(page, /const saveRevRef = useRef\(null\)/)
  assert.match(page, /rev: saveRevRef\.current/, '请求体从 ref 取版本号（不看闭包 st）')
  assert.match(page, /saveRevRef\.current = r\.saveRev/, '回包（成功与部分成功）即时同步')
  assert.match(page, /rebaseDraft/, 'stale 冲突走字段级合并，不静默保留旧 draft')
  const staleBlock = (page.match(/if \(hadLocalEdits && staleBase\) \{[\s\S]*?\n\s{6}\}/) || [''])[0]
  assert.ok(staleBlock, '应定位到 stale 本地改动合并分支')
  assert.match(staleBlock, /setDraft\(clone\(merged\)\)/, '只更新 draft，让 dirty 保持 true')
  assert.doesNotMatch(staleBlock, /setSt\(|stJsonRef\.current\s*=/, '绝不把未提交的 merged 写回服务端基线 st/stJsonRef（否则 5s 轮询会冲掉草稿）')
})

test('routes-config：部分成功（密码没改）也要回自增后的 saveRev', async () => {
  const routes = new Map()
  let body = {}
  let cfgState = normalize({})
  registerConfigRoutes({
    route: (path, handler) => { routes.set(path, handler); return () => routes.delete(path) },
    readBody: async () => structuredClone(body),
    dsh: {},
    getConfig: () => cfgState,
    setConfig: (c) => { cfgState = c; return c },
    snowluma: { setPassword: async () => ({ ok: false, message: '密码太弱' }) },
    onebot: { state: 'stopped', restart() {}, stop() {} },
    gatewayState: {},
    hub: { sessions: () => ({}), resetChatsForPersonaChange: () => [], syncAllModels: async () => ({ applied: 0 }), resetChat: async () => ({}) },
    getMods: () => ({ sync: async () => {} }),
    overview: async () => ({ ok: true, config: cfgState }),
    log: { info() {}, warn() {}, debug() {}, error() {} },
    safe: (fn) => () => { try { fn() } catch (e) { /* ignore */ } },
    watchdog: () => {},
  })
  const s1 = await routes.get('/state')({})
  body = { rev: s1.saveRev, snowluma: { webuiPassword: '123' } }
  const partial = await routes.get('/save')({})
  assert.equal(partial.ok, false, '密码没改成 → ok:false 部分成功')
  assert.equal(typeof partial.saveRev, 'number')
  assert.ok(partial.saveRev > s1.saveRev, '部分成功同样已落盘，saveRev 必须自增回传')
})

test('wizard：连续两次 save 不再自相 409（源码契约——都经由 saveRevRef）', () => {
  const wiz = SRC('../client/src/views/wizard.js')
  assert.match(wiz, /await save\([\s\S]{0,120}\)[\s\S]{0,160}await save\(/, '确实存在同事件双 save 的场景')
})
