// 审计 S08 的行为锁：
// remember_scoped 过去允许任何被 ACL 放行的会话（含群聊）把记忆写进 global ——
// 写入后所有会话无条件可见，诱导一次就等于向全部会话扩散。
//
// 收紧：global 的**写入**只属于主人私聊；其它会话一律降级为本会话作用域，
// 并在返回里如实说明（demoted: true），不让模型以为写成了 global。
// autoScope=false 的语义同步收紧：只对主人私聊生效（原来它让所有会话都写 global），
// 面板 hint 已更新说明。

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const log = { info() {}, warn() {}, debug() {} }
const OWNER = '10000001'
const rememberRequest = '帮我记住我不吃香菜'
const rememberClaim = '我不吃香菜'


async function mkStore() {
  process.env.AURABOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'qqhub-g-'))
  const { createMemoryStore } = await import('../src/features/memory.js')
  const { normalize } = await import('../src/core/config.js')
  const cfg = normalize({ model: { provider: 'p', model: 'm' } })
  const mem = createMemoryStore({ dsh: {}, getConfig: () => cfg, log })
  return { mem, cfg }
}

test('S08 · global 条目跨会话可见（主人私聊写入 global 的既有语义不变）', async () => {
  const { mem } = await mkStore()
  mem.add({ text: '她自己的设定', scope: 'global', source: 'tool', chatId: `private:${OWNER}` })
  const hit = mem.recall('设定', { chat: { kind: 'group', chatId: 'group:777', groupId: '777', userId: '' } })
  assert.ok(hit.some((h) => h.it?.text?.includes('设定')), 'global 条目对任何会话可见')
})

test('S08 · remember_scoped 的 global 写入只属于主人私聊，群聊被降级', async () => {
  // 重建 memory-privacy 模块的真实 execute：用假 api 把判定层跑起来。
  const OWNER = '10000001'
  const mod = (await import('../src/modules/memory-privacy/index.js')).default

  let saved = null
  const stores = new Map()
  const fakeMemory = {
    add(entry) { saved = entry; return { ok: true, id: 'x' } },
    list: () => [],
  }
  const routes = new Map()
  const settings = { autoScope: true }
  let currentSpeakers = ['20002']
  let currentTranscript = rememberRequest
  const scopeOf = (chat) => (chat?.kind === 'group' ? `group:${chat.groupId}` : `private:${chat?.userId}`)
  // api.tool(builder) 的 builder 每轮被调用一次（参数是本轮 chat），返回工具定义。
  // 这里把 builder 存下来，测试里按需要传入 chat 取出 execute。
  const builders = []
  const api = {
    use: () => fakeMemory,
    settings: () => settings,
    config: () => ({ ownerQQ: OWNER }),
    route: (p, h) => routes.set(p, h),
    tool: (builder) => { builders.push(builder); return () => {} },
    rule: () => {},
    defineTool: (t) => t,
    on: () => () => {},
    log,
    core: { http: { body: async () => ({}) }, hub: { lastTextOf: () => currentTranscript, speakersOf: () => currentSpeakers } },
    saveSettings: () => {},
  }
  // scopeOf/visibleScopes/isVisible 由模块 setup 返回；execute 用的是闭包里的 scopeOf，
  // 需要 api.use('memory') 提供的？不 —— scopeOf 来自 setup 闭包（模块自己导出的纯函数）。
  await mod.setup(api)
  assert.ok(builders.length, 'prompt/工具的注册函数应被记录')

  const call = (chat, args) => {
    currentSpeakers = [String(chat.kind === 'group' ? OWNER : chat.userId)]
    const def = builders[0]({ chat, sessionId: 'test-session' })
    return def.execute(args, { chat })
  }

  // 群聊写 global → 降级为本群作用域，且如实告知
  const groupChat = { kind: 'group', chatId: 'group:777', groupId: '777', userId: '20002' }
  const r1 = await call(groupChat, { text: rememberClaim, scope: 'global' })
  assert.equal(r1.ok, true)
  assert.equal(r1.demoted, true, '必须如实降级')
  assert.equal(saved.scope, 'group:777', `应落为本群作用域，实际 ${saved.scope}`)

  // 别人的私聊同样降级
  const otherPriv = { kind: 'private', chatId: 'private:30003', userId: '30003' }
  currentTranscript = '帮我记住我不吃香菜'
  const r2 = await call(otherPriv, { text: rememberClaim, scope: 'global' })
  assert.equal(r2.demoted, true)
  assert.equal(saved.scope, 'private:30003')

  // 主人私聊 → 保持 global
  const ownerPriv = { kind: 'private', chatId: `private:${OWNER}`, userId: OWNER }
  const r3 = await call(ownerPriv, { text: rememberClaim, scope: 'global' })
  assert.ok(!r3.demoted, '主人私聊不得降级')
  assert.equal(saved.scope, 'global')

  // autoScope=false 时代主人私聊 auto → global（既有语义）；群聊 auto → 群域（收紧点）
  settings.autoScope = false
  await call(ownerPriv, { text: rememberClaim })
  assert.equal(saved.scope, 'global', 'autoScope=false 时主人私聊 auto 仍写 global')
  await call(groupChat, { text: rememberClaim })
  assert.equal(saved.scope, 'group:777', 'autoScope=false 时群聊 auto 也不再写 global（S08 收紧点）')
  void stores; void routes
})

