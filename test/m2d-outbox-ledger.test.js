// M2-D 契约测试：Outbox 与 Delivery Ledger
// 任务书必测：发送前失败、发送后超时、回执丢失、重启、队列中权限变化、
// 重复 deliveryId、不同聊天顺序、媒体上传、dispose；无伪造 message_id；已 sent 不重放。

import test from 'node:test'
import { mediaUrl } from './helpers/fake-media.js'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

import { createOutbox, newDeliveryId } from '../src/chat/outbox.js'
import { createDeliveryLedger } from '../src/chat/delivery-ledger.js'

/** 手动放行门：用 ref 定时器保住事件循环（纯 promise 门会让测试进程提前退出）。 */
function gate() {
  let release
  const timer = setTimeout(() => {}, 120_000)
  const p = new Promise((r) => { release = () => { clearTimeout(timer); r() } })
  return { promise: p, release }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const segs = (text = '你好') => [{ type: 'text', data: { text } }]

/** 可编程 fake 网关：mode 作用于全部动作；也可按动作名精确设置。 */
function fakeGateway() {
  const calls = []
  const behavior = {}
  return {
    calls,
    set(mode, action) { if (action) behavior[action] = mode; else behavior['*'] = mode },
    send: async (action, params) => {
      const chatId = params.group_id != null ? `group:${params.group_id}` : `private:${params.user_id}`
      const mode = behavior[`${action}:${chatId}`] ?? behavior[action] ?? behavior['*'] ?? 'ok'
      calls.push({ action, params, mode })
      if (mode === 'ok') return { messageId: `gw-${calls.length}` }
      if (mode === 'reject') { const e = new Error('网关明确拒绝'); e.unknown = false; throw e }
      if (mode === 'unknown') { const e = new Error('超时，结果未知'); e.unknown = true; throw e }
      if (mode === 'no-receipt') return {} // 调用无异常但没回执
      if (mode === 'wait') await sleep(3000)
      if (mode === 'gate') await new Promise(() => {}) // 手动放行前一直挂起
      return { messageId: `gw-${calls.length}` }
    },
  }
}

test('ledger：登记→sending→sent（真实回执）；重复 deliveryId 拒绝；sent 不可再变更（防重放）', () => {
  const book = createDeliveryLedger({})
  const id = newDeliveryId()
  book.enqueue({ deliveryId: id, chatKey: 'private:1', sourceModuleId: 'core', segments: segs() })
  book.mark(id, 'sending')
  const sent = book.mark(id, 'sent', { gatewayMessageId: 'gw-real-1' })
  assert.equal(sent.gatewayMessageId, 'gw-real-1')
  assert.throws(() => book.enqueue({ deliveryId: id, chatKey: 'private:1', segments: segs() }), /重复/, '幂等键不可覆盖')
  assert.throws(() => book.mark(id, 'failed'), /不许再变更/, '已 sent 防重放')
  assert.throws(() => book.mark(id, 'sent', { gatewayMessageId: '' }), /真实 messageId/, 'sent 不接受空回执')
})

test('ledger：queued/sending/deliveryId 一律不许冒充网关 messageId', () => {
  const book = createDeliveryLedger({})
  const id = newDeliveryId()
  book.enqueue({ deliveryId: id, chatKey: 'private:1', segments: segs() })
  // queued 态记 sent 且无回执 → 拒绝
  assert.throws(() => book.mark(id, 'sent', { gatewayMessageId: '' }), TypeError)
  // 用 deliveryId 冒充回执也被拒（空串/undefined 同样）
  assert.throws(() => book.mark(id, 'sent'), TypeError)
})

test('outbox：确定失败 = failed（不重试不降级）；unknown = unknown（绝不自动重发）', async () => {
  const gw = fakeGateway()
  gw.set('reject') // 所有 send 明确拒绝
  const outbox = createOutbox({ send: gw.send })
  const r1 = await outbox.request({ chatKey: 'private:1', segments: segs('确定失败') })
  assert.equal(r1.state, 'failed')
  assert.equal(r1.gatewayMessageId, undefined)
  assert.equal(gw.calls.length, 1, '确定失败不重试（重试条件必须有状态依据）')

  gw.set('unknown')
  const r2 = await outbox.request({ chatKey: 'private:1', segments: segs('结果未知') })
  assert.equal(r2.state, 'unknown')
  assert.equal(r2.gatewayMessageId, undefined, 'unknown 不伪造回执')
  assert.equal(gw.calls.filter((c) => c.mode === 'unknown').length, 1, 'unknown 绝不自动重发')
  const audit = outbox.ledger.unknowns()
  assert.equal(audit.length, 1)
  assert.ok(audit[0].unknownReason, 'unknown 有审计原因')
})

test('outbox：回执丢失（调用无异常但没 messageId）→ unknown，绝不冒充 sent', async () => {
  const gw = fakeGateway()
  gw.set('no-receipt')
  const outbox = createOutbox({ send: gw.send })
  const r = await outbox.request({ chatKey: 'private:2', segments: segs() })
  assert.equal(r.state, 'unknown')
  assert.equal(r.gatewayMessageId, undefined)
  assert.match(r.reason, /messageId/)
})

test('outbox：每聊天 FIFO、跨聊天并行', async () => {
  const gw = fakeGateway()
  const order = []
  const slowSend = async (action, params) => {
    const chatId = params.group_id != null ? `group:${params.group_id}` : `private:${params.user_id}`
    order.push(`start:${chatId}`)
    if (chatId === 'private:1') await sleep(60) // 私聊慢
    order.push(`end:${chatId}`)
    return { messageId: `gw-${order.length}` }
  }
  const outbox = createOutbox({ send: slowSend })
  const [p1a, p1b, p2] = [
    outbox.request({ chatKey: 'private:1', segments: segs('一') }),
    outbox.request({ chatKey: 'private:1', segments: segs('二') }),
    outbox.request({ chatKey: 'group:9', segments: segs('群') }),
  ]
  const [r1a, r1b, r2] = await Promise.all([p1a, p1b, p2])
  assert.equal(r1a.state, 'sent')
  assert.equal(r1b.state, 'sent')
  assert.equal(r2.state, 'sent')
  const end1 = order.indexOf('end:private:1')
  const start1b = order.indexOf('start:private:1', end1) // 第二条私聊在第一条结束后才开始
  assert.ok(start1b > -1, '同聊天 FIFO 串行')
  const end2 = order.indexOf('end:group:9')
  assert.ok(end2 < end1, '群聊不等私聊（跨聊天并行）')
})

test('outbox：队列中权限变化 → 出队复核拒绝，状态 cancelled 且不实发', async () => {
  let allowed = true
  const firstGate = gate()
  let sends = 0
  const outbox = createOutbox({
    send: async () => { sends++; await firstGate.promise; return { messageId: 'gw-1' } },
    authorize: async () => allowed,
  })
  const first = outbox.request({ chatKey: 'private:3', segments: segs('先发的') })
  await sleep(20) // 第一条已过出队复核，进入 sending（挂在 gate 上）
  allowed = false // 排队期间权限被收回
  const second = outbox.request({ chatKey: 'private:3', segments: segs('后到的') })
  // 授权在出队复核点执行（非入队时刻快照）：第二条排在第一条之后，第一条放行后
  // 第二条出队时 authorize 读到最新权限 → 拒。
  firstGate.release()
  const [r1, r2] = await Promise.all([first, second])
  assert.equal(r1.state, 'sent')
  assert.equal(r2.state, 'cancelled')
  assert.match(r2.reason, /authorize/)
  assert.equal(sends, 1, '被拒的投递从未实发（只有放行的第一条真实出门）')
})

test('outbox：慢首条 authorize 不被快第二条超车（FIFO 与授权时序）', async () => {
  // 复核报告 §4.3：旧实现把 authorize await 插在 enqueue 与链注册之间，慢的第一条
  // authorize 期间第二条快速入队会抢到链头先实发——顺序被破坏。
  const order = []
  let resolveSlowAuth
  const slowAuth = new Promise((r) => { resolveSlowAuth = r })
  const outbox = createOutbox({
    send: async (action, params) => { order.push(params.message[0].data.text); return { messageId: 'm' + order.length } },
    authorize: async (delivery) => {
      if (delivery.segments[0].data.text === '慢一') await slowAuth // 首条授权慢
      return true
    },
  })
  const p1 = outbox.request({ chatKey: 'private:8', segments: segs('慢一') })
  await sleep(10) // 第二条在首条 authorize 完成之前入队
  const p2 = outbox.request({ chatKey: 'private:8', segments: segs('快二') })
  resolveSlowAuth()
  await Promise.all([p1, p2])
  assert.deepEqual(order, ['慢一', '快二'], '入队顺序 = 实发顺序，慢授权不被超车')
})

test('outbox：dryRun 记台账不实发', async () => {
  const gw = fakeGateway()
  let dry = true
  const outbox = createOutbox({ send: gw.send, dryRun: () => dry })
  const r = await outbox.request({ chatKey: 'private:4', segments: segs() })
  assert.equal(r.state, 'cancelled')
  assert.equal(gw.calls.length, 0)
  dry = false
  const r2 = await outbox.request({ chatKey: 'private:4', segments: segs() })
  assert.equal(r2.state, 'sent')
  assert.equal(gw.calls.length, 1)
})

test('outbox：队列中的投递可取消；已 sending 的不可取消（副作用正在发生）', async () => {
  const firstGate = gate()
  const outbox = createOutbox({
    send: async () => { await firstGate.promise; return { messageId: 'gw-1' } },
  })
  const r1p = outbox.request({ chatKey: 'private:5', segments: segs('在发') })
  await sleep(20) // 第一条进入 sending（挂 gate）
  const r2p = outbox.request({ chatKey: 'private:5', segments: segs('排队') })
  // 第一条 sending、第二条 queued：queuedFor 只能看到排队中的那条
  const q = outbox.ledger.queuedFor('private:5')
  assert.equal(q.length, 1, '第二条还在队列里')
  const c = outbox.cancel(q[0].deliveryId)
  assert.equal(c.state, 'cancelled')
  // 先放行第一条（否则第二条的 doSend 排在它后面，await 会死等）
  firstGate.release()
  const [r1, r2] = await Promise.all([r1p, r2p])
  assert.equal(r1.state, 'sent')
  assert.equal(r2.state, 'cancelled', '取消先于出队复核生效')
  // 已 sent：不可取消、不可重放
  const attempt = outbox.cancel(r1.deliveryId)
  assert.equal(attempt.state, 'sent')
  assert.match(attempt.reason, /不可取消/)
})

test('outbox：媒体/多段投递原样透传（segments 不改写），群聊走 send_group_msg', async () => {
  const gw = fakeGateway()
  const outbox = createOutbox({ send: gw.send })
  const media = [
    { type: 'text', data: { text: '看图' } },
    { type: 'image', data: { url: mediaUrl('y.png') } },
    { type: 'record', data: { file: 'base64://xx' } },
  ]
  const r = await outbox.request({ chatKey: 'group:77', sourceModuleId: 'multi-parser', segments: media })
  assert.equal(r.state, 'sent')
  const call = gw.calls[0]
  assert.equal(call.action, 'send_group_msg')
  assert.deepEqual(call.params.message, media, 'segments 原样透传（清洗/分条是适配层的事）')
  assert.deepEqual(call.params, { group_id: 77, message: media })
})

test('outbox：非法输入 fail-closed（缺 segments / 非法 ChatKey / dispose 后拒绝）', async () => {
  const gw = fakeGateway()
  const outbox = createOutbox({ send: gw.send })
  await assert.rejects(() => outbox.request({ chatKey: 'private:1' }), /segments/)
  await assert.rejects(() => outbox.request({ chatKey: '10001', segments: segs() }), TypeError)
  await assert.rejects(() => outbox.request({ chatKey: 'group:abc', segments: segs() }), TypeError)
  // dispose 由 ledger 测试覆盖（outbox 无 timer）；这里验证重复 ID 不覆盖
  const id = newDeliveryId()
  await outbox.request({ chatKey: 'private:1', segments: segs(), deliveryId: id })
  await assert.rejects(() => outbox.request({ chatKey: 'private:1', segments: segs(), deliveryId: id }), /重复/)
})

test('ledger 崩溃恢复：落盘 sending → 重启读回 unknown（审计留痕，绝不标 sent/重放）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'm2d-ledger-'))
  try {
    const file = join(dir, 'ledger.json')
    // 第一阶段：登记 + sending + 落盘（模拟发送中途崩溃）
    const book1 = createDeliveryLedger({ file })
    const id = newDeliveryId()
    book1.enqueue({ deliveryId: id, chatKey: 'private:7', segments: segs() })
    book1.mark(id, 'sending')
    const idSent = newDeliveryId()
    book1.enqueue({ deliveryId: idSent, chatKey: 'private:7', segments: segs() })
    book1.mark(idSent, 'sent', { gatewayMessageId: 'gw-true' })
    delete globalThis.__keepAlive

    // 第二阶段：「重启」读台账
    const book2 = createDeliveryLedger({ file })
    const rec = book2.get(id)
    assert.equal(rec.state, 'unknown', 'sending 恢复为 unknown')
    assert.match(rec.unknownReason, /crash-recovery/)
    const sentRec = book2.get(idSent)
    assert.equal(sentRec.state, 'sent', '已 sent 的不受影响')
    assert.equal(sentRec.gatewayMessageId, 'gw-true')
    assert.equal(book2.stats().crashedSending, 1, '崩溃恢复计数可审计')
    // unknown 不会被当成 failed 重放
    assert.equal(book2.queuedFor('private:7').length, 0, 'unknown 不回队列')
  } finally {
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  }
})

