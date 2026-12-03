// 审计 U-1/U-4 / F1：面板请求默认 15s 超时 + opts.timeoutMs 覆盖；
// 慢接口必须显式放宽（persona/polish、voice/test、market/install、browser/install），
// 模块市场进度轮询报错不再静默吞。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const SRC = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

const originalTimeout = AbortSignal.timeout
function captureTimeouts() {
  const seen = []
  AbortSignal.timeout = (ms) => { seen.push(ms); return originalTimeout.call(AbortSignal, 50) }
  return { seen, restore: () => { AbortSignal.timeout = originalTimeout } }
}

test('F1：get/post 默认 15s AbortSignal.timeout，opts.timeoutMs 覆盖', async () => {
  const { get, post } = await import('../client/src/core/http.js')
  const cap = captureTimeouts()
  const fetches = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, opts) => { fetches.push(opts); return { ok: true, status: 200, text: async () => '{"ok":true}' } }
  try {
    await get('/state')
    await post('/save', {}, { timeoutMs: 30000 })
    await get('/slow', { timeoutMs: 120000 })
    assert.deepEqual(cap.seen, [15000, 30000, 120000], `默认 15000/覆盖值生效：${cap.seen}`)
    for (const o of fetches) assert.ok(o.signal, 'fetch 必须挂 signal')
  } finally {
    globalThis.fetch = originalFetch
    cap.restore()
  }
})

test('F1：超时中止给人话错误（不是裸 AbortError）', async () => {
  const { get } = await import('../client/src/core/http.js')
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => { const e = new Error('The operation was aborted due to timeout'); e.name = 'TimeoutError'; throw e }
  try {
    const r = await get('/state')
    assert.equal(r.ok, false)
    assert.match(r.message, /超时/)
  } finally { globalThis.fetch = originalFetch }
})

test('F1：慢接口调用点显式放宽（60s~120s，防 15s 误杀）', () => {
  const persona = SRC('../client/src/views/persona.js')
  assert.match(persona, /post\('\/persona\/polish'[\s\S]{0,400}timeoutMs:\s*(6\d{4}|7\d{4}|8\d{4}|9\d{4}|1[01]\d{4}|120000)/, '/persona/polish 要放宽超时')
  const voice = SRC('../client/src/views/voice.js')
  assert.match(voice, /post\('\/voice\/test',[^)]*\{[^}]*timeoutMs:\s*(6\d{4}|7\d{4}|8\d{4}|9\d{4}|1[01]\d{4}|120000)\s*\}|\{ timeoutMs: 6\d{4} \}/, '/voice/test 要放宽超时')
  const modules = SRC('../client/src/views/modules.js')
  const installs = modules.match(/post\('\/modules\/market\/install'[^\n]*/g) || []
  assert.ok(installs.length >= 2, `应扫到两条 install 调用，实际 ${installs.length}`)
  for (const line of installs) assert.match(line, /timeoutMs:\s*(6\d{4}|[7-9]\d{4}|1[01]\d{4}|120000)/, `install 调用必须放宽：${line}`)
  const browser = SRC('../client/src/views/browser.js')
  assert.match(browser, /\/browser\/install[\s\S]{0,120}timeoutMs/, '/browser/install 要放宽超时')
})

test('U-4：市场进度轮询的报错要真出得来——get() 对 HTTP 错误不 reject（运行时验证）', async () => {
  const { get } = await import('../client/src/core/http.js')
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => ({ ok: false, status: 500, text: async () => '{"ok":false,"message":"插件没在跑"}' })
  try {
    const r = await get('/modules/market/progress')
    assert.equal(r.ok, false, 'get 已把错误折叠进返回值——轮询里的 .catch 是死代码，必须在 then 判 ok')
  } finally { globalThis.fetch = originalFetch }
  // 轮询代码必须按返回值报错（不再只挂 catch）
  const modules = SRC('../client/src/views/modules.js')
  assert.match(modules, /get\('\/modules\/market\/progress'\)\.then\(\(r\) => \{[\s\S]{0,260}ok === false[\s\S]{0,120}toast/, '轮询 then 分支显式判错并提示')
  // LocalApi 的状态读取同样不能把 ok:false 的壳当数据
  assert.match(modules, /get\('\/local\/status'\)\.then\(\(r\) => \{[\s\S]{0,200}ok === false/, 'LocalApi 判 ok:false')
})