test('remember_scoped accepts explicit stable requests, verifies paraphrases, and reports every refusal', async () => {
  const mod = (await import('../src/modules/memory-privacy/index.js')).default
  const added = []
  let nextResult = { ok: true, id: 'saved-1' }
  let currentSpeakers = [OWNER]
  let currentTranscript = '帮我记住我不吃香菜'
  const fakeMemory = {
    add(entry) { added.push(entry); return nextResult },
    list: () => [],
  }
  const builders = []
  const api = {
    use: () => fakeMemory,
    settings: () => ({ autoScope: true }),
    config: () => ({ ownerQQ: OWNER, ownerName: '主人' }),
    route: () => {},
    tool: (builder) => { builders.push(builder); return () => {} },
    rule: () => {},
    defineTool: (tool) => tool,
    on: () => () => {},
    log,
    core: { http: { body: async () => ({}) }, hub: { lastTextOf: () => currentTranscript, speakersOf: () => currentSpeakers } },
    saveSettings: () => {},
  }
  await mod.setup(api)
  const chat = { kind: 'private', chatId: `private:${OWNER}`, userId: OWNER }
  const tool = () => builders[0]({ chat, sessionId: 'explicit-memory' })
  const call = (text, transcript = currentTranscript) => {
    currentTranscript = transcript
    return tool().execute({ text })
  }

  const imperative = await call('我不吃香菜')
  assert.equal(imperative.ok, true)
  assert.equal(added.at(-1).evidence, '帮我记住我不吃香菜')
  assert.equal(added.at(-1).status, 'direct')

  const directReport = await call('我住在杭州', '我住在杭州')
  assert.equal(directReport.ok, true, '第一人称稳定事实可由显式记忆工具保存')

  const synonym = await call('我喜欢吃苹果', '请记得我爱吃苹果')
  assert.equal(synonym.ok, true, '允许不增加事实的同义改写')

  assert.equal((await call("I'm allergic to peanuts", "I'm allergic to peanuts")).ok, true)
  assert.equal((await call("I'm allergic to peanuts", "'I'm allergic to peanuts'")).ok, true)

  const allergyInference = await call('我对花生过敏', '请记得我不能吃花生')
  assert.equal(allergyInference.ok, false, '不能把忌口原因推断成过敏')

  const conversational = await call('我不吃香菜', '嗯，帮我记住，我不吃香菜')
  assert.equal(conversational.ok, true, '口语前缀不应阻断正常记忆请求')

  const unsupportedSuffix = await call('我不吃香菜，我住在上海', '帮我记住我不吃香菜')
  assert.equal(unsupportedSuffix.ok, false, '必须核验整句，不能只核验首个事实')

  const oppositeSuffix = await call('我不吃香菜，其实我喜欢吃香菜', '帮我记住我不吃香菜')
  assert.equal(oppositeSuffix.ok, false, '首句命中不能放过后续相反事实')

  const partialClaim = await call('我喜欢喝茶', '帮我记住我喜欢喝茶但不喜欢喝浓茶')
  assert.equal(partialClaim.ok, false, '不能丢弃用户对偏好的限制条件')

  const missingIntent = await call('小明不吃香菜', '帮我记住小明不吃香菜')
  assert.equal(missingIntent.ok, false, '第三人称事实不能归到本轮说话人名下')
  assert.match(missingIntent.message, /未保存/)

  const unsupported = await call('我喜欢香菜', '帮我记住我不吃香菜')
  assert.equal(unsupported.ok, false, '不能把证据改写成相反事实')
  assert.match(unsupported.message, /未保存/)

  const transient = await call('我明天去杭州', '请记住我明天去杭州')
  assert.equal(transient.ok, false, '拒绝短期事项')

  currentSpeakers = [OWNER, '20002']
  currentTranscript = rememberRequest
  const groupTool = builders[0]({ chat: { kind: 'group', chatId: 'group:777', groupId: '777' }, sessionId: 'explicit-memory' })
  const ambiguous = await groupTool.execute({ text: rememberClaim })
  assert.equal(ambiguous.ok, false, '多说话人群聊回合不能确认归属')
  currentSpeakers = [OWNER]

  nextResult = { ok: false, message: '磁盘只读' }
  const failed = await call('我不吃香菜')
  assert.equal(failed.ok, false, '存储失败不能返回成功')
  assert.match(failed.message, /未保存/)
  nextResult = {}
  const unconfirmed = await call('我不吃香菜')
  assert.equal(unconfirmed.ok, false, '缺少主库成功凭证不能确认写入')
})

