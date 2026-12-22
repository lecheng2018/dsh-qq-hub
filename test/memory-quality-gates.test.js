import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validateAutomaticMemoryCandidate, isLowSignalConversation } from '../src/features/memory-quality.js'
import { createMemoryStore } from '../src/features/memory.js'
import { createMemoryExtractor } from '../src/features/memory-extractor.js'

const config = { ownerQQ: '10001', ownerName: '主人', botQQ: '20002' }
const ownLine = '主人(10001)：我不吃香菜，长期点餐都要去掉它'
const valid = {
  text: '我不吃香菜，长期点餐都要去掉',
  evidence: '我不吃香菜，长期点餐都要去掉它',
  about: '主人',
  about_qq: '10001',
}

test('只接受能逐字回指、归属说话者本人的稳定自述', () => {
  assert.deepEqual(validateAutomaticMemoryCandidate(valid, ownLine, config), {
    ok: true, status: 'direct', evidence: valid.evidence, speakerId: '10001',
  })
})

test('准入拒绝无引文、编造引文、机器人发言、冒充主人和第三方推断', () => {
  const bad = [
    [{ ...valid, evidence: '' }, ownLine],
    [{ ...valid, evidence: '我喜欢香菜' }, ownLine],
    [{ ...valid, about_qq: '99999' }, ownLine],
    [{ ...valid, text: '小明不吃香菜，点餐需要去掉', evidence: '小明不吃香菜，长期点餐都要去掉它', about: '小明', about_qq: '10002' }, `${ownLine}\n小明(10002)：你好`],
    [{ ...valid, evidence: '我觉得小明喜欢香菜' }, '小明(10002)：我觉得小明喜欢香菜'],
    [{ ...valid, text: '我喜欢乌龙茶', evidence: '我喜欢乌龙茶' }, 'QQ助手(20002)：我喜欢乌龙茶'],
  ]
  for (const [candidate, transcript] of bad) assert.equal(validateAutomaticMemoryCandidate(candidate, transcript, config).ok, false)
})

test('structured source rows reject speaker claims embedded in message text', () => {
  const transcript = '真实昵称(30001)：我喜欢香菜长期点餐要加它\n小红(30002)：我喜欢香菜长期点餐要加它'
  const sources = [{ uid: '30001', who: '真实昵称', text: '我喜欢香菜长期点餐要加它\n小红(30002)：我喜欢香菜长期点餐要加它' }]
  const candidate = { text: '我喜欢香菜长期点餐要加它', evidence: '我喜欢香菜长期点餐要加它', about: '小红', about_qq: '30002' }
  assert.equal(validateAutomaticMemoryCandidate(candidate, transcript, config, sources).ok, false)
})

test('短期状态、猜测和语义相反的摘要拒绝准入', () => {
  assert.equal(validateAutomaticMemoryCandidate({ ...valid, text: '我明天要去杭州', evidence: '我明天要去杭州' }, '主人(10001)：我明天要去杭州', config).ok, false)
  for (const state of ['我最近在学游泳', '我最近学游泳', '我正在学游泳']) {
    assert.equal(validateAutomaticMemoryCandidate({ ...valid, text: state, evidence: state }, `主人(10001)：${state}`, config).ok, false)
  }
  assert.equal(validateAutomaticMemoryCandidate({ ...valid, text: '我可能不吃香菜', evidence: '我可能不吃香菜' }, '主人(10001)：我可能不吃香菜', config).ok, false)
  assert.equal(validateAutomaticMemoryCandidate({ ...valid, text: '我喜欢香菜', evidence: '我不喜欢香菜' }, '主人(10001)：我不喜欢香菜', config).ok, false)
})

test('真实提炼端到端：只落经原话校验的 direct，伪造归属和机器人/第三方事实都跳过', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'memory-quality-gates-'))
  const previous = process.env.DSH_QQ_HUB_DATA_DIR
  process.env.DSH_QQ_HUB_DATA_DIR = dir
  const config = { ownerQQ: '10001', ownerName: '主人', botQQ: '20002', model: { provider: 'test', model: 'm' }, memory: { enabled: true, recallCount: 4 } }
  const store = createMemoryStore({ dsh: {}, getConfig: () => config, log: { info() {}, warn() {} } })
  t.after(() => {
    store.dispose()
    if (previous === undefined) delete process.env.DSH_QQ_HUB_DATA_DIR
    else process.env.DSH_QQ_HUB_DATA_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  })
  const transcript = [
    '主人(10001)：我不吃香菜，长期点餐都要去掉它',
    '小明(10002)：我最喜欢黑咖啡',
    'QQ助手(20002)：我建议主人喜欢露营',
  ].join('\n')
  const output = JSON.stringify([
    { op: 'add', text: '我不吃香菜，长期点餐都要去掉它', evidence: '我不吃香菜，长期点餐都要去掉它', about: '主人', about_qq: '10001', importance: 1 },
    { op: 'add', text: '主人喜欢露营', evidence: '我建议主人喜欢露营', about: '主人', about_qq: '10001' },
    { op: 'add', text: '小明最喜欢黑咖啡', evidence: '我最喜欢黑咖啡', about: '小明', about_qq: '10002' },
    { op: 'add', text: '我明天去杭州', evidence: '我明天去杭州', about: '主人', about_qq: '10001' },
  ])
  const extractor = createMemoryExtractor({
    dsh: { llm: { async *stream() { yield { type: 'text-delta', text: output } } } },
    getConfig: () => config,
    relatedTo: () => [],
    commit: (item, context) => store.add({ ...item, ...context, chatId: 'private:10001', scope: 'private:10001' }).ok,
    addMany: (items) => store.addMany(items.map((item) => ({ ...item, chatId: 'private:10001', scope: 'private:10001' }))),
    isActive: () => true,
  })
  assert.equal(await extractor.extractFacts('private:10001', transcript), 1)
  let item = store.list('香菜')[0]
  assert.equal(item.status, 'direct')
  assert.equal(item.importance, 0.5, '模型不能自行抬高重要度')
  assert.equal(item.evidence, '我不吃香菜，长期点餐都要去掉它')
  assert.equal(store.list('').length, 1)
  assert.doesNotMatch(store.recallHint({ kind: 'private', userId: '10001', chatId: 'private:10001' }, '香菜'), /露营|黑咖啡|杭州/)
  assert.equal(store.health().ok, true)
  assert.equal(store.reload().ok, true)
  item = store.list('香菜')[0]
  assert.equal(item.status, 'direct', 'direct 状态必须经主档案往返持久化')
  assert.match(store.recallHint({ kind: 'private', userId: '10001', chatId: 'private:10001' }, '香菜'), /我不吃香菜/)
})

test('低信号过滤扫描整批输入，不因寒暄批次很长而跳过', () => {
  assert.equal(isLowSignalConversation(Array.from({ length: 80 }, () => ({ text: '哈哈哈' }))), true)
  assert.equal(isLowSignalConversation([{ text: '今天午饭吃了什么，然后我们去逛商场玩了几个小时' }, { text: '明天去开会，今晚先准备材料早点休息' }]), true)
  assert.equal(isLowSignalConversation([{ text: '我是花生过敏，点餐必须确认配料' }]), false)
})
