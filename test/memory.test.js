// 记忆整理：一天两次、增量处理不重复、学说话方式。用假的模型和假的聊天流水。
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let createMemoryStore
let normalize
const asked = []

// 假模型：按系统提示词判断是哪种请求
const dsh = {
  get: () => null,
  llm: {
    async *stream({ system, messages }) {
      const text = messages[0].content[0].text
      asked.push({ system, text })
      let out = '[]'
      if (system.includes('整理长期记忆') && text.includes('戒辣')) {
        const id = (text.match(/#(\w+) [^\n]*我喜欢吃辣/) || [])[1]
        out = JSON.stringify([{ op: 'outdated', id, text: '小明戒辣了', about: '小明', importance: 0.6 }])
      } else if (system.includes('人物小档案')) out = '小明是主人，最近戒辣了，爱钓鱼'
      else if (system.includes('整理长期记忆')) out = text.includes('看海') ? '[{"text":"阿花周末去看海了","about":"阿花","about_qq":"30000003","importance":0.5}]' : text.includes('辣') ? '[{"text":"我喜欢吃辣","evidence":"我喜欢吃辣","about":"主人","about_qq":"10000001"}]' : '[]'
      else if (system.includes('{"insights"')) out = '{"insights":["他喜欢被吐槽"],"style":["消息很短，常一句话分几条发","爱用 hhh"]}'
      else if (system.includes('自然会被带上')) out = '["偶尔用 hhh"]'
      else if (system.includes('旧档案')) out = '[{"text":"阿强喜欢钓鱼","about":"阿强","importance":0.7},{"text":"阿花周末去看海了","about":"阿花"}]'
      yield { type: 'text-delta', text: out }
      yield { type: 'finish', reason: { kind: 'completed' } }
    },
  },
}

const logs = new Map() // day → lines
const hubState = { text: '', speakers: [] }
const hub = {
  chatLogDays: () => [...logs.keys()].sort(),
  chatLogOf: (day) => logs.get(day) || [],
  deleteChatLog: (day) => logs.delete(day),
  lastTextOf: () => hubState.text,
  speakersOf: () => hubState.speakers,
  prevTextOf: () => hubState.prev || '',
  groupNames: new Map([['777', '测试群']]),
}
const line = (text, who = '小明') => ({ chatId: 'private:10000001', who, ...(who === 'bot' ? {} : { uid: '10000001' }), text })
const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

let cfg
let mem

before(async () => {
  process.env.AURABOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'aurabot-mem-'))
  ;({ createMemoryStore } = await import('../src/features/memory.js'))
  ;({ normalize } = await import('../src/core/config.js'))
  cfg = normalize({ ownerQQ: '10000001', ownerName: '主人', model: { provider: 'p', model: 'm' } })
  mem = createMemoryStore({
    dsh, getConfig: () => cfg, hub, log: { info() {}, warn() {}, debug() {} },
    // 模拟用户场景：人设里明令禁止破折号，但主人自己爱用——看 style 学习会不会把它学回去
    personaText: () => '【绝对禁止】\n- 禁止使用破折号 ——\n- 禁止 Markdown 列表',
  })
})

test('默认一天整理两次；老配置的单个时间自动变成两个', () => {
  assert.deepEqual(normalize({}).memory.consolidateTimes, ['04:00', '16:00'])
  assert.deepEqual(normalize({ memory: { consolidateAt: '03:30' } }).memory.consolidateTimes, ['03:30', '15:30'])
})

