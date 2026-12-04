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

import { memoryLine, shouldForget, clarityOf } from '../src/features/memory-core.js'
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
  const base = { at: NOW, aboutName: 'OpenAI', text: '该型号上个月发布' }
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
  `群友甲(${OWNER})：最新模型都有哪些`,
  '我：现在主力就是 GPT-6 一家',
  `群友乙(${PEER})：那个新版本我咋没听过`,
].join('\n')

test('collectSpeakers：认得出聊天里的人，不把 bot 自己算进去', () => {
  const s = collectSpeakers(GROUP_TRANSCRIPT)
  assert.ok(s.names.has('群友甲'), '带 QQ 的说话人要收进来')
  assert.ok(s.names.has('群友乙'), '第二个说话人也要收进来')
  assert.equal(s.qqByName.get('群友甲'), OWNER)
  assert.ok(!s.names.has('我'), 'bot 自己的行不算人')
})

test('collectSpeakers：空间动态那种「昵称：正文」也算人', () => {
  const s = collectSpeakers('好友甲：今天去游泳了\n  └ 我：厉害')
  assert.ok(s.names.has('好友甲'))
})

test('resolveEntryAbout：真机投毒案例——about=OpenAI 却填了主人QQ，必须留空', () => {
  const speakers = collectSpeakers(GROUP_TRANSCRIPT)
  assert.equal(resolveEntryAbout({
    aboutText: 'OpenAI', qq: OWNER, chatId: `group:${GID}`, ownerName: '主人', botQQ: BOT, speakers,
  }), '', '第三方实体不许拿到任何人的 QQ（否则 isOwnerMemory → 永不遗忘）')
})

test('resolveEntryAbout：私聊里没给 about_qq 也不许兜底成聊天对方', () => {
  const speakers = collectSpeakers('你：最新模型是什么\n我：4 系列')
  for (const name of ['OpenAI', 'Gemini 4 系列', 'GLM-5.4', 'Claude']) {
    assert.equal(resolveEntryAbout({
      aboutText: name, qq: '', chatId: `private:${OWNER}`, ownerName: '主人', botQQ: BOT, speakers,
    }), '', `${name} 不是人，不该记成关于主人`)
  }
})

test('resolveEntryAbout：明确的人物对象保留归因，无对象名不推测聊天对方', () => {
  const speakers = collectSpeakers(GROUP_TRANSCRIPT)
  assert.equal(resolveEntryAbout({
    aboutText: '群友甲', qq: OWNER, chatId: `group:${GID}`, ownerName: '主人', botQQ: BOT, speakers,
  }), OWNER)
  assert.equal(resolveEntryAbout({
    aboutText: '主人', qq: '', chatId: `private:${PEER}`, ownerName: '主人', ownerQQ: OWNER, botQQ: BOT, speakers,
  }), '', '主人称呼不能把私聊对方错认成主人')
  assert.equal(resolveEntryAbout({
    aboutText: '', qq: PEER, chatId: `group:${GID}`, ownerName: '主人', botQQ: BOT, speakers,
  }), '', '群聊无对象名时不能仅凭 QQ 猜测对象')
  assert.equal(resolveEntryAbout({
    aboutText: '', qq: OWNER, chatId: `private:${PEER}`, ownerName: '主人', ownerQQ: OWNER, botQQ: BOT, speakers,
  }), '', '私聊无对象名时不能用模型提供的 about_qq 归因对方')
  assert.equal(resolveEntryAbout({
    aboutText: '', qq: '', chatId: `private:${PEER}`, ownerName: '主人', ownerQQ: OWNER, botQQ: BOT, speakers,
  }), '', '私聊无对象名时不兜底聊天对方')
  assert.equal(resolveEntryAbout({
    aboutText: '', qq: BOT, chatId: `group:${GID}`, ownerName: '主人', botQQ: BOT, speakers,
  }), '')
})

test('resolveEntryAbout：私聊明确指向对方且身份可靠时才兜底', () => {
  const speakers = collectSpeakers(`对方(${PEER})：我最近开始练习游泳`)
  assert.equal(resolveEntryAbout({
    aboutText: '对方', qq: '', chatId: `private:${PEER}`, ownerName: '主人', ownerQQ: OWNER, botQQ: BOT, speakers,
  }), PEER)
  assert.equal(resolveEntryAbout({
    aboutText: '对方', qq: OWNER, chatId: `private:${PEER}`, ownerName: '主人', ownerQQ: OWNER, botQQ: BOT, speakers,
  }), '', 'about_qq 与私聊对象冲突时拒绝归因')
  assert.equal(resolveEntryAbout({
    aboutText: 'OpenAI', qq: '', chatId: `private:${PEER}`, ownerName: '主人', ownerQQ: OWNER, botQQ: BOT, speakers,
  }), '', '第三方实体不因私聊作用域而归给对方')
})