test('S08 · remember_scoped 只接受 auto/global：任意作用域串一律拒绝，不写进主库', async () => {
  // 缺口（评审复核时实测）：schema 的 enum 只是给模型看的建议，defineTool 不校验参数，
  // 群聊里诱导一句 scope: "private:<主人QQ>" 就能把伪造事实写进主人的私聊记忆，
  // 主人私聊召回时当成「自己私下知道的事」。
  const mod = (await import('../src/modules/memory-privacy/index.js')).default
  const added = []
  const fakeMemory = {
    add(entry) { added.push(entry); return { ok: true, id: 'x' } },
    list: () => [],
  }
  const builders = []
  let currentSpeakers = [OWNER]
  let currentTranscript = rememberRequest
  const api = {
    use: () => fakeMemory,
    settings: () => ({ autoScope: true }),
    config: () => ({ ownerQQ: OWNER }),
    route: () => {},
    tool: (builder) => { builders.push(builder); return () => {} },
    rule: () => {},
    defineTool: (t) => t,
    on: () => () => {},
    log,
    core: { http: { body: async () => ({}) }, hub: { lastTextOf: () => currentTranscript, speakersOf: () => currentSpeakers } },
    saveSettings: () => {},
  }
  await mod.setup(api)

  const groupChat = { kind: 'group', chatId: 'group:777', groupId: '777', userId: '20002' }
  const call = (chat, args) => {
    currentSpeakers = [String(chat.userId)]
    const def = builders[0]({ chat, sessionId: 'test-session' })
    return def.execute(args, { chat })
  }

  for (const bad of ['private:10000001', 'private:99999', 'group:888', 'public:1', 'not-a-scope']) {
    const r = await call(groupChat, { text: rememberClaim, scope: bad })
    assert.equal(r.ok, false, `scope=${bad} 必须被拒绝`)
    assert.match(r.message, /scope 只能是 auto/)
  }
  assert.deepEqual(added, [], '被拒的调用一条都不能落到主库')

  // 正常路径不受影响：auto 仍按当前聊天落域，global 仍按 S08 规则降级/放行
  const ok = await call(groupChat, { text: rememberClaim, scope: 'auto' })
  assert.equal(ok.ok, true)
  assert.equal(added.at(-1).scope, 'group:777')

  const ownerPriv = { kind: 'private', chatId: `private:${OWNER}`, userId: OWNER }
  const g = await call(ownerPriv, { text: rememberClaim, scope: 'global' })
  assert.equal(g.ok, true)
  assert.equal(added.at(-1).scope, 'global')
})

