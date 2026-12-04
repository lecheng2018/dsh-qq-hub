// 回归（2026-11-05 复盘 #2/#3/#4/#5）：提取门槛、全量分段提炼、主人换号迁移、召回负反馈。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const MEM = readFileSync(join(ROOT, 'src/features/memory-archive.js'), 'utf8') + '\n' + readFileSync(join(ROOT, 'src/features/memory-crud.js'), 'utf8')
const EXTRACTOR = readFileSync(join(ROOT, 'src/features/memory-extractor.js'), 'utf8')
const QUALITY = readFileSync(join(ROOT, 'src/features/memory-quality.js'), 'utf8')
const MOD = readFileSync(join(ROOT, 'src/modules/memory/index.js'), 'utf8')
const CLIENT = readFileSync(join(ROOT, 'client/client.js'), 'utf8')

test('#2 提取门槛：3 行不再触发，纯寒暄不进模型', () => {
  assert.match(EXTRACTOR, /isQzone \? 1 : 6/, '行数阈值 3 → 6')
  assert.match(EXTRACTOR, /都是寒暄或短期流水/, '纯寒暄快筛直接跳过')
  assert.match(QUALITY, /substantive\.length === 0/, '快筛条件')
})

test('#3 长对话全量分段提炼，不再把整日记为成功却只处理最后 640 行', () => {
  assert.match(EXTRACTOR, /for \(const \[index, part\] of chunks\.entries\(\)\)/, '所有批次都处理')
  assert.doesNotMatch(EXTRACTOR, /chunks\.slice\(-\d+\)/, '不再静默截去旧批次')
})

test('#4 主人换号迁移：scope/about 一起搬，面板有入口', () => {
  assert.match(MEM, /function reassignOwner\(/, 'memory 有 reassignOwner')
  assert.match(MEM, /reassignOwner,/, '导出')
  assert.match(MOD, /\/memory\/reassign-owner/, '路由')
  assert.match(CLIENT, /主人换号迁移/, '面板入口')
})

test('#5 召回负反馈：说「记错了」降权最近注入的记忆', () => {
  assert.match(MEM, /function reportMiss\(/, 'memory 有 reportMiss')
  assert.match(MEM, /before \* 0\.8/, '降权 8 折')
  assert.match(MOD, /api\.on\('activity'[^]*?reportMiss/s, '挂进 in 消息')
})

test('主人换号迁移真实落入 Markdown 主库', async (t) => {
  process.env.AURABOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'mem-mig-'))
  const { createMemoryStore } = await import('../src/features/memory.js')
  const store = createMemoryStore({ dsh: {}, getConfig: () => ({ memory: { enabled: true, recallCount: 4 } }), log: console, personaText: () => '' })
  t.after(() => store.dispose())
  store.add({ text: '主人不吃香菜', about: '100011', aboutName: '老号', importance: 0.7, source: 'panel', chatId: 'private:100011', scope: 'private:100011' })
  store.add({ text: '小明喜欢养鱼', about: '200022', importance: 0.5, source: 'auto', chatId: 'group:1', scope: 'group:1' })
  const r = store.reassignOwner('100011', '999999')
  assert.equal(r.ok, true)
  const items = store.list('')
  const moved = items.find((m) => m.text === '主人不吃香菜')
  assert.equal(moved.scope, 'private:999999', '作用域搬过去')
  assert.equal(moved.about, '999999', '关于谁也改')
  const untouched = items.find((m) => m.text === '小明喜欢养鱼')
  assert.equal(untouched.scope, 'group:1', '别的记忆不动')
})