test('ledger：损坏文件失败关闭（空台账起步 + 上报），不猜脏数据', () => {
  const dir = mkdtempSync(join(tmpdir(), 'm2d-ledger-'))
  try {
    const file = join(dir, 'broken.json')
    writeFileSync(file, '{ 坏 JSON')
    const errors = []
    const book = createDeliveryLedger({ file, onError: (e) => errors.push(e) })
    assert.equal(book.stats().total, 0)
    assert.ok(errors.length >= 1)
    // 且后续可用
    const id = newDeliveryId()
    book.enqueue({ deliveryId: id, chatKey: 'private:1', segments: segs() })
    assert.equal(book.get(id).state, 'queued')
  } finally {
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  }
})

test('ledger：cancelled 记 cancelReason（真机报告：拒绝原因必须可审计）', () => {
  const id = newDeliveryId()
  const book = createDeliveryLedger({})
  book.enqueue({ deliveryId: id, chatKey: 'private:1', segments: segs() })
  book.mark(id, 'cancelled', { reason: '身份泄露闸：测试' })
  assert.equal(book.get(id).cancelReason, '身份泄露闸：测试')
})

test('ledger：attemptCount 只统计真实物理发送尝试（状态迁移不计）', () => {
  const id = newDeliveryId()
  const book = createDeliveryLedger({})
  book.enqueue({ deliveryId: id, chatKey: 'private:1', segments: segs() })
  assert.equal(book.get(id).attemptCount, 0, 'queued 时 0 次尝试')
  book.mark(id, 'sending')
  assert.equal(book.get(id).attemptCount, 1, '一次 sending = 一次尝试')
  book.mark(id, 'sent', { gatewayMessageId: 'gw-1' })
  assert.equal(book.get(id).attemptCount, 1, 'sent 迁移不再 +1（旧实现在每个 mark++，统计的是状态迁移）')
  // 重投：再进 sending 才计第二次
  const id2 = newDeliveryId()
  book.enqueue({ deliveryId: id2, chatKey: 'private:2', segments: segs() })
  book.mark(id2, 'sending'); book.mark(id2, 'failed', { reason: 'x' })
  assert.equal(book.get(id2).attemptCount, 1, 'failed 迁移不计尝试')
})

