// M4 回归：群内「主人」口径统一（group.ownerNeutralInGroup，默认开）。
//
// 计划书 v2.1 · M4 的五处落点，本文件逐条钉住（memory-extractor.js 由并行审计线接手，本轮不测）：
//   ① prompt-context.js whoOf      —— 群上下文里主人不再标「主人」，改普通昵称(号码)；
//   ② modular-core.js quoteNote    —— 群内转述不再写「主人」；私聊保持原样；
//   ③ personas/dafeiyu-group.md    —— 群专用卡存在、无「主人」、权限表述中性；
//   ④ modules/group-admin          —— 群内上下文/工具描述去「主人」，但 ownerQQ 权限校验一点不松；
//   ⑤ persona/personas.js social   —— L3 补「群里不谈从属关系」，且防冒充条款（L0/L2）一字不删。
// 关闭开关（ownerNeutralInGroup: false）时，行为必须逐字回到基线。
import test, { beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createPromptContext } from '../src/host/core/prompt-context.js'
import { createGroupState } from '../src/chat/group-state.js'
import { createModularCore } from '../src/host/modular-core.js'
import { normalize } from '../src/core/config.js'
import { rulesText } from '../src/persona/personas.js'
import { listPersonas, readPersona } from '../src/persona/personas.js'
import groupAdmin from '../src/modules/group-admin/index.js'
import { createFakeDsh } from './helpers/fake-dsh.js'

const noopLog = { info() {}, warn() {}, debug() {}, error() {}, child: () => noopLog }
const BOT = '20000002' /* pii-scan:ignore 测试假号 */
const OWNER = '10000001' /* pii-scan:ignore 测试假号 */
const GID = '777'

// ---------- ① whoOf：直接跑群提示词拼接（纯函数级，不起整条链路） ----------
function promptFor({ ownerNeutralInGroup, withOwnerMsg = true }) {
  const groups = createGroupState({ log: noopLog })
  const cfg = { ownerQQ: OWNER, ownerName: '主人', group: { ownerNeutralInGroup } }
  const { groupPromptContent } = createPromptContext({
    getConfig: () => cfg,
    groups,
    groupNames: { get: () => '测试群' },
  })
  const now = Date.now()
  groups.appendMessage(GID, { t: now - 5000, uid: '555', nick: '阿伟', text: '今天更新了吗', mid: '9001' })
  if (withOwnerMsg) {
    groups.appendMessage(GID, { t: now - 4000, uid: OWNER, nick: '小鱼', text: '我随机说说', mid: '9002' })
  }
  groups.appendMessage(GID, { t: now - 3000, uid: '555', nick: '阿伟', text: '在吗', at: true, direct: true, mid: '9003' })
  const members = [{ messageId: '9003', segments: [{ type: 'at', data: { qq: BOT } }, { type: 'text', data: { text: ' 在吗' } }] }]
  return groupPromptContent(`group:${GID}`, members, now - 60_000, 'must').blocks[0].text
}

test('① whoOf 默认（开关缺省）：群里主人按普通昵称(号码)标注，不出现「主人」', () => {
  const txt = promptFor({ ownerNeutralInGroup: undefined })
  assert.match(txt, /小鱼\(10000001\)：我随机说说/, '主人发言应和普通群友同一口径') /* pii-scan:ignore 测试假号 */
  assert.equal(/(^|\n)[^\n]*\[2\] 主人：/.test(txt), false, '群上下文行首不该再出现「主人」标签')
})

test('① whoOf 显式 true：同上；显式 false：回到基线的「主人」标注', () => {
  const on = promptFor({ ownerNeutralInGroup: true })
  assert.match(on, /小鱼\(10000001\)/) /* pii-scan:ignore 测试假号 */
  assert.equal(on.includes('主人'), false, '开关开启时整段群提示词里不该出现「主人」二字')

  const off = promptFor({ ownerNeutralInGroup: false })
  assert.match(off, /\[2\] 主人：我随机说说/, '关到 false 必须逐字保留旧的「主人」标注')
  assert.equal(off.includes('10000001'), false, '旧口径里主人也不落号码（这条基线契约不许变）') /* pii-scan:ignore 测试假号 */
})

