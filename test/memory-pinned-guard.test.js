// 审计 M-1 / A4：revise() 的 pinned 守卫与群聊 importance 钳制。
// 红线：命中 pinned 必须返回 **boolean false**（memory-learning.commitExtracted 按真值
// 判断返回值，改成对象会被当「已更新」继续记账）。
// 群聊作用域（group:）不得借 add/合并/revise 把 importance 抬过 0.6；提炼提示的
// 相关条目要标注作用域，跨作用域的 update/outdated 提交必须被拒。
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const OWNER = '10000001'
let createMemoryCrud
let createMemoryLearning
let formatRelatedItems

before(async () => {
  process.env.AURABOT_DATA_DIR = mkdtempSync(join(tmpdir(), 'aurabot-pin-'))
  ;({ createMemoryCrud } = await import('../src/features/memory-crud.js'))
  ;({ createMemoryLearning } = await import('../src/features/memory-learning.js'))
  ;({ formatRelatedItems } = await import('../src/features/memory-extractor.js'))
})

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
    activePersonaId: () => '',
    personaVisible: () => true,
    scopeOfChat: () => '',
    scopeFromChatId: (c) => (String(c || '').startsWith('group:') ? String(c) : String(c || '')),
    scopeVisible: () => true,
    indexAll: () => [],
    // maybe() 用 tokOf(item) 的字符交集做去重候选（真实现是切词缓存）；
    // 空数组会让「相似合并」永远走不到，钳制断言就测的是合并路径了。
    tokOf: (m) => String(m?.text || '').split(''),
    invalidateToken: () => {},
  }
  const derived = { staleProfilesIn: () => {}, clearDerivedForScope: () => {}, personKey: (a, sc) => `${a}@${sc}` }
  const crud = createMemoryCrud({
    getConfig: () => ({ ownerQQ: OWNER }),
    log: { info() {}, warn() {}, debug() {} },
    session, indexCache, derived,
    getRecalls: () => [], clearRecalls: () => {}, vecStatusSafe: () => ({ enabled: false }),
  })
  return { crud, state: () => state }
}

test('revise 命中 pinned：返回严格 boolean false，正文与重要性都不变', () => {
  const { crud, state } = crudHarness()
  const r = crud.add({ text: '主人喜欢手冲咖啡，豆子偏浅烘', about: '主人', importance: 0.6, pinned: true, scope: `private:${OWNER}` })
  assert.ok(r.ok, `add 应成功：${r.message}`)
  const out = crud.revise(r.id, '主人改成喝速溶了', 0.9)
  assert.strictEqual(out, false, 'pinned 命中必须返回 boolean false（不是对象/undefined/truthy）')
  const item = state().items.find((m) => m.id === r.id)
  assert.equal(item.text, '主人喜欢手冲咖啡，豆子偏浅烘', 'pinned 条目正文不能被 revise 改掉')
  assert.equal(item.importance, 0.6, 'pinned 条目重要性不能被 revise 抬上去')
})

test('revise 非 pinned：仍返回 boolean true 并更新（守卫不是全面禁改）', () => {
  const { crud, state } = crudHarness()
  const r = crud.add({ text: '主人最近在学游泳', about: '主人', importance: 0.4, scope: `private:${OWNER}` })
  assert.equal(crud.revise(r.id, '主人报了游泳班，每周三去', 0.7), true)
  const item = state().items.find((m) => m.id === r.id)
  assert.equal(item.text, '主人报了游泳班，每周三去')
  assert.equal(item.importance, 0.7, '私聊作用域不受 0.6 钳制')
})

test('群聊作用域：add 新条目与相似合并都把 importance 钳到 ≤0.6', () => {
  const { crud, state } = crudHarness()
  const g = crud.add({ text: '群里说老王最爱吃螺蛳粉', about: '老王', importance: 0.95, scope: 'group:777' })
  assert.ok(g.ok)
  let item = state().items.find((m) => m.id === g.id)
  assert.ok(item.importance <= 0.6, `群条目 importance=${item.importance} 应被钳到 ≤0.6`)
  crud.add({ text: '群里说老王最爱吃螺蛳粉加双份腐竹', about: '老王', importance: 0.99, scope: 'group:777' })
  item = state().items.find((m) => m.id === g.id)
  assert.ok(item.importance <= 0.6, `合并后 importance=${item.importance} 应仍 ≤0.6`)
})

