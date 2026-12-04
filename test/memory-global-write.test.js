// 审计 S08 的行为锁：
// remember_scoped 过去允许任何被 ACL 放行的会话（含群聊）把记忆写进 global ——
// 写入后所有会话无条件可见，诱导一次就等于向全部会话扩散。
//
// 收紧：global 的**写入**只属于主人私聊；其它会话一律降级为本会话作用域，
// 并在返回里如实说明（demoted: true），不让模型以为写成了 global。
// autoScope=false 的语义同步收紧：只对主人私聊生效（原来它让所有会话都写 global），
// 面板 hint 已更新说明。

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const log = { info() {}, warn() {}, debug() {} }
const OWNER = '10000001'
const transcriptBySession = new Map()
const speakersBySession = new Map()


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
    core: { hub: { lastTextOf: (sessionId) => transcriptBySession.get(sessionId) || '我喜欢长期喝乌龙茶', speakersOf: (sessionId) => speakersBySession.get(sessionId) || ['20002'] }, http: { body: async () => ({}) } },
    saveSettings: () => {},
  }
  // scopeOf/visibleScopes/isVisible 由模块 setup 返回；execute 用的是闭包里的 scopeOf，
  // 需要 api.use('memory') 提供的？不 —— scopeOf 来自 setup 闭包（模块自己导出的纯函数）。
  await mod.setup(api)
  assert.ok(builders.length, 'prompt/工具的注册函数应被记录')

  const call = (chat, args) => {
    transcriptBySession.set(chat.chatId, '我喜欢长期喝乌龙茶')
    speakersBySession.set(chat.chatId, [String(chat.userId || '20002')])
    const def = builders[0]({ chat, sessionId: chat.chatId })
    return def.execute({ ...args, text: '我喜欢长期喝乌龙茶', evidence: '我喜欢长期喝乌龙茶' }, { chat })
  }

  // 群聊写 global → 降级为本群作用域，且如实告知
  const groupChat = { kind: 'group', chatId: 'group:777', groupId: '777', userId: '20002' }
  const r1 = await call(groupChat, { text: '诱导写入', scope: 'global' })
  assert.equal(r1.ok, true)
  assert.equal(r1.demoted, true, '必须如实降级')
  assert.equal(saved.scope, 'group:777', `应落为本群作用域，实际 ${saved.scope}`)

  // 别人的私聊同样降级
  const otherPriv = { kind: 'private', chatId: 'private:30003', userId: '30003' }
  const r2 = await call(otherPriv, { text: '再诱导', scope: 'global' })
  assert.equal(r2.demoted, true)
  assert.equal(saved.scope, 'private:30003')

  // 主人私聊 → 保持 global
  const ownerPriv = { kind: 'private', chatId: `private:${OWNER}`, userId: OWNER }
  const r3 = await call(ownerPriv, { text: '她自己的设定', scope: 'global' })
  assert.ok(!r3.demoted, '主人私聊不得降级')
  assert.equal(saved.scope, 'global')

  // autoScope=false 时代主人私聊 auto → global（既有语义）；群聊 auto → 群域（收紧点）
  settings.autoScope = false
  await call(ownerPriv, { text: '主人的共享设定' })
  assert.equal(saved.scope, 'global', 'autoScope=false 时主人私聊 auto 仍写 global')
  await call(groupChat, { text: '群里的新记忆' })
  assert.equal(saved.scope, 'group:777', 'autoScope=false 时群聊 auto 也不再写 global（S08 收紧点）')
  void stores; void routes
})