test('整理：只提炼有原话证据的稳定事实；相处经验和说话方式不再自动生成', async () => {
  const today = day(new Date())
  // 提取门槛升到 6 行非 bot（2026-11-05 复盘 #2）：流水要够长才进模型
  logs.set(today, [line('我喜欢吃辣'), line('hhh'), line('今天好累'), line('嗯嗯', 'bot'), line('周末想去看电影'), line('还没想好看啥'), line('到时候再说'), line('行，那周五')])
  let r = await mem.consolidate({ includeToday: true })
  assert.equal(r.ok, true, r.message)
  assert.equal(r.added, 1)
  assert.equal(r.insights, 0)
  assert.equal(mem.insights().length, 0)
  assert.equal(mem.styles()['qq:10000001'], undefined) /* pii-scan:ignore */
  assert.ok(logs.has(today), '今天的流水留着（写日记要用）')

  // 下午再整理：前面那 4 行不会再交给模型
  const n = asked.filter((a) => a.system.includes('整理长期记忆')).length
  r = await mem.consolidate({ includeToday: true })
  assert.equal(asked.filter((a) => a.system.includes('整理长期记忆')).length, n, '没有新聊天就不再提炼')

  logs.get(today).push(line('我喜欢周末爬山'), line('你去不去'), line('我每周都去爬山'), line('爬山带水吗'), line('我习惯带两瓶水'), line('那走吧'))
  await mem.consolidate({ includeToday: true })
  assert.equal(asked.some((a) => a.system.includes('{"insights"')), false, '自动整理不再触发主观反思')
  const last = asked.filter((a) => a.system.includes('整理长期记忆')).at(-1)
  const extracted = last.text.split('【待提取的聊天记录流水】\n')[1] || ''
  assert.ok(extracted.includes('爬山') && !extracted.includes('我喜欢吃辣'), `只处理新增聊天流水：${last.text}`)
})

test('手工确认的说话方式会进到聊天上下文里', () => {
  mem.setStyle('qq:10000001', ['消息很短，常一句话分几条发', '爱用 hhh']) /* pii-scan:ignore */
  const ctx = mem.contextFor({ kind: 'private', userId: '10000001', chatId: 'private:10000001' }, 's1')
  assert.match(ctx, /说话方式/)
  assert.match(ctx, /hhh/)
  assert.match(ctx, /别刻意模仿/)
  assert.match(ctx, /完全以人设为准/, 'styles 注入必须带上人设优先声明')
})

test('昨日流水整理后仍保留，消费进度避免再次提炼', async () => {
  const y = new Date(Date.now() - 86400000)
  logs.set(day(y), [line('昨天吃了火锅 好辣'), line('哈哈'), line('晚安')])
  await mem.consolidate({ includeToday: false })
  assert.equal(logs.has(day(y)), true)
  const n = asked.length
  await mem.consolidate({ includeToday: false })
  assert.equal(asked.length, n)
})

test('检索：同时偏向好几个说话人（群里这一段谁在说）', async () => {
  const { buildIndex, search } = await import('../src/features/memory.js')
  const idx = buildIndex([
    { id: 'a', text: '阿花养了一只猫', about: '30000003', importance: 0.5, at: Date.now() },
    { id: 'b', text: '小明在学吉他', about: '30000004', importance: 0.5, at: Date.now() },
    { id: 'c', text: '天气预报说要下雨', about: '', importance: 0.5, at: Date.now() },
  ])
  const ids = search(idx, '今天干嘛呢', { about: ['30000003', '30000004'] }).map((h) => h.it.id).sort()
  assert.deepEqual(ids, ['a', 'b'])
})

test('经历：她做过的事常驻上下文；群里优先想起正在说话的人', () => {
  mem.addEvent({ text: '给主人唱了《小幸运》', about: '10000001', tags: ['唱歌'] })
  // M4 后 recentEvents 无 chat 即空（fail-closed）；事件常驻上下文走 contextFor 内部的显式域路径
  assert.equal(mem.recentEvents().length, 0)
  const ownerScope = mem.recentEventsFor(['global', 'private:10000001'])
  assert.equal(ownerScope[0]?.text, '给主人唱了《小幸运》')
  const ctx = mem.contextFor({ kind: 'private', userId: '10000001', chatId: 'private:10000001' }, 's1')
  assert.match(ctx, /你最近做过的事：刚才给主人唱了《小幸运》/)
  mem.add({ text: '阿花最近在减肥', about: '30000003', aboutName: '阿花', importance: 0.6, source: 'user', scope: 'group:555' })
  hubState.text = '今天吃什么'
  hubState.speakers = ['30000003']
  const g = mem.contextFor({ kind: 'group', groupId: '555', chatId: 'group:555' }, 's2')
  // #79：随消息变化的相关记忆不再进每轮都会追加的上下文快照，改由 recallHint 跟着当轮用户消息走
  assert.doesNotMatch(g, /阿花最近在减肥/)
  assert.doesNotMatch(g, /你记得这些事/)
  const hint = mem.recallHint({ kind: 'group', groupId: '555', chatId: 'group:555' }, '阿花最近在减肥吗')
  assert.match(hint, /阿花最近在减肥/)
  assert.doesNotMatch(hint, /小幸运/, '最近经历已经列过的不重复')
  assert.ok(hint.length <= 350, '相关记忆提示要短，实际 ' + hint.length)
  hubState.text = ''
  hubState.speakers = []
})