test('群聊作用域：revise 也不能把群条目 importance 抬过 0.6', () => {
  const { crud, state } = crudHarness()
  const g = crud.add({ text: '群公告：每周三维护', importance: 0.4, scope: 'group:777' })
  assert.equal(crud.revise(g.id, '群公告：改成每周五维护', 0.95), true, '非 pinned 仍应可改')
  const item = state().items.find((m) => m.id === g.id)
  assert.ok(item.importance <= 0.6, `revise 后群条目 importance=${item.importance} 应 ≤0.6`)
})

test('commitExtracted：跨作用域的 update 提交被拒，revise 不被调用', async () => {
  const reviseCalls = []
  const noop = () => {}
  const learning = createMemoryLearning({
    dsh: { get: () => null, llm: { async *stream() { yield { type: 'text-delta', text: '[]' } } } },
    getConfig: () => ({ ownerQQ: OWNER, model: { provider: 'p', model: 'm' }, memory: { enabled: true } }),
    hub: {}, log: { info: noop, warn: noop, debug: noop, error: noop },
    isActive: () => true,
    createGenerationSignal: () => ({ signal: new AbortController().signal, isValid: () => true, cleanup: noop }),
    generationOf: () => ({ signal: { signal: new AbortController().signal, isValid: () => true }, cleanup: noop }),
    load: () => ({ version: 1, items: [], profiles: {}, insights: {}, styles: {}, styleSources: {}, processed: {}, processedSources: {}, runs: {}, lastConsolidate: {}, extractionBatches: {} }),
    save: noop,
    mutate: (fn) => fn({ version: 1, items: [] }, (v) => v),
    health: () => ({ ok: true }),
    relatedTo: () => [],
    add: () => ({ ok: true }),
    addMany: () => ({ ok: true, added: 0, updated: 0, skipped: 0 }),
    revise: (...a) => { reviseCalls.push(a); return true },
    supersede: () => ({ ok: true }),
    invalidate: () => true,
    invalidateMany: () => 0,
    scopeFromChatId: (c) => String(c || ''),
    listFor: () => [],
    profileOf: () => null,
    setDerivedProfile: () => true,
    profileKeyOf: (qq, sc) => `${qq}@${sc}`,
    insightsOf: () => [],
    setDerivedInsights: noop,
    styleOf: () => [],
    setDerivedStyle: noop,
    personKey: () => '',
  })
  const commit = learning.api.commitExtracted
  assert.equal(typeof commit, 'function', 'A4：commitExtracted 需从 learning.api 暴露供契约测试')
  const known = new Map([['g9', { id: 'g9', scope: 'group:777', source: 'tool', text: '旧的', about: '' }]])
  const out = commit({ op: 'update', id: 'g9', text: '群友想改主人的记忆', importance: 0.9 }, { chatId: `private:${OWNER}`, cfg: { ownerQQ: OWNER }, known, about: '' })
  assert.equal(out, false, '跨作用域 update 必须被拒（返回假值，不记账）')
  assert.equal(reviseCalls.length, 0, '跨作用域时 revise 一次都不该被调用')
  // 对照：同作用域 update 正常走 revise
  const out2 = commit({ op: 'update', id: 'g9', text: '群里更新', importance: 0.5 }, { chatId: 'group:777', cfg: { ownerQQ: OWNER }, known, about: '' })
  assert.equal(out2, true, '同作用域 update 仍应放行')
})

