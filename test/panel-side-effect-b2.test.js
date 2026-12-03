// Batch 2 / T2.2：面板精确路由 opts.sideEffect 丢传 + 扩展/内置路由副作用默认保护。
// 全部用例都真实调用 createHttpKit.route / guard.check / 扩展的 setup()，不做源码正则匹配。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createHttpKit } from '../src/host/http.js'
import { createPanelGuard } from '../src/host/panel/guard.js'
import distill from '../extensions/distill/index.mjs'

// 审计 E3（2026-12-02）：tieba-reader/index.mjs → tieba.mjs 会拉起它自带的
// extensions/tieba-reader/node_modules/cheerio。只装根依赖的环境跑 npm test 时，
// 静态 import 会让整个文件在加载期就炸，连坐本文件 4 个不碰扩展的用例。
// 改为动态加载：本地缺依赖只 skip 贴吧那条用例；CI 上（verify.yml 保证已
// npm ci --prefix extensions/tieba-reader）缺依赖必须报错，不许静默跳。
async function loadTiebaReader () {
  try {
    return (await import('../extensions/tieba-reader/index.mjs')).default
  } catch (err) {
    if (process.env.CI) throw new Error(`CI 上 tieba-reader 导入失败（扩展依赖必须安装）：${err.message}`, { cause: err })
    // 审计整改（#292 review）：只有「扩展依赖没装」才允许本地 skip；
    // 语法错误/运行期抛错是真问题，必须原样炸出来，不许被 skip 掩盖。
    if (err?.code === 'ERR_MODULE_NOT_FOUND') return null
    throw err
  }
}

const HOST = '127.0.0.1:5666'
const log = { debug() {}, info() {}, warn() {}, error() {} }

function fakeRes () {
  return {
    statusCode: 200,
    headers: {},
    setHeader (k, v) { this.headers[k] = v },
    end (body) { this.body = body },
    write (body) { this.body = body },
  }
}

/** 建一个真实走 guardedAnswer → guard 的路由池，返回可直接调用的 handler。 */
function kitWithRoute (path, opts) {
  const registered = []
  const kit = createHttpKit({
    ctx: { effect: (fn) => fn(), webServer: { register: (def) => registered.push(def) } },
    prefix: '/qq-hub/api',
    getConfig: () => ({}),
    log,
  })
  kit.route(path, async () => ({ ok: true, hit: true }), opts)
  const handler = registered.find((r) => r.path === '/qq-hub/api' + path)?.handler
  assert.ok(handler, '路由已登记')
  return handler
}

async function call (handler, method, path, extraHeaders = {}) {
  const res = fakeRes()
  await handler({ method, url: path, headers: { host: HOST, ...extraHeaders } }, res)
  return res
}

test('T2.2：route(path, handler, { sideEffect: true }) 的 GET 真被 405 拦下（meta 不再丢）', async () => {
  const handler = kitWithRoute('/test-se', { sideEffect: true })
  const get = await call(handler, 'GET', '/qq-hub/api/test-se')
  assert.equal(get.statusCode, 405, `GET 应 405，实际 ${get.statusCode} / ${get.body}`)
  assert.doesNotMatch(String(get.body), /hit/, 'GET 不应进 handler')

  const post = await call(handler, 'POST', '/qq-hub/api/test-se')
  assert.equal(post.statusCode, 200)
  assert.match(String(post.body), /"hit":true/, 'POST 正常进 handler')
})

test('T2.2 / S-3：显式 sideEffect:false 放行；未声明的面板精确路由默认副作用（GET 405）', async () => {
  const readOnly = kitWithRoute('/test-read', { sideEffect: false })
  assert.equal((await call(readOnly, 'GET', '/qq-hub/api/test-read')).statusCode, 200)
  const byMethod = kitWithRoute('/test-get-decl', { method: 'GET' })
  assert.equal((await call(byMethod, 'GET', '/qq-hub/api/test-get-decl')).statusCode, 200, 'method:GET 等价只读声明')
  const plain = kitWithRoute('/test-plain', {})
  assert.equal((await call(plain, 'GET', '/qq-hub/api/test-plain')).statusCode, 405, '白名单翻转：未声明默认按副作用')
  assert.equal((await call(plain, 'POST', '/qq-hub/api/test-plain')).statusCode, 200)
})