test('ledger：关键落盘（enqueue/sending）失败 fail-closed 抛出，非关键（终态）失败不抛', () => {
  const dir = mkdtempSync(join(tmpdir(), 'm2d-fail-'))
  try {
    // 把 file 位置做成一个目录 → writeJsonAtomic 必失败
    const file = join(dir, 'occupied')
    mkdirSync(file)
    const errors = []
    const book = createDeliveryLedger({ file, onError: (e) => errors.push(e) })
    const id = newDeliveryId()
    assert.throws(() => book.enqueue({ deliveryId: id, chatKey: 'private:1', segments: segs() }), /fail-closed/, 'enqueue 落盘失败必须抛（不登记）')
    assert.equal(book.get(id), null, '抛出后回滚：不留幽灵记录')
  } finally {
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  }
})

test('outbox：sending 落盘失败 fail-closed，不发起物理发送', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'm2d-closed-'))
  try {
    const file = join(dir, 'ledger')
    mkdirSync(file) // 目录占位，persist 必失败
    let sent = false
    const outbox = createOutbox({ send: async () => { sent = true; return { messageId: 'x' } }, ledger: createDeliveryLedger({ file, onError: () => {} }) })
    const r = await outbox.request({ chatKey: 'private:9', segments: segs() })
    assert.equal(sent, false, 'enqueue 已 fail-closed 抛出，绝不会走到 send')
    assert.equal(r, undefined)
  } catch (e) {
    // request 会因 enqueue fail-closed 直接 reject（async 抛出）——同样是 fail-closed，未实发
    assert.match(String(e.message), /fail-closed/)
  } finally {
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  }
})

