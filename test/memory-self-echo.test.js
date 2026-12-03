// 写入侧自我复述闸（2026-12-03 记忆投毒复盘）。
//
// 事故链：她在群里没检索就报型号/日期（答出根本不存在的 6.1 Sol）→ 原话进聊天流水
// → 夜间提炼把「我：」行也当事实源 → 条目以 guess 身份（main 上还不带标记）注入回上下文
// → 复读 → 再被提炼「确认」。本闸断的是「她自己的话回流成记忆」这一环：
// 候选条目里的型号/日期若只在「我：」行出现、别人没提过 → 不落库。
// 判定与检索侧 fact-guard 共用一套提取口径（extractModelTokens/collectDates/normalizeFactText）。
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { findSelfEchoFacts } from '../src/modules/web-lookup/fact-guard.js'
import { splitSelfOtherText } from '../src/features/memory-extractor.js'

// ---------------------------------------------------------------------------
// ① 纯函数：自我复述判定
// ---------------------------------------------------------------------------

const SELF = '我：现在主力就是 GPT-6.2 Astra，日常款是 GPT-6.2 Sol，图像那边是 GPT-Image-2'
const OTHER = '群友甲(30000001)：openai有什么模型？现在还可以用的\n群友乙(30000002)：我记得 11 月 17 号发过一批新的'

test('findSelfEchoFacts：型号只在她自己的行里出现 → 拦', () => {
  const hits = findSelfEchoFacts('OpenAI 主力是 GPT-6.2 Astra', SELF, OTHER)
  // 注意提取口径：MODEL_TOKEN_RE 抓到「GPT-6.2」为止（后面的纯英文代号不并入），
  // self 行含 gpt62 归一化子串、other 行没有 → 自我复述命中。
  assert.ok(hits.some((h) => h.includes('GPT-6.2')), hits.join('|'))
})

test('findSelfEchoFacts：型号别人也提过 → 放行（复述他人不算自我复述）', () => {
  const other = OTHER + '\n群友丙(30000003)：Claude Opus 4 好贵'
  assert.deepEqual(findSelfEchoFacts('Claude Opus 4 确实贵', SELF, other), [])
})

test('findSelfEchoFacts：型号在条目里出现但整段流水都没提过 → 不由本闸负责（那是溯源闸的事）', () => {
  assert.deepEqual(findSelfEchoFacts('听说 Llama 5 要来了', SELF, OTHER), [])
})

test('findSelfEchoFacts：日期无别人佐证 → 拦；别人提过的月日 → 放行', () => {
  // OTHER 里群友说的是「11月17号」（紧凑形状）→ 她复述同月日放行
  assert.deepEqual(findSelfEchoFacts('11月17号双发', SELF, OTHER), [], '别人提过同月日 → 放行')
  // 群友写的是带空格形状 → 归一后同样算佐证，不误拦
  const otherSpaced = '群友乙(30000002)：我记得 11 月 17 号发过一批新的'
  assert.deepEqual(findSelfEchoFacts('11月17号双发', SELF, otherSpaced), [], '带空格的写法也要认作佐证')
  // 流水里完全没人提过的日期：无别人佐证 → 拦（日期必须有别人/外部输入的佐证才进库）
  assert.equal(findSelfEchoFacts('12月1号发布', SELF, OTHER).length, 1)
  // 只有她的行出现过的日期 → 拦
  const self2 = '我：6.2 是 11月17号发的'
  const other2 = '群友甲(30000001)：最新的哪个好用'
  assert.ok(findSelfEchoFacts('发布于 11月17日', self2, other2).some((h) => h.includes('11月17日')))
})

test('findSelfEchoFacts：缺任一侧文本就不生效（宁可漏拦不误删）', () => {
  assert.deepEqual(findSelfEchoFacts('GPT-6.2 Astra', '', OTHER), [])
  assert.deepEqual(findSelfEchoFacts('GPT-6.2 Astra', SELF, ''), [])
  assert.deepEqual(findSelfEchoFacts('GPT-6.2 Astra', undefined, undefined), [])
})

test('findSelfEchoFacts：无硬事实的条目完全不受影响', () => {
  const self3 = '我：小明不吃香菜对吧'
  assert.deepEqual(findSelfEchoFacts('小明不吃香菜，上次点菜挑了十分钟', self3, OTHER), [])
})

test('findSelfEchoFacts：归一化一致（全角/连字符/空格差异不骗得过闸）', () => {
  const selfF = '我：GPT－6.2（Astra）最强'
  const otherF = '群友甲(1)：啥型号都行'
  assert.ok(findSelfEchoFacts('她说 GPT-6.2 Astra 最强', selfF, otherF).length > 0)
})

// ---------------------------------------------------------------------------
// ② 流水拆分：「我：」行归 self，其余归 other，续行跟随上一条
// ---------------------------------------------------------------------------

