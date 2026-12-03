// 审计 C-3 / B3：ask_user_question 多题只解析第 1 题——后 2 题永远空答案。
// 修复后：多题拆成逐题串行收集，每一题独立解析、收齐后一次 resolve；
// 超时按「整题批」语义给默认空答案（已答部分保留）。
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createQuestionRegistry } from '../src/chat/questions.js'

function fixture() {
  const sent = []
  const registry = createQuestionRegistry({
    deliver: async (chatId, text) => { sent.push({ chatId, text }); return { ok: true } },
    ownerQQ: () => '10001',
    timeoutMs: 5000,
    log: { info() {}, warn() {}, debug() {} },
  })
  return { registry, sent }
}
const q = (id, question, options = [], multiSelect = false) => ({ id, question, options: options.map((label, i) => ({ label, description: `d${i}` })), multiSelect })

test('三题逐题作答：每题独立解析，收齐一次 resolve', async () => {
  const { registry, sent } = fixture()
  const questions = [
    q('q1', '晚上吃什么', ['火锅', '日料', '随便']),
    q('q2', '叫谁一起', ['阿花', '阿强', '都叫'], true),
    q('q3', '几点出门'),
  ]
  const p = registry.ask('private:10001', { questions, agent: { session: { id: 's1' } } })
  // 卡片只呈现第 1 题（旧行为是一张大杂烩卡只收第 1 答）
  await new Promise((r) => setImmediate(r))
  assert.match(sent[0].text, /第 1\/3 问/, '第一张卡要标明进度')
  assert.ok(registry.has('private:10001'), '答完 1 题前应保持挂起')

  assert.equal(registry.handleReply('private:10001', 'A', '10001'), true) // q1 → 火锅
  await new Promise((r) => setImmediate(r))
  assert.match(sent.at(-1).text, /第 2\/3 问/, '收到第 1 答后应发第 2 题卡')
  assert.ok(registry.has('private:10001'), '还有 2 题未答，继续挂起')

  assert.equal(registry.handleReply('private:10001', 'A,B', '10001'), true) // q2 多选
  await new Promise((r) => setImmediate(r))
  assert.match(sent.at(-1).text, /第 3\/3 问/, '接着发第 3 题卡')

  assert.equal(registry.handleReply('private:10001', '七点半', '10001'), true) // q3 自由文本
  const result = await p
  assert.equal(result.answers.length, 3)
  assert.deepEqual(result.answers[0], { id: 'q1', selected: ['火锅'] })
  assert.deepEqual(result.answers[1].selected, ['阿花', '阿强'], '多选题按自己的选项解析，不能拿第 1 题的选项表')
  assert.equal(result.answers[2].custom, '七点半')
  assert.equal(registry.has('private:10001'), false, '收齐后不再挂起')
})

test('多题中途超时：已答保留、未答回填空答案（不吊死模型）', async () => {
  const sent = []
  const registry = createQuestionRegistry({
    deliver: async (chatId, text) => { sent.push({ chatId, text }); return { ok: true } },
    ownerQQ: () => '10001',
    timeoutMs: 80,
    log: { info() {}, warn() {}, debug() {} },
  })
  const questions = [q('q1', '一', ['甲', '乙']), q('q2', '二', ['丙', '丁'])]
  const p = registry.ask('private:10001', { questions, agent: { session: { id: 's2' } } })
  await new Promise((r) => setImmediate(r))
  registry.handleReply('private:10001', '甲', '10001')
  await new Promise((r) => setImmediate(r))
  assert.match(sent.at(-1).text, /第 2\/2 问/, '答完第 1 题要立刻追问第 2 题（旧实现直接 resolve 收工）')
  const result = await p // q2 没人答 → 超时回填
  assert.equal(result.answers.length, 2)
  assert.deepEqual(result.answers[0].selected, ['甲'], '第一题的答案不能因后面超时被丢')
  assert.deepEqual(result.answers[1], { id: 'q2', selected: [] })
})

test('单题老流程不变（回归锁）', async () => {
  const { registry, sent } = fixture()
  const p = registry.ask('private:10001', { questions: [q('s1', '要发吗', ['发', '不发'])], agent: { session: { id: 's3' } } })
  await new Promise((r) => setImmediate(r))
  assert.doesNotMatch(sent[0].text, /第 1\/1 问/, '单题不显示进度')
  assert.equal(registry.handleReply('private:10001', '发', '10001'), true)
  const r = await p
  assert.deepEqual(r.answers, [{ id: 's1', selected: ['发'] }])
})
