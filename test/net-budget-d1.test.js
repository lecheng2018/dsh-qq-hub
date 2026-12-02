// 审计 S-7 / D1：net.js 三处收口。
// ① fileSegmentBytes：d.url 失败必须回退 d.base64 再回退 file_id（旧代码 for 里直接
//    return，第一候选抛错整段失败）；
// ② 超限时 reader.cancel() 要 await（旧代码不 await，拒绝 promise 逃逸 + 连接回收竞态）；
// ③ 重定向循环要有「总预算」signal（旧代码每跳 20s，5 跳最坏 100s 拖死投递线程）。
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { fetchImage, fileSegmentBytes } from '../src/core/net.js'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function okResponse(chunks, { cancelState, cancelDelay = 0 } = {}) {
  let i = 0
  const cancel = async () => { await sleep(cancelDelay); if (cancelState) cancelState.canceled = true }
  return {
    status: 200,
    ok: true,
    headers: new Headers({ 'content-length': '0' }),
    body: {
      cancel,
      getReader: () => ({
        read: async () => (i < chunks.length ? { done: false, value: chunks[i++] } : { done: true, value: undefined }),
        cancel, // 真 ReadableStream reader 自带 cancel（await reader.cancel() 走这里）
      }),
    },
  }
}

test('D1①：d.url 拉取失败自动回退 base64 载荷（不再第一候选即终判）', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => { throw new Error('源站炸了') }
  try {
    const payload = Buffer.from('hello-file').toString('base64')
    const buf = await fileSegmentBytes(
      { data: { url: 'http://1.1.1.1/a.bin', base64: `base64://${payload}` } },
      { call: async () => { throw new Error('不该走 file_id') } },
      { maxBytes: 1024 * 1024 },
    )
    assert.equal(buf.toString(), 'hello-file')
  } finally { globalThis.fetch = original }
})

test('D1①：url/base64 都不行时继续回退 file_id 换址下载', async () => {
  const original = globalThis.fetch
  let fetchedUrl = ''
  globalThis.fetch = async (u) => {
    if (String(u).includes('bad')) throw new Error('源站炸了')
    fetchedUrl = String(u)
    return okResponse([Buffer.from('via-fileid')])
  }
  try {
    const buf = await fileSegmentBytes(
      { data: { url: 'http://1.1.1.1/bad', file_id: 'fid-9' } },
      { call: async () => ({ url: 'http://1.1.1.1/good' }) },
      { maxBytes: 1024 * 1024, chat: { kind: 'private', userId: '111' } },
    )
    assert.equal(buf.toString(), 'via-fileid')
    assert.match(fetchedUrl, /good$/)
  } finally { globalThis.fetch = original }
})

test('D1②：流式超限中止要 await reader.cancel()（连接确认回收后才抛）', async () => {
  const original = globalThis.fetch
  const cancelState = { canceled: false }
  globalThis.fetch = async () => okResponse([Buffer.alloc(8192), Buffer.alloc(8192), Buffer.alloc(8192)], { cancelState, cancelDelay: 5 })
  try {
    await assert.rejects(() => fetchImage('http://1.1.1.1/big.bin', { maxBytes: 16 * 1024 }), /太大了/)
    assert.equal(cancelState.canceled, true, '抛错前必须等 cancel 完成（旧代码只 fire-and-forget）')
  } finally { globalThis.fetch = original }
})

test('D1③：重定向链有总预算——每跳都「成功」但累计超时也要断', async () => {
  const original = globalThis.fetch
  let hops = 0
  globalThis.fetch = async () => {
    hops += 1
    await sleep(40) // 每跳都不算慢（远小于 20s 单跳超时），但累计会击穿总预算
    return {
      status: 302,
      ok: false,
      headers: new Headers({ location: `http://1.1.1.1/hop-${hops}` }),
      body: { cancel: async () => {} },
    }
  }
  try {
    await assert.rejects(
      () => fetchImage('http://1.1.1.1/start', { totalTimeoutMs: 90 }),
      /总时长|超时|aborted|timeout/i,
      `应被总预算掐断（旧实现每跳 20s 兜不住，5 跳最坏 100 秒），hops=${hops}`,
    )
  } finally { globalThis.fetch = original }
})

test('D1③ 回归锁：预算内正常完成的重定向不受影响', async () => {
  const original = globalThis.fetch
  let hops = 0
  globalThis.fetch = async () => {
    hops += 1
    if (hops < 2) return { status: 301, ok: false, headers: new Headers({ location: 'http://1.1.1.1/final' }), body: { cancel: async () => {} } }
    return okResponse([Buffer.from('fine')])
  }
  try {
    const buf = await fetchImage('http://1.1.1.1/start', { totalTimeoutMs: 5000 })
    assert.equal(buf.toString(), 'fine')
  } finally { globalThis.fetch = original }
})
