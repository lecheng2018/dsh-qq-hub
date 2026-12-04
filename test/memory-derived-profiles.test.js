import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemoryStore } from '../src/features/memory.js'
import { serializeMarkdownArchive } from '../src/features/memory-markdown.js'
import { isProfileFact, memoryLine, profileSourcesTrusted } from '../src/features/memory-core.js'

function fixture(t, stream, entries) {
  const dir = mkdtempSync(join(tmpdir(), 'memory-derived-profiles-'))
  if (entries) {
    const scopeDir = join(dir, 'memory/private/10002')
    mkdirSync(scopeDir, { recursive: true })
    writeFileSync(join(scopeDir, 'memory.md'), serializeMarkdownArchive({ meta: { scope: 'private:10002' }, entries }))
  }
  const previous = process.env.DSH_QQ_HUB_DATA_DIR
  process.env.DSH_QQ_HUB_DATA_DIR = dir
  const store = createMemoryStore({
    dsh: { llm: { stream: stream || (async function* () { yield { type: 'text-delta', text: '小张的当前画像。' } }) } },
    getConfig: () => ({ ownerQQ: '10001', model: { provider: 'test', model: 'm' }, memory: { enabled: true, recallCount: 4 } }),
    log: { info() {}, warn() {} },
  })
  t.after(() => {
    store.dispose()
    if (previous === undefined) delete process.env.DSH_QQ_HUB_DATA_DIR
    else process.env.DSH_QQ_HUB_DATA_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  })
  return { store, dir }
}

test('人物档案来源只信任有效的 direct 事实，未知状态 fail-closed', () => {
  const base = { id: 'fact-1', scope: 'private:10002', about: '10002', source: 'user' }
  const profile = { origin: 'derived', scope: base.scope, qq: base.about, sourceFactIds: [base.id] }
  assert.equal(isProfileFact(base), true, '旧数据无 status 仍视为 direct')
  assert.equal(isProfileFact({ ...base, status: 'direct' }), true)
  assert.equal(isProfileFact({ ...base, status: 'guess' }), false)
  assert.equal(isProfileFact({ ...base, status: 'hearsay' }), false)
  assert.equal(isProfileFact({ ...base, status: 'unknown' }), false)
  assert.equal(profileSourcesTrusted(profile, [base]), true)
  assert.equal(profileSourcesTrusted({ origin: 'manual', status: 'direct', text: '手动档案' }, []), true)
  assert.equal(profileSourcesTrusted({ origin: 'legacy-unknown', status: 'direct', text: '未知来源' }, []), false)
  assert.equal(profileSourcesTrusted({ status: 'direct', text: '旧档案无来源标记' }, []), true)
  for (const status of ['guess', 'hearsay', 'unknown']) {
    assert.equal(profileSourcesTrusted(profile, [{ ...base, status }]), false)
  }
  assert.equal(profileSourcesTrusted(profile, [{ ...base, invalidAt: Date.now() }]), false)
  assert.equal(profileSourcesTrusted(profile, [{ ...base, scope: 'private:99999' }]), false)
  assert.equal(profileSourcesTrusted({ ...profile, sourceFactIds: [''] }, [base]), false)
  assert.equal(profileSourcesTrusted({ ...profile, sourceFactIds: [base.id, base.id] }, [base]), false)
  assert.equal(profileSourcesTrusted(profile, []), false)
})

async function derivedProfile(store) {
  const ids = []
  for (const text of ['小张喜欢乌龙茶', '小张常去北郊骑车', '小张最近在学习摄影']) {
    ids.push(store.add({ text, about: '10002', aboutName: '小张', scope: 'private:10002', source: 'user' }).id)
  }
  assert.equal(await store.buildProfile('10002', 'private:10002'), true)
  return ids
}

test('旧派生档案引用 guess 时，聊天上下文和重写提示都排除该档案', async (t) => {
  const chat = { kind: 'private', userId: '10002', chatId: 'private:10002' }
  const entries = ['擅长弹钢琴', '每周参加读书会', '休息日常去爬山', '计划登月'].map((text, i) => ({
    id: `m${i}`, kind: 'fact', source: 'user', about: chat.userId, at: i + 1, text, ...(i === 3 ? { status: 'guess' } : {}),
  }))
  entries.push({ id: 'p1', kind: 'profile', about: chat.userId, personaId: 'dafeiyu', origin: 'derived', sourceFactIds: ['m0', 'm1', 'm3'], text: '小张是登月志愿者' })
  const prompts = []
  const { store } = fixture(t, async function* (opts) {
    prompts.push(opts.messages[0].content[0].text)
    yield { type: 'text-delta', text: '小张擅长弹钢琴。' }
  }, entries)
  assert.equal(store.profiles()[0].text, '小张是登月志愿者')
  assert.doesNotMatch(store.contextFor(chat), /登月/)
  assert.equal(await store.buildProfile(chat.userId, chat.chatId), true)
  assert.equal(prompts.length, 1)
  assert.doesNotMatch(prompts[0], /登月/)
  assert.match(store.contextFor(chat), /钢琴/)
})

