// 审计 M-2 / C1：Markdown 编解码口径对齐 + addMany 单条降级。
// ① 写侧只在「第 0 列」输出结构行（### 标题、#### 区段、entry 标记，v2 也只转义行首），
//    但读侧一直在 trim 后的行上匹配结构——缩进两格的「  #### 来源与依据」写盘时不转义、
//    读回来却被当成区段分隔，正文搬家。解析必须统一匹配未 trim 的原始行。
// ② addMany 遇到单条往返校验失败的内容：跳过并告警，**不阻断整批落盘**
//    （旧行为是坏条目把整个作用域的写盘炸穿）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { serializeMarkdownArchive, parseMarkdownArchive, diffRoundTrip, MEMORY_FORMAT } from '../src/features/memory-markdown.js'
import { createMemoryCrud } from '../src/features/memory-crud.js'

const roundTrip = (entries, scope = 'private:10000001') => {
  const raw = serializeMarkdownArchive({ meta: { format: MEMORY_FORMAT, scope }, entries })
  return { raw, parsed: parseMarkdownArchive(raw, { expectedScope: scope }) }
}

test('C1①：正文里缩进的「#### 来源与依据」不被误认成区段（原始行口径）', () => {
  const entries = [{
    id: 'e1', kind: 'fact', text: '引用格式说明（下行的两格缩进只是展示，不是区段）：\n  #### 来源与依据\n正文继续。',
    evidence: '', revision: '', title: '',
  }]
  const { parsed } = roundTrip(entries)
  const problems = diffRoundTrip(parsed.entries, entries)
  assert.deepEqual(problems, [], `缩进结构行必须无损往返：${problems.join('；')}`)
  assert.equal(parsed.entries[0].evidence || '', '', '缩进行绝不能开 evidence 区')
  assert.equal(parsed.entries[0].text, entries[0].text)
})

test('C1①：无标题条目正文以缩进 ### 开头时不被吃成 title', () => {
  const entries = [{ id: 'e2', kind: 'fact', text: '  ### 缩进标题不是条目标题\n正文继续', title: '' }]
  const { parsed } = roundTrip(entries)
  assert.equal(parsed.entries[0].title || '', '', '缩进 ### 不是结构行，不能被提取成 title')
  assert.match(parsed.entries[0].text, /缩进标题不是条目标题\n正文继续/)
  assert.deepEqual(diffRoundTrip(parsed.entries, entries), [])
})

test('C1①：正文里缩进的 entry 标记行是无害数据（不触发嵌套/未配对异常）', () => {
  const entries = [{ id: 'e3', kind: 'fact', text: '示例代码：\n  <!-- qqhub:entry {"id":"fake"} -->\n  <!-- /qqhub:entry -->', title: '' }]
  const { parsed } = roundTrip(entries)
  assert.equal(parsed.entries.length, 1)
  assert.deepEqual(diffRoundTrip(parsed.entries, entries), [])
})

// —— addMany 降级 ——
const ABORT = Symbol('abort')
function crudHarness() {
  let state = { version: 1, items: [], profiles: {}, insights: {}, styles: {}, styleSources: {}, processed: {}, processedSources: {}, runs: {}, lastConsolidate: {}, extractionBatches: {} }
  const session = {
    load: () => state,
    isClosed: () => false,
    mutate(fn) {
      const s = structuredClone(state)
      let aborted = false
      let abortValue
      const abort = (v) => { aborted = true; abortValue = v; return ABORT }
      const r = fn(s, abort)
      if (aborted || r === ABORT) return abortValue
      state = s
      return r
    },
  }
  const indexCache = {
    activePersonaId: () => '', personaVisible: () => true, scopeOfChat: () => '',
    scopeFromChatId: (c) => String(c || ''), scopeVisible: () => true, indexAll: () => [],
    tokOf: (m) => String(m?.text || '').split(''), invalidateToken: () => {},
  }
  const derived = { staleProfilesIn: () => {}, clearDerivedForScope: () => {}, personKey: (a, sc) => `${a}@${sc}` }
  const warns = []
  const crud = createMemoryCrud({
    getConfig: () => ({ ownerQQ: '10000001' }),
    log: { info() {}, warn: (m) => warns.push(String(m)), debug() {} },
    session, indexCache, derived,
    getRecalls: () => [], clearRecalls: () => {}, vecStatusSafe: () => ({ enabled: false }),
  })
  return { crud, state: () => state, warns }
}

test('C1②：addMany 单条往返失败 → 跳过并告警，其余照常入库（不阻断整批）', () => {
  const { crud, state, warns } = crudHarness()
  const r = crud.addMany([
    { text: '好条目甲：主人喜欢猫', scope: 'private:10000001', importance: 0.6 },
    // title 带换行会击穿 ### 行结构（写侧截断后仍残留）——用已知坏形制造失败条目
    { text: '坏条目乙：这条该被跳过', scope: 'private:10000001', title: '坏\n### 标题\n带结构行', importance: 0.6 },
    { text: '好条目丙：主人喜欢狗', scope: 'private:10000001', importance: 0.6 },
  ])
  assert.equal(r.ok, true, `整批不该被单条失败阻断：${r.message}`)
  assert.equal(r.skipped, 1, `应跳过 1 条，实际 skipped=${r.skipped}`)
  assert.equal(r.added, 2, `应入库 2 条，实际 added=${r.added}`)
  assert.equal(warns.length >= 1, true, '跳过必须留告警（不是静默丢）')
  const texts = state().items.map((m) => m.text)
  assert.ok(texts.includes('好条目甲：主人喜欢猫') && texts.includes('好条目丙：主人喜欢狗'))
  assert.equal(texts.includes('坏条目乙：这条该被跳过'), false, '失败条目不能进库')
})

test('C1②：addMany 全部正常时行为不变（回归锁）', () => {
  const { crud, state, warns } = crudHarness()
  const r = crud.addMany([
    { text: '条目一', scope: 'private:10000001' },
    { text: '条目二', scope: 'private:10000001' },
  ])
  assert.equal(r.ok, true)
  assert.equal(r.added, 2)
  assert.equal(r.skipped, 0)
  assert.equal(warns.length, 0, '正常批次不该有告警噪音')
  assert.equal(state().items.length, 2)
})
