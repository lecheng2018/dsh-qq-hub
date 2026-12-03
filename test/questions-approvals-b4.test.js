// 审计 C-4 / B4：
// ① questions：同一 chat 的多个提问不能再「后问顶掉前问」（旧实现直接 cancel 前一条，
//    两个并行回合互相取消，模型拿到的永远是「提问已失效」）。按 (chatId, sessionId)
//    排队，回复按 FIFO 消费，互不取消。
// ② approvals：默认超时 60s → 180s，卡片秒数随配置动态渲染；新增「同意并本会话不再问」
//    ——进程内 Map<sessionId, Set<toolName>> 命中直接回 'allowed-once'（不再发卡）。
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createQuestionRegistry } from '../src/chat/questions.js'
import { createApprovalRegistry, parseApprovalCommand, formatApprovalCard } from '../src/chat/approvals.js'

const q = (id, question, options = []) => ({ id, question, options: options.map((label) => ({ label })), multiSelect: false })
const log = { info() {}, warn() {}, debug() {}, error() {} }

test('B4①：同一聊天两个会话的提问排队，不再互相取消', async () => {
  const sent = []
  const registry = createQuestionRegistry({
    deliver: async (chatId, text) => { sent.push(text); return { ok: true } },
    ownerQQ: () => '10001',
    timeoutMs: 5000,
    log,
  })
  const pA = registry.ask('private:10001', { questions: [q('a', 'A 要发吗', ['发', '不发'])], agent: { session: { id: 'sess-A' } } })
  const pB = registry.ask('private:10001', { questions: [q('b', 'B 要删吗', ['删', '留'])], agent: { session: { id: 'sess-B' } } })
  assert.equal(registry.pendingCount(), 2, '两条提问都要挂着（旧实现第二条会 cancel 第一条）')
  registry.handleReply('private:10001', '发', '10001') // 队头：sess-A
  registry.handleReply('private:10001', '删', '10001') // 补位后：sess-B
  const [rA, rB] = await Promise.all([pA, pB])
  assert.deepEqual(rA.answers, [{ id: 'a', selected: ['发'] }], '第一条回复喂给最早挂起的提问')
  assert.deepEqual(rB.answers, [{ id: 'b', selected: ['删'] }])
})

test('B4①：cancelBySession 只收该会话的队列，别的会话不受影响', async () => {
  const registry = createQuestionRegistry({ deliver: async () => ({ ok: true }), ownerQQ: () => '10001', timeoutMs: 5000, log })
  const pA = registry.ask('private:10001', { questions: [q('a', '甲', ['是'])], agent: { session: { id: 's-A' } } })
  const pB = registry.ask('private:10001', { questions: [q('b', '乙', ['是'])], agent: { session: { id: 's-B' } } })
  registry.cancelBySession('s-A', '会话重置')
  await assert.rejects(() => pA, /会话重置/)
  assert.equal(registry.has('private:10001'), true, 's-B 的提问还在')
  registry.handleReply('private:10001', '是', '10001')
  const rB = await pB
  assert.equal(rB.answers[0].id, 'b', '队列头补位后回复归 s-B')
})

test('B4①：cancel(chatId) 收掉该聊天的整条队列', async () => {
  const registry = createQuestionRegistry({ deliver: async () => ({ ok: true }), ownerQQ: () => '10001', timeoutMs: 5000, log })
  const pA = registry.ask('private:10001', { questions: [q('a', '甲', ['是'])], agent: { session: { id: 's-A' } } })
  const pB = registry.ask('private:10001', { questions: [q('b', '乙', ['是'])], agent: { session: { id: 's-B' } } })
  assert.equal(registry.cancel('private:10001', '重新开始'), true)
  await assert.rejects(() => pA, /重新开始/)
  await assert.rejects(() => pB, /重新开始/)
  assert.equal(registry.has('private:10001'), false)
})

test('B4②：审批卡片秒数随 timeoutMs 动态渲染；默认 180 秒', async () => {
  const grab = async (opts) => {
    const sent = []
    const registry = createApprovalRegistry({ deliver: async (c, t) => { sent.push(t); return { ok: true } }, ownerQQ: () => '10001', log, ...opts })
    const p = registry.request({ toolName: 'bash', arguments: {} }, { chatId: 'private:10001', sessionId: 'sx' })
    await new Promise((r) => setImmediate(r))
    registry.clear()
    await p
    return sent[0] || ''
  }
  assert.match(await grab({ timeoutMs: 45_000 }), /45 秒内有效/, '卡片秒数跟着配置走')
  assert.match(await grab({}), /180 秒内有效/, '不传 timeoutMs 默认 180 秒（旧 60 太急）')
  // host 兜底也从 60_000 抬到 180_000
  const { readFileSync } = await import('node:fs')
  const host = readFileSync(new URL('../src/host.js', import.meta.url), 'utf8')
  assert.match(host, /approvalTimeoutMs[\s\S]{0,25}\|\|\s*180_000/)
  // 独立函数保持默认 60s 口径由调用方覆盖（老调用零感知）
  assert.match(formatApprovalCard({ id: 9, toolName: 'bash' }, { timeoutMs: 90_000 }), /90 秒内有效/)
})