test('提炼提示的相关条目列表标注作用域（防跨作用域改）', () => {
  const rendered = formatRelatedItems([
    { id: 'a1', at: Date.now(), text: '主人喜欢手冲', scope: `private:${OWNER}` },
    { id: 'b2', at: Date.now(), text: '群里在传新玩法', scope: 'group:777' },
  ])
  assert.match(rendered, /#a1 \[private:10000001\]/, '私聊条目要标 private 作用域')
  assert.match(rendered, /#b2 \[group:777\]/, '群条目要标 group 作用域')
})

// —— 审计整改 Batch 2（#293 review）：outdated 跨作用域漏洞与提示词中性表述 ——
test('commitExtracted：outdated 跨作用域拒绝；scopeFromChatId 推不出作用域时不得回退放行', async () => {
  const { createMemoryLearning } = await import('../src/features/memory-learning.js')
  const noop = () => {}
  const supCalls = []
  const mk = (scopeFrom) => createMemoryLearning({
    dsh: { get: () => null, llm: { async *stream() { yield { type: 'text-delta', text: '[]' } } } },
    getConfig: () => ({ ownerQQ: OWNER, model: { provider: 'p', model: 'm' }, memory: { enabled: true } }),
    hub: {}, log: { info: noop, warn: noop, debug: noop, error: noop },
    isActive: () => true,
    createGenerationSignal: () => ({ signal: new AbortController().signal, isValid: () => true, cleanup: noop }),
    generationOf: () => ({ signal: { signal: new AbortController().signal, isValid: () => true }, cleanup: noop }),
    load: () => ({ version: 1, items: [], profiles: {}, insights: {}, styles: {}, styleSources: {}, processed: {}, processedSources: {}, runs: {}, lastConsolidate: {}, extractionBatches: {} }),
    save: noop,
    mutate: (fn) => fn({ version: 1, items: [] }, (v) => v),
    health: () => ({ ok: true }),
    relatedTo: () => [],
    add: () => ({ ok: true }),
    addMany: () => ({ ok: true, added: 0, updated: 0, skipped: 0 }),
    revise: () => true,
    supersede: (p) => { supCalls.push(p); return { ok: true } },
    invalidate: () => true,
    invalidateMany: () => 0,
    scopeFromChatId: scopeFrom,
    listFor: () => [],
    profileOf: () => null,
    setDerivedProfile: () => true,
    profileKeyOf: (qq, sc) => `${qq}@${sc}`,
    insightsOf: () => [],
    setDerivedInsights: noop,
    styleOf: () => [],
    setDerivedStyle: noop,
    personKey: () => '',
  })
  const known = new Map([['p7', { id: 'p7', scope: `private:${OWNER}`, source: 'tool', text: '主人爱猫', about: '' }]])
  // ① 群聊回合想 outdated 主人私聊条目 → 拒
  const g = mk((c) => String(c || ''))
  assert.equal(g.api.commitExtracted({ op: 'outdated', id: 'p7', text: '群里说的新事实' }, { chatId: 'group:777', cfg: {}, known, about: '' }), false)
  assert.equal(supCalls.length, 0, '跨作用域 outdated 不该调 supersede')
  // ② scopeFromChatId 推不出（空串）→ 也拒（旧实现把空 scope 交给 supersede 回退 target.scope 放行）
  const e = mk(() => '')
  assert.equal(e.api.commitExtracted({ op: 'outdated', id: 'p7', text: '来历不明' }, { chatId: 'weird', cfg: {}, known, about: '' }), false)
  assert.equal(supCalls.length, 0, '作用域推不出时绝不能凭 target.scope 兜底放行')
  // ③ 同作用域正常
  const s = mk((c) => String(c || ''))
  assert.equal(s.api.commitExtracted({ op: 'outdated', id: 'p7', text: '主人改爱狗了' }, { chatId: `private:${OWNER}`, cfg: {}, known, about: '' }), true)
  assert.equal(supCalls.length, 1)
})

test('supersede：群作用域新建事实 importance 钳 ≤0.6（M-1 同口径回归锁）', () => {
  const { crud, state } = crudHarness()
  const g = crud.add({ text: '群里旧说法', scope: 'group:777', importance: 0.3 })
  const sup = crud.supersede({ oldId: g.id, text: '群里新说法', importance: 0.99, scope: 'group:777' })
  assert.equal(sup.ok, true)
  const nu = state().items.find((m) => m.id === sup.id)
  assert.ok(nu.importance <= 0.6, `supersede 群条目 importance=${nu.importance}`)
})

test('提炼提示词不得硬编码「来自主人私聊」（v2.1 M4 兼容），要中性作用域表述', async () => {
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../src/features/memory-extractor.js', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /只能引用来自主人私聊/, '跨作用域表述不能假定本次对话一定是主人私聊')
  assert.match(src, /同一作用域/, '要有中性的同作用域约束表述')
})