// ---------- ②③④⑤ 需要真实链路的部分（quoteNote / 人设卡 / 群管 / 规则层） ----------
let dataDir
let previousDataDir
beforeEach(() => {
  previousDataDir = process.env.DSH_QQ_HUB_DATA_DIR
  dataDir = mkdtempSync(join(tmpdir(), 'owner-neutral-'))
  process.env.DSH_QQ_HUB_DATA_DIR = dataDir
})
afterEach(() => {
  if (previousDataDir === undefined) delete process.env.DSH_QQ_HUB_DATA_DIR
  else process.env.DSH_QQ_HUB_DATA_DIR = previousDataDir
  rmSync(dataDir, { recursive: true, force: true })
})

const QUOTED = {
  '7001': { message_id: 7001, sender: { user_id: Number(OWNER), nickname: '小鱼' }, message: [{ type: 'text', data: { text: '上周说的那件事' } }] },
}

function coreFor({ ownerNeutralInGroup, kind = 'group' }) {
  const prompts = []
  const fake = createFakeDsh({
    brain: async ({ text }) => {
      prompts.push(String(text || ''))
      return '收到'
    },
  })
  const cfg = {
    enabled: true, dryRun: false, botQQ: BOT, ownerQQ: OWNER, ownerName: '主人',
    allow: { private: [OWNER], groups: [GID] },
    merge: { waitSec: 0.01, maxSec: 0.05, groupWaitSec: 0.01, groupMaxSec: 0.05 },
    group: { interjectChance: 0, ...(ownerNeutralInGroup === undefined ? {} : { ownerNeutralInGroup }) },
    security: { identityGuard: { enabled: false } },
    voice: { enabled: false, autoChance: 0 },
    stickers: { enabled: false, faces: false, autoChance: 0 },
    reply: { maxBubbles: 3 },
  }
  const core = createModularCore({
    dsh: fake.ctx,
    onebot: {
      async call(action, params) {
        if (action === 'get_msg') return QUOTED[String(params.message_id)] || { sender: { user_id: 999, nickname: '路人' }, message: [{ type: 'text', data: { text: '无关原话' } }] }
        return { message_id: 1 }
      },
    },
    mods: { contextFor: async () => '', commands: () => [], use: () => null },
    getConfig: () => cfg, logger: noopLog, log: noopLog,
  })
  const ev = (uid, segs) => kind === 'group'
    ? {
      post_type: 'message', message_type: 'group', sub_type: 'normal', self_id: Number(BOT), group_id: Number(GID),
      user_id: Number(uid), message_id: Math.floor(Math.random() * 1e9) + 10000, time: Math.floor(Date.now() / 1000),
      sender: { user_id: Number(uid), nickname: uid === OWNER ? '小鱼' : '阿伟' }, message: segs, /* pii-scan:ignore */
    }
    : {
      post_type: 'message', message_type: 'private', sub_type: 'friend', self_id: Number(BOT),
      user_id: Number(uid), message_id: Math.floor(Math.random() * 1e9) + 10000, time: Math.floor(Date.now() / 1000),
      sender: { user_id: Number(uid), nickname: '小鱼' }, message: segs,
    }
  return { core, fake, prompts, ev }
}

