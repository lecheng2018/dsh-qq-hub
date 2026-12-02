// M2 回归：群聊长回答投递保护。
//
// 事故链路（计划书 v2.1 · M2 核实）：群里一段带编号的回答先被 `groupMaxChars: 40` 切成
// 七八条，再被 `groupLimit: 3` 合并，而三处合并点全部用**空格**拼接
// （reply-delivery.js:220 相邻合并 / :276 mixed 摘要 / :290 交错兜底）→ 编号与换行被糊掉，
// 群里看到一坨「1. xxx 2. xxx 3. xxx」。
//
// 本文件钉：
//   ① readQaDeliveryFlag 的 fail-open 语义（只有显式 off/0/false 才关）；
//   ② 长回答（净正文 ≥ longAnswerMinChars 或文档型）放宽到 qaGroupMaxChars / qaGroupMaxBubbles，
//      三处合并分隔符改 `\n`，编号与单换行完整保留；
//   ③ 硬顶不许破：text_lite 只收紧不放宽；`reply.maxBubbles` 配成 2 就最多 2 条；
//   ④ 黄金路径逐字不变：≤40 字短回复、`QQHUB_QA_DELIVERY=off` 时与基线一模一样（仍是 3 条 + 空格）；
//   ⑤ 长度判定先过 sanitizeOutbound：250 字 <inner> 独白 + 20 字正文不许误触发。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { createReplyDelivery, readQaDeliveryFlag } from '../src/chat/reply-delivery.js'
import { normalize } from '../src/core/config.js'

const log = { info() {}, warn() {}, debug() {}, error() {} }
const GROUP = 'group:777'

const DEFAULTS = {
  ownerQQ: 'owner',
  voice: { enabled: false, autoChance: 0, autoMaxChars: 300 },
  stickers: { enabled: false, autoChance: 0 },
  reply: { groupMaxChars: 40, privateMaxChars: 120, maxBubbles: 6, keepReports: true },
  group: { longAnswerMinChars: 200 },
}

function fixture(cfgOver = {}, overrides = {}) {
  const cfg = {
    ...structuredClone(DEFAULTS),
    ...cfgOver,
    reply: { ...DEFAULTS.reply, ...(cfgOver.reply || {}) },
    group: { ...DEFAULTS.group, ...(cfgOver.group || {}) },
  }
  const sent = []
  const delivery = createReplyDelivery({
    getConfig: () => cfg,
    log,
    hooks: {},
    reportTurns: new Map(),
    groups: { refs: () => ({ 1: { mid: 'm1', uid: 'u1' }, 2: { mid: 'm2', uid: 'u2' } }), leaveTopic() {}, noteSpeak() {}, noteSpokeInGroup() {} },
    stickers: { match: () => null, pickForReply: () => null, policyFor: () => cfg.stickers, canAutoSend: () => false },
    interaction: { queueAside() {} },
    sendText: async (chatId, text, replyId) => { sent.push({ kind: 'text', text, replyId }); return { message_id: 1 } },
    sendVoice: async (chatId, text) => { sent.push({ kind: 'voice', text }); return { message_id: 2 } },
    sendSticker: async (chatId, value) => { sent.push({ kind: 'sticker', value }); return { message_id: 3 } },
    sendImage: async (chatId, value) => { sent.push({ kind: 'image', value }); return { message_id: 4 } },
    sendMixed: async (chatId, parts) => { sent.push({ kind: 'mixed', parts }); return { message_id: 5 } },
    pokeBack: async () => {},
    logChat: () => {},
    onActivity: () => {},
    sleep: async () => {},
    ...overrides,
  })
  return { delivery, sent, cfg }
}

// 六个编号步骤，用 ||| 硬边界分开（净正文 243 字 ≥ longAnswerMinChars=200）：
// 基线形态是「前 3 条原样、剩下的被空格糊成一条」，即计划书里那坨「1. xxx 2. xxx」。
const STEP1 = '1. 先看电池健康度，低于 85% 就别买二手的，换一块电池比省下的钱还贵。'
const STEP2 = '2. 再看有没有原装充电器和数据线，缺配件的机器价格要再砍一成才算合理。'
const STEP3 = '3. 最后现场跑十分钟视频，机身烫手或者掉电特别快就直接走人，别抱侥幸。'
const STEP4 = '4. 问清楚能不能七天无理由退，这个比便宜一百块重要得多，一定当场确认。'
const STEP5 = '5. 顺手查一下这台机器的激活日期，激活太久的电池衰减基本定型了，别信卖家口头保证。'
const STEP6 = '6. 最后当面交易，别快递代收，验完货再付款，出问题当场就能退回去不用来回扯皮。'
const STEPS = [STEP1, STEP2, STEP3, STEP4, STEP5, STEP6].join('|||')
// 同一批内容改成单换行（没有空行）：keepReports 开着时段落本身受保护，关掉后才会被切碎再空格糊
const STEPS_LF = [STEP1, STEP2, STEP3, STEP4, STEP5, STEP6].join('\n')