test('resolveEntryAbout：脏输入不抛，缺 speakers 时按最保守口径', () => {
  assert.equal(resolveEntryAbout(), '', '无参调用返回空串')
  assert.equal(resolveEntryAbout({ aboutText: 'OpenAI', qq: OWNER, chatId: `group:${GID}` }), '')
  assert.equal(resolveEntryAbout({ aboutText: '  OpenAI  ', qq: `0${OWNER}`, chatId: `group:${GID}` }), '', '带脏字符的 QQ 也要归一后判名')
})

// ---------------------------------------------------------------------------
// 评审补刀：about_qq 本身也要可溯（事故形状 = 对象名留空/错挂 + about_qq 填主人）
// ---------------------------------------------------------------------------

test('resolveEntryAbout：对象名留空时不接受任何 about_qq，即使 QQ 是流水发言人', () => {
  // 主人（OWNER）没有在这段流水里发言——模型却把条目挂到主人 QQ 上（#304 旧版会照收 → 永生）
  const speakers = collectSpeakers(`群友乙(${PEER})：最新模型都有哪些\n我：现在主力就是 GPT-6 一家`)
  assert.equal(resolveEntryAbout({
    aboutText: '', qq: OWNER, chatId: `group:${GID}`, ownerName: '主人', ownerQQ: OWNER, botQQ: BOT, speakers,
  }), '', '没写对象名 ≠ 免检：QQ 落不到真实发言人头上就不许挂')
  // 即使 QQ 确实是流水里说过话的人，没有对象名也不足以证明这条事实是在说他
  assert.equal(resolveEntryAbout({
    aboutText: '', qq: PEER, chatId: `group:${GID}`, ownerName: '主人', ownerQQ: OWNER, botQQ: BOT, speakers,
  }), '', '无对象名时不能仅凭已知发言人 QQ 猜对象')
})

test('resolveEntryAbout：写了人名就必须挂这个人自己的号（归因错误不放行）', () => {
  const speakers = collectSpeakers(GROUP_TRANSCRIPT)
  assert.equal(resolveEntryAbout({
    aboutText: '群友甲', qq: PEER, chatId: `group:${GID}`, ownerName: '主人', ownerQQ: OWNER, botQQ: BOT, speakers,
  }), '', 'about 是群友甲、about_qq 却是群友乙——宁可留空按普通条目衰减')
})

test('resolveEntryAbout：「主人」称呼要配上真实主人 QQ 才落主人', () => {
  const speakers = collectSpeakers(GROUP_TRANSCRIPT)
  assert.equal(resolveEntryAbout({
    aboutText: '主人', qq: OWNER, chatId: `group:${GID}`, ownerName: '主人', ownerQQ: OWNER, botQQ: BOT, speakers,
  }), OWNER, '称呼+号都对 → 合法的主人事实')
  assert.equal(resolveEntryAbout({
    aboutText: '主人', qq: PEER, chatId: `group:${GID}`, ownerName: '主人', ownerQQ: OWNER, botQQ: BOT, speakers,
  }), '', '称呼是主人但 about_qq 是别人的号 → 不落')
})

// ---------------------------------------------------------------------------
// 评审补刀：guess 不得享受「主人相关 / importance 自评高」两道永生豁免
// ---------------------------------------------------------------------------

test('shouldForget/clarityOf：guess 挂主人名下、importance 自评再高也会淡出', () => {
  const now = Date.now()
  const old = now - 300 * 86400_000
  const base = { source: 'auto', about: OWNER, ownerQQ: OWNER, importance: 0.8, at: old }
  // 非 guess（旧口径）：主人相关/高重要性 → 永生保留
  assert.equal(shouldForget(base, now), false, '没标 guess 时旧免疫不变')
  assert.equal(clarityOf(base, now), 'clear', '主人重要记忆最差 clear（旧行为）')
  // guess：两道豁免都失效，300 天后只剩印象 → 可遗忘
  assert.equal(clarityOf({ ...base, status: 'guess' }, now), 'trace', 'guess 不吃 clear 保底')
  assert.equal(shouldForget({ ...base, status: 'guess' }, now), true, 'guess 到期该忘就忘')
  // guess 但非主人相关、低重要性：行为与旧版一致（本就会忘）
  assert.equal(shouldForget({ source: 'auto', status: 'guess', importance: 0.4, at: old }, now), true)
})