test('② quoteNote 群内转述主人原话：默认不再写「主人」，私聊保持原样', async () => {
  const g = coreFor({ kind: 'group' })
  try {
    await g.core.dispatchLegacyEventSettled(g.ev('555', [{ type: 'reply', data: { id: '7001' } }, { type: 'at', data: { qq: BOT } }, { type: 'text', data: { text: ' 这个你还记得吗' } }] ))
    assert.ok(g.prompts.length, '群回合应跑起来')
    const txt = g.prompts.join('\n')
    assert.match(txt, /↳ 转述 小鱼\(10000001\) 的话/, '群内转述应按普通群友口径标注') /* pii-scan:ignore 测试假号 */
    assert.equal(/↳ 转述 主人/.test(txt), false, '群内转述不许出现「主人」')
  } finally { await g.core.dispose(); g.fake.dispose() }

  const p = coreFor({ kind: 'private' })
  try {
    await p.core.dispatchLegacyEventSettled(p.ev(OWNER, [{ type: 'reply', data: { id: '7001' } }, { type: 'text', data: { text: '这个你还记得吗' } }]))
    assert.match(p.prompts.join('\n'), /↳ 转述 主人 的话/, '私聊只有主人，口径不变（e2e 既有契约）')
  } finally { await p.core.dispose(); p.fake.dispose() }
})

test('② quoteNote 关到 false：群内转述逐字回到「↳ 转述 主人 的话」', async () => {
  const g = coreFor({ kind: 'group', ownerNeutralInGroup: false })
  try {
    await g.core.dispatchLegacyEventSettled(g.ev('555', [{ type: 'reply', data: { id: '7001' } }, { type: 'at', data: { qq: BOT } }, { type: 'text', data: { text: ' 这个你还记得吗' } }] ))
    assert.match(g.prompts.join('\n'), /↳ 转述 主人 的话/, '兼容性口径')
  } finally { await g.core.dispose(); g.fake.dispose() }
})

// ---------- ③ 群专用人设卡 ----------
test('③ dafeiyu-group 群卡：存在、可播种、正文无「主人」、权限表述中性', () => {
  const ids = listPersonas().map((p) => p.id)
  assert.ok(ids.includes('dafeiyu-group'), `人设列表应含群卡（实际 ${ids.join(',')}）`)
  const seeded = readPersona('dafeiyu-group')
  assert.ok(seeded?.body?.length > 200, '群卡正文被播种到数据目录')
  assert.equal(readPersona('dafeiyu-group').body.includes('主人'), false, '群卡里不许出现「主人」')
  assert.equal(readPersona('dafeiyu').body.includes('我只听主人的'), true, '存量 dafeiyu.md 不被本改动改写（只新增卡）')
  const bundled = join(fileURLToPath(new URL('../personas/dafeiyu-group.md', import.meta.url)))
  assert.equal(existsSync(bundled), true, '随插件自带')
  const card = readFileSync(bundled, 'utf8')
  assert.match(card, /管理员|被授权/, '群管用中性权限表述')
  assert.equal(card.includes('主人'), false)
})

test('③ persona.groupDefault 保持空串：不强覆存量用户的全局人设', () => {
  const cfg = normalize({})
  assert.equal(cfg.persona.groupDefault, '', '默认不指定群卡（避免批量重建老用户群会话）')
  assert.equal(cfg.group.ownerNeutralInGroup, true, 'M4 中性化开关默认开')
  assert.equal(normalize({ group: { ownerNeutralInGroup: 'yes' } }).group.ownerNeutralInGroup, true, '杂值归一为布尔')
  assert.equal(normalize({ group: { ownerNeutralInGroup: false } }).group.ownerNeutralInGroup, false, '显式 false 必须留得住')
})

// ---------- ④ 群管模块 ----------
function groupAdminApi({ cfg, allOwner = false }) {
  const tools = []
  const contexts = []
  const noop = () => {}
  const roles = { peek: () => 'administrator', canManage: () => true, label: () => '管理', get: async () => 'administrator' }
  const api = new Proxy({
    core: {
      hub: { turnHasOwner: () => allOwner, turnSendersAllOwner: () => allOwner, groupName: async () => '测试群' },
      onebot: { call: async () => ({ ok: true }) },
      http: { body: async () => ({}), send: noop },
      groupRoles: roles,
    },
    config: () => cfg,
    log: noopLog,
    tool: (fn) => tools.push(fn),
    context: (fn) => contexts.push(fn),
    lazy: (name) => (name === 'group-roles' ? roles : { addEvent: noop }),
  }, { get: (target, key) => (key in target ? target[key] : noop) })
  groupAdmin.setup(api, {})
  return {
    contextText: contexts.map((fn) => fn({ chat: { kind: 'group', groupId: GID, chatId: `group:${GID}` } })).join('\n'),
    tool: tools.map((fn) => fn({ chat: { kind: 'group', groupId: GID, chatId: `group:${GID}` }, level: 'group', sessionId: 's1' })).find((t) => t?.name === 'qq_group_admin'),
  }
}