test('S-3：READ_ONLY 名单里的面板只读路由不声明也放行 GET', () => {
  const guard = createPanelGuard({ getConfig: () => ({}), log, prefix: '/qq-hub/api' })
  for (const path of ['/qq-hub/api/state', '/qq-hub/api/logs', '/qq-hub/api/personas', '/qq-hub/api/panel/chats']) {
    assert.equal(guard.check({ method: 'GET', url: path, headers: { host: HOST } }).ok, true, `${path} 应可 GET`)
  }
})

test('S-3：模块路由过渡口径——未声明暂放行，显式 true 才拦 GET', () => {
  const guard = createPanelGuard({ getConfig: () => ({}), log, prefix: '/qq-hub/api' })
  assert.equal(guard.check({ method: 'GET', url: '/qq-hub/api/user-mod/anything', headers: { host: HOST } }, { isModuleRoute: true, registeredSideEffect: undefined }).ok, true, '第三方未声明模块路由：过渡不 405')
  assert.equal(guard.check({ method: 'GET', url: '/qq-hub/api/user-mod/wipe', headers: { host: HOST } }, { isModuleRoute: true, registeredSideEffect: true }).code, 405, '声明了副作用就拦')
  assert.equal(guard.check({ method: 'GET', url: '/qq-hub/api/user-mod/view', headers: { host: HOST } }, { isModuleRoute: true, registeredSideEffect: false }).ok, true, '声明只读就放行')
})

test('T2.2：/memory/import 与 /persona/rebuild-stale 进副作用表，GET 405 / POST 放行', () => {
  const guard = createPanelGuard({ getConfig: () => ({}), log, prefix: '/qq-hub/api' })
  for (const path of ['/qq-hub/api/memory/import', '/qq-hub/api/persona/rebuild-stale']) {
    const get = guard.check({ method: 'GET', url: path, headers: { host: HOST } })
    assert.equal(get.ok, false, `${path} 的 GET 应被拒`)
    assert.equal(get.code, 405, `${path} 的 GET 应 405`)
    const post = guard.check({ method: 'POST', url: path, headers: { host: HOST } })
    assert.equal(post.ok, true, `${path} 的 POST 应放行`)
  }
})

test('T2.2：Sec-Fetch-Site=same-site 与 cross-site 一样拒；same-origin / none 放行', () => {
  const guard = createPanelGuard({ getConfig: () => ({}), log, prefix: '/qq-hub/api' })
  const at = (site) => guard.check({ method: 'POST', url: '/qq-hub/api/save', headers: { host: HOST, 'sec-fetch-site': site } })
  assert.equal(at('cross-site').code, 403)
  assert.equal(at('same-site').code, 403, '多子域 same-site 的无 Origin 改写请求也要拒')
  assert.equal(at('same-origin').ok, true)
  assert.equal(at('none').ok, true)
})

/** 用最小 api 桩真实跑扩展 setup()，收集它登记的 (path, sideEffect)。 */
function extensionRoutes (mod, dataDir, core = {}) {
  const calls = []
  const noop = () => {}
  const api = new Proxy({
    dataDir: (f) => join(dataDir, f || ''),
    lib: () => new Proxy({}, { get: () => noop }),
    settings: () => ({ enabled: true }),
    setConfig: noop,
    config: () => ({}),
    log,
    every: () => noop,
    route: (path, _handler, opts = {}) => calls.push({ path, sideEffect: opts.sideEffect }),
    core: { http: { body: async () => ({}) }, ...core },
  }, { get: (target, key) => (key in target ? target[key] : noop) })
  mod.setup(api, {})
  return calls
}