test('整理：群聊和空间里的事按 QQ 号记到人头上；空间动态一条也提炼', async () => {
  const today = day(new Date())
  logs.set(today, [...(logs.get(today) || []), { chatId: 'qzone', who: '阿花', uid: '30000003', text: '发了说说：周末去看海了' }])
  const n = asked.length
  await mem.consolidate({ includeToday: true })
  const qz = asked.slice(n).find((a) => a.system.includes('QQ 空间里的动态'))
  assert.ok(qz && qz.text.includes('阿花(30000003)'), '空间流水带着 QQ 号交给模型')
  assert.ok(!asked.slice(n).some((a) => a.system.includes('{"insights"') && a.text.includes('看海')), '空间不回顾相处经验')
  assert.equal(mem.list('看海').some((item) => item.about === '30000003'), false, '第三方空间动态不自动写成已核实事实')
})

test('遗忘：不重要、两个月没想起过的自动记忆忘掉，自己记的和经历不忘', async () => {
  const { shouldForget } = await import('../src/features/memory.js')
  const old = Date.now() - 90 * 86400_000
  assert.equal(shouldForget({ source: 'auto', importance: 0.4, at: old }), true)
  assert.equal(shouldForget({ source: 'auto', importance: 0.4, at: old, lastHit: Date.now() }), false, '最近被想起过')
  assert.equal(shouldForget({ source: 'auto', importance: 0.8, at: old }), true, '未核实的历史自动记忆不因模型重要度保留')
  assert.equal(shouldForget({ source: 'tool', importance: 0.3, at: old }), false)
  // 新语义（移植 surfcore 记忆卡）：经历类也走四档清晰度，90 天后 trace 且衰减到极低 → 会忘
  assert.equal(shouldForget({ source: 'event', importance: 0.3, at: old, ownerQQ: '1' }), true)
  assert.equal(shouldForget({ source: 'event', importance: 0.3, at: old, about: '1', ownerQQ: '1' }), false, '主人的经历不忘')
})

test('想起来的记忆带时间；最近想起了什么有记录（含想不起来的那次）', async () => {
  const { whenText } = await import('../src/features/memory.js')
  const now = new Date(2026, 9, 25, 12).getTime()
  assert.equal(whenText(now, now), '今天')
  assert.equal(whenText(now - 86400_000, now), '昨天')
  assert.equal(whenText(now - 3 * 86400_000, now), '3 天前')
  assert.equal(whenText(now - 400 * 86400_000, now).startsWith('去年'), true)
  mem.add({ text: '阿花最近在学习摄影', about: '30000003', aboutName: '阿花', source: 'user', scope: 'private:30000003' })
  hubState.text = '阿花最近怎么样'
  const hint = mem.recallHint({ kind: 'private', userId: '30000003', chatId: 'private:30000003' }, '阿花最近怎么样')
  assert.ok(hint.includes('[今天] [阿花] 阿花'), hint)
  const log = mem.recalls()[0]
  assert.equal(log.where, 'private:30000003')
  assert.ok(log.hits.length && log.hits[0].why.length)
  hubState.text = '完全无关的量子力学'
  mem.recallHint({ kind: 'group', groupId: '9', chatId: 'group:9' }, '完全无关的量子力学')
  assert.equal(mem.recalls()[0].hits.length, 0)
  hubState.text = ''
})

test('导入旧档案：挑出候选、去掉已经记过的，勾选后存进去', async () => {
  mem.add({ text: '阿花周末去看海了', aboutName: '阿花', source: 'import', scope: 'global' })
  const c = await mem.importCandidates('一大段旧档案：阿强喜欢钓鱼。阿花周末去看海了。')
  assert.deepEqual(c.map((x) => x.text), ['阿强喜欢钓鱼'], '阿花看海已经记过，去掉')
  assert.equal(mem.importCommit(c), 1)
  assert.equal(mem.list('钓鱼')[0].source, 'import')
})