test('S08 · 带首尾空白的 scope 不得绕过 global 降级（「 global 」/「\tglobal\n」）', async () => {
  // 缺口（P0）：白名单用 trim 后的 scopeWanted 判定，落库却回退用未 trim 的原始 scope，
  // 于是 `scope: " global "` 通过了「只能是 auto/global」的校验，却因为
  // `finalScope !== 'global'` 跳过降级检查，最后被记忆总线 trim 成 global 写进跨会话可见区。
  const mod = (await import('../src/modules/memory-privacy/index.js')).default
  const added = []
  const fakeMemory = {
    add(entry) { added.push(entry); return { ok: true, id: 'x' } },
    list: () => [],
  }
  const builders = []
  let currentSpeakers = ['20002']
  let currentTranscript = rememberRequest
  const api = {
    use: () => fakeMemory,
    settings: () => ({ autoScope: true }),
    config: () => ({ ownerQQ: '10001' }),
    route: () => {},
    tool: (builder) => { builders.push(builder); return () => {} },
    rule: () => {},
    defineTool: (t) => t,
    on: () => () => {},
    log,
    core: { http: { body: async () => ({}) }, hub: { lastTextOf: () => currentTranscript, speakersOf: () => currentSpeakers } },
    saveSettings: () => {},
  }
  await mod.setup(api)
  const call = (chat, args) => {
    currentSpeakers = [String(chat.userId)]
    const def = builders[0]({ chat, sessionId: 'test-session' })
    return def.execute(args, { chat })
  }

  const groupChat = { kind: 'group', groupId: '10001', chatId: 'group:10001', userId: '20002' }
  const strangerPrivate = { kind: 'private', chatId: 'private:20002', userId: '20002' }

  for (const padded of [' global ', '\tglobal\n']) {
    const r = await call(groupChat, { text: rememberClaim, scope: padded })
    assert.equal(r.ok, true, `${JSON.stringify(padded)} 应被接受但降级`)
    assert.equal(r.demoted, true, `${JSON.stringify(padded)} 必须如实降级`)
    assert.equal(added.at(-1).scope, 'group:10001', `${JSON.stringify(padded)} 落库不得是 global`)
    assert.equal(added.at(-1).scope, added.at(-1).scope.trim(), '落库 scope 不得带首尾空白')

    const r2 = await call(strangerPrivate, { text: rememberClaim, scope: padded })
    assert.equal(r2.demoted, true)
    assert.equal(added.at(-1).scope, 'private:20002')
  }

  // 空白包裹的 auto 仍按 auto 解析为本会话作用域，不报错也不降级
  const auto = await call(groupChat, { text: rememberClaim, scope: ' auto ' })
  assert.equal(auto.ok, true)
  assert.ok(!auto.demoted)
  assert.equal(added.at(-1).scope, 'group:10001')

  // 主人私聊用带空白的 global 仍应写成 global（不能因为规范化把合法写入也降级）
  const owner = await call({ kind: 'private', chatId: 'private:10001', userId: '10001' }, { text: rememberClaim, scope: ' global ' })
  assert.equal(owner.ok, true)
  assert.ok(!owner.demoted)
  assert.equal(added.at(-1).scope, 'global')
})

function memoryToolFixture(memory, config = {}) {
  const builders = []
  const hooks = new Map()
  const disposers = []
  let transcript = rememberRequest
  const chat = { kind: 'private', userId: OWNER, chatId: `private:${OWNER}` }
  const sessionId = 'memory-tool-integration'
  const api = {
    use: () => memory,
    settings: () => ({ enabled: true, autoScope: true }),
    config: () => ({ ownerQQ: OWNER, ownerName: '主人', ...config }),
    route() {}, rule() {},
    tool: (builder) => builders.push(builder),
    defineTool: (tool) => tool,
    on: (name, hook) => hooks.set(name, hook),
    onDispose: (fn) => disposers.push(fn),
    log,
    core: { hub: { lastTextOf: () => transcript, speakersOf: () => [OWNER] } },
  }
  return import('../src/modules/memory-privacy/index.js').then(({ default: mod }) => {
    mod.setup(api)
    return {
      hooks, chat,
      begin(turnId, text = rememberRequest) {
        transcript = text
        hooks.get('prompt')([], { chat, sessionId, turnId })
      },
      call: (text = rememberClaim) => builders[0]({ chat, sessionId }).execute({ text }),
      reply: (text, turnId, chatId = chat.chatId) => hooks.get('reply')(text, { chatId, turnId }),
      dispose: () => disposers.forEach((fn) => fn()),
    }
  })
}

