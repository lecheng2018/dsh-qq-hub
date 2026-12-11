// 回归测试：面板「戳一戳回复」开关（group.poke.enabled=false）与固定回复（group.poke.reply）
// 必须真的生效。2026-12-10：重构把 poke 分支搬进 inbound-router 时丢了这两处检查，
// 开关与回复内容都变成只写不读（面板关掉了她照样回、填了内容也不发）。
import { createInboundRouter } from '../src/host/core/inbound-router.js'

const pokeInbound = {
  eventId: 'poke:g:10001:20001',
  chatKey: 'group:10001',
  sender: { userId: '20001', nickname: '张三' },
  segments: [{ type: 'poke', data: { action: '戳了戳', suffix: '戳一戳' } }],
}

function makeRouter (groupPoke, { muted = false } = {}) {
  const calls = { offer: 0, requests: [] }
  const router = createInboundRouter({
    getConfig: () => ({ enabled: true, botQQ: '999', ownerQQ: '888', allow: { groups: ['10001'] }, group: { poke: groupPoke } }),
    log: { info () {}, error () {}, warn () {}, debug () {} },
    debug () {},
    gatedDebug () {},
    mods: { emit () {}, commands: () => [] },
    controller: { offer: () => { calls.offer += 1; return { turnId: 't1' } } },
    outbox: { request: async (req) => { calls.requests.push(req) } },
    groups: { appendMessage () {}, buffer: () => [] },
    groupGate: { decideGroupReplyFor: () => ({ reply: true, mode: 'must', reason: '被 @' }), fishGuardOf: () => null, noteTurnMode () {}, noteTurnParticipation () {} },
    interaction: { rememberPoker () {}, claimPoke: () => true },
    presence: { noteIncoming () {} },
    stickerPicks: new WeakMap(),
    steeringChats: new Set(),
    backfillMeta: new WeakMap(),
    replyIdOf: () => '',
    quotedInfo: () => Promise.resolve(null),
    quoteNote: () => '',
    rateAllowed: () => true,
    interceptInteraction: () => false,
    isMuted: () => muted,
    noteMedia () {},
    onStats () {},
    logChat () {},
    collectInboundStickers: () => 0,
  })
  return { router, calls }
}

const pokeEv = {
  self_id: '999', target_id: '999',
  group_id: '10001', user_id: '20001',
  post_type: 'notice', notice_type: 'notify', sub_type: 'poke',
}

// 1) 开关打开、回复留空：戳一戳进模型回合（默认行为）
{
  const { router, calls } = makeRouter({ enabled: true })
  const r = router.routeInbound(pokeInbound, pokeEv, 'realtime')
  if (r.handled !== 'offered') throw new Error(`留空应进回合，实际 ${JSON.stringify(r)}`)
  if (calls.offer !== 1 || calls.requests.length !== 0) throw new Error(`不应发固定回复，实际 offer=${calls.offer} requests=${calls.requests.length}`)
}

// 2) 开关关掉：不进回合、不 offer（核心回归）
{
  const { router, calls } = makeRouter({ enabled: false })
  const r = router.routeInbound(pokeInbound, pokeEv, 'realtime')
  if (r.handled !== 'poke-ignored') throw new Error(`开关关掉应 poke-ignored，实际 ${JSON.stringify(r)}`)
  if (calls.offer !== 0) throw new Error(`开关关掉不应 offer，实际 ${calls.offer}`)
}

// 3) 开关关掉 + 填了回复内容：开关优先，仍不回复
{
  const { router, calls } = makeRouter({ enabled: false, reply: '干嘛呀' })
  const r = router.routeInbound(pokeInbound, pokeEv, 'realtime')
  if (r.handled !== 'poke-ignored') throw new Error(`开关优先应 poke-ignored，实际 ${JSON.stringify(r)}`)
  if (calls.requests.length !== 0) throw new Error(`开关关掉不应发固定回复`)
}

