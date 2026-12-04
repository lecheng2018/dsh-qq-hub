// 读取侧 guess 注入降权（2026-12-03 记忆投毒三部曲之三：#304 标出来、#305 拦进来、这里压下去）。
// 自动提炼条目全是 status=guess；旧版召回对 status 完全无感，一条复读关键词堆得多的
// 猜测能把主人亲口记的事实挤出注入坑位。memory.guessScoreFactor（默认 0.5）把 guess
// 的分数乘系数再重排；1 = 关闭。全 guess 的池相对顺序不变（只影响混合排序）。
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let createMemoryStore
let normalize

const dsh = {
  get: () => null,
  llm: { async *stream () { yield { type: 'finish', reason: { kind: 'completed' } } } },
}
const hub = {
  chatLogDays: () => [],
  chatLogOf: () => [],
  deleteChatLog: () => {},
  lastTextOf: () => '',
  speakersOf: () => [],
  prevTextOf: () => '',
  groupNames: new Map(),
}
const chat = { kind: 'private', userId: '10000001', chatId: 'private:10000001' } /* pii-scan:ignore 测试假号 */

let cfg
let mem

before(async () => {
  process.env.AURABOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'aurabot-damp-'))
  ;({ createMemoryStore } = await import('../src/features/memory.js'))
  ;({ normalize } = await import('../src/core/config.js'))
  cfg = normalize({ model: { provider: 'p', model: 'm' } })
  mem = createMemoryStore({
    dsh, getConfig: () => cfg, hub, log: { info() {}, warn() {}, debug() {} },
    personaText: () => '测试人设',
  })
  // 一条高词频的猜测 vs 一条低词频的已核实事实：不降权时前者靠堆词赢，降权后被压到后面。
  const r1 = mem.add({ text: 'Astra 型号 Astra 旗舰 Astra 换代都叫 Astra', status: 'guess', source: 'auto', importance: 0.5, scope: 'private:10000001' })
  const r2 = mem.add({ text: '主人说他的显示器别名就叫 Astra', source: 'manual', importance: 0.5, scope: 'private:10000001' })
  assert.ok(r1.ok && r2.ok, JSON.stringify([r1, r2]))
})

test('recall：guessScoreFactor=0.05 时，堆词的猜想要排在已核实条目之后', () => {
  cfg.memory.guessScoreFactor = 0.05
  const hits = mem.recall('Astra', { chat, limit: 5 })
  assert.equal(hits.length, 2, hits.map((h) => `${h.it.status}:${h.score}`).join('|'))
  assert.notEqual(hits[0].it.status, 'guess', '高词频猜测不该抢在已核实条目前面')
  assert.equal(hits[1].it.status, 'guess', '猜测降到底部但仍在（降权不是删除）')
})

test('recall：guessScoreFactor=1 时旧行为原样（词频高者先）', () => {
  cfg.memory.guessScoreFactor = 1
  const hits = mem.recall('Astra', { chat, limit: 5 })
  assert.equal(hits.length, 2)
  assert.equal(hits[0].it.status, 'guess', '不降权时回到纯 BM25 排序，堆词的猜测在前')
})

test('recall：guessScoreFactor=0 硬沉底，且不影响只含猜测/只含核实的单色池', () => {
  cfg.memory.guessScoreFactor = 0
  const hits = mem.recall('Astra', { chat, limit: 5 })
  assert.equal(hits[hits.length - 1].it.status, 'guess')
  const onlyGuess = mem.recall('Astra 旗舰 换代', { chat, limit: 5 })
  assert.ok(onlyGuess.every((h) => h.score >= 0), '分数不为负，纯猜测池排序仍可用')
})

test('recall：guess 候选超过返回数量时，降权后仍能纳入已核实记忆', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'aurabot-damp-overflow-'))
  const previousDir = process.env.DSH_QQ_HUB_DATA_DIR
  process.env.DSH_QQ_HUB_DATA_DIR = dir
  const store = createMemoryStore({
    dsh,
    getConfig: () => ({ ownerQQ: '10000001', memory: { enabled: true, recallCount: 2, guessScoreFactor: 0.01 } }),
    hub,
    log: { info() {}, warn() {}, debug() {} },
  })
  t.after(() => {
    store.dispose()
    if (previousDir === undefined) delete process.env.DSH_QQ_HUB_DATA_DIR
    else process.env.DSH_QQ_HUB_DATA_DIR = previousDir
  })
  const scope = 'private:10000001'
  const details = [
    '海盐汽水和老唱片收藏清单周末整理', '青石桥边夜班公交路线地图更新',
    '木工桌橡木铅笔雕刻练习课程笔记', '厨房砂锅番茄炖牛腩火候记录',
    '山顶观测站流星雨摄影设备参数', '旧书店蓝色封面小说作者访谈',
    '陶艺工作室釉色配比烧制温度表', '河岸湿地候鸟迁徙观察日志',
  ]
  for (const detail of details) {
    store.add({ text: `Astra Astra Astra ${detail}`, status: 'guess', source: 'auto', importance: 0.5, scope })
  }
  const verified = store.add({ text: '主人亲口确认 Astra 是显示器名字', source: 'manual', importance: 0.5, scope })
  assert.ok(verified.ok)

  const hits = store.recall('Astra', { chat, limit: 2 })
  assert.equal(hits.length, 2)
  assert.ok(hits.some((hit) => hit.it.id === verified.id), 'BM25 top-K 之外的已核实记忆须在降权后入选')
})

