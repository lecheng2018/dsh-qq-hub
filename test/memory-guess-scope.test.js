// 记忆注入的两条口径回归（2026-12-03 真机记忆投毒事故）。
//
// 事故链：提炼层把「OpenAI 发了哪些模型」这类第三方实体事实写成 about=主人QQ
// → isOwnerMemory 命中 → shouldForget 恒假 → 一条 status=guess 的猜测永生；
// 同时注入行（memoryLine）对 guess 不带任何标记，读起来跟核实过的事实一模一样
// → 她拿猜测当记忆直接抢答（答出不存在的 6.1、把 2026-11-17 记成 2025 年）。
//
// 两道闸各自钉死：
//   ① memoryLine：guess 必须带「（我猜的，没核实）」，hearsay 仍标「（听X说）」；
//   ② resolveEntryAbout：about 指向产品/公司/模型名时不得落任何人的 QQ。
import test from 'node:test'
import assert from 'node:assert/strict'

import { memoryLine } from '../src/features/memory-core.js'
import { collectSpeakers, resolveEntryAbout } from '../src/features/memory-extractor.js'

const NOW = 1_800_000_000_000
const OWNER = '10000001' /* pii-scan:ignore 测试假号 */
const PEER = '30000002' /* pii-scan:ignore 测试假号 */
const BOT = '20000002' /* pii-scan:ignore 测试假号 */
const GID = '555' /* pii-scan:ignore 测试假群号 */

// ---------------------------------------------------------------------------
// ① 注入行的不确定性标注
// ---------------------------------------------------------------------------

test('memoryLine：guess 带「我猜的，没核实」，不能再伪装成确定事实', () => {
  const base = { at: NOW, aboutName: 'OpenAI', text: 'GPT-6.2 是 11月17号发的' }
  assert.match(memoryLine({ ...base, status: 'guess' }, NOW), /（我猜的，没核实）/)
  // 已核实条目不许带标记（否则什么都像猜的，等于没有信号）
  assert.doesNotMatch(memoryLine({ ...base }, NOW), /我猜的/)
  assert.doesNotMatch(memoryLine({ ...base, status: 'verified' }, NOW), /我猜的/)
})

test('memoryLine：hearsay 与 guess 两种标记互不串', () => {
  const base = { at: NOW, aboutName: '小张', text: '喜欢乌龙茶' }
  assert.match(memoryLine({ ...base, status: 'hearsay', speaker: '小李' }, NOW), /（听小李说）/)
  assert.doesNotMatch(memoryLine({ ...base, status: 'guess' }, NOW), /听.*说/)
  assert.doesNotMatch(memoryLine({ ...base, status: 'hearsay' }, NOW), /我猜的/)
})

// ---------------------------------------------------------------------------
// ② about 落库口径：第三方实体不许挂到人名下
// ---------------------------------------------------------------------------

const GROUP_TRANSCRIPT = [
  `该睡觉了(${OWNER})：openai有什么模型？现在还可以用的`,
  '我：现在主力就是 GPT-6 一家',
  `潮汐(${PEER})：它刚那GPT-6.2我咋没听过`,
].join('\n')

test('collectSpeakers：认得出聊天里的人，不把 bot 自己算进去', () => {
  const s = collectSpeakers(GROUP_TRANSCRIPT)
  assert.ok(s.names.has('该睡觉了'), '带 QQ 的说话人要收进来')
  assert.ok(s.names.has('潮汐'), '第二个说话人也要收进来')
  assert.equal(s.qqByName.get('该睡觉了'), OWNER)
  assert.ok(!s.names.has('我'), 'bot 自己的行不算人')
})

test('collectSpeakers：空间动态那种「昵称：正文」也算人', () => {
  const s = collectSpeakers('麦队友：今天去游泳了\n  └ 我：厉害')
  assert.ok(s.names.has('麦队友'))
})

test('resolveEntryAbout：真机投毒案例——about=OpenAI 却填了主人QQ，必须留空', () => {
  const speakers = collectSpeakers(GROUP_TRANSCRIPT)
  assert.equal(resolveEntryAbout({
    aboutText: 'OpenAI', qq: OWNER, chatId: `group:${GID}`, ownerName: '主人', botQQ: BOT, speakers,
  }), '', '第三方实体不许拿到任何人的 QQ（否则 isOwnerMemory → 永不遗忘）')
})

test('resolveEntryAbout：私聊里没给 about_qq 也不许兜底成聊天对方', () => {
  const speakers = collectSpeakers('你：gemini最新模型是什么\n我：4 系列')
  for (const name of ['OpenAI', 'Gemini 4 系列', 'GLM-5.4', 'Claude']) {
    assert.equal(resolveEntryAbout({
      aboutText: name, qq: '', chatId: `private:${OWNER}`, ownerName: '主人', botQQ: BOT, speakers,
    }), '', `${name} 不是人，不该记成关于主人`)
  }
})

test('resolveEntryAbout：真是指人时口径不变（旧行为零破坏）', () => {
  const speakers = collectSpeakers(GROUP_TRANSCRIPT)
  // 群里点名某人 + 给了 QQ
  assert.equal(resolveEntryAbout({
    aboutText: '该睡觉了', qq: OWNER, chatId: `group:${GID}`, ownerName: '主人', botQQ: BOT, speakers,
  }), OWNER)
  // 主人的称呼
  assert.equal(resolveEntryAbout({
    aboutText: '主人', qq: '', chatId: `private:${OWNER}`, ownerName: '主人', botQQ: BOT, speakers,
  }), OWNER, 'aboutName 是「主人」时仍按旧口径落主人 QQ')
  // 模型压根没写对象名 → 完全沿用旧口径
  assert.equal(resolveEntryAbout({
    aboutText: '', qq: PEER, chatId: `group:${GID}`, ownerName: '主人', botQQ: BOT, speakers,
  }), PEER)
  assert.equal(resolveEntryAbout({
    aboutText: '', qq: '', chatId: `private:${OWNER}`, ownerName: '主人', botQQ: BOT, speakers,
  }), OWNER, '私聊无对象名时兜底聊天对方（旧行为）')
  // bot 自己的 QQ 永不当作对象
  assert.equal(resolveEntryAbout({
    aboutText: '', qq: BOT, chatId: `group:${GID}`, ownerName: '主人', botQQ: BOT, speakers,
  }), '')
})

test('resolveEntryAbout：脏输入不抛，缺 speakers 时按最保守口径', () => {
  assert.equal(resolveEntryAbout(), '', '无参调用返回空串')
  assert.equal(resolveEntryAbout({ aboutText: 'OpenAI', qq: OWNER, chatId: `group:${GID}` }), '')
  assert.equal(resolveEntryAbout({ aboutText: '  OpenAI  ', qq: `0${OWNER}`, chatId: `group:${GID}` }), '', '带脏字符的 QQ 也要归一后判名')
})