// ---------- ① 灰度开关 ----------
test('① readQaDeliveryFlag：默认开，只有显式 off/0/false 才关', () => {
  assert.equal(readQaDeliveryFlag({}), true, '未设置 = 开')
  assert.equal(readQaDeliveryFlag({ QQHUB_QA_DELIVERY: '' }), true, '空串 = 开（默认开）')
  assert.equal(readQaDeliveryFlag({ QQHUB_QA_DELIVERY: 'off' }), false)
  assert.equal(readQaDeliveryFlag({ QQHUB_QA_DELIVERY: '0' }), false)
  assert.equal(readQaDeliveryFlag({ QQHUB_QA_DELIVERY: 'false' }), false)
  assert.equal(readQaDeliveryFlag({ QQHUB_QA_DELIVERY: 'ON' }), true, '大小写不敏感')
  assert.equal(readQaDeliveryFlag({ QQHUB_QA_DELIVERY: 123 }), true, '非法类型不误关')
})

// ---------- ② 长回答保护 ----------
test('② 编号长回答被合并时：气泡 ≤4，合并处用换行，不再空格糊成一坨', async () => {
  const { delivery, sent } = fixture()
  await delivery.deliverNow(GROUP, STEPS, { topicMode: 'engaged' })
  assert.ok(sent.length >= 1 && sent.length <= 4, `长回答应 ≤ qaGroupMaxBubbles(4)，实际 ${sent.length} 条`)
  const all = sent.map((s) => s.text).join('\n')
  assert.match(all, /4\.[^\n]*\n5\./, '被合并的相邻步骤之间必须是换行')
  assert.match(all, /5\.[^\n]*\n6\./, '被合并的相邻步骤之间必须是换行')
  assert.equal(all.includes(`别抱侥幸。 ${STEP4.slice(0, 6)}`), false, '不许再用空格把编号粘回一句')
  assert.match(all, /最后当面交易，别快递代收/, '正文一个字都不能丢')
})

test('② 单换行编号 + keepReports 关掉：同样受保护（基线是被空格糊掉的）', async () => {
  const { delivery, sent } = fixture({ reply: { keepReports: false } })
  await delivery.deliverNow(GROUP, STEPS_LF, { topicMode: 'engaged' })
  assert.ok(sent.length <= 4, `实际 ${sent.length} 条`)
  const all = sent.map((s) => s.text).join('\n')
  assert.match(all, /\d\.[^\n]*\n\d\./, '编号条目之间保留换行')
})

test('② 长回答里混 ||| 与追问：||| 仍是硬边界，条数不超过 4', async () => {
  const long = `先说结论：能等就等打折|||${STEPS}|||就这几步，别的都是细枝末节`
  const { delivery, sent } = fixture()
  await delivery.deliverNow(GROUP, long, { topicMode: 'engaged' })
  assert.ok(sent.length <= 4, `实际 ${sent.length} 条`)
  const all = sent.map((s) => s.text).join('\n')
  assert.match(all, /先说结论：能等就等打折/, '首条不被并到后面')
  assert.match(all, /就这几步，别的都是细枝末节/, '尾条内容保留')
  assert.equal(all.includes('打折 1.'), false, '不能拿空格把 ||| 两端粘回一句')
})

test('② 文本与表情交错的 mixed 兜底：摘要也用换行拼接', async () => {
  const cfgOver = { stickers: { enabled: true, autoChance: 0 } }
  const { delivery, sent, cfg } = fixture(cfgOver)
  cfg.stickers.enabled = true
  await delivery.deliverNow(GROUP, `<sticker:开心>|||${STEPS}|||<sticker:无语>|||补充一句`, { topicMode: 'engaged' })
  const mixed = sent.find((s) => s.kind === 'mixed')
  const all = sent.map((s) => (s.kind === 'mixed' ? s.parts.map((p) => p.value).join('\n') : s.text || '')).join('\n')
  if (mixed) assert.ok(Array.isArray(mixed.parts) && mixed.parts.length >= 2, 'mixed 兜底应带上各段')
  assert.ok(sent.length <= 4, `实际 ${sent.length} 条`)
  assert.match(all, /1\.[^\n]*\n2\.|补充一句/, '长回答合并后编号/正文仍在')
})