test('近期经历跳过最新四条 guess，仍能显示稍早的确定事件', (t) => {
  const chat = { kind: 'private', userId: '10002', chatId: 'private:10002' }
  const now = Date.now()
  const entries = ['归还了图书馆的书', '看流星', '练书法', '摘草莓', '修单车'].map((text, i) => ({
    id: `event${i}`, kind: 'fact', source: 'event', at: now - (5 - i) * 1000, text,
    ...(i ? { status: 'guess' } : {}),
  }))
  const { store } = fixture(t, null, entries)
  const context = store.contextFor(chat)
  assert.match(context, /归还了图书馆的书/)
  assert.doesNotMatch(context, /看流星|练书法|摘草莓|修单车/)
  assert.doesNotMatch(store.recallHint(chat, '修单车'), /修单车/, '未核实推测不自动注入')
  const hit = store.recall('修单车', { chat })[0]
  assert.ok(hit, '显式检索仍可审阅推测')
  assert.match(memoryLine(hit.it), /未核实.*修单车/)
})

test('事实变化使自动画像失效并停止注入，手动画像不受影响', async (t) => {
  const { store } = fixture(t)
  const ids = await derivedProfile(store)
  const generated = store.profileOf('10002', 'private:10002')
  assert.equal(generated.origin, 'derived')
  assert.deepEqual(generated.sourceFactIds, ids)
  assert.equal(typeof generated.sourceRev, 'number')

  assert.equal(store.update(ids[0], { text: '小张已经改喝黑咖啡' }).ok, true)
  const stale = store.profiles().find((p) => p.qq === '10002')
  assert.equal(stale.stale, true)
  assert.equal(store.profileOf('10002', 'private:10002'), null)
  assert.doesNotMatch(store.contextFor({ kind: 'private', userId: '10002', chatId: 'private:10002' }), /小张的当前画像/)

  store.setProfile('10002', '这是主人手工确认的小张档案', '小张', 'private:10002')
  assert.equal(store.update(ids[1], { text: '小张改去南郊骑车' }).ok, true)
  assert.equal(store.profileOf('10002', 'private:10002').text, '这是主人手工确认的小张档案')
  assert.equal(store.profileOf('10002', 'private:10002').origin, 'manual')
})

test('外部修改后 reload 使旧自动画像失效，重建带来源版本并恢复可见', async (t) => {
  const { store, dir } = fixture(t)
  await derivedProfile(store)
  const file = join(dir, 'memory/private/10002/memory.md')
  writeFileSync(file, readFileSync(file, 'utf8').replace('小张最近在学习摄影', '小张最近已经改学烹饪'), 'utf8')
  assert.equal(store.reload().ok, true)
  assert.equal(store.profiles().find((p) => p.qq === '10002').stale, true)
  assert.equal(store.profileOf('10002', 'private:10002'), null)

  assert.equal(await store.buildProfile('10002', 'private:10002'), true)
  const rebuilt = store.profileOf('10002', 'private:10002')
  assert.equal(rebuilt.origin, 'derived')
  assert.equal(rebuilt.stale, undefined)
  assert.equal(rebuilt.sourceRev > 0, true)
  assert.match(store.contextFor({ kind: 'private', userId: '10002', chatId: 'private:10002' }), /小张的当前画像/)
})


test('新增、删除与事实替代都使同作用域自动画像失效', async (t) => {
  const { store } = fixture(t)
  const ids = await derivedProfile(store)
  assert.equal(store.remove(ids[0]).ok, true)
  assert.equal(store.profiles().find((p) => p.qq === '10002').stale, true)

  store.add({ text: '小张开始练习游泳', about: '10002', aboutName: '小张', scope: 'private:10002', source: 'user' })
  assert.equal(store.profiles().find((p) => p.qq === '10002').stale, true)
  assert.equal(await store.buildProfile('10002', 'private:10002'), true)
  assert.equal(store.profileOf('10002', 'private:10002').stale, undefined)

  const replaced = store.supersede({ oldId: ids[1], text: '小张已不再骑车', scope: 'private:10002' })
  assert.equal(replaced.ok, true)
  assert.equal(store.profiles().find((p) => p.qq === '10002').stale, true)
  assert.equal(store.profileOf('10002', 'private:10002'), null)
})


test('模型在途时来源版本变化，旧输入生成的画像不得写入', async (t) => {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const { store } = fixture(t, async function* () {
    await gate
    yield { type: 'text-delta', text: '基于旧事实生成的画像。' }
  })
  const ids = []
  for (const text of ['小张喜欢乌龙茶', '小张常去北郊骑车', '小张最近在学习摄影']) {
    ids.push(store.add({ text, about: '10002', aboutName: '小张', scope: 'private:10002', source: 'user' }).id)
  }
  const pending = store.buildProfile('10002', 'private:10002')
  await new Promise((resolve) => setTimeout(resolve, 20))
  store.update(ids[0], { text: '小张已经改喝黑咖啡' })
  release()
  assert.equal(await pending, false)
  assert.equal(store.profiles().length, 0)
  assert.equal(store.profileOf('10002', 'private:10002'), null)
})

test('模型在途时后台写入无关事件不误杀当前人的画像写入', async (t) => {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const { store } = fixture(t, async function* () {
    await gate
    yield { type: 'text-delta', text: '小张喜欢乌龙茶和摄影。' }
  })
  for (const text of ['小张喜欢乌龙茶', '小张常去北郊骑车', '小张最近在学习摄影']) {
    store.add({ text, about: '10002', aboutName: '小张', scope: 'private:10002', source: 'user' })
  }
  store.add({ text: '小张可能会去潜水', about: '10002', aboutName: '小张', scope: 'private:10002', status: 'guess' })
  const pending = store.buildProfile('10002', 'private:10002')
  await new Promise((resolve) => setTimeout(resolve, 20))
  store.addEvent({ text: '在别处看了条无关动态', scope: 'private:10001' })
  release()
  assert.equal(await pending, true)
  assert.match(store.profileOf('10002', 'private:10002').text, /乌龙茶/)
})
