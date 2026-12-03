// M1 回归：静态回答契约（group.answerContract，默认开）。
//
// 计划书 v2.1 · M1：群聊「问答不够正经」的根因之一是规则层只强调「短与敷衍」，
// 没给「被直接提问时的例外条款」。这里钉四件事：
//   ① answerContract(kind, cfg) 是纯函数，开关关掉返回空数组；
//   ② 契约文本落在 cognitive 层、紧跟【说人话，别写报表】之后（每轮一致，不做每轮注入）；
//   ③ social 版三条核心条款齐（直接提问先结论后依据 / 不确定直说不编 / 闲聊保持短），
//      private 版同原则但允许展开；
//   ④ 关到 false 后 rulesText 与基线逐字一致（除新增这几行以外零差异）。
import test from 'node:test'
import assert from 'node:assert/strict'

import { answerContract, rulesLayers, rulesText } from '../src/persona/personas.js'
import { normalize } from '../src/core/config.js'

const OWNER = '10000001' /* pii-scan:ignore 测试假号 */
const base = { ownerQQ: OWNER, ownerName: '主人', stickers: {}, imageGen: {}, bili: {} }

test('① answerContract 是纯函数：开关缺省/为 true 出行，显式 false 返回空', () => {
  const social = answerContract('social', base)
  assert.ok(Array.isArray(social) && social.length === 3, `social 契约应给 3 条（实际 ${JSON.stringify(social)}）`)
  assert.ok(answerContract('private', base).length === 3, 'private 契约同样 3 条')
  assert.deepEqual(answerContract('social', { ...base, group: { answerContract: false } }), [], '关掉开关 = 不注入')
  assert.deepEqual(answerContract('private', { ...base, group: { answerContract: false } }), [], '关掉开关 = 不注入')
  // 未知 kind（大小写写错、以后新增的口径）按公开口径处理，与 rulesLayers 的 fail-safe 一致
  assert.deepEqual(answerContract('Social', base), social)
})

test('② 契约注入 cognitive 层，紧跟【说人话，别写报表】之后', () => {
  const layers = rulesLayers('social', { ...base, group: {} })
  const i = layers.cognitive.findIndex((l) => l.includes('说人话，别写报表'))
  const j = layers.cognitive.findIndex((l) => l.includes('被直接问具体问题时'))
  assert.ok(i >= 0, '基线示范行还在')
  assert.ok(j >= 0, '契约进了 cognitive 层')
  assert.equal(j, i + 1, '契约必须紧跟在【说人话，别写报表】后面')
  assert.equal(layers.protocol.some((l) => l.includes('被直接问具体问题时')), false, '不该混进协议层')
})

test('③ social 契约内容：直接提问先结论、不确定直说、闲聊保持短', () => {
  const txt = rulesText('social', { ...base, group: {} })
  assert.match(txt, /被直接问具体问题时[\s\S]{0,200}先给明确结论/, '被直接提问时要先给结论再给依据')
  assert.match(txt, /可以比平时长/, '明确允许比平时长')
  assert.match(txt, /1\. … 2\. …|1\. .* 2\./, '给出平铺编号的写法')
  assert.match(txt, /别用「你自己查」「懒得动」打发/, '点名不许用这两句打发提问')
  assert.match(txt, /代劳玩笑除外/, '但替人写文书这类代劳玩笑仍可怼回去（不与 dafeiyu 卡的示范冲突）')
  assert.match(txt, /不确定就直说[\s\S]{0,160}别编/, '不确定就直说，别编')
  assert.match(txt, /最新版本|价格|比赛结果/, '实时信息不给确定数字')
  assert.match(txt, /闲聊保持短/, '闲聊仍保持短，活人感不塌')
})

test('③ private 契约同原则但允许展开，且不写群聊口径', () => {
  const txt = rulesText('private', { ...base, group: {} })
  assert.match(txt, /被直接问具体问题时/)
  assert.match(txt, /不确定就直说/)
  assert.match(txt, /闲聊还是短/)
  assert.equal(txt.includes('群里比私聊更短'), false, '私聊规则里不该出现群聊口径')
  assert.ok(txt.includes(OWNER), '私聊仍然认得出主人（既有契约）')
})

test('④ 开关关掉 = 基线逐字一致（只摘掉新增契约行，别的一个字符不动）', () => {
  const on = rulesText('social', { ...base, group: {} })
  const off = rulesText('social', { ...base, group: { answerContract: false } })
  const stripped = on.split('\n').filter((l) => !/被直接问具体问题时|不确定就直说|闲聊保持短/.test(l)).join('\n')
  assert.equal(off, stripped, '关闭 answerContract 后必须与开启态只差这几行')
  assert.equal(off.includes('被直接问具体问题时'), false)
  assert.ok(off.includes('说人话，别写报表'), '基线示范行不受影响')
})

test('④ 关闭 answerContract 不影响身份保密与防刷屏条款', () => {
  const off = rulesText('social', { ...base, group: { answerContract: false } })
  for (const phrase of ['【身份保密】', '我是你主人', '不报任何 QQ 号或群号', '群里比私聊更短', '某某说过']) {
    assert.ok(off.includes(phrase), `既有防线被误删：${phrase}`)
  }
})

test('⑤ 配置默认与归一化：group.answerContract 默认 true，杂值归一', () => {
  assert.equal(normalize({}).group.answerContract, true, '默认开')
  assert.equal(normalize({ group: { answerContract: false } }).group.answerContract, false, '显式 false 留得住')
  assert.equal(normalize({ group: { answerContract: 'yes' } }).group.answerContract, true, '杂值归为布尔')
})
