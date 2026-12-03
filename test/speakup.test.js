// 主动搭话：只看私聊的冷场时间（群里热闹不影响）、追问只追一次。
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let createSpeakUp
let normalize
const OWNER = '10000001'

before(async () => {
  process.env.AURABOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'aurabot-speak-'))
  ;({ createSpeakUp } = await import('../src/features/companion.js'))
  ;({ normalize } = await import('../src/core/config.js'))
})

function setup(hubState, speakUp = {}) {
  const pushed = []
  // greeting 关掉：这几个用例测的是「冷场主动搭话」，早安/晚安有自己的用例（greeting.test.js）。
  // 不关的话，测试在 08:00~09:00 之间跑会多一次问候推送，结果依赖钟点。
  // awakeFrom/awakeTo 用 0/0（同日等值）表达「全天醒着」：曾经写 awakeTo: 24，但
  // config-normalizers T3.9 把 awakeTo 夹到 [0,23]，24 被夹成 23 → 每天 23:00~24:00
  // 被判睡着、这两条用例必挂（day-window 的口径是 from ≡ to (mod 24) 即全天）。
  const cfg = normalize({ enabled: true, ownerQQ: OWNER, speakUp: { awakeFrom: 0, awakeTo: 0, minIntervalMinutes: 5, maxIntervalMinutes: 5, greeting: { enabled: false }, ...speakUp } })
  const hub = { ...hubState, pushToSession: async (chat, content) => pushed.push({ chat, text: content[0].text }) }
  const s = createSpeakUp({ getConfig: () => cfg, hub, log: { info() {} } })
  return { s, pushed }
}
const min = 60_000

test('默认打开，只找主人私聊', () => {
  const c = normalize({}).speakUp
  assert.equal(c.enabled, true)
  assert.equal(c.nudge, true)
})

test('群里一直很热闹也不妨碍她私聊找你', async () => {
  const { s, pushed } = setup({ lastOwnerChatAt: Date.now() - 120 * min, lastChatAt: Date.now(), lastBotToOwner: { at: Date.now() - 120 * min, text: '晚安' } })
  await s.tick() // 第一次只排时间
  const st = s.state()
  st.nextAt = Date.now() - 1
  const { writeFileSync } = await import('node:fs')
  writeFileSync(join(process.env.AURABOT_DATA_DIR, 'speakup.json'), JSON.stringify(st))
  await s.tick()
  assert.equal(pushed.length, 1)
  assert.equal(pushed[0].chat.chatId, 'private:' + OWNER)
  assert.match(pushed[0].text, /由头/)
})

test('她问了一句你没回：追问一次，不会反复追', async () => {
  const realRandom = Math.random
  Math.random = () => 0.1
  try {
    const asked = { at: Date.now() - 20 * min, text: '你今天去哪玩了？' }
    const { s, pushed } = setup({ lastOwnerChatAt: Date.now() - 25 * min, lastChatAt: 0, lastBotToOwner: asked }, { idleMinutes: 600 })
    await s.tick()
    await s.tick()
    assert.equal(pushed.length, 1)
    assert.match(pushed[0].text, /追一句/)
  } finally {
    Math.random = realRandom
  }
})

test('她最后一句不是问题，就不追问', async () => {
  const { s, pushed } = setup({ lastOwnerChatAt: Date.now() - 25 * min, lastChatAt: 0, lastBotToOwner: { at: Date.now() - 20 * min, text: '好哦' } }, { idleMinutes: 600 })
  await s.tick()
  assert.equal(pushed.length, 0)
})
