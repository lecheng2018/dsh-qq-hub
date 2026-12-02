// 审计 M-6 / C5：梦境巩固「合并代表条」的增补必须落盘。
// 旧行为：dreamConsolidate 只给被并条目立墓碑（invalidateMany），代表条的
// mergedFrom / 合并 evidence / tags 并集 / importance 取最大只活在返回值里——
// 档案与内存里代表条还是旧样子，统计全部蒸发。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createMemoryCrud } from '../src/features/memory-crud.js'
import { createMemoryLearning } from '../src/features/memory-learning.js'

const OWNER = '10000001'
const ABORT = Symbol('abort')
const noop = () => {}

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
  const derived = { staleProfilesIn: noop, clearDerivedForScope: noop, personKey: (a, sc) => `${a}@${sc}` }
  const crud = createMemoryCrud({
    getConfig: () => ({ ownerQQ: OWNER }), log: { info: noop, warn: noop, debug: noop },
    session, indexCache, derived, getRecalls: () => [], clearRecalls: noop, vecStatusSafe: () => ({ enabled: false }),
  })
  return { crud, state: () => state }
}

test('mergeEnrich：代表条的 evidence/tags/importance/mergedFrom 落库并返回 true', () => {
  const { crud, state } = crudHarness()
  const a = crud.add({ text: '主人养了只橘猫', scope: `private:${OWNER}`, evidence: '11月说过一次', tags: ['宠物'], importance: 0.5 })
  const ok = crud.mergeEnrich(a.id, {
    evidence: '11月说过一次；空间也发过猫片',
    tags: ['猫'],
    importance: 0.8,
    mergedFrom: ['b1', 'b2'],
    mergedCount: 3,
  })
  assert.equal(ok, true)
  const item = state().items.find((m) => m.id === a.id)
  assert.equal(item.evidence, '11月说过一次；空间也发过猫片')
  assert.ok(item.tags.includes('猫') && item.tags.includes('宠物'), 'tags 并集')
  assert.equal(item.importance, 0.8)
  assert.deepEqual(item.mergedFrom, ['b1', 'b2'])
  assert.equal(item.mergedCount, 3)
  assert.equal(item.text, '主人养了只橘猫', 'mergeEnrich 不碰正文')
})

test('mergeEnrich：目标不存在返回 false；无增补不空写', () => {
  const { crud, state } = crudHarness()
  assert.equal(crud.mergeEnrich('nope', { evidence: 'x' }), false)
  const a = crud.add({ text: '原样条目', scope: `private:${OWNER}`, importance: 0.5 })
  const revBefore = state().rev
  assert.equal(crud.mergeEnrich(a.id, { evidence: '', tags: [], importance: 0.5, mergedFrom: [] }), false)
  assert.equal(state().rev, revBefore, '空增补不得推高 rev')
})

test('mergeEnrich：群作用域代表条的 importance 仍受 ≤0.6 钳制（M-1 同口径）', () => {
  const { crud, state } = crudHarness()
  const g = crud.add({ text: '群里的重复事实', scope: 'group:777', importance: 0.4 })
  assert.equal(crud.mergeEnrich(g.id, { importance: 0.99 }), true)
  assert.ok(state().items.find((m) => m.id === g.id).importance <= 0.6)
})

// —— 行为面：learning.dreamConsolidate 的合并链必须调 mergeEnrich ——
test('C5：dreamConsolidate 合并后调用 mergeEnrich 落代表条增补', async () => {
  const enrichedCalls = []
  const rows = [
    { id: 'a1', text: '主人在群里说过猫喜欢纸箱', scope: 'group:777', at: Date.now() - 86400000, importance: 0.5, tags: ['猫'], entity: '猫', kind: 'fact' },
    { id: 'a2', text: '主人在群里说过猫喜欢纸箱', scope: 'group:777', at: Date.now(), importance: 0.5, tags: ['纸箱'], evidence: '12月补充', entity: '猫', kind: 'fact' },
  ]
  const learning = createMemoryLearning({
    dsh: { get: () => null, llm: { async *stream() { yield { type: 'text-delta', text: '[]' } } } },
    getConfig: () => ({ ownerQQ: OWNER, model: { provider: 'p', model: 'm' }, memory: { enabled: true } }),
    hub: {}, log: { info: noop, warn: noop, debug: noop, error: noop },
    isActive: () => true,
    createGenerationSignal: () => ({ signal: new AbortController().signal, isValid: () => true, cleanup: noop }),
    generationOf: () => ({ signal: { signal: new AbortController().signal, isValid: () => true }, cleanup: noop }),
    load: () => ({ version: 1, items: rows.map((r) => ({ ...r })), profiles: {}, insights: {}, styles: {}, styleSources: {}, processed: {}, processedSources: {}, runs: {}, lastConsolidate: {}, extractionBatches: {} }),
    save: noop,
    mutate: (fn) => fn({ version: 1, items: [] }, (v) => v),
    health: () => ({ ok: true }),
    relatedTo: () => [],
    add: () => ({ ok: true }),
    addMany: () => ({ ok: true, added: 0, updated: 0, skipped: 0 }),
    revise: () => true,
    supersede: () => ({ ok: true }),
    invalidate: () => true,
    invalidateMany: (list) => list.length,
    mergeEnrich: (id, patch) => { enrichedCalls.push({ id, patch }); return true },
    scopeFromChatId: (c) => String(c || ''),
    listFor: () => rows.map((r) => ({ ...r })),
    profileOf: () => null,
    setDerivedProfile: () => true,
    profileKeyOf: (qq, sc) => `${qq}@${sc}`,
    insightsOf: () => [],
    setDerivedInsights: noop,
    styleOf: () => [],
    setDerivedStyle: noop,
    personKey: () => '',
  })
  const r = await learning.api.dreamConsolidate({ scopes: ['group:777'] })
  assert.equal(r.ok, true, `dreamConsolidate 应成功：${r.message || ''}`)
  assert.ok((r.merges || []).length >= 1, '同文本事实应触发合并')
  assert.equal(enrichedCalls.length >= 1, true, 'M-6：代表条增补必须走 mergeEnrich 落盘')
  const call = enrichedCalls[0]
  const repId = call.id
  assert.ok(['a1', 'a2'].includes(repId))
  assert.ok(Array.isArray(call.patch.mergedFrom) && call.patch.mergedFrom.length === 1 && !call.patch.mergedFrom.includes(repId), `mergedFrom 是被并方：${JSON.stringify(call.patch.mergedFrom)}`)
  assert.equal(r.enriched, 1, '返回值要如实报告落盘数')
})