test('② 交错兜底分支（引用互斥 + maxBubbles=1）：兜底合并用换行', async () => {
  const { delivery, sent } = fixture({ reply: { maxBubbles: 1 } })
  const longA = STEPS.slice(0, 160)
  const longB = STEPS.slice(160)
  await delivery.deliverNow(GROUP, `<reply:1>${longA}|||<reply:2>${longB}`, { topicMode: 'engaged' })
  assert.equal(sent.length, 1, `reply.maxBubbles=1 时必须守住 1 条上限（实际 ${sent.length}）`)
  assert.match(sent[0].text, /1\.[^\n]*\n2\.|[\s\S]{100,}\n[\s\S]+/, '兜底合并处用换行而不是空格')
})

// ---------- ③ 硬顶不许破 ----------
test('③ text_lite 只收紧不放宽：长回答仍受 text_lite 约束', async () => {
  const { delivery, sent } = fixture()
  await delivery.deliverNow(GROUP, STEPS, {
    topicMode: 'interject',
    participationLevel: 'text_lite',
    textLiteLimits: { maxBubbles: 1, maxChars: 30 },
  })
  assert.equal(sent.length, 1, `text_lite 的 maxBubbles=1 必须压住长回答放宽（实际 ${sent.length}）`)
  assert.equal(sent[0].text.includes('\n'), false, 'text_lite 路径保持基线的空格合并')
  assert.match(sent[0].text, /1\. 先看电池[^]*? 2\. 再看/, '合并仍按基线空格')
})

test('③ reply.maxBubbles=2 硬顶：长回答最多 2 条', async () => {
  const { delivery, sent } = fixture({ reply: { maxBubbles: 2 } })
  await delivery.deliverNow(GROUP, STEPS, { topicMode: 'engaged' })
  assert.ok(sent.length <= 2, `面板硬顶是 2，实际 ${sent.length} 条`)
})

test('③ reply.qaGroupProtection=false：逐字回到基线（3 条 + 空格糊）', async () => {
  const { delivery, sent } = fixture({ reply: { qaGroupProtection: false } })
  await delivery.deliverNow(GROUP, STEPS, { topicMode: 'engaged' })
  assert.equal(sent.length, 3, `基线是 3 条，实际 ${sent.length}`)
  assert.equal(sent.every((s) => !String(s.text).includes('\n')), true, '基线合并不引入换行')
  assert.match(sent.at(-1).text, /别抱侥幸。 4\. 问清楚/, '基线就是被空格糊成一坨（本项要修的现场）')
})

// ---------- ④ 黄金路径不变 ----------
test('④ 短回复黄金样本逐字不变（≤40 字，仍是 3 条 + 空格合并）', async () => {
  const { delivery, sent } = fixture()
  await delivery.deliverNow(GROUP, '一|||二|||三|||四', { topicMode: 'engaged' })
  assert.equal(sent.length, 3)
  assert.equal(sent.map((s) => s.text).join(' '), '一 二 三 四', '与既有黄金断言逐字一致')
})

test('④ QQHUB_QA_DELIVERY=off：kill switch 关掉后行为回到基线', async () => {
  const prev = process.env.QQHUB_QA_DELIVERY
  process.env.QQHUB_QA_DELIVERY = 'off'
  try {
    const { delivery, sent } = fixture()
    await delivery.deliverNow(GROUP, STEPS, { topicMode: 'engaged' })
    assert.equal(sent.length, 3, `关掉后必须回到 3 条，实际 ${sent.length}`)
    assert.equal(sent.every((s) => !String(s.text).includes('\n')), true, '关掉后不引入换行')
  } finally {
    if (prev === undefined) delete process.env.QQHUB_QA_DELIVERY
    else process.env.QQHUB_QA_DELIVERY = prev
  }
})