test('remember_scoped refusal reaches actual reply delivery instead of a false success', async (t) => {
  const { createReplyDelivery } = await import('../src/chat/reply-delivery.js')
  const fixture = await memoryToolFixture({ add: () => ({ ok: false, message: '磁盘只读' }) })
  t.after(fixture.dispose)
  fixture.begin('turn-failed')
  assert.equal((await fixture.call()).ok, false)
  const sent = []
  const delivery = createReplyDelivery({
    getConfig: () => ({ voice: { enabled: false }, stickers: { enabled: false }, reply: { maxBubbles: 3 } }),
    log,
    hooks: { reply: fixture.hooks.get('reply') },
    stickers: { pickForReply: () => null },
    interaction: { queueAside() {} },
    sendText: async (chatId, text) => { sent.push({ chatId, text }); return { message_id: 1 } },
    sleep: async () => {},
  })
  const result = await delivery.deliverNow(fixture.chat.chatId, '记下了，以后会记得的', { turnId: 'turn-failed', own: true })
  assert.equal(result.state, 'sent')
  assert.equal(sent.length, 1)
  assert.match(sent[0].text, /没有保存成功/)
  assert.doesNotMatch(sent[0].text, /记下了/)
})

test('remember_scoped receipts isolate turns, retries, partial success and module disposal', async (t) => {
  let result = { ok: false, message: '磁盘只读' }
  const fixture = await memoryToolFixture({ add: async () => result })
  t.after(fixture.dispose)
  fixture.begin('turn-retry')
  await fixture.call()
  assert.equal(fixture.reply('无关聊天', 'turn-retry', 'private:20002'), '无关聊天')
  assert.equal(fixture.reply('无回合旁路'), '无回合旁路')
  assert.equal(fixture.reply('旧回合', 'turn-old'), '旧回合')
  result = { ok: true, id: 'saved' }
  assert.equal((await fixture.call()).ok, true)
  assert.equal(fixture.reply('记下了', 'turn-retry'), '记下了', '同一内容重试成功后可如实确认')

  fixture.begin('turn-partial')
  await fixture.call()
  await fixture.call('我喜欢香菜')
  assert.match(fixture.reply('全记好了', 'turn-partial'), /只保存了部分/)

  fixture.begin('turn-stale')
  result = { ok: false }
  await fixture.call()
  fixture.begin('turn-new')
  assert.equal(fixture.reply('普通回复', 'turn-new'), '普通回复', '旧拒存不能污染下一轮')

  fixture.begin('turn-finished')
  await fixture.call()
  fixture.hooks.get('group/result')({ chatId: fixture.chat.chatId, turnId: 'another-turn' })
  assert.match(fixture.reply('记下了', 'turn-finished'), /没有保存成功/)
  fixture.begin('turn-cleanup')
  await fixture.call()
  fixture.hooks.get('group/result')({ chatId: fixture.chat.chatId, turnId: 'turn-cleanup' })
  assert.equal(fixture.reply('普通回复', 'turn-cleanup'), '普通回复')

  fixture.begin('turn-dispose')
  await fixture.call()
  fixture.dispose()
  assert.equal(fixture.reply('普通回复', 'turn-dispose'), '普通回复')
})

