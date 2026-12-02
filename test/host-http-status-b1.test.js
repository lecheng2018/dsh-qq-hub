// 审计 C-2 / B1：面板 HTTP 状态码收口。
// · readBody 畸形 JSON 不再是静默 {}——抛 statusCode 400；超限 413（空 body 仍当 {}）；
// · answer() 异常按 error.statusCode 回 4xx，兜底 500（不再统一 200）；
// · 业务返回 { ok: false } 一律保持 200，除非显式给了合法 HTTP 码（400–599 整数）——
//   红线：needConfirm、/save 部分成功（fail 列表）这类「ok:false 但不是传输错误」
//   不能被误伤成 4xx。
// · 客户端 readJson 对非 2xx 的合法 JSON 响应补 status 字段（面板能分辨 409/413）。
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createHttpKit } from '../src/host/http.js'
import { readJson } from '../client/src/core/http.js'

const log = { debug() {}, info() {}, warn() {}, error() {} }

function fakeRes() {
  return {
    statusCode: 200,
    headers: {},
    setHeader(k, v) { this.headers[k] = v },
    end(body) { this.body = body },
  }
}

/** 建 kit 并注册一条走 readBody 的路由，返回 {raw, body} → {status, json}。 */
function echoRoute() {
  const registered = []
  const kit = createHttpKit({
    ctx: { effect: (fn) => fn(), webServer: { register: (def) => registered.push(def) } },
    prefix: '/qq-hub/api',
    getConfig: () => ({}),
    log,
  })
  const { route, readBody } = kit
  route('/echo', async (req) => ({ ok: true, got: await readBody(req) }), { sideEffect: true })
  const entry = registered.find((r) => r.path === '/qq-hub/api/echo')
  return async (chunks) => {
    const res = fakeRes()
    const req = {
      method: 'POST',
      url: '/qq-hub/api/echo',
      headers: { host: '127.0.0.1:5666', origin: 'http://127.0.0.1:5666' },
      async *[Symbol.asyncIterator]() { for (const c of chunks || []) yield c },
    }
    await entry.handler(req, res)
    return { status: res.statusCode, json: () => JSON.parse(String(res.body)), raw: String(res.body) }
  }
}

test('B1：readBody 畸形 JSON 抛 400（不再静默 {} 让 /save 存脏配置）', async () => {
  const call = echoRoute()
  const r = await call(['{oops-not-json'])
  assert.equal(r.status, 400, `畸形 JSON 应回 400，实际 ${r.status} / ${r.raw}`)
  assert.equal(r.json().ok, false)
})

test('B1：空 body 仍按 {} 处理（老调用方不受影响）', async () => {
  const call = echoRoute()
  const r = await call([])
  assert.equal(r.status, 200)
  assert.deepEqual(r.json().got, {})
})

test('B1：请求体超 2MB → 413（原来 200 吞错）', async () => {
  const call = echoRoute()
  const big = 'x'.repeat(2 * 1024 * 1024 + 10)
  const r = await call([big])
  assert.equal(r.status, 413, `超限应回 413，实际 ${r.status}`)
  assert.match(r.json().message, /太大/)
})

test('B1：handler 异常带 statusCode 走该状态码；裸异常兜底 500', async () => {
  const registered = []
  const kit = createHttpKit({
    ctx: { effect: (fn) => fn(), webServer: { register: (def) => registered.push(def) } },
    prefix: '/qq-hub/api',
    getConfig: () => ({}),
    log,
  })
  kit.route('/boom', () => { const e = new Error('没这个模块'); e.statusCode = 404; throw e }, { sideEffect: true })
  kit.route('/crash', () => { throw new Error('内部炸了') }, { sideEffect: true })
  const hit = async (path) => {
    const entry = registered.find((r) => r.path === '/qq-hub/api' + path)
    const res = fakeRes()
    await entry.handler({
      method: 'POST',
      url: '/qq-hub/api' + path,
      headers: { host: '127.0.0.1:5666', origin: 'http://127.0.0.1:5666' },
      async *[Symbol.asyncIterator]() {},
    }, res)
    return { status: res.statusCode, json: () => JSON.parse(String(res.body)) }
  }
  assert.equal((await hit('/boom')).status, 404)
  const crash = await hit('/crash')
  assert.equal(crash.status, 500, `裸异常应回 500，实际 ${crash.status}`)
  assert.equal(crash.json().ok, false)
})

test('B1 红线：业务 { ok:false } 保持 200（needConfirm / 部分成功 / 字符串 code 不误伤）', async () => {
  const registered = []
  const kit = createHttpKit({
    ctx: { effect: (fn) => fn(), webServer: { register: (def) => registered.push(def) } },
    prefix: '/qq-hub/api',
    getConfig: () => ({}),
    log,
  })
  const payloads = {
    confirm: { ok: false, needConfirm: true, message: '要确认' },
    partial: { ok: false, done: [1], failed: [{ id: 2, message: '炸了' }] },
    strCode: { ok: false, code: 'bad-id', message: 'id 不对' },
    httpCode: { ok: false, code: 404, message: '没这条' },
    stale: { ok: false, code: 'stale', statusCode: 409, message: '配置已被别处保存' },
    plainOk: { ok: true, list: [] },
  }
  for (const [k, v] of Object.entries(payloads)) kit.route('/r-' + k, () => v, { sideEffect: false })
  const hit = async (path) => {
    const entry = registered.find((r) => r.path === '/qq-hub/api' + path)
    const res = fakeRes()
    await entry.handler({ method: 'GET', url: '/qq-hub/api' + path, headers: { host: '127.0.0.1:5666', origin: 'http://127.0.0.1:5666' } }, res)
    return res.statusCode
  }
  assert.equal(await hit('/r-confirm'), 200, 'needConfirm 不能变 4xx')
  assert.equal(await hit('/r-partial'), 200, '/save 部分成功不能变 4xx')
  assert.equal(await hit('/r-strCode'), 200, '字符串 code 不是 HTTP 状态码')
  assert.equal(await hit('/r-httpCode'), 404, '显式数字 code 才改状态码')
  assert.equal(await hit('/r-stale'), 409, '显式 statusCode 用于 409 stale')
  assert.equal(await hit('/r-plainOk'), 200)
})

test('B1 客户端：非 2xx 的合法 JSON 补 status 字段，2xx 原样透传', async () => {
  const made = (status, text) => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
  })
  const stale = await readJson(made(409, JSON.stringify({ ok: false, code: 'stale' })))
  assert.equal(stale.ok, false)
  assert.equal(stale.status, 409, '409 要透出来给面板判断')
  const plain = await readJson(made(200, JSON.stringify({ ok: true, a: 1 })))
  assert.equal(plain.status, undefined, '2xx 不加 status 字段（老代码零感知）')
  const own = await readJson(made(413, JSON.stringify({ ok: false, status: 777 })))
  assert.equal(own.status, 777, '响应体自带 status 时不覆盖')
})