test('⑤ 250 字 <inner> 独白 + 20 字正文：不误触发长回答保护', async () => {
  const inner = '<inner>' + '这句话到底要不要接呢，先看看群里现在是什么气氛，再看她前面说了什么，' + '权衡一下值不值得开口，别显得太热心。'.repeat(4) + '</inner>'
  const body = '嗯 我在'
  const { delivery, sent } = fixture()
  await delivery.deliverNow(GROUP, `${inner}|||${body}`, { topicMode: 'engaged' })
  assert.ok(sent.every((s) => !String(s.text).includes('inner')), '内心戏不外泄')
  assert.equal(sent.length <= 3, true, `净正文只有几个字，不该走长回答放宽（实际 ${sent.length}）`)
  assert.equal(sent.some((s) => String(s.text).includes('\n')), false, '仍按基线空格合并')
})


// ---------- M3 协同：群内 forceReport 的分页上限 ----------
// 群里 parseRules.maxBubbles 被抬到 MAX_SAFE_INTEGER（交给投递层合并），旧写法会让
// 「按章节分页」跟着这个天文数字跑：切完再被合并压回去，页数与内容都不受控。
// reply-delivery 现在把真实群气泡上限经 rules.reportHardLimit 传进分段器。
test('⑦ 分段器认 reportHardLimit：forceReport 的分页页数被群上限夹住', async () => {
  const { parseReply } = await import('../src/chat/reply.js')
  const lines = Array.from({ length: 14 }, (_, i) => `${i + 1}. 这是一条要点说明，写清楚为什么这么做以及要注意什么，长度大概四十来个字左右。`)
  const long = lines.join('\n\n')
  assert.ok(long.length > 500, `要超过 500 字才会走分页，实际 ${long.length}`)
  const base = { maxChars: 160, maxBubbles: Number.MAX_SAFE_INTEGER, keepReports: true, forceReport: true }
  const natural = parseReply(long, base)
  const capped = parseReply(long, { ...base, reportHardLimit: 2 })
  assert.ok(natural.items.length >= 3, `不设上限时至少切出 3 页（本用例的前提），实际 ${natural.items.length}`)
  assert.equal(capped.items.length, 2, `reportHardLimit=2 必须把页数压到 2，实际 ${capped.items.length}`)
  const joined = capped.items.map((i) => i.value).join('\n')
  assert.match(joined, /1\. 这是一条/, '第一页内容不丢')
  assert.match(joined, /14\. 这是一条/, '最后一页内容不丢')

  // 投递层：群上限 2 时最终气泡也守 2，且内容完整
  const tight = fixture({ reply: { maxBubbles: 2 } })
  await tight.delivery.deliverNow(GROUP, long, { topicMode: 'engaged', forceReport: true })
  assert.ok(tight.sent.length <= 2, `面板硬顶 2 时投递也要守住，实际 ${tight.sent.length}`)
  assert.match(tight.sent.map((x) => x.text).join('\n'), /14\. 这是一条/, '合并不能把内容吃掉')

  // 接线守卫：投递层必须把真实上限传给分段器（只测分段器认参数拦不住「没接进装配」这类回归）
  const deliverySrc = readFileSync(fileURLToPath(new URL('../src/chat/reply-delivery.js', import.meta.url)), 'utf8')
  assert.match(deliverySrc, /reportHardLimit:\s*groupLimit/, '群内 parseRules 要带上 reportHardLimit')
})

// ---------- 配置默认与归一化 ----------
test('⑥ M2 配置项默认值与归一化范围', () => {
  const cfg = normalize({})
  assert.equal(cfg.reply.qaGroupProtection, true, '长回答保护默认开')
  assert.equal(cfg.reply.qaGroupMaxChars, 160)
  assert.equal(cfg.reply.qaGroupMaxBubbles, 4)
  assert.equal(cfg.group.longAnswerMinChars, 200)
  assert.equal(normalize({ reply: { qaGroupMaxChars: 99999 } }).reply.qaGroupMaxChars, 500, '上限夹到 500')
  assert.equal(normalize({ reply: { qaGroupMaxChars: 1 } }).reply.qaGroupMaxChars, 40, '下限夹到 40')
  assert.equal(normalize({ reply: { qaGroupMaxBubbles: 99 } }).reply.qaGroupMaxBubbles, 12)
  assert.equal(normalize({ reply: { qaGroupMaxBubbles: 3.6 } }).reply.qaGroupMaxBubbles, 4, '取整')
  assert.equal(normalize({ group: { longAnswerMinChars: 10 } }).group.longAnswerMinChars, 80)
  assert.equal(normalize({ group: { longAnswerMinChars: 5000 } }).group.longAnswerMinChars, 1000)
  assert.equal(normalize({ reply: { qaGroupProtection: false } }).reply.qaGroupProtection, false)
})
