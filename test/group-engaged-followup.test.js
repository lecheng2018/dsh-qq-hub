// 被 @ / 引用 / 唤醒词叫醒后，同一对话对象短窗内无 @ 追问的粘性回归测试：
//   场景：人「@bot 1+1」→ bot「2」→ 人（无 @）「为什么＝2」→ bot 必须接住追问。
//   覆盖：① 默认 interests + minRelevance=0.25（算术追问 rel=0 不被「话题无关」误杀）；
//         ② interjectChance=0（关掉主动插话时，短窗追问仍可接住，engagedMaxReplies=0 才彻底关）；
//         ③ 其它群友无关消息 / 超过 120s / 耗尽 engagedMaxReplies 后立即收敛，不引起刷屏；
//         ④ group-state 持久化与恢复 entryMode/partnerUids；
//         ⑤ createModularCore 端到端全链路（1+1 → 2 → 为什么＝2）。
import test, { afterEach, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { decideGroupReply, ENGAGED_FOLLOWUP_MS, policyFor } from '../src/chat/group-policy.js'
import { createGroupState, ENGAGE_MS } from '../src/chat/group-state.js'
import { createModularCore } from '../src/host/modular-core.js'
import { createFakeDsh } from './helpers/fake-dsh.js'

const NOW = 1_800_000_000_000
const noopLog = { info() {}, warn() {}, debug() {}, error() {}, child: () => noopLog }

function basePolicyParams(over = {}) {
  return {
    policy: policyFor({}, {}, '777'),
    userId: '30001',
    text: '为什么＝2',
    now: NOW,
    hour: 14,
    recentTimes: [NOW - 5000, NOW - 2000],
    interjectTimes: [],
    botReplyTimes: [NOW - 10_000],
    engagedUntil: NOW + ENGAGE_MS,
    engagedReplies: 0,
    engagedSince: NOW - 10_000,
    engagedEntryMode: 'must',
    engagedPartnerUids: ['30001'],
    relevance: 0,
    rand: () => 0.99,
    ...over,
  }
}

test('pure：被 @ 后 120s 内同一人无 @ 追问，即使不命中兴趣词（rel=0）也走 engaged 放行', () => {
  const d = decideGroupReply(basePolicyParams())
  assert.equal(d.reply, true)
  assert.equal(d.mode, 'engaged')
  assert.match(d.reason, /追问/)
})

test('pure：interjectChance=0 时，同一人短窗追问照样放行；其他群友或未入场仍按「插话关着」拦', () => {
  const pol = policyFor({ interjectChance: 0 }, {}, '777')
  const sameUser = decideGroupReply(basePolicyParams({ policy: pol }))
  assert.equal(sameUser.reply, true)
  assert.equal(sameUser.mode, 'engaged')

  const otherUser = decideGroupReply(basePolicyParams({ policy: pol, userId: '30002', relevance: 0.9 }))
  assert.equal(otherUser.reply, false)
  assert.equal(otherUser.reason, '插话关着')

  const noEntry = decideGroupReply(basePolicyParams({ policy: pol, engagedUntil: 0 }))
  assert.equal(noEntry.reply, false)
  assert.equal(noEntry.reason, '插话关着')
})

test('pure：非同一人 / 超过 120s / interject 入场 / engagedMaxReplies=0 / 用尽条数时不滥发', () => {
  const other = decideGroupReply(basePolicyParams({ userId: '30002', relevance: 0 }))
  assert.equal(other.reply, false)
  assert.match(other.reason, /群里没在聊|关系不大/)

  const expiredWindow = decideGroupReply(basePolicyParams({
    engagedSince: NOW - ENGAGED_FOLLOWUP_MS - 1,
    relevance: 0,
  }))
  assert.equal(expiredWindow.reply, false)

  const fromInterject = decideGroupReply(basePolicyParams({
    engagedEntryMode: 'interject',
    relevance: 0,
  }))
  assert.equal(fromInterject.reply, false)

  const disabledFollowUp = decideGroupReply(basePolicyParams({
    policy: policyFor({ interjectChance: 0, engagedMaxReplies: 0 }, {}, '777'),
  }))
  assert.equal(disabledFollowUp.reply, false)
  assert.equal(disabledFollowUp.reason, '插话关着')

  const exhausted = decideGroupReply(basePolicyParams({
    policy: policyFor({ interjectChance: 0, engagedMaxReplies: 2 }, {}, '777'),
    engagedReplies: 2,
  }))
  assert.equal(exhausted.reply, false)
  assert.equal(exhausted.leaveTopic, true)
})

test('group-state：entryMode 与 partnerUids 去重并随快照持久化恢复', () => {
  let snap = null
  const gs1 = createGroupState({ storage: { read: () => ({}), write: (v) => { snap = v } } })
  const now = Date.now()
  gs1.noteSpokeInGroup('777', now, ENGAGE_MS, { entryMode: 'must', partnerUids: ['30001', '30001', '30002'] })
  gs1.dispose()

  assert.ok(snap?.engaged?.['777'])
  assert.equal(snap.engaged['777'].entryMode, 'must')
  assert.deepEqual(snap.engaged['777'].partnerUids, ['30001', '30002'])

  const gs2 = createGroupState({ storage: { read: () => snap, write: () => {} } })
  assert.equal(gs2.engagedEntryMode('777'), 'must')
  assert.deepEqual(gs2.engagedPartnerUids('777'), ['30001', '30002'])
})

let dataDir
let prevDataDir
const fixtures = []

beforeEach(() => {
  prevDataDir = process.env.DSH_QQ_HUB_DATA_DIR
  dataDir = mkdtempSync(join(tmpdir(), 'group-engaged-followup-'))
  process.env.DSH_QQ_HUB_DATA_DIR = dataDir
})

afterEach(async () => {
  if (prevDataDir === undefined) delete process.env.DSH_QQ_HUB_DATA_DIR
  else process.env.DSH_QQ_HUB_DATA_DIR = prevDataDir
  for (const f of fixtures.splice(0)) {
    await f.core?.dispose?.()
    f.fake?.dispose?.()
  }
  if (dataDir) rmSync(dataDir, { recursive: true, force: true })
})

function groupMsg(mid, text, { uid = '30001', atBot = false, groupId = '777', botQQ = '20000002' } = {}) {
  const message = []
  if (atBot) message.push({ type: 'at', data: { qq: botQQ } })
  message.push({ type: 'text', data: { text } })
  return {
    post_type: 'message',
    message_type: 'group',
    self_id: Number(botQQ),
    group_id: Number(groupId),
    user_id: Number(uid),
    message_id: mid,
    time: Math.floor(Date.now() / 1000),
    sender: { user_id: Number(uid), nickname: `群友${uid}` },
    raw_message: text,
    message,
  }
}

function makeCoreFixture({ groupOverrides = {}, mergeOverrides, brain } = {}) {
  const seenPrompts = []
  const fake = createFakeDsh({
    brain: (msg) => {
      const text = typeof msg === 'string'
        ? msg
        : Array.isArray(msg?.content)
          ? msg.content.filter((b) => b?.type === 'text').map((b) => b.text).join('\n')
          : String(msg?.text || '')
      seenPrompts.push(text)
      return brain ? brain(text) : '收到'
    },
  })
  const sent = []
  const onebot = {
    async call(action, params) {
      if (action === 'send_group_msg') sent.push(params)
      return { message_id: sent.length + 1 }
    },
  }
  const cfg = {
    ownerQQ: '10000001',
    botQQ: '20000002',
    workspaceDir: dataDir,
    enabled: true,
    dryRun: false,
    allow: { private: ['10000001'], groups: ['777'] },
    merge: { enabled: true, waitSec: 0.02, maxSec: 0.04, groupWaitSec: 0.02, groupMaxSec: 0.04, ...(mergeOverrides || {}) },
    security: { identityGuard: { enabled: false } },
    voice: { enabled: false, autoChance: 0 },
    stickers: { enabled: false, faces: false, autoChance: 0 },
    reply: { groupMaxChars: 200, maxBubbles: 4 },
    group: {
      wakeWords: ['大肥鱼', '肥鱼'],
      interjectChance: 0.15,
      minRelevance: 0.25,
      minRecentMessages: 3,
      cooldownSec: 90,
      maxPerHour: 20,
      quietHours: [],
      interests: ['游戏', '追剧', '动漫'],
      engagedMaxReplies: 2,
      engagedMaxMs: 360_000,
      burstMax: 20,
      burstWindowSec: 120,
      fishGuard: { enabled: false },
      quota: { enabled: false },
      ...groupOverrides,
    },
  }
  const core = createModularCore({
    dsh: fake.ctx,
    onebot,
    mods: { contextFor: async () => '', commands: () => [], use: () => null },
    getConfig: () => cfg,
    logger: noopLog,
    log: noopLog,
    stickers: { match: () => null, segmentFor: () => null, pickForReply: () => null },
    tts: { speak: async () => null },
    buildTools: () => [],
  })
  const f = { fake, core, sent, seenPrompts, cfg }
  fixtures.push(f)
  return f
}

test('端到端：默认兴趣词门槛下，「@bot 1+1」→「2」→「为什么＝2」(无@) 正常追问并回复', async () => {
  const f = makeCoreFixture({
    brain: (prompt) => (prompt.includes('为什么＝2') ? '因为1加1就等于2呀' : '2'),
  })

  await f.core.dispatchLegacyEventSettled(groupMsg(101, '1+1', { uid: '30001', atBot: true }))
  assert.equal(f.sent.length, 1)

  // 其他人的无关闲聊不抢答（rel=0 且不在 partnerUids）
  const bystander = await f.core.dispatchLegacyEvent(groupMsg(102, '今天买菜去了', { uid: '30002', atBot: false }))
  assert.equal(bystander.handled, 'group-pass')

  // 原提问者无 @ 追问「为什么＝2」必须放行并拿到回答
  const follow = await f.core.dispatchLegacyEventSettled(groupMsg(103, '为什么＝2', { uid: '30001', atBot: false }))
  assert.equal(follow.handled, 'offered')
  assert.equal(f.sent.length, 2)
  assert.match(JSON.stringify(f.sent[1].message), /因为1加1就等于2呀/)
})

test('端到端：interjectChance=0 时，被 @ 后仍允许同一人追问到 engagedMaxReplies 上限为止', async () => {
  const f = makeCoreFixture({
    groupOverrides: { interjectChance: 0, engagedMaxReplies: 2 },
    brain: (prompt) => (prompt.includes('1+1') ? '2' : '就是这么算的'),
  })

  await f.core.dispatchLegacyEventSettled(groupMsg(201, '1+1', { uid: '30001', atBot: true }))
  assert.equal(f.sent.length, 1)

  const q1 = await f.core.dispatchLegacyEventSettled(groupMsg(202, '为什么＝2', { uid: '30001', atBot: false }))
  assert.equal(q1.handled, 'offered')
  const q2 = await f.core.dispatchLegacyEventSettled(groupMsg(203, '再讲一遍', { uid: '30001', atBot: false }))
  assert.equal(q2.handled, 'offered')
  assert.equal(f.sent.length, 3)

  // 第 3 条追问达到 engagedMaxReplies=2 上限，退场并拦截
  const q3 = await f.core.dispatchLegacyEvent(groupMsg(204, '还有呢', { uid: '30001', atBot: false }))
  assert.equal(q3.handled, 'group-pass')
  assert.equal(f.sent.length, 3)
})

// ---------- partnerUids 收窄：只记真正叫到她的人（@ / 引用她的消息 / 唤醒词 / 戳一戳） ----------

test('端到端：合并窗内纯摇号插话进来的 B 不获得追问粘性，触发者 A 仍获得', async () => {
  const f = makeCoreFixture({
    mergeOverrides: { groupWaitSec: 0.4, groupMaxSec: 3 },
    groupOverrides: {
      interests: ['游戏', '天气'],
      interjectChance: 1,
      minRelevance: 0.5,
      activeWindowSec: 1, // 1 秒活跃窗：B 追问时入场批次已过期 → 常规通道必拒，只暴露粘性差异
      minRecentMessages: 3,
      cooldownSec: 0,
      maxPerHour: 100,
      burstMax: 100,
    },
  })
  // A 与 D/B 在同一 tick 连发：保证开窗（groupWaitSec）内的合流不受调度抖动影响
  const pA = f.core.dispatchLegacyEvent(groupMsg(301, '1+1', { uid: '30001', atBot: true }))
  await new Promise((resolve, reject) => {
    const deadline = Date.now() + 1000
    const check = () => {
      const turnId = f.core.controller.mergingTurnOf('group:777')
      if (turnId) return resolve(turnId)
      if (Date.now() >= deadline) return reject(new Error('A 的 must 回合未在 1 秒内开启合流窗'))
      setTimeout(check, 1)
    }
    check()
  })
  const pD = f.core.dispatchLegacyEvent(groupMsg(302, '游戏天气都不错', { uid: '30004', atBot: true }))
  const pB = f.core.dispatchLegacyEvent(groupMsg(303, '随便聊聊', { uid: '30002' }))
  const [ra, rd, rb] = await Promise.all([pA, pD, pB])
  assert.equal(rd.turnId, ra.turnId, 'D 应合流进 A 的 must 回合')
  assert.equal(rb.turnId, ra.turnId, 'B 应合流进 A 的 must 回合')
  await f.core.controller.waitForTurn(ra.turnId) // 合流回合执行完（一次投递）
  assert.equal(f.sent.length, 1, '合流回合只发一次')

  await new Promise((r) => setTimeout(r, 1600)) // 越过 1 秒活跃窗：入场批次全部过期，tail 只剩追问本身

  // B 的无 @ 追问：不叫她 + 活跃窗内消息不足 → 常规通道必拦（污染回归：修复前会走粘性放行）
  const fb = await f.core.dispatchLegacyEvent(groupMsg(304, '那我呢', { uid: '30002' }))
  assert.equal(fb.handled, 'group-pass', `非触发者不该有粘性（实际 ${JSON.stringify(fb)}）`)

  // D 的无 @ 追问：D 以 @ 触发过（与戳一戳被路由器改写成 at 段同判定路径）→ 粘性放行
  const fd = await f.core.dispatchLegacyEventSettled(groupMsg(305, '我刚戳你是想问', { uid: '30004' }))
  assert.equal(fd.handled, 'offered', `戳一戳触发者应有粘性（实际 ${JSON.stringify(fd)}）`)

  // A 的无 @ 追问：must 触发者 → 粘性照常放行
  const fa = await f.core.dispatchLegacyEventSettled(groupMsg(306, '为什么＝2', { uid: '30001' }))
  assert.equal(fa.handled, 'offered')
  assert.equal(f.sent.length, 3)
})

test('端到端：戳一戳（改写为 at 段）算触发者，短窗内保留追问粘性', async () => {
  const f = makeCoreFixture({
    mergeOverrides: { groupWaitSec: 0.4, groupMaxSec: 3 },
    groupOverrides: {
      interests: ['游戏', '天气'],
      interjectChance: 1,
      minRelevance: 0.5,
      activeWindowSec: 60,
      minRecentMessages: 1,
      cooldownSec: 120, // 常规插话通道锁死：放行只能来自粘性
      maxPerHour: 100,
      burstMax: 100,
    },
  })
  const pA = f.core.dispatchLegacyEvent(groupMsg(501, '1+1', { uid: '30001', atBot: true }))
  const poke = { post_type: 'notice', notice_type: 'notify', sub_type: 'poke', self_id: 20000002, group_id: 777, user_id: 30003, sender_id: 30003, target_id: 20000002, time: Math.floor(Date.now() / 1000) }
  const rp = await f.core.dispatchLegacyEvent(poke)
  const ra = await pA
  assert.equal(rp.turnId, ra.turnId, '戳一戳应合流进 A 的 must 回合')
  await f.core.controller.waitForTurn(ra.turnId) // 等合流回合投递完成：粘性账本要投递后才写入

  // C 的无 @ 追问：戳一戳在路由器里被改写成 at 段 → C 属于叫过她的人，走粘性（不走冷却）
  const fc = await f.core.dispatchLegacyEventSettled(groupMsg(502, '我刚戳你是想问', { uid: '30003' }))
  assert.equal(fc.handled, 'offered', `戳一戳触发者应有粘性（实际 ${JSON.stringify(fc)}）`)
})