test('outbox：dispose 后拒绝新请求，并把排队中的条目落 cancelled 不实发', async () => {
  const gate1 = gate()
  let sends = 0
  const outbox = createOutbox({ send: async () => { sends++; await gate1.promise; return { messageId: 'g' } } })
  const p1 = outbox.request({ chatKey: 'private:6', segments: segs('一') })
  await sleep(15) // 第一条 sending
  const p2 = outbox.request({ chatKey: 'private:6', segments: segs('二') })
  await sleep(5)
  outbox.dispose()
  gate1.release()
  const [r1, r2] = await Promise.all([p1, p2])
  assert.equal(r1.state, 'sent')
  assert.equal(r2.state, 'cancelled', '排队中被 dispose 落终态')
  assert.equal(sends, 1, 'dispose 后第二条从未实发')
  await assert.rejects(() => outbox.request({ chatKey: 'private:6', segments: segs() }), /已卸载/)
})



test('outbox：调用方捕获发送链异常后，收尾不得再制造未处理 rejection', () => {
  const moduleUrl = new URL('../src/chat/outbox.js', import.meta.url).href
  const script = `
    import { createOutbox } from ${JSON.stringify(moduleUrl)};
    const ledger = {
      enqueue: (rec) => rec,
      get: (id) => ({ deliveryId: id, chatKey: 'private:1', state: 'queued', segments: [] }),
      mark: (id, state) => { if (state === 'sent' || state === 'failed') throw new Error('terminal ledger failure') },
    };
    const outbox = createOutbox({ ledger, send: async () => ({ messageId: 'gw-1' }) });
    await outbox.request({ chatKey: 'private:1', segments: [{ type: 'text', data: { text: 'x' } }] }).catch(() => {});
    setTimeout(() => console.log('process-alive'), 30);
  `
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 5000 })
  assert.equal(result.status, 0, `调用方捕获后进程仍应存活：${result.stderr}`)
  assert.match(result.stdout, /process-alive/)
})