test('T2.2：贴吧扩展写路由 sideEffect: true，只读路由 false', async (t) => {
  const tiebaReader = await loadTiebaReader()
  if (!tiebaReader) {
    t.skip('未安装扩展依赖（npm ci --prefix extensions/tieba-reader）')
    return
  }
  const dir = mkdtempSync(join(tmpdir(), 'b2-tieba-'))
  try {
    const map = Object.fromEntries(extensionRoutes(tiebaReader, dir).map((r) => [r.path, r.sideEffect]))
    for (const path of ['/login', '/share', '/logout']) {
      assert.equal(map[path], true, `${path} 必须声明 sideEffect: true`)
    }
    for (const path of ['/state', '/account', '/preview']) {
      assert.equal(map[path], false, `${path} 应显式声明只读`)
    }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('T2.2：distill 扩展 10 条写/LLM 路由 sideEffect: true，只读路由 false', () => {
  const dir = mkdtempSync(join(tmpdir(), 'b2-distill-'))
  try {
    const map = Object.fromEntries(extensionRoutes(distill, dir, { chatLogDir: dir }).map((r) => [r.path, r.sideEffect]))
    for (const path of ['/status', '/rules']) {
      assert.equal(map[path], false, `${path} 应显式声明只读`)
    }
    const writes = ['/promote', '/prune-noise', '/consolidate', '/toggle-lock', '/delete-rule', '/add-manual', '/clear-all', '/trigger-now', '/distill-history', '/simulate']
    for (const path of writes) {
      assert.equal(map[path], true, `${path} 必须声明 sideEffect: true`)
    }
    assert.equal(writes.length, 10)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// —— 审计 S-3：全仓路由门禁扫描 ——
// 所有 api.route 注册必须显式声明 sideEffect（或 method:'GET'）；唯一豁免是并行线
// 禁改的 group-admin。另抽查关键写/读接口的声明方向正确（防止无脑全 true/false）。
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url))

function scanRouteCalls (dir) {
  const out = []
  const walk = (d) => {
    for (const f of readdirSync(d, { withFileTypes: true })) {
      if (f.name === 'node_modules') continue
      const p = join(d, f.name)
      if (f.isDirectory()) walk(p)
      else if (/\.m?js$/.test(f.name)) {
        const src = readFileSync(p, 'utf8')
        let i = 0
        while ((i = src.indexOf('api.route(', i + 10)) >= 0) {
          let depth = 0
          let q = null
          let j = i + 9
          for (; j < src.length; j++) {
            const c = src[j]
            if (q) { if (c === '\\') { j++; continue } if (c === q) q = null; continue }
            if (c === "'" || c === '"' || c === '`') { q = c; continue }
            if (c === '(') depth++
            else if (c === ')') { depth--; if (!depth) break }
          }
          out.push({ file: p, call: src.slice(i, j + 1) })
        }
      }
    }
  }
  walk(fileURLToPath(new URL(dir, import.meta.url)))
  return out
}

test('S-3 全仓扫描：api.route 声明率 100%（仅 group-admin 并行线豁免）', () => {
  const all = [...scanRouteCalls('../src/modules'), ...scanRouteCalls('../extensions')]
  assert.ok(all.length >= 80, `应扫到全部模块路由注册，实际 ${all.length}`)
  const undeclared = all
    .filter(({ call }) => !/sideEffect\s*:|method\s*:/.test(call))
    // 相对化锚定仓库根（import.meta.url 上跳两级）：CI workspace 路径形如
    // runner/_work/<repo>/<repo>，按目录名正则裁剪会裁错层导致断言字符串对不上
    .map(({ file, call }) => `${file.slice(REPO_ROOT.length)} ${(call.match(/api\.route\(\s*'([^']+)'/) || [])[1] || '?'}`)
  assert.deepEqual(undeclared, ['src/modules/group-admin/index.js /groups/roles'], '除并行线豁免外不得有未声明路由')
})

test('S-3 全仓扫描：关键写/读接口方向抽查（防一刀切）', () => {
  const all = [...scanRouteCalls('../src/modules'), ...scanRouteCalls('../extensions')]
  const declOf = (path) => {
    const hit = all.find((r) => r.call.includes(`'${path}'`))
    if (!hit) return null
    return /sideEffect:\s*true/.test(hit.call) ? true : /sideEffect:\s*false/.test(hit.call) ? false : 'undeclared'
  }
  for (const w of ['/memory-privacy/clear-main', '/voice/test', '/token-usage/reset', '/diary/run', '/qzone/delete', '/sticker/upload', '/memory/delete', '/voice/install']) {
    assert.equal(declOf(w), true, `${w} 必须声明为副作用`)
  }
  for (const r of ['/memories', '/token-usage', '/voice/asr-status', '/diary/friends', '/memory/recalls', '/memory-privacy/list', '/diary/history']) {
    assert.equal(declOf(r), false, `${r} 应声明只读`)
  }
})
