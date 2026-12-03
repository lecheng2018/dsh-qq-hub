// M5 回归：群聊「生成期漂移」复核不得把已经算好的 autoReply 一起丢掉。
//
// 现场（计划书 v2.1 · M5）：她在 engaged 回合里被单点追问，模型生成慢，等她说完群里
// 已经多刷了 ≥6 条。`modular-core.js:1146` 旧判定只看 `drift >= 6 && !hasExplicitReply`，
// 于是这条**本来有明确指代对象**（prompt-context.js:134 已算出 autoReply = 本轮唯一
// 直接叫她的人）的回复被判成「无引用穿越发言」直接丢弃。
//
// 修正：`drift >= 6 && !hasExplicitReply && !autoReply` —— 只在「既没自带引用、也没有
// 可挂的直接指代」时才丢。三条边界钉死：
//   ① engaged + drift ≥ 6 + autoReply ≠ null → 正常投递，且首条气泡挂引用（本轮唯一叫她的人）；
//   ② drift ≥ 6 + 无自带引用 + autoReply = null（没人单点叫她）→ 仍然丢弃（原防线不许松动；
//      :1151 的 groupTriggerReply 补挂在判定**之后**，所以普通长漂移插话照旧拦下）；
//   ③ 模型写了坏引用 `<reply:不存在>` + drift ≥ 6 + autoReply ≠ null → 不许悄悄蒸发。
//      （投递层对「写错但确实点了名」的引用刻意不再转嫁给 autoReply，见
//       test/reply-delivery.test.js「写错的引用不能悄悄转嫁给 autoReply 那个人」——
//       本用例只钉「发出去了、不是被 drift 丢掉」，不改动那条既定口径。）
import test, { afterEach, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createModularCore } from '../src/host/modular-core.js'
import { createFakeDsh } from './helpers/fake-dsh.js'

const noopLog = { info() {}, warn() {}, debug() {}, error() {}, child: () => noopLog }
const GID = '777'
const BOT = '20000002' /* pii-scan:ignore 测试假号 */
const OWNER = '10000001' /* pii-scan:ignore 测试假号 */
const TRIGGER_TEXT = '今天更新了好多东西'
const DRIFT_MARK = '水一句'
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitUntil(fn, timeoutMs = 3000, stepMs = 5) {
  for (let i = 0; i < timeoutMs / stepMs; i++) {
    if (fn()) return true
    await pause(stepMs)
  }
  return false
}

function groupMsg(mid, text, { uid = '30001', atBot = false } = {}) {
  const message = []
  if (atBot) message.push({ type: 'at', data: { qq: BOT } })
  if (text) message.push({ type: 'text', data: { text } })
  return {
    post_type: 'message',
    message_type: 'group',
    self_id: Number(BOT),
    group_id: Number(GID),
    user_id: Number(uid),
    message_id: mid,
    time: Math.floor(Date.now() / 1000),
    sender: { user_id: Number(uid), nickname: `群友${uid}` },
    raw_message: text,
    message,
  }
}

const quoteIdOf = (params) => {
  const seg = (params?.message || []).find((s) => s?.type === 'reply')
  return seg ? String(seg.data?.id ?? '') : null
}
const textOf = (params) => (params?.message || []).filter((s) => s?.type === 'text').map((s) => s.data?.text || '').join('')

/**
 * 造一个「她正在慢慢生成」的 engaged 回合，并让本轮存在一个明确的直接指代对象：
 *   轮 1  被 @ → 必回 → 发完进入 engaged 窗口；
 *   轮 A  再被 @ → must 回合卡在生成中 → 占住「每聊天串行」的执行位，后续回合只能排队；
 *   轮 2  普通消息 → engaged 入场 → 合流窗口收口后进入 pending 排队（还没 build 提示词）；
 *   轮 3  别人单点 @ 她（directAt=true 时）→ must 另起回合排在轮 2 之后，该条以
 *         「未投喂 + direct」留在群缓冲里 —— 这就是 autoReply 的来源；
 *   放行轮 A → 轮 2 开始执行并读到这份 fresh → autoReply ≠ null，随后卡在生成中。
 * 之后测试再灌 6 条水群消息，就得到「drift ≥ 6 + autoReply ≠ null」的现场。
 */