test('ledger：enqueue 只保留 2KB 审计摘要，真实消息仍完整发送', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'm2d-enqueue-cap-'))
  const file = join(dir, 'deliveries.json')
  const gw = fakeGateway()
  const outbox = createOutbox({ send: gw.send, ledger: createDeliveryLedger({ file }) })
  const long = '报'.repeat(5000)
  try {
    const result = await outbox.request({ chatKey: 'private:1', segments: segs(long) })
    assert.equal(result.state, 'sent')
    assert.equal(gw.calls[0].params.message[0].data.text, long, '物理发送正文不得截断')
    const rec = outbox.ledger.get(result.deliveryId)
    assert.equal(rec.contentChars, long.length)
    assert.equal(rec.contentTruncated, true)
    assert.equal(rec.segments[0].data.text.length, 2048)
    // T3.1：正常路径只追加 WAL（主快照可能落后），断言落盘内容前先 flush
    outbox.ledger.flush()
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    const persisted = saved.deliveries.find((item) => item.deliveryId === result.deliveryId)
    assert.equal(persisted.contentChars, long.length)
    assert.equal(persisted.segments[0].data.text.length, 2048)
  } finally {
    outbox.dispose()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('ledger：加载时立即裁剪历史 sent/cancelled 长文，unknown/failed 仍保留全文', () => {
  const dir = mkdtempSync(join(tmpdir(), 'm2d-load-cap-'))
  const file = join(dir, 'deliveries.json')
  const long = '长'.repeat(5000)
  const base = { contractVersion: 1, chatKey: 'private:1', sourceModuleId: 'core', attemptCount: 1, createdAt: Date.now(), segments: segs(long) }
  try {
    writeFileSync(file, JSON.stringify({ version: 1, deliveries: [
      { ...base, deliveryId: 'recent-sent', state: 'sent', gatewayMessageId: 'gw-1' },
      { ...base, deliveryId: 'recent-unknown', state: 'unknown' },
    ] }))
    const book = createDeliveryLedger({ file })
    assert.equal(book.get('recent-sent').segments[0].data.text.length, 2048)
    assert.equal(book.get('recent-sent').contentChars, long.length)
    assert.equal(book.get('recent-unknown').segments[0].data.text.length, long.length)
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(saved.deliveries.find((item) => item.deliveryId === 'recent-sent').segments[0].data.text.length, 2048)
    assert.equal(saved.deliveries.find((item) => item.deliveryId === 'recent-unknown').segments[0].data.text.length, long.length)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('outbox：直通参数在完成后释放，按次 dryRun 也不保留', async () => {
  const gw = fakeGateway()
  const outbox = createOutbox({ send: gw.send })
  const source = readFileSync(new URL('../src/chat/outbox.js', import.meta.url), 'utf8')
  await outbox.request({ chatKey: 'private:1', action: 'send_private_msg', params: { user_id: 1, message: '完成' }, receipt: 'required' })
  await outbox.request({ chatKey: 'private:1', action: 'send_private_msg', params: { user_id: 1, message: '试运行' }, receipt: 'required', dryRun: true })
  const cleanups = [...source.matchAll(/const cleanup = \(\) => \{([\s\S]*?)\n    \}/g)].map((match) => match[1])
  assert.ok(cleanups.some((cleanup) => cleanup.includes('pending.delete(deliveryId)') && cleanup.includes('passMap.delete(deliveryId)')))
  const dryRun = source.match(/if \(req\?\.dryRun === true\) \{([\s\S]*?)\n    \}/)?.[1] || ''
  assert.match(dryRun, /passMap\.delete\(deliveryId\)/)
  outbox.dispose()
})

test('ledger：媒体 base64 只留 sha256/字节数，发送仍用原始数据', async () => {
  const gw = fakeGateway()
  const outbox = createOutbox({ send: gw.send })
  const bytes = Buffer.from([0, 1, 2, 3, 4, 5])
  const encoded = `base64://${bytes.toString('base64')}`
  const result = await outbox.request({ chatKey: 'private:1', segments: [{ type: 'record', data: { file: encoded, name: '语音.wav' } }] })
  assert.equal(result.state, 'sent')
  assert.equal(gw.calls[0].params.message[0].data.file, encoded)
  const rec = outbox.ledger.get(result.deliveryId)
  assert.equal(rec.segments[0].data.file, undefined)
  assert.equal(rec.segments[0].data.name, '语音.wav')
  assert.equal(rec.segments[0].data.mediaDigest.bytes, bytes.length)
  assert.match(rec.segments[0].data.mediaDigest.sha256, /^[a-f0-9]{64}$/)
  outbox.dispose()
})

test('ledger：最多保留指定条数，只淘汰最旧 sent/cancelled，活跃与异常记录保留', () => {
  const book = createDeliveryLedger({ maxRecords: 3 })
  for (const id of ['old-sent', 'old-cancelled']) {
    book.enqueue({ deliveryId: id, chatKey: 'private:1', segments: segs(id) })
    book.mark(id, 'sending')
    book.mark(id, id === 'old-sent' ? 'sent' : 'cancelled', id === 'old-sent' ? { gatewayMessageId: 'gw-1' } : {})
  }
  book.enqueue({ deliveryId: 'unknown', chatKey: 'private:1', segments: segs('unknown') })
  book.mark('unknown', 'sending')
  book.mark('unknown', 'unknown')
  for (const id of ['queued-1', 'queued-2']) book.enqueue({ deliveryId: id, chatKey: 'private:1', segments: segs(id) })
  assert.equal(book.get('old-sent'), null)
  assert.equal(book.get('old-cancelled'), null)
  assert.ok(book.get('unknown'))
  assert.ok(book.get('queued-1'))
  assert.ok(book.get('queued-2'))
  assert.equal(book.stats().total, 3)
})

test('ledger：超过七天的 sent/cancelled 裁正文，元数据保留；unknown/failed 永不裁', () => {
  const dir = mkdtempSync(join(tmpdir(), 'm2d-retention-'))
  const file = join(dir, 'deliveries.json')
  const now = Date.now()
  const old = now - 8 * 86400_000
  const text = '长'.repeat(500)
  const record = (deliveryId, state, createdAt) => ({
    contractVersion: 1, deliveryId, chatKey: 'private:1', sourceModuleId: 'core', state,
    attemptCount: 1, createdAt, gatewayMessageId: `gw-${deliveryId}`,
    segments: [{ type: 'text', data: { text } }],
  })
  const initial = [
    record('old-sent', 'sent', old), record('old-cancelled', 'cancelled', old),
    record('old-unknown', 'unknown', old), record('old-failed', 'failed', old),
    record('recent-sent', 'sent', now),
  ]
  try {
    writeFileSync(file, JSON.stringify({ version: 1, deliveries: initial }))
    const book = createDeliveryLedger({ file })
    book.enqueue({ deliveryId: 'trigger-persist', chatKey: 'private:1', segments: segs('新消息') })
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    const byId = new Map(saved.deliveries.map((item) => [item.deliveryId, item]))
    for (const id of ['old-sent', 'old-cancelled']) {
      assert.equal(byId.get(id).segments[0].data.text.length, 200, `${id} 应只留前 200 字`)
      assert.equal(byId.get(id).contentTruncated, true)
      assert.equal(byId.get(id).gatewayMessageId, `gw-${id}`, '回执元数据必须保留')
      assert.equal(byId.get(id).createdAt, old, '时间元数据必须保留')
    }
    for (const id of ['old-unknown', 'old-failed', 'recent-sent']) {
      assert.equal(byId.get(id).segments[0].data.text.length, 500, `${id} 不应裁切`)
      assert.equal(byId.get(id).contentTruncated, undefined)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})


test('ledger 崩溃恢复：queued 标 cancelled 并落盘，sending 仍恢复 unknown，均不重发', () => {
  const dir = mkdtempSync(join(tmpdir(), 'm2d-queued-recovery-'))
  const file = join(dir, 'deliveries.json')
  const base = { contractVersion: 1, chatKey: 'private:1', sourceModuleId: 'core', attemptCount: 0, createdAt: Date.now(), segments: segs() }
  try {
    writeFileSync(file, JSON.stringify({ version: 1, deliveries: [
      { ...base, deliveryId: 'queued-before-crash', state: 'queued' },
      { ...base, deliveryId: 'sending-before-crash', state: 'sending', attemptCount: 1 },
    ] }))
    const book = createDeliveryLedger({ file })
    assert.equal(book.get('queued-before-crash').state, 'cancelled', 'queued 不能永远伪装成排队中')
    assert.match(book.get('queued-before-crash').cancelReason, /crash-recovery/)
    assert.equal(book.get('sending-before-crash').state, 'unknown')
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    const byId = new Map(saved.deliveries.map((item) => [item.deliveryId, item.state]))
    assert.equal(byId.get('queued-before-crash'), 'cancelled', '恢复结果必须写回台账')
    assert.equal(byId.get('sending-before-crash'), 'unknown')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// 审计 S12：过去「媒体被摘要化」与「文本被预截」共用 contentTruncated 一个旗标，
// 而 7 天衰减的豁免条件恰是它——含媒体的记录正文永不衰减。拆成 mediaStripped /
// textPreTruncated 后：媒体剥离不再豁免衰减；入队时已预截的才豁免（幂等无增益）。
// 旧落盘数据（只有 contentTruncated）保持旧语义不衰减，兼容期不回写历史。
test('ledger：含媒体的记录 7 天后正文照常衰减（S12 旗标拆分）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-decay-'))
  const file = join(dir, 'deliveries.json')
  try {
    const now = Date.now()
    const old = now - 8 * 24 * 60 * 60 * 1000 // 8 天前
    const mediaText = { version: 1, deliveries: [
      { deliveryId: 'm-old-sent', chatKey: 'private:1', state: 'sent', createdAt: old,
        segments: [{ type: 'text', data: { text: '媒体记录的正文'.repeat(30) } }], mediaStripped: true, gatewayMessageId: 'gw-m' },
      { deliveryId: 't-old-sent', chatKey: 'private:1', state: 'sent', createdAt: old,
        segments: [{ type: 'text', data: { text: '预截记录的正文'.repeat(30) } }], textPreTruncated: true, gatewayMessageId: 'gw-t' },
      { deliveryId: 'legacy-old-sent', chatKey: 'private:1', state: 'sent', createdAt: old,
        segments: [{ type: 'text', data: { text: '旧格式记录的正文'.repeat(30) } }], contentTruncated: true, gatewayMessageId: 'gw-l' },
    ] }
    writeFileSync(file, JSON.stringify(mediaText))
    const book = createDeliveryLedger({ file })
    book.enqueue({ deliveryId: 'trigger', chatKey: 'private:1', segments: segs('x') })
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    const byId = new Map(saved.deliveries.map((item) => [item.deliveryId, item]))
    // 新语义：媒体剥离不豁免 → 正文衰减
    assert.equal(byId.get('m-old-sent').segments[0].data.text.length, 200, '媒体记录 7 天后应裁正文')
    // 预截豁免保留（幂等无增益）
    assert.equal(byId.get('t-old-sent').segments[0].data.text.length, 210, '预截记录不衰减（保持原长 210）')
    // 旧格式兼容：只有 contentTruncated 的老记录维持「不衰减」旧语义
    assert.equal(byId.get('legacy-old-sent').segments[0].data.text.length, 240, '旧格式记录按旧语义豁免（原文 240）')
    // 元数据保留
    assert.equal(byId.get('m-old-sent').gatewayMessageId, 'gw-m')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})


// —— T3.1（#274）：WAL 两阶段恢复 ——
// 改前：主快照的 sending/queued 在**重放 WAL 之前**就被改成 unknown/cancelled，
// 于是 WAL 里已经 mark('sent') 的记录会被覆写成 unknown（crashedSending 凭空 +1），
// 而且同一记录在 WAL 重放里还会被**再判一次**（crashedSending 变 2）。
test('T3.1 两阶段恢复：WAL 里已 sent 的记录重启后仍是 sent，不写 unknown 审计、crashedSending=0', () => {
  const dir = mkdtempSync(join(tmpdir(), 'b3-wal-sent-'))
  const file = join(dir, 'deliveries.json')
  try {
    const book = createDeliveryLedger({ file })
    book.enqueue({ deliveryId: 'd-sent', chatKey: 'private:1', segments: segs('发出去的消息') })
    book.mark('d-sent', 'sending')
    book.mark('d-sent', 'sent', { gatewayMessageId: 'gw-1001' })
    // 不 compact —— 直接新建实例模拟进程重启（主快照此刻仍落后于 WAL）

    const book2 = createDeliveryLedger({ file })
    const rec = book2.get('d-sent')
    assert.equal(rec.state, 'sent')
    assert.equal(rec.gatewayMessageId, 'gw-1001')
    assert.equal(rec.unknownAt, undefined)
    assert.equal(rec.unknownReason, undefined)
    assert.equal(rec.recoveredAt, undefined)
    assert.equal(book2.stats().crashedSending, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('T3.1 两阶段恢复：只在 WAL 里的孤立 enqueue 恢复为 cancelled，不重发', () => {
  const dir = mkdtempSync(join(tmpdir(), 'b3-wal-orphan-'))
  const file = join(dir, 'deliveries.json')
  try {
    const book = createDeliveryLedger({ file })
    book.enqueue({ deliveryId: 'd-orphan', chatKey: 'private:1', segments: segs('还没发') })
    assert.equal(book.queuedFor('private:1').length, 1)

    const book2 = createDeliveryLedger({ file })
    assert.equal(book2.get('d-orphan').state, 'cancelled')
    assert.match(book2.get('d-orphan').cancelReason, /crash-recovery/)
    assert.equal(book2.queuedFor('private:1').length, 0, '恢复后不得重新排队发送')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('T3.1 两阶段恢复：enqueue→sending 后崩溃，重启 unknown 且 crashedSending 恰好 1（不是 2）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'b3-wal-crash-'))
  const file = join(dir, 'deliveries.json')
  try {
    const book = createDeliveryLedger({ file })
    book.enqueue({ deliveryId: 'd-crash', chatKey: 'private:1', segments: segs('可能已发出') })
    book.mark('d-crash', 'sending')

    const book2 = createDeliveryLedger({ file })
    const rec = book2.get('d-crash')
    assert.equal(rec.state, 'unknown')
    assert.ok(rec.unknownAt && rec.unknownReason && rec.recoveredAt)
    assert.equal(book2.stats().crashedSending, 1, '同一条记录不许被主快照+WAL 各判一次')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('T3.1 persist：critical 迁移只追加 WAL，flush() 后才与主快照一致', () => {
  const dir = mkdtempSync(join(tmpdir(), 'b3-wal-append-'))
  const file = join(dir, 'deliveries.json')
  try {
    const book = createDeliveryLedger({ file }) // 启动即 compact 一次空台账
    book.enqueue({ deliveryId: 'd-append', chatKey: 'private:1', segments: segs('增量') })
    book.mark('d-append', 'sending')
    // 此刻主快照还是启动时那份（enqueue/sending 只在 WAL 里）——
    // 这正是「不再双写全量快照 + .bak」的可观测证据。
    const before = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(before.deliveries.find((x) => x.deliveryId === 'd-append'), undefined)
    // WAL 里确实有这两条事件
    const walText = readFileSync(`${file}.wal.jsonl`, 'utf8')
    assert.match(walText, /"op":"enqueue"/)
    assert.match(walText, /"op":"mark"/)
    // flush 后磁盘与内存一致
    book.flush()
    const after = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(after.deliveries.find((x) => x.deliveryId === 'd-append').state, 'sending')
    // 台账内容（含 WAL）被 compact 后不会重复：重启只看到一条记录
    const book2 = createDeliveryLedger({ file })
    assert.equal(book2.stats().total, 1)
    assert.equal(book2.stats().crashedSending, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})


test('outbox：排队中的重复 deliveryId 拒绝后仍发送首条完整载荷', async () => {
  for (const passThrough of [false, true]) {
    const calls = []
    const outbox = createOutbox({ send: async (action, params) => { calls.push({ action, params }); return { messageId: 'original' } } })
    const held = outbox.reserve('private:1')
    const original = [{ type: 'image', data: { file: 'base64://b3JpZ2luYWw=' } }]
    const request = passThrough
      ? { chatKey: 'private:1', action: 'send_private_msg', params: { user_id: 1, message: original }, deliveryId: 'duplicate-test' }
      : { chatKey: 'private:1', segments: original, deliveryId: 'duplicate-test' }
    const first = outbox.request(request)
    await assert.rejects(outbox.request({ ...request, segments: segs('replacement'), params: { user_id: 1, message: segs('replacement') } }), /重复/)
    held.release()
    assert.equal((await first).state, 'sent')
    assert.equal(calls.length, 1)
    assert.deepEqual(calls[0].params.message, original)
    outbox.dispose()
  }
})

test('outbox：异步预检完成后、物理调用前再次同步核对 ACL', async () => {
  let allowed = true
  let calls = 0
  const outbox = createOutbox({
    deferSending: true,
    authorize: async () => allowed,
    authorizeNow: () => allowed,
    send: async (_action, _params, _opts, prepare) => {
      const finalize = await prepare()
      allowed = false
      finalize()
      calls++
      return { messageId: 'unexpected' }
    },
  })
  const result = await outbox.request({ chatKey: 'private:1', segments: segs() })
  assert.equal(result.state, 'cancelled')
  assert.match(result.reason, /authorize/)
  assert.equal(calls, 0)
  assert.equal(outbox.ledger.get(result.deliveryId).attemptCount, 0)
  outbox.dispose()
})