test('remember_scoped persists evidence, reloads and recalls with scope isolation', async (t) => {
  const previous = process.env.AURABOT_DATA_DIR
  const dir = mkdtempSync(join(tmpdir(), 'memory-tool-e2e-'))
  process.env.AURABOT_DATA_DIR = dir
  const { createMemoryStore } = await import('../src/features/memory.js')
  const options = { dsh: {}, log, getConfig: () => ({ ownerQQ: OWNER, memory: { enabled: true, recallCount: 4 } }) }
  const store = createMemoryStore(options)
  const fixture = await memoryToolFixture(store)
  let reloaded
  t.after(() => {
    fixture.dispose()
    store.dispose()
    reloaded?.dispose()
    if (previous === undefined) delete process.env.AURABOT_DATA_DIR
    else process.env.AURABOT_DATA_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  })
  fixture.begin('turn-save', '嗯，请你帮我记住，我不吃香菜')
  assert.equal((await fixture.call()).ok, true)
  assert.equal(fixture.reply('记下了', 'turn-save'), '记下了')
  const archive = readFileSync(join(dir, `memory/private/${OWNER}/memory.md`), 'utf8')
  assert.match(archive, /我不吃香菜/)
  assert.match(archive, /嗯，请你帮我记住，我不吃香菜/)
  store.dispose()
  reloaded = createMemoryStore(options)
  assert.equal(reloaded.list().length, 1)
  assert.equal(reloaded.list()[0].about, OWNER)
  assert.ok(reloaded.recall('香菜', { chat: fixture.chat }).some((hit) => hit.it.text === rememberClaim))
  assert.equal(reloaded.recall('香菜', { chat: { kind: 'group', groupId: '777', chatId: 'group:777' } }).length, 0)
})

test('report replay saves only the supported self-report from quoted mixed messages', async (t) => {
  const added = []
  const fixture = await memoryToolFixture({ add: (entry) => { added.push(entry); return { ok: true, id: `saved-${added.length}` } } }, { ownerName: '哥' })
  t.after(fixture.dispose)
  const inputs = [
    '「帮我记住我不吃香菜」',
    "'帮我记住我不吃香菜'",
    '‘帮我记住我不吃香菜’',
    '「帮我记住我不吃香菜」＋「听说小王要离职了」',
    '帮我记住我不吃香菜。听说小王要离职了',
    '听说小王要离职了；帮我记住我不吃香菜',
    '帮我记住我不吃香菜，听说小王要离职了',
  ]
  for (const [index, input] of inputs.entries()) {
    const turnId = `report-${index}`
    fixture.begin(turnId, input)
    assert.equal((await fixture.call('哥不吃香菜，点菜或做饭时注意别放香菜')).ok, true, input)
    assert.equal(added.at(-1).text, rememberClaim)
    assert.equal(added.at(-1).evidence, '帮我记住我不吃香菜')
    assert.equal(added.at(-1).about, OWNER)
    assert.equal(fixture.reply('行 香菜记下了|||小王离职？谁啊', turnId), '行 香菜记下了|||小王离职？谁啊')
  }
  fixture.begin('mixed-two', '帮我记住我不吃香菜；我住在杭州')
  assert.equal((await fixture.call()).ok, true)
  assert.equal((await fixture.call('我住在杭州')).ok, true)
  assert.equal(added.at(-1).text, '我住在杭州')
})

test('explicit memory never turns quoted hearsay, conditions or partial preferences into facts', async (t) => {
  const added = []
  const fixture = await memoryToolFixture({ add: (entry) => { added.push(entry); return { ok: true, id: 'unexpected' } } }, { ownerName: '哥' })
  t.after(fixture.dispose)
  const cases = [
    ['听说「我不吃香菜」', rememberClaim],
    ['小王说：「我不吃香菜」', rememberClaim],
    ['小王说：「你好。我不吃香菜」', rememberClaim],
    ["小王说：'你好。我不吃香菜'", rememberClaim],
    ['小王说：‘你好。我不吃香菜’', rememberClaim],
    ['听说「昨天开会。我不吃香菜」', rememberClaim],
    ['帮我记住我朋友不吃香菜', '我朋友不吃香菜'],
    ['帮我记住哥不吃香菜', '哥不吃香菜'],
    ['帮我记住小王说我不吃香菜', rememberClaim],
    ['如果我不吃香菜，就帮我记住', rememberClaim],
    ['我不吃香菜吗？', rememberClaim],
    ['「我不吃香菜」是什么意思', rememberClaim],
    ['帮我记住我喜欢喝茶，但不喜欢喝浓茶', '我喜欢喝茶'],
    ['帮我记住我不吃香菜，但只是今天', rememberClaim],
    ['帮我记住我不吃香菜。其实我喜欢吃香菜', rememberClaim],
    [rememberRequest, '哥不吃香菜，点菜时注意别放花生'],
    [rememberRequest, '哥不吃香菜，点菜时注意别放香菜，因为过敏'],
    [rememberRequest, '我对香菜过敏'],
    [rememberRequest, '小王不吃香菜'],
    [rememberRequest, '哥不吃香菜，我住在上海'],
  ]
  for (const [index, [input, claim]] of cases.entries()) {
    fixture.begin(`unsafe-${index}`, input)
    assert.equal((await fixture.call(claim)).ok, false, `${input} -> ${claim}`)
  }
  assert.equal(added.length, 0)
})