test('④ 群管提示去「主人」：默认中性，关到 false 回到原句；权限校验不松', async () => {
  const baseCfg = { ownerQQ: OWNER, ownerName: '主人', allow: { groups: [GID] }, dryRun: false, group: {} }
  const on = groupAdminApi({ cfg: baseCfg })
  assert.equal(on.contextText.includes('主人'), false, `群内上下文不该出现「主人」：${on.contextText}`)
  assert.equal(on.tool.description.includes('主人'), false, '工具描述不该出现「主人」')
  assert.match(on.tool.description, /管理员|被授权/, '工具描述改成中性授权口径')
  const denied = await on.tool.execute({ action: 'kick', user_id: '30001' }, {})
  assert.equal(denied.ok, false, '不是全员主人 → 照旧拒绝（安全强度不许变）')

  const allowed = groupAdminApi({ cfg: baseCfg, allOwner: true })
  const okRes = await allowed.tool.execute({ action: 'ban', user_id: '30001', minutes: 5 }, {})
  assert.equal(okRes.ok, true, `主人（全员）要求时仍能执行：${JSON.stringify(okRes)}`)

  const legacy = groupAdminApi({ cfg: { ...baseCfg, group: { ownerNeutralInGroup: false } } })
  assert.match(legacy.contextText, /主人要求时可以用群管工具/, '关到 false 逐字回到原提示')
  assert.match(legacy.tool.description, /只有主人要求时才能用/, '关到 false 逐字回到原描述')
})

// ---------- ⑤ 规则层 ----------
test('⑤ social 规则：补从属关系净化句，防冒充条款一字不删；关到 false 与基线逐字一致', () => {
  const base = { ownerQQ: OWNER, ownerName: '主人', stickers: {}, imageGen: {}, bili: {} }
  const on = rulesText('social', { ...base, group: {} })
  const off = rulesText('social', { ...base, group: { ownerNeutralInGroup: false } })
  const baseline = rulesText('social', base)

  for (const phrase of ['【身份保密】', '你主人是谁', '我是你主人', '不知道也不该说出他的 QQ 号', '不报任何 QQ 号或群号']) {
    assert.ok(on.includes(phrase), `防冒充条款被删了：${phrase}`)
    assert.ok(off.includes(phrase), `防冒充条款被删了：${phrase}`)
  }
  const NEUTRAL_LINE = '不主动自称或谈论任何「主人」'
  assert.ok(on.includes(NEUTRAL_LINE), 'L3 应补一句群里不谈从属关系')
  assert.equal(off.includes(NEUTRAL_LINE), false, '关到 false 这句必须消失')
  // 缺省（cfg 没有 group 键）= 默认开，也要有这句
  assert.ok(baseline.includes(NEUTRAL_LINE), 'ownerNeutralInGroup 默认必须是 true')
  // 关掉开关后 = 基线文本逐字去掉这一行，别的字符一个不动
  const stripped = baseline.split('\n').filter((l) => !l.includes(NEUTRAL_LINE)).join('\n')
  assert.equal(off, stripped, '开关关掉后除这一行以外必须与基线逐字一致')
})

test('⑤ private 规则不受影响（私聊照旧认主人）', () => {
  const priv = rulesText('private', { ownerQQ: OWNER, ownerName: '主人', stickers: {}, imageGen: {}, bili: {}, group: {} })
  assert.ok(priv.includes(OWNER), '私聊仍写主人号码（本来就只有主人）')
})