// 4) 填了回复内容：直接发这一句，不进模型回合
{
  const { router, calls } = makeRouter({ enabled: true, reply: '干嘛呀' })
  const r = router.routeInbound(pokeInbound, pokeEv, 'realtime')
  if (r.handled !== 'poke-reply') throw new Error(`应 poke-reply，实际 ${JSON.stringify(r)}`)
  if (calls.offer !== 0) throw new Error(`固定回复不应进模型回合，实际 offer=${calls.offer}`)
  if (calls.requests.length !== 1) throw new Error(`应发一次固定回复，实际 ${calls.requests.length}`)
  const req = calls.requests[0]
  if (req.chatKey !== 'group:10001' || req.force !== true) throw new Error(`出站参数不对：${JSON.stringify(req)}`)
  const text = req.segments?.[0]?.data?.text
  if (text !== '干嘛呀') throw new Error(`固定回复内容不对：${text}`)
}

// 5) 冷却：没配 cooldownSec → 默认 20 秒内第二次被戳只回一次
{
  const { router, calls } = makeRouter({ enabled: true, reply: '干嘛呀' })
  router.routeInbound(pokeInbound, pokeEv, 'realtime')
  const r = router.routeInbound(pokeInbound, pokeEv, 'realtime')
  if (r.handled !== 'poke-throttled') throw new Error(`冷却内第二次应 poke-throttled，实际 ${JSON.stringify(r)}`)
  if (calls.requests.length !== 1) throw new Error(`冷却内不应重复发，实际 ${calls.requests.length}`)
}

// 6) 冷却 0 = 不限频（显式配置）
{
  const { router, calls } = makeRouter({ enabled: true, reply: '干嘛呀', cooldownSec: 0 })
  router.routeInbound(pokeInbound, pokeEv, 'realtime')
  const r = router.routeInbound(pokeInbound, pokeEv, 'realtime')
  if (r.handled !== 'poke-reply') throw new Error(`cooldownSec=0 应每次都回，实际 ${JSON.stringify(r)}`)
  if (calls.requests.length !== 2) throw new Error(`应发两次，实际 ${calls.requests.length}`)
}

// 7) 静音 / 总开关 / ACL 仍然拦住固定回复
{
  const { router, calls } = makeRouter({ enabled: true, reply: '干嘛呀' }, { muted: true })
  const r = router.routeInbound(pokeInbound, pokeEv, 'realtime')
  if (r.handled !== 'muted') throw new Error(`静音应拦住，实际 ${JSON.stringify(r)}`)
  if (calls.requests.length !== 0) throw new Error(`静音不应发固定回复`)
}
{
  const { router, calls } = makeRouter({ enabled: true, reply: '干嘛呀' })
  const r = router.routeInbound(pokeInbound, { ...pokeEv }, 'realtime')
  // 总开关开着（enabled: true），ACL 白名单含 10001 —— 这条只验证 ACL 形状不炸
  if (r.handled !== 'poke-reply') throw new Error(`白名单内应 poke-reply，实际 ${JSON.stringify(r)}`)
}
{
  const { router, calls } = makeRouter({ enabled: true, reply: '干嘛呀' })
  const r = router.routeInbound({ ...pokeInbound, chatKey: 'group:555' }, { ...pokeEv, group_id: '555' }, 'realtime')
  if (r.handled !== 'acl-denied') throw new Error(`白名单外应 acl-denied，实际 ${JSON.stringify(r)}`)
  if (calls.requests.length !== 0) throw new Error(`白名单外不应发固定回复`)
}

// 8) 没配置过 poke 键（老配置）：保持原有行为，进模型回合
{
  const { router, calls } = makeRouter(undefined)
  const r = router.routeInbound(pokeInbound, pokeEv, 'realtime')
  if (r.handled !== 'offered') throw new Error(`未配置应保持默认进回合，实际 ${JSON.stringify(r)}`)
}

// 9) 戳别人的事件照旧跳过
{
  const { router } = makeRouter({ enabled: true })
  const r = router.routeInbound(pokeInbound, { ...pokeEv, target_id: '888' }, 'realtime')
  if (r.handled !== 'skipped') throw new Error(`戳别人应 skipped，实际 ${JSON.stringify(r)}`)
}

console.log('poke-switch: all assertions passed')
