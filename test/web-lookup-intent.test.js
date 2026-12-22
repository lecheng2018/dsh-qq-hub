import test from 'node:test'
import assert from 'node:assert/strict'
import { normalize } from '../src/core/config.js'
import { rulesLayers } from '../src/persona/personas.js'
import { classifyQuestion, groupLookupRule, needsRecovery, recentAnswer } from '../src/modules/web-lookup/intent.js'
import { createLookupStats } from '../src/modules/web-lookup/stats.js'

const qa = { mode: 'proactive' }
const sample = { mode: 'must', text: '啊，咋掉的，我了解一下', quote: '确实会掉，得重新弄', recent: ['Google Gemini 学生认证'] }

test('群聊查证：旧配置默认均衡，非法配置回落，只有模块提供联网规则才切换人设契约', () => {
  for (const webQa of [{}, { mode: 'unknown', contextAware: 0, retryOnUncertainty: 'true' }]) {
    const cfg = normalize({ group: { webQa } })
    assert.equal(cfg.group.webQa.mode, 'balanced')
    assert.equal(cfg.group.webQa.contextAware, true)
    assert.equal(cfg.group.webQa.retryOnUncertainty, true)
    assert.equal(cfg.group.webQa.enabled, false)
  }
  const cfg = normalize({ group: { webQa: { enabled: true, ...qa, contextAware: false, retryOnUncertainty: false } } })
  assert.equal(cfg.group.webQa.mode, 'proactive')
  assert.equal(cfg.group.webQa.retryOnUncertainty, false)
  assert.equal(cfg.group.webQa.contextAware, false)
  const extra = [groupLookupRule(cfg.group.webQa)]
  assert.doesNotMatch(extra[0], /结合引用/)
  assert.match(rulesLayers('social', cfg, { extra }).cognitive.join(''), /按联网规则先核实/)
  assert.match(rulesLayers('social', cfg).cognitive.join(''), /没查过资料或拿不准时直说不知道/)
  assert.match(rulesLayers('private', cfg, { extra }).cognitive.join(''), /没查过、拿不准就说不知道/)
})

test('脱敏追问回放：按档位、引用、上轮回答和近期话题识别；只用固定公开词组补查', () => {
  assert.equal(classifyQuestion(sample, { mode: 'conservative' }), null)
  assert.equal(classifyQuestion(sample, { ...qa, contextAware: false }), null)
  for (const source of [{ recent: sample.recent }, { quote: '↳ 转述 某人 的话：「Gemini学生认证会掉」' }, { previous: recentAnswer('Gemini学生资格认证') }]) {
    const plan = classifyQuestion({ text: sample.text, ...source }, {}, source.previous)
    assert.equal(plan.kind, 'followup')
    assert.equal(plan.query, 'Google Gemini student verification eligibility expiration official support')
  }
  for (const text of ['真的假的', '为啥啊', '咋弄', '还能用吗', '还有吗', '这俩有啥区别']) {
    assert.equal(classifyQuestion({ text }, qa), null, text)
    assert.equal(classifyQuestion({ ...sample, text }, qa).kind, 'followup', text)
  }
  for (const text of ['现在多少额度', 'Claude 最新版本是哪个', '今天的天气怎么样', '帮我查一下火车时刻表']) {
    assert.ok(classifyQuestion({ text }, { mode: 'conservative' }), text)
  }
  for (const text of ['Gemini 学生认证会不会掉', '额度怎么突然变少', '手机丢了怎么办', '认证具体机制', '规则为什么改', '学生优惠资格怎么续', '订阅退款规则是什么']) {
    assert.ok(classifyQuestion({ text }, {}), text)
  }
  assert.equal(classifyQuestion({ text: '潮汐为什么会出现' }, qa).kind, 'knowledge')
  assert.equal(classifyQuestion({ text: '潮汐为什么会出现' }, {}), null)
  assert.equal(classifyQuestion({ ...sample, mode: 'interject' }, qa), null)
  for (const text of ['给个', '你喜欢哪个', '今天好累', '好困', '你咋掉的', '我今天又掉下悬崖了', '我今天又被封号了', '听说额度降了', '群里谁有会员？', '假设还有额度呢', '别查这个价格了', '我的订单怎么退款', '你觉得 Gemini 咋样', '哈哈哈哈', '我现在心情怎么样']) {
    assert.equal(classifyQuestion({ ...sample, text }, qa), null, text)
  }
  assert.equal(classifyQuestion({ text: '真的假的', recent: ['Claude 额度怎么计算'], quote: 'Google Gemini 学生认证' }, qa, recentAnswer('Google Gemini 学生资格认证')).query, 'Google Gemini student verification eligibility expiration official support')
  const productSwitch = classifyQuestion({ text: '真的假的', recent: ['Google Gemini 学生认证', 'Claude 额度限制'] }, qa, recentAnswer('Google Gemini 学生资格认证'))
  assert.equal(productSwitch.query, 'Anthropic Claude usage limits official support')
  const namedCurrent = classifyQuestion({ text: 'Claude 还有吗', recent: ['Google Gemini 学生认证'] }, qa, recentAnswer('Google Gemini 学生资格认证'))
  assert.equal(namedCurrent.query, '')
  assert.equal(classifyQuestion({ text: '这俩有啥区别', recent: ['Claude 和 Gemini 的额度限制'] }, qa).query, '')
  for (const text of ['我就听大家说的', '不太清楚', '具体机制没研究过 不瞎编', '没仔细研究', '这个真不知道', '不敢确定']) assert.equal(needsRecovery(text), true, text)
  for (const text of ['[沉默]', '你说的是哪一种？', '我很确定', '有额度限制']) assert.equal(needsRecovery(text), false, text)
})

test('群统计按回合去重、隐去完整标识和查询，窗口滚动到 24 小时，重载释放', () => {
  let now = 0
  const stats = createLookupStats(() => now)
  const turn = { chatId: 'group:123456', turnId: 't1', plan: { query: 'private text' } }
  stats.begin(turn)
  Object.assign(turn.counts, { requests: 2, calls: 3, cached: 1 })
  stats.finish({ ...turn, turnId: 'stale' })
  assert.equal(stats.snapshot().total.turns, 0)
  stats.finish(turn)
  stats.finish(turn)
  now++
  const second = { ...turn, chatId: 'group:333333', turnId: 't2' }
  stats.begin(second)
  stats.finish(second)
  const { total, groups } = stats.snapshot()
  assert.equal(groups.length, 2)
  assert.equal(total.turns, 2)
  assert.equal(total.covered, 1)
  assert.equal(total.missed, 1)
  assert.equal(total.calls, 3)
  assert.doesNotMatch(JSON.stringify(groups), /123456|333333|private text/)
  now = 24 * 3600_000
  assert.equal(stats.snapshot().total.turns, 1)
  stats.clear()
  assert.deepEqual(stats.snapshot().groups, [])
})