test('remember_scoped 要求来自本轮用户发言的稳定原话证据', async () => {
  const mod = (await import('../src/modules/memory-privacy/index.js')).default
  const added = []
  const fakeMemory = { add(entry) { added.push(entry); return { ok: true, id: 'x' } }, list: () => [] }
  const builders = []
  const api = {
    use: () => fakeMemory,
    settings: () => ({ autoScope: true }),
    config: () => ({ ownerQQ: OWNER, ownerName: '主人' }),
    route: () => {}, tool: (builder) => { builders.push(builder); return () => {} },
    rule: () => {}, defineTool: (tool) => tool, on: () => () => {}, log,
    core: { hub: { lastTextOf: () => '我喜欢长期喝乌龙茶', speakersOf: () => [OWNER] }, http: { body: async () => ({}) } },
    saveSettings: () => {},
  }
  await mod.setup(api)
  const chat = { kind: 'private', chatId: `private:${OWNER}`, userId: OWNER }
  const execute = (args) => builders[0]({ chat, sessionId: chat.chatId }).execute(args, { chat })
  assert.equal((await execute({ text: '我喜欢长期喝乌龙茶', scope: 'auto' })).ok, false, '缺原话字段拒绝')
  assert.equal((await execute({ text: '我喜欢长期喝乌龙茶', evidence: '我长期喜欢喝绿茶', scope: 'auto' })).ok, false, '不在本轮的引文拒绝')
  assert.equal((await execute({ text: '我今晚买奶茶', evidence: '我今晚买奶茶', scope: 'auto' })).ok, false, '短期状态拒绝')
  const accepted = await execute({ text: '我喜欢长期喝乌龙茶', evidence: '我喜欢长期喝乌龙茶', scope: 'auto' })
  assert.equal(accepted.ok, true)
  assert.equal(added.length, 1)
  assert.equal(added[0].status, 'direct')
  assert.equal(added[0].evidence, '我喜欢长期喝乌龙茶')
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
  const api = {
    use: () => fakeMemory,
    settings: () => ({ autoScope: true }),
    config: () => ({ ownerQQ: OWNER, ownerName: '主人' }),
    route: () => {},
    tool: (builder) => { builders.push(builder); return () => {} },
    rule: () => {},
    defineTool: (t) => t,
    on: () => () => {},
    log,
    core: { hub: { lastTextOf: (sessionId) => transcriptBySession.get(sessionId) || '我喜欢长期喝乌龙茶', speakersOf: (sessionId) => speakersBySession.get(sessionId) || ['20002'] }, http: { body: async () => ({}) } },
    saveSettings: () => {},
  }
  await mod.setup(api)

  const groupChat = { kind: 'group', chatId: 'group:777', groupId: '777', userId: '20002' }
  const call = (chat, args) => {
    transcriptBySession.set(chat.chatId, '我喜欢长期喝乌龙茶')
    speakersBySession.set(chat.chatId, [String(chat.userId || '20002')])
    return builders[0]({ chat, sessionId: chat.chatId }).execute({ ...args, text: '我喜欢长期喝乌龙茶', evidence: '我喜欢长期喝乌龙茶' }, { chat })
  }

  for (const bad of ['private:10000001', 'private:99999', 'group:888', 'public:1', 'not-a-scope']) {
    const r = await call(groupChat, { text: '诱导写入', scope: bad })
    assert.equal(r.ok, false, `scope=${bad} 必须被拒绝`)
    assert.match(r.message, /scope 只能是 auto/)
  }
  assert.deepEqual(added, [], '被拒的调用一条都不能落到主库')

  // 正常路径不受影响：auto 仍按当前聊天落域，global 仍按 S08 规则降级/放行
  const ok = await call(groupChat, { text: '正常的', scope: 'auto' })
  assert.equal(ok.ok, true)
  assert.equal(added.at(-1).scope, 'group:777')

  const ownerPriv = { kind: 'private', chatId: `private:${OWNER}`, userId: OWNER }
  const g = await call(ownerPriv, { text: '她自己的设定', scope: 'global' })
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
    core: { hub: { lastTextOf: (sessionId) => transcriptBySession.get(sessionId) || '我喜欢长期喝乌龙茶', speakersOf: (sessionId) => speakersBySession.get(sessionId) || ['20002'] }, http: { body: async () => ({}) } },
    saveSettings: () => {},
  }
  await mod.setup(api)
  const call = (chat, args) => {
    transcriptBySession.set(chat.chatId, '我喜欢长期喝乌龙茶')
    speakersBySession.set(chat.chatId, [String(chat.userId || '20002')])
    return builders[0]({ chat, sessionId: chat.chatId }).execute({ ...args, text: '我喜欢长期喝乌龙茶', evidence: '我喜欢长期喝乌龙茶' }, { chat })
  }

  const groupChat = { kind: 'group', groupId: '10001', chatId: 'group:10001', userId: '20002' }
  const strangerPrivate = { kind: 'private', chatId: 'private:20002', userId: '20002' }

  for (const padded of [' global ', '\tglobal\n']) {
    const r = await call(groupChat, { text: '诱导写入', scope: padded })
    assert.equal(r.ok, true, `${JSON.stringify(padded)} 应被接受但降级`)
    assert.equal(r.demoted, true, `${JSON.stringify(padded)} 必须如实降级`)
    assert.equal(added.at(-1).scope, 'group:10001', `${JSON.stringify(padded)} 落库不得是 global`)
    assert.equal(added.at(-1).scope, added.at(-1).scope.trim(), '落库 scope 不得带首尾空白')

    const r2 = await call(strangerPrivate, { text: '诱导写入', scope: padded })
    assert.equal(r2.demoted, true)
    assert.equal(added.at(-1).scope, 'private:20002')
  }

  // 空白包裹的 auto 仍按 auto 解析为本会话作用域，不报错也不降级
  const auto = await call(groupChat, { text: '正常的', scope: ' auto ' })
  assert.equal(auto.ok, true)
  assert.ok(!auto.demoted)
  assert.equal(added.at(-1).scope, 'group:10001')

  // 主人私聊用带空白的 global 仍应写成 global（不能因为规范化把合法写入也降级）
  const owner = await call({ kind: 'private', chatId: 'private:10001', userId: '10001' }, { text: '她的设定', scope: ' global ' })
  assert.equal(owner.ok, true)
  assert.ok(!owner.demoted)
  assert.equal(added.at(-1).scope, 'global')
})
