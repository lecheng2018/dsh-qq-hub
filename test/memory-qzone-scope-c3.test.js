// 审计 M-4 / C3：qzone 提炼的独立作用域 qzone:<主人QQ>。
// 现状（旧行为）：extractQzone 用 chatId='qzone'，scopeFromChatId 推不出 → 静默落
// private:<主人>——空间好友动态/评论混进主人私聊记忆，无法区分来源、无法整域清理。
// 目标：qzone 条目落 qzone:<ownerQQ>；仅主人私聊可见（别人私聊/群聊都不可见）；
// 文件独立目录；换号迁移跟随主人；memory-crud:99 的「无 chatId 兜底」保持不变。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { visibleScopes, isVisible, isValidScope } from '../src/features/memory-scope.js'
import { scopeToFilePath } from '../src/features/memory-files.js'
import { createMemoryCrud } from '../src/features/memory-crud.js'

const OWNER = '10000001'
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
    scopeFromChatId: (c) => (String(c).startsWith('private:') || String(c).startsWith('group:') ? String(c) : ''),
    scopeVisible: () => true, indexAll: () => [], tokOf: (m) => String(m?.text || '').split(''), invalidateToken: () => {},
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

test('C3：qzone 是合法作用域形状，且仅主人私聊可见', () => {
  assert.equal(isValidScope(`qzone:${OWNER}`), true, 'qzone:<QQ> 要通过形状白名单')
  assert.equal(isValidScope('qzone:'), false, '缺 id 的 qzone 非法')

  const item = { id: 'z1', scope: `qzone:${OWNER}`, text: '空间动态：主人发了张猫片' }
  const ownerPrivate = { kind: 'private', userId: OWNER }
  const friendPrivate = { kind: 'private', userId: '30003' }
  const group = { kind: 'group', groupId: '777' }
  assert.deepEqual(visibleScopes(ownerPrivate), [`private:${OWNER}`, `qzone:${OWNER}`, 'global'])
  assert.equal(isVisible(item, ownerPrivate), true, '主人私聊要看得到空间提炼')
  assert.equal(isVisible(item, friendPrivate), false, '别人私聊绝不能看到主人的空间提炼')
  assert.equal(isVisible(item, group), false, '群聊看不到')
})

test('C3：qzone 档案文件独立目录（不跟 private 混写）', () => {
  assert.match(scopeToFilePath(`qzone:${OWNER}`), /^qzone[\\/]10000001[\\/]memory\.md$/)
})

test('C3：chatId=qzone 的提炼条目落 qzone:<ownerQQ>（不再混进私聊域）', () => {
  const { crud, state } = crudHarness()
  const r = crud.add({ text: '空间评论：好友夸猫片好看', chatId: 'qzone', source: 'auto' })
  assert.equal(r.ok, true, r.message)
  const item = state().items.find((m) => m.id === r.id)
  assert.equal(item.scope, `qzone:${OWNER}`, 'qzone 源必须落独立作用域')
})

test('C3 兜底回归锁：无 chatId/scope 仍落 private:<ownerQQ>（memory-crud:99 语义不动）', () => {
  const { crud, state } = crudHarness()
  const r = crud.add({ text: '主人说想吃火锅', source: 'tool' })
  assert.equal(r.ok, true)
  assert.equal(state().items.find((m) => m.id === r.id).scope, `private:${OWNER}`)
})

test('C3：reassignOwner 换号时 qzone 作用域跟随主人迁移', () => {
  const { crud, state } = crudHarness()
  crud.add({ text: '空间动态甲', chatId: 'qzone' })
  const out = crud.reassignOwner(OWNER, '10000002')
  assert.equal(out > 0 || state().items.some((m) => m.scope === `qzone:10000002`), true)
  assert.equal(state().items.every((m) => m.scope !== `qzone:${OWNER}`), true, '旧号 qzone 不应残留')
})