test('B4②：「同意并不再问」→ 本会话同类操作不再发卡，直接 allowed-once', async () => {
  const sent = []
  const registry = createApprovalRegistry({
    deliver: async (chatId, text) => { sent.push(text); return { ok: true } },
    ownerQQ: () => '10001',
    timeoutMs: 5000,
    log,
  })
  const p1 = registry.request({ toolName: 'bash', arguments: { command: 'ls' }, signal: new AbortController().signal }, { chatId: 'private:10001', sessionId: 's1' })
  await new Promise((r) => setImmediate(r))
  assert.equal(sent.length, 1, '第一次要发卡')
  const cmd = (sent[0].match(/#(\d+)/) || [])[1]
  assert.ok(cmd, '卡上有编号')
  assert.equal(registry.handleReply(`同意 #${cmd} 并不再问`, '10001', 'private:10001'), true)
  assert.equal(await p1, 'allowed-once')
  // 同会话同类工具：不再发卡，直接放行
  const p2 = registry.request({ toolName: 'bash', arguments: { command: 'pwd' }, signal: new AbortController().signal }, { chatId: 'private:10001', sessionId: 's1' })
  assert.equal(await p2, 'allowed-once')
  assert.equal(sent.filter((t) => /待审批操作/.test(t)).length, 1, '第二次不该再发审批卡')
  // 别的会话不吃到放行
  const p3 = registry.request({ toolName: 'bash', arguments: { command: 'whoami' }, signal: new AbortController().signal }, { chatId: 'private:10001', sessionId: 's2' })
  await new Promise((r) => setImmediate(r))
  assert.equal(registry.count(), 1, '新会话照常挂起等待审批')
  registry.clear()
  await p3
})

test('B4②：parseApprovalCommand 识别「同意并不再问」族说法', () => {
  assert.deepEqual(parseApprovalCommand('同意 #3 并不再问'), { action: 'approve-always', id: 3 })
  assert.deepEqual(parseApprovalCommand('同意 并 不再问'), { action: 'approve-always', id: undefined })
  assert.deepEqual(parseApprovalCommand('都同意'), { action: 'approve-always', id: undefined })
  assert.deepEqual(parseApprovalCommand('同意'), { action: 'approve', id: undefined })
  assert.equal(parseApprovalCommand('拒绝并不再问'), null, '拒绝没有不再问的语义')
})

// —— 审计整改 Batch 3（#294 review）：排队条目不得提前发卡/计时 ——
test('整改 B4：队列第 2+ 条静默排队，队头让位后才发卡计时', async () => {
  const sent = []
  const registry = createQuestionRegistry({
    deliver: async (chatId, text) => { sent.push(text); return { ok: true } },
    ownerQQ: () => '10001',
    timeoutMs: 5000,
    log,
  })
  const pA = registry.ask('private:10001', { questions: [q('a', '甲要发吗', ['发', '不发'])], agent: { session: { id: 'sq-1' } } })
  const pB = registry.ask('private:10001', { questions: [q('b', '乙要删吗', ['删', '留'])], agent: { session: { id: 'sq-2' } } })
  await new Promise((r) => setImmediate(r))
  assert.equal(sent.length, 1, '只发卡给队头（旧实现第二条 ask 立刻也发一张）')
  assert.match(sent[0], /甲/)

  registry.handleReply('private:10001', '发', '10001')
  const rA = await pA
  assert.deepEqual(rA.answers, [{ id: 'a', selected: ['发'] }])
  await new Promise((r) => setImmediate(r))
  assert.ok(sent.some((t) => /乙/.test(t)), '队头让位后，第二条现在才发卡（含"乙"的卡）')
  assert.equal(sent.filter((t) => /甲|乙/.test(t)).length, 2, '题目卡恰好各发一张，无提前发卡')

  registry.handleReply('private:10001', '留', '10001')
  const rB = await pB
  assert.deepEqual(rB.answers, [{ id: 'b', selected: ['留'] }])
  assert.equal(registry.pendingCount(), 0)
})

test('整改 B4：排队条目的超时从「激活时」起算，不是入队时', async () => {
  const sent = []
  const registry = createQuestionRegistry({
    deliver: async (chatId, text) => { sent.push(text); return { ok: true } },
    ownerQQ: () => '10001',
    timeoutMs: 80,
    log,
  })
  const pA = registry.ask('private:10001', { questions: [q('a', '甲', ['是'])], agent: { session: { id: 'sq-3' } } })
  await new Promise((r) => setTimeout(r, 30))
  const pB = registry.ask('private:10001', { questions: [q('b', '乙', ['是'])], agent: { session: { id: 'sq-4' } } })
  const rA = await pA // A 到 80ms 超时回填
  assert.deepEqual(rA.answers, [{ id: 'a', selected: [] }])
  assert.equal(sent.filter((t) => /超时/.test(t)).length, 1, '只有队头超时过一次')
  await new Promise((r) => setTimeout(r, 40))
  assert.equal(sent.filter((t) => /超时/.test(t)).length, 1, 'B 的计时从激活起算：此刻还不该超时')
  registry.handleReply('private:10001', '是', '10001')
  const rB = await pB
  assert.deepEqual(rB.answers, [{ id: 'b', selected: ['是'] }])
})