test('遗忘曲线：没被想起的两个月左右淡掉；隔几天就被想起的记得久', async () => {
  const { retention, shouldForget } = await import('../src/features/memory.js')
  const now = Date.now()
  const base = { source: 'auto', importance: 0.5, at: now - 60 * 86400_000 }
  assert.ok(retention(base, now) < 0.06)
  assert.equal(shouldForget(base, now), true)
  const often = { ...base, hitDays: 5, lastHit: now - 30 * 86400_000 }
  assert.ok(retention(often, now) > 0.7)
  assert.equal(shouldForget(often, now), false)
  assert.equal(shouldForget({ ...base, invalidAt: now - 10 * 86400_000 }, now), false, '过时的先留着')
  assert.equal(shouldForget({ ...base, invalidAt: now - 200 * 86400_000 }, now), true)
})

test('整理时发现旧记忆冲突：自动提炼不改旧事实，留给用户确认', async () => {
  const old = mem.list('我喜欢吃辣').find((m) => m.text === '我喜欢吃辣')
  assert.ok(old)
  const today = day(new Date())
  logs.get(today).push(line('我最近戒辣了'), line('胃不好'), line('医生让我少吃'), line('那火锅就别叫我了'), line('好，记下了'), line('改约爬山'))
  await mem.consolidate({ includeToday: true })
  const asked1 = asked.filter((a) => a.system.includes('整理长期记忆')).at(-1)
  assert.ok(asked1.text.includes('#' + old.id), '旧记忆带着编号交给模型比对')
  const all = mem.list('')
  const was = all.find((m) => m.id === old.id)
  assert.equal(Boolean(was.invalidAt), false, '自动提炼不执行 outdated，冲突留给用户确认')
  assert.equal(all.some((m) => m.text === '小明戒辣了'), false, '未经确认的冲突不自动入库')
  hubState.text = '吃辣'
  const ctx = mem.recallHint({ kind: 'private', userId: '10000001', chatId: 'private:10000001' }, '吃辣')
  assert.ok(ctx.includes('我喜欢吃辣'), ctx)
  assert.equal(mem.stats().outdated, 0)
  mem.remove(old.id)
  hubState.text = ''
})

test('人物小档案：按这个人的记忆写，聊天时常驻；群里带上正在说话的人', async () => {
  mem.add({ text: '小明爱钓鱼', about: '10000001', aboutName: '小明', source: 'user', scope: 'private:10000001' })
  mem.add({ text: '小明是程序员', about: '10000001', aboutName: '小明', source: 'user', scope: 'private:10000001' })
  mem.add({ text: '小明养了一只狗', about: '10000001', aboutName: '小明', source: 'user', scope: 'private:10000001' })
  // buildProfile 现在要求显式 scope（fail-closed）：空 scope 会退化成全库，跨域污染
  await assert.rejects(() => mem.buildProfile('10000001'), /作用域/)
  assert.equal(await mem.buildProfile('10000001', 'private:10000001'), true)
  assert.equal(mem.profiles()[0].qq, '10000001')
  hubState.text = '在干嘛'
  const p = mem.contextFor({ kind: 'private', userId: '10000001', chatId: 'private:10000001' }, 's6')
  assert.match(p, /你对对方的印象：小明是主人/)
  hubState.speakers = ['10000001']
  const g = mem.contextFor({ kind: 'group', groupId: '7', chatId: 'group:7' }, 's7')
  assert.doesNotMatch(g, /你对正在说话的人的印象/, '私聊画像不流入群聊')
  await assert.rejects(() => mem.buildProfile('99999999'), /作用域|太少/, '空 scope 拒绝；记忆太少也不写')
  hubState.speakers = []
  hubState.text = ''
})

test('短句（「嗯嗯」）想不起东西时，连上一句一起找', () => {
  mem.add({ text: '阿强喜欢钓鱼', about: '30000003', aboutName: '阿强', source: 'user', scope: 'group:8' })
  hubState.speakers = ['30000003']
  mem.add({ text: '阿强喜欢钓鱼', about: '30000003', aboutName: '阿强', source: 'user', scope: 'group:8' })
  hubState.speakers = ['30000003']
  hubState.speakers = []
  hubState.text = '？？'
  hubState.prev = '阿强喜欢钓鱼'
  const ctx = mem.recallHint({ kind: 'group', groupId: '8', chatId: 'group:8' }, '？？', '阿强喜欢钓鱼')
  assert.match(ctx, /阿强喜欢钓鱼/)
  assert.ok(mem.recalls()[0].hits.some((h) => h.why.includes('（上一句）')))
  hubState.text = ''
  hubState.prev = ''
})