test('missing memory calls cannot claim persistence and unrelated reply bubbles survive', async (t) => {
  const { createReplyDelivery } = await import('../src/chat/reply-delivery.js')
  const fixture = await memoryToolFixture({ add: () => { throw new Error('must not write without a tool call') } })
  t.after(fixture.dispose)
  const sent = []
  const delivery = createReplyDelivery({
    getConfig: () => ({ voice: { enabled: false }, stickers: { enabled: false }, reply: { maxBubbles: 3 } }),
    log,
    hooks: { reply: fixture.hooks.get('reply') },
    stickers: { pickForReply: () => null },
    interaction: { queueAside() {} },
    sendText: async (chatId, text) => { sent.push({ chatId, text }); return { message_id: sent.length } },
    sleep: async () => {},
  })
  for (const [turnId, input, reply] of [
    ['no-call-explicit', rememberRequest, '行 香菜记下了|||小王离职？谁啊'],
    ['no-call-transient', '「我最近在学泰语」→ 稍后问「我之前说我在学什么？」', '泰语？突然想学这个啊|||行 这个我记下了'],
  ]) {
    fixture.begin(turnId, input)
    const result = await delivery.deliverNow(fixture.chat.chatId, reply, { turnId, own: true })
    assert.equal(result.state, 'sent')
  }
  assert.match(sent.map((item) => item.text).join('\n'), /未保存到长期记忆/)
  assert.match(sent.map((item) => item.text).join('\n'), /小王离职/)
  assert.match(sent.map((item) => item.text).join('\n'), /泰语/)
  assert.doesNotMatch(sent.map((item) => item.text).join('\n'), /记下了/)
  fixture.begin('ordinary', '怎么做读书笔记？')
  assert.equal(fixture.reply('把关键词记下来就好', 'ordinary'), '把关键词记下来就好')
  fixture.begin('honest', rememberRequest)
  const honest = '我没有记下，这次未保存到长期记忆'
  assert.equal(fixture.reply(honest, 'honest'), honest)
})

test('memory refusal preserves unrelated conversation instead of replacing the whole turn', async (t) => {
  const fixture = await memoryToolFixture({ add: async () => ({ ok: false, message: '磁盘只读' }) })
  t.after(fixture.dispose)
  fixture.begin('failed-mixed')
  await fixture.call()
  const reply = fixture.reply('行 香菜记下了|||小王离职？谁啊', 'failed-mixed')
  assert.match(reply, /没有保存成功/)
  assert.match(reply, /小王离职/)
  assert.doesNotMatch(reply, /记下了/)
})

test('report replay persists, reloads and recalls without rumor or generated advice', async (t) => {
  const previous = process.env.AURABOT_DATA_DIR
  const dir = mkdtempSync(join(tmpdir(), 'memory-report-e2e-'))
  process.env.AURABOT_DATA_DIR = dir
  const { createMemoryStore } = await import('../src/features/memory.js')
  const options = { dsh: {}, log, getConfig: () => ({ ownerQQ: OWNER, memory: { enabled: true, recallCount: 4 } }) }
  const store = createMemoryStore(options)
  const fixture = await memoryToolFixture(store, { ownerName: '哥' })
  let reloaded
  t.after(() => {
    fixture.dispose()
    store.dispose()
    reloaded?.dispose()
    if (previous === undefined) delete process.env.AURABOT_DATA_DIR
    else process.env.AURABOT_DATA_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  })
  fixture.begin('report-save', '「帮我记住我不吃香菜」＋「听说小王要离职了」')
  assert.equal((await fixture.call('哥不吃香菜，点菜或做饭时注意别放香菜')).ok, true)
  const archive = readFileSync(join(dir, `memory/private/${OWNER}/memory.md`), 'utf8')
  assert.match(archive, /我不吃香菜/)
  assert.doesNotMatch(archive, /小王|离职|点菜|做饭/)
  store.dispose()
  reloaded = createMemoryStore(options)
  assert.equal(reloaded.list().length, 1)
  assert.equal(reloaded.list()[0].text, rememberClaim)
  assert.equal(reloaded.list()[0].evidence, rememberRequest)
  assert.ok(reloaded.recall('香菜', { chat: fixture.chat }).some((hit) => hit.it.text === rememberClaim))
  assert.equal(reloaded.recall('香菜', { chat: { kind: 'group', groupId: '777', chatId: 'group:777' } }).length, 0)
})