function makeFixture({ slowReply, directAt = true, interjectOnly = false }) {
  const seenPrompts = []
  const holds = [] // 按到达序排队：[轮 A, 轮 2, ...]
  let calls = 0
  const fake = createFakeDsh({
    brain: async (msg) => {
      const promptText = Array.isArray(msg?.content)
        ? msg.content.filter((b) => b?.type === 'text').map((b) => b.text).join('\n')
        : String(msg?.text || '')
      const n = ++calls
      seenPrompts.push(promptText)
      if (n === 1) return '我在'
      if (n === 2) return new Promise((resolve) => holds.push(() => resolve('轮A：在呢')))
      if (n === 3) return new Promise((resolve) => holds.push(() => resolve(slowReply)))
      return '后续回合'
    },
  })
  const sent = []
  const onebot = {
    async call(action, params) {
      if (action === 'send_group_msg') sent.push(params)
      return { message_id: 900000 + sent.length }
    },
  }
  const cfg = {
    ownerQQ: OWNER,
    botQQ: BOT,
    ownerName: '主人',
    enabled: true,
    dryRun: false,
    allow: { private: [OWNER], groups: [GID] },
    merge: { enabled: true, waitSec: 0.02, maxSec: 0.04, groupWaitSec: 0.02, groupMaxSec: 0.04 },
    security: { identityGuard: { enabled: false } },
    voice: { enabled: false, autoChance: 0 },
    stickers: { enabled: false, faces: false, autoChance: 0 },
    reply: { groupMaxChars: 500, maxBubbles: 3 },
    group: {
      wakeWords: [],
      interests: [],
      interjectChance: 1, // 摇号恒中：让插话/续聊回合稳定出现
      minRelevance: 0,
      minRecentMessages: 1,
      activeWindowSec: 600,
      cooldownSec: 0,
      maxPerHour: 60,
      burstMax: 60,
      burstWindowSec: 60,
      quietHours: [],
      engagedMaxReplies: 3,
      engagedMaxMs: 600_000,
      fishGuard: { enabled: false },
      quota: { enabled: false },
    },
  }
  // interjectOnly：关掉连聊通道（engagedMaxReplies/MaxMs = 0），让普通消息走插话口径
  if (interjectOnly) { cfg.group.engagedMaxReplies = 0; cfg.group.engagedMaxMs = 0 }
  const core = createModularCore({
    dsh: fake.ctx,
    onebot,
    mods: { contextFor: async () => '', commands: () => [], use: () => null, emit: () => {} },
    getConfig: () => cfg,
    logger: noopLog,
    log: noopLog,
    stickers: { match: () => null, segmentFor: () => null, pickForReply: () => null },
    tts: { speak: async () => null },
    buildTools: () => [],
  })
  const f = { fake, core, sent, seenPrompts, holds, cfg, directAt, callCount: () => calls }
  return f
}

async function runToSlowEngagedTurn(f) {
  // 轮 1：被 @ 必回 → 进入 engaged 窗口
  await f.core.dispatchLegacyEventSettled(groupMsg(101, '这游戏还挺好玩', { atBot: true, uid: '30001' }))
  assert.equal(f.sent.length, 1, '轮 1（被 @）应正常发出一条')

  // 轮 A：再被 @ → must，卡在生成中，占住串行执行位
  const ra = await f.core.dispatchLegacyEvent(groupMsg(102, '在吗在吗', { atBot: true, uid: '30001' }))
  assert.ok(await waitUntil(() => f.callCount() === 2), '轮 A 应进入模型调用')

  // 轮 2：普通消息 → engaged 入场，合流窗口收口后进入 pending 排队
  const r2 = await f.core.dispatchLegacyEvent(groupMsg(103, TRIGGER_TEXT, { uid: '30001' }))
  assert.equal(r2.handled, 'offered', `轮 2 应作为 engaged 回合入场（实际 ${JSON.stringify(r2)}）`)
  await pause(120) // 等合流窗口关闭：此后新到的 @ 不会再并进轮 2

  // 轮 3：directAt=true 时别人单点叫她 → must 另起回合，该条留在缓冲里（未投喂 + direct）
  const r3 = await f.core.dispatchLegacyEvent(groupMsg(104, '那个更新值不值得买', { atBot: f.directAt, uid: '777' }))
  assert.equal(r3.handled, 'offered', `轮 3 应另起回合（实际 ${JSON.stringify(r3)}）`)

  // 放行轮 A → 轮 2 开始执行，提示词里同时看到 103（触发）与 104（唯一直接叫她的人）
  await f.holds.shift()()
  assert.ok(await waitUntil(() => f.callCount() === 3), '轮 2 应进入模型调用（生成期）')
  assert.match(f.seenPrompts.at(-1), new RegExp(TRIGGER_TEXT), '轮 2 提示词应包含触发消息')
  return { r2, r3, ra }
}

