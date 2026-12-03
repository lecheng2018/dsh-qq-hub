// 审计 C-1 / B2：/save 的独立并发版本号 saveRev。
// 真实事故路径：「扩展」页切模块开关（post /save）→ 回「系统」页点保存（旧 draft）
// → 刚切的开关被静默覆写回旧值。修复：服务端 saveRev 版本闸 + 409 stale。
// 红线：saveRev 是新增的独立并发版本，绝不能复用/扰动迁移字段 configVersion。
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { registerConfigRoutes } from '../src/host/panel/routes-config.js'
import { normalize } from '../src/core/config.js'

function harness() {
  const routes = new Map()
  let body = {}
  let cfgState = normalize({})
  registerConfigRoutes({
    route: (path, handler) => { routes.set(path, handler); return () => routes.delete(path) },
    readBody: async () => structuredClone(body),
    dsh: {},
    getConfig: () => cfgState,
    setConfig: (c) => { cfgState = c; return c },
    snowluma: { setPassword: async () => ({ ok: true, message: '' }) },
    onebot: { state: 'stopped', restart() {}, stop() {} },
    gatewayState: {},
    hub: { sessions: () => ({}), resetChatsForPersonaChange: () => [], syncAllModels: async () => ({ applied: 0 }), resetChat: async () => ({}) },
    getMods: () => ({ sync: async () => {} }),
    overview: async () => ({ ok: true, config: cfgState }),
    log: { info() {}, warn() {}, debug() {}, error() {} },
    safe: (fn) => () => { try { fn() } catch (e) { /* ignore */ } },
    watchdog: () => {},
  })
  const call = async (path, reqBody) => { body = reqBody || {}; return routes.get(path)({}) }
  return { call, cfg: () => cfgState }
}

test('/state 携带独立 saveRev（与迁移字段 configVersion 无关）', async () => {
  const { call, cfg } = harness()
  const r = await call('/state')
  assert.equal(typeof r.saveRev, 'number', '/state 要暴露 saveRev')
  const cvBefore = cfg().configVersion
  const r2 = await call('/save', { rev: r.saveRev, ownerName: '小快' })
  assert.equal(r2.ok !== false, true, `首次保存应成功：${r2.message}`)
  assert.equal(cfg().configVersion, cvBefore, 'saveRev 不得扰动迁移版本 configVersion')
  assert.equal(r2.saveRev, r.saveRev + 1, '成功保存后 saveRev 自增并回给前端')
})

test('并发覆写：旧 rev 的保存被 409 stale 拒绝且不落盘', async () => {
  const { call, cfg } = harness()
  const s1 = await call('/state')
  const ok = await call('/save', { rev: s1.saveRev, modules: { tieba: { enabled: true } } })
  assert.equal(ok.ok !== false, true)
  // 模拟「系统」页还攥着旧版本号：带着 s1.saveRev 保存另一坨配置
  const stale = await call('/save', { rev: s1.saveRev, ownerName: '不该写进去' })
  assert.equal(stale.ok, false)
  assert.equal(stale.code, 'stale')
  assert.equal(stale.statusCode, 409, 'B1 通道：statusCode 让 answer 回真 409')
  assert.equal(stale.saveRev, ok.saveRev, 'stale 回包要带当前版本供前端刷新')
  assert.notEqual(cfg().ownerName, '不该写进去', 'stale 的改动绝不能落盘')
  // 刷新后的正确保存照常成功
  const again = await call('/save', { rev: stale.saveRev, ownerName: '小快' })
  assert.equal(again.ok !== false, true, `刷新后重试应成功：${again.message}`)
})

test('过渡兼容：不带 rev 的保存照旧放行；rev 字段不得混进配置', async () => {
  const { call, cfg } = harness()
  const legacy = await call('/save', { ownerName: '老调用方' })
  assert.equal(legacy.ok !== false, true, '不带 rev 的历史调用不能被 stale 拦')
  assert.equal(cfg().ownerName, '老调用方')
  assert.equal(cfg().rev, undefined, 'rev 是传输层字段，不能存进配置')
  const withRev = await call('/save', { rev: legacy.saveRev, ownerName: '带版本号' })
  assert.equal(withRev.ok !== false, true)
  assert.equal(cfg().rev, undefined, '成功路径同样要把 rev 剥掉')
})