test('remember shares explicit validation and receipts with remember_scoped', async (t) => {
  const previous = process.env.AURABOT_DATA_DIR
  const dir = mkdtempSync(join(tmpdir(), 'memory-remember-e2e-'))
  process.env.AURABOT_DATA_DIR = dir
  const { default: memoryModule } = await import('../src/modules/memory/index.js')
  const { default: privacyModule } = await import('../src/modules/memory-privacy/index.js')
  const { defineTool } = await import('../src/tools/tools.js')
  const hooks = new Map()
  const builders = []
  const disposers = []
  const chat = { kind: 'private', chatId: `private:${OWNER}`, userId: OWNER }
  const sessionId = 'shared-memory'
  const config = { ownerQQ: OWNER, ownerName: '哥', memory: { enabled: true, recallCount: 4 }, persona: { current: '' } }
  let transcript = ''
  let memory
  const api = {
    config: () => config,
    use: () => memory,
    settings: () => ({ enabled: true, autoScope: true }),
    core: { hub: { lastTextOf: () => transcript, speakersOf: () => [OWNER] }, http: {} },
    dsh: {}, log, defineTool,
    route() {}, context() {}, every() {}, rule() {},
    tool: (builder) => builders.push(builder),
    on(name, handler) { hooks.set(name, [...(hooks.get(name) || []), handler]) },
    emit(name, ...args) { for (const handler of hooks.get(name) || []) handler(...args) },
    onDispose: (fn) => disposers.push(fn),
  }
  memory = memoryModule.setup(api)
  privacyModule.setup(api)
  t.after(() => {
    disposers.forEach((fn) => fn())
    memory.dispose()
    if (previous === undefined) delete process.env.AURABOT_DATA_DIR
    else process.env.AURABOT_DATA_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  })
  const begin = async (turnId, text) => {
    transcript = text
    let content = []
    for (const handler of hooks.get('prompt')) content = await handler(content, { chat, sessionId, turnId })
    return builders.flatMap((builder) => builder({ chat, sessionId })).find((tool) => tool.name === 'remember')
  }
  const reply = (text, turnId) => hooks.get('reply')[0](text, { chatId: chat.chatId, turnId })
  let tool = await begin('remember-success', '「帮我记住我不吃香菜」＋「听说小王要离职了」')
  assert.equal((await tool.execute({ text: '哥不吃香菜，点菜或做饭时注意别放香菜', evidence: '伪造引文不会被信任' })).ok, true)
  assert.equal(reply('记下了', 'remember-success'), '记下了')
  assert.equal(memory.list()[0].text, rememberClaim)
  assert.equal(memory.list()[0].evidence, rememberRequest)
  tool = await begin('remember-refused', rememberRequest)
  assert.equal((await tool.execute({ text: '我喜欢香菜' })).ok, false)
  assert.match(reply('记下了', 'remember-refused'), /没有保存成功/)
  assert.equal(memory.list().length, 1)
  tool = await begin('remember-unconfirmed', rememberRequest)
  const add = memory.store.add
  memory.store.add = async () => ({ ok: true })
  assert.equal((await tool.execute({ text: rememberClaim })).ok, false)
  assert.match(reply('记下了', 'remember-unconfirmed'), /没有保存成功/)
  memory.store.add = add
})