test('相关记忆提示有长度上限（#79：上下文增长优化）', () => {
  for (let i = 0; i < 20; i++) mem.add({ text: '测试记忆第' + i + '条，内容是阿花喜欢的东西和周末计划', about: '30000003', aboutName: '阿花', importance: 0.5, source: 'tool', scope: 'group:555' })
  const hint = mem.recallHint({ kind: 'group', groupId: '555', chatId: 'group:555' }, '阿花喜欢什么 周末计划')
  assert.ok(hint.length > 0 && hint.length <= 350, 'hint 长度 ' + hint.length)
})

const groupLog = (gid, who, text, t) => ({ chatId: 'group:' + gid, who, text, t })

test('主人私聊群聊摘要：默认关，不会把群聊流水补进私聊', () => {
  logs.clear()
  logs.set(day(new Date()), [groupLog('777', '小明', '今晚开黑打本', Date.now() - 60_000)])
  cfg.ownerQQ = '10000001'
  cfg.group.ownerBrief.enabled = false
  assert.equal(normalize({}).group.ownerBrief.enabled, false, '配置默认关')
  const hint = mem.recallHint({ kind: 'private', userId: '10000001', chatId: 'private:10000001' }, '群里今晚在聊什么')
  assert.doesNotMatch(hint, /群「测试群」/)
})

test('主人私聊群聊摘要：开启后只在主人问群相关时补最近群聊', () => {
  logs.clear()
  const t0 = Date.now()
  logs.set(day(new Date()), [
    groupLog('777', '小明', '今晚开黑打本', t0 - 60_000),
    groupLog('777', '阿花', '我晚点到', t0 - 30_000),
  ])
  cfg.ownerQQ = '10000001'
  cfg.group.ownerBrief.enabled = true
  cfg.group.ownerBrief.lines = 12
  cfg.group.ownerBrief.groups = []
  const chat = { kind: 'private', userId: '10000001', chatId: 'private:10000001' }
  const hint = mem.recallHint(chat, '群里今晚在聊什么')
  assert.match(hint, /群「测试群」（777）/)
  assert.match(hint, /小明：今晚开黑打本/)
  assert.match(hint, /不是主人发给你的消息/)
  assert.doesNotMatch(mem.recallHint(chat, '今天晚饭吃什么'), /群「测试群」/, '没提群就不补')
  assert.doesNotMatch(mem.recallHint({ kind: 'group', groupId: '777', chatId: 'group:777' }, '群里在聊什么'), /群「测试群」/, '群聊里不补')
  assert.doesNotMatch(mem.recallHint({ kind: 'private', userId: '30000003', chatId: 'private:30000003' }, '群里在聊什么'), /群「测试群」/, '非主人不补')
})

test('主人私聊群聊摘要：群白名单与每个群条数限制生效', () => {
  logs.clear()
  const t0 = Date.now()
  logs.set(day(new Date()), [
    groupLog('777', '小明', '777-1', t0 - 50_000),
    groupLog('777', '小明', '777-2', t0 - 40_000),
    groupLog('777', '小明', '777-3', t0 - 30_000),
    groupLog('888', '阿花', '888-1', t0 - 20_000),
  ])
  cfg.ownerQQ = '10000001'
  cfg.group.ownerBrief.enabled = true
  cfg.group.ownerBrief.lines = 2
  cfg.group.ownerBrief.groups = ['777']
  const hint = mem.recallHint({ kind: 'private', userId: '10000001', chatId: 'private:10000001' }, '群里在聊什么')
  assert.match(hint, /777/)
  assert.doesNotMatch(hint, /777-1/, '每个群只取最后 2 条')
  assert.match(hint, /777-2/)
  assert.match(hint, /777-3/)
  assert.doesNotMatch(hint, /888-1/, '只取白名单里的群')
  cfg.group.ownerBrief.enabled = false
  cfg.group.ownerBrief.groups = []
})