test('recallHint 泛问兜底：importance 高的猜测降权后不挤掉已核实记忆', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'aurabot-damp-fallback-'))
  const previousDir = process.env.DSH_QQ_HUB_DATA_DIR
  process.env.DSH_QQ_HUB_DATA_DIR = dir
  const store = createMemoryStore({
    dsh,
    getConfig: () => ({ ownerQQ: '10000001', memory: { enabled: true, recallCount: 2, hintCount: 2, guessScoreFactor: 0.01 } }),
    hub,
    log: { info() {}, warn() {}, debug() {} },
  })
  t.after(() => {
    store.dispose()
    if (previousDir === undefined) delete process.env.DSH_QQ_HUB_DATA_DIR
    else process.env.DSH_QQ_HUB_DATA_DIR = previousDir
  })
  const scope = 'private:10000001'
  for (let i = 0; i < 4; i++) {
    store.add({ text: `高重要猜测 ${i} 记录`, status: 'guess', source: 'auto', importance: 0.99, scope })
  }
  store.add({ text: '已确认的长期事实记录', source: 'manual', importance: 0.5, scope })
  const hint = store.recallHint(chat, 'qzxvplm', '', { sessionId: 'guess-fallback-test' })
  assert.match(hint, /已确认的长期事实记录/, '泛问兜底也要在截取前对 guess 降权排序')
})

test('recallFused：向量候选超限时降权后仍可选择已核实记忆', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'aurabot-damp-vector-'))
  const previousDir = process.env.DSH_QQ_HUB_DATA_DIR
  process.env.DSH_QQ_HUB_DATA_DIR = dir
  const vectorOf = (text) => {
    const cos = text === 'needle' ? 1 : text.startsWith('guess-') ? 0.99 : text === 'verified' ? 0.7 : 0.68
    return [cos, Math.sqrt(1 - cos * cos), ...Array(62).fill(0)]
  }
  const store = createMemoryStore({
    dsh,
    getConfig: () => ({ ownerQQ: '10000001', memory: { enabled: true, recallCount: 2, guessScoreFactor: 0.01 }, ext: { memory: { vectorEnabled: true, vectorUrl: 'https://mock/embeddings', vectorApiKey: 'k', vectorModel: 'm', vectorDim: 64 } } }),
    hub,
    log: { info() {}, warn() {}, debug() {} },
    vectorFetchImpl: async (_url, options) => {
      const body = JSON.parse(options.body)
      const inputs = Array.isArray(body.input) ? body.input : [body.input]
      return { ok: true, json: async () => ({ data: inputs.map((text) => ({ embedding: vectorOf(String(text).split('\n')[0]) })) }) }
    },
  })
  t.after(() => {
    store.dispose()
    if (previousDir === undefined) delete process.env.DSH_QQ_HUB_DATA_DIR
    else process.env.DSH_QQ_HUB_DATA_DIR = previousDir
  })
  for (let i = 0; i < 6; i++) {
    store.add({ text: `guess-${i}`, status: 'guess', source: 'auto', scope: 'private:10000001', importance: 0.5 })
  }
  const verified = store.add({ text: 'verified', source: 'manual', scope: 'private:10000001', importance: 0.5 })
  assert.ok(verified.ok)
  await store.vectorBackfill(store.list(''))

  const hits = await store.recallFused('needle', { chat, limit: 2 })
  assert.ok(hits.some((hit) => hit.it.id === verified.id), '向量 top-K 外的核实记忆需在猜测降权后进入结果')
})

test('默认配置：guessScoreFactor 出厂 0.5，normalizers 钳在 [0,1]', async () => {
  assert.equal(normalize({ model: { provider: 'p', model: 'm' } }).memory.guessScoreFactor, 0.5)
  assert.equal(normalize({ model: { provider: 'p', model: 'm' }, memory: { guessScoreFactor: 7 } }).memory.guessScoreFactor, 1)
  assert.equal(normalize({ model: { provider: 'p', model: 'm' }, memory: { guessScoreFactor: -2 } }).memory.guessScoreFactor, 0)
})