test('splitSelfOtherText：按说话人前缀拆，续行跟随上一条', () => {
  const t = [
    '群友甲(30000001)：最新模型有什么',
    '我：GPT-6.1 和 6 Astra',
    '（这是她的第二条气泡，没有前缀）',
    '群友乙(30000002)：才6.1吗？不对吧',
  ].join('\n')
  const { selfText, otherText } = splitSelfOtherText(t)
  assert.ok(selfText.includes('GPT-6.1'), selfText)
  assert.ok(selfText.includes('第二条气泡'), '无前缀续行归上一条（她的）')
  assert.ok(otherText.includes('才6.1吗'), otherText)
  assert.ok(!otherText.includes('GPT-6.1'))
})

test('splitSelfOtherText：「我」开头的昵称不误伤（那是别人的行）', () => {
  const { selfText, otherText } = splitSelfOtherText('我们很好(30000001)：最新模型有什么\n我：GPT-6.1')
  assert.ok(otherText.includes('我们很好'), otherText)
  assert.ok(selfText.includes('GPT-6.1'), selfText)
})

// ---------------------------------------------------------------------------
// ③ e2e：夜间提炼不再把她编的型号记成聊天事实
// ---------------------------------------------------------------------------

let createMemoryStore
let normalize
const asked = []

const dsh = {
  get: () => null,
  llm: {
    async *stream({ system, messages }) {
      const text = messages[0].content[0].text
      asked.push({ system, text })
      let out = '[]'
      if (system.includes('整理长期记忆')) {
        // 模拟真机事故形状：流水里只有「我：」行提过 GPT-6.1 Astra，模型照样提炼出来了
        out = '[{"op":"add","text":"OpenAI 现在有 GPT-6.1 Astra 和 GPT-6.1 Sol 两款主力","importance":0.6}]'
      } else if (system.includes('人物小档案')) out = '群里在聊 OpenAI 的模型'
      else if (system.includes('{"insights"')) out = '{"insights":[],"style":[]}'
      yield { type: 'text-delta', text: out }
      yield { type: 'finish', reason: { kind: 'completed' } }
    },
  },
}

const logs = new Map()
const hub = {
  chatLogDays: () => [...logs.keys()].sort(),
  chatLogOf: (day) => logs.get(day) || [],
  deleteChatLog: (day) => logs.delete(day),
  lastTextOf: () => '',
  speakersOf: () => [],
  prevTextOf: () => '',
  groupNames: new Map([['777', '测试群']]),
}
const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

let cfg
let mem

before(async () => {
  process.env.AURABOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'aurabot-selfecho-'))
  ;({ createMemoryStore } = await import('../src/features/memory.js'))
  ;({ normalize } = await import('../src/core/config.js'))
  cfg = normalize({ model: { provider: 'p', model: 'm' } })
  mem = createMemoryStore({
    dsh, getConfig: () => cfg, hub, log: { info() {}, warn() {}, debug() {} },
    personaText: () => '测试人设',
  })
})

test('提炼落库：她编的型号只在「我：」行出现 → 不落（自我复述闸）', async () => {
  const yesterday = day(new Date(Date.now() - 86400_000))
  const base = []
  for (let i = 0; i < 6; i++) base.push({ chatId: 'group:777', who: `路人${i}(${30000000 + i})`, text: `闲聊凑数内容第 ${i} 条，够六个非 bot 行进入提炼` })
  logs.set(yesterday, [...base,
    { chatId: 'group:777', who: '群友甲(30000001)', text: 'openai 现在有什么模型' },
    { chatId: 'group:777', who: 'bot', uid: '20000002', text: '现在主力是 GPT-6.1 Astra 和 GPT-6.1 Sol' },
  ])
  await mem.consolidate()
  assert.equal(mem.list('GPT-6.1').length, 0, '她自己编的型号不该进长期记忆')
})

test('提炼落库：群友提过的型号她复述 → 正常记（闸门不误伤）', async () => {
  const today = day(new Date())
  const base = []
  for (let i = 0; i < 6; i++) base.push({ chatId: 'group:777', who: `路人${i}(${30000000 + i})`, text: `闲聊凑数内容第 ${i} 条，够六个非 bot 行进入提炼` })
  logs.set(today, [...base,
    { chatId: 'group:777', who: '群友甲(30000001)', text: 'GPT-6.1 Astra 你们用了没' },
    { chatId: 'group:777', who: 'bot', uid: '20000002', text: '我还没试过 GPT-6.1 Astra' },
  ])
  const n = asked.length
  await mem.consolidate({ includeToday: true })
  assert.ok(asked.slice(n).some((a) => a.system.includes('整理长期记忆')), '今天的段应有提炼调用')
  assert.ok(mem.list('GPT-6.1').length > 0, '群友先提过的型号，她复述，正常记')
})