async function addDrift(f, n = 6) {
  for (let i = 0; i < n; i++) await f.core.dispatchLegacyEvent(groupMsg(201 + i, `${DRIFT_MARK} ${i}`, { uid: String(800 + i) }))
}

let dataDir
let previousDataDir
let fixtures

beforeEach(() => {
  previousDataDir = process.env.DSH_QQ_HUB_DATA_DIR
  dataDir = mkdtempSync(join(tmpdir(), 'drift-autoreply-'))
  process.env.DSH_QQ_HUB_DATA_DIR = dataDir
  fixtures = []
})

afterEach(async () => {
  if (previousDataDir === undefined) delete process.env.DSH_QQ_HUB_DATA_DIR
  else process.env.DSH_QQ_HUB_DATA_DIR = previousDataDir
  for (const f of fixtures || []) {
    for (const h of f.holds) { try { await h() } catch {} }
    await f.core?.dispose?.()
    f.fake?.dispose?.()
  }
  if (dataDir) rmSync(dataDir, { recursive: true, force: true })
})

test('engaged 回合生成期漂移 ≥6 条，但本轮有人单点叫她 → 照常投递并挂引用', async () => {
  const SLOW = '这次更新主要加了新副本，值得等打折再买'
  const f = makeFixture({ slowReply: SLOW, directAt: true })
  fixtures.push(f)
  const { r2 } = await runToSlowEngagedTurn(f)

  await addDrift(f) // 生成期间群里又刷了 6 条没人叫她的消息 → drift = 6
  await f.holds.shift()()
  await f.core.controller.waitForTurn(r2.turnId)

  const mine = f.sent.find((p) => textOf(p).includes('这次更新主要加了新副本'))
  assert.ok(mine, 'drift ≥ 6 但本轮存在 autoReply 指代对象时，这条回复不该被漂移判定丢掉')
  assert.equal(quoteIdOf(mine), '104', '首条气泡必须挂上「本轮唯一直接叫她的人」那条消息的引用')
})

test('drift ≥6 且没人单点叫她（autoReply 为空）→ 仍然丢弃，防线不许松动', async () => {
  const SLOW = '随口接一句就完事了'
  const f = makeFixture({ slowReply: SLOW, directAt: false })
  fixtures.push(f)
  const { r2, ra } = await runToSlowEngagedTurn(f)

  await addDrift(f)
  await f.holds.shift()()
  await f.core.controller.waitForTurn(r2.turnId)

  assert.equal(
    f.sent.some((p) => textOf(p).includes('随口接一句')),
    false,
    '无自带引用 + 无直接指代 + drift ≥ 6 的长漂移必须继续被拦下（避免穿越发言）',
  )
  await f.core.controller.waitForTurn(ra.turnId)
})

test('模型写了坏引用 <reply:不存在的名字> 且 drift ≥6：有 autoReply 时不许整条蒸发', async () => {
  const SLOW = '<reply:不存在的名字>这个我还真没查过'
  const f = makeFixture({ slowReply: SLOW, directAt: true })
  fixtures.push(f)
  const { r2 } = await runToSlowEngagedTurn(f)

  await addDrift(f)
  await f.holds.shift()()
  await f.core.controller.waitForTurn(r2.turnId)

  const mine = f.sent.find((p) => textOf(p).includes('这个我还真没查过'))
  assert.ok(mine, '坏引用不能让这条回复悄悄消失：至少要说出去，不能既不发也不提示')
  assert.doesNotMatch(textOf(mine), /<reply:/, '坏引用标签不得外泄到群消息正文')
})
test('interject 回合（关掉连聊通道）同样：有人单点叫她 + drift ≥6 → 不许丢', async () => {
  const SLOW = '这个我知道，新副本首通挺看阵容的'
  const f = makeFixture({ slowReply: SLOW, directAt: true, interjectOnly: true })
  fixtures.push(f)
  const { r2 } = await runToSlowEngagedTurn(f)
  assert.match(f.seenPrompts.at(-1), /没人叫你|只有你对这个话题真有话说/, '该回合应是插话口径')

  await addDrift(f)
  await f.holds.shift()()
  await f.core.controller.waitForTurn(r2.turnId)

  const mine = f.sent.find((p) => textOf(p).includes('新副本首通挺看阵容'))
  assert.ok(mine, '插话回合只要本轮有明确的直接指代，也不该被漂移判定整条丢掉')
  assert.equal(quoteIdOf(mine), '104', '首条气泡应挂到那个单点叫她的人')
})
