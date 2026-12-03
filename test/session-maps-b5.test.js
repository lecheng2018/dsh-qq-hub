// 审计 C-5 / B5：会话级 Map 的淘汰纪律（modular-core.js:187 groupNames、:308 systemTitles）。
// · systemTitles：200 条 LRU 上限（读命中挪队尾）+ archiveSession 按 sessionId 清标题；
// · groupNames：1 小时 TTL——过期条目重查，群改名不再永远缓存旧名。
// 值形态硬约束：两个 Map 的 value 都必须是字符串——prompt-context.js（并行线文件，禁改）
// 直接 `groupNames.get(gid) || gid` 当字符串用。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { lruGet, lruSet, ttlGet, ttlSet } from '../src/core/bounded-cache.js'

test('lruSet：超过 cap 从队尾反向挤掉最久未碰的；重复写同 key 不涨 size', () => {
  const m = new Map()
  for (let i = 0; i < 5; i++) lruSet(m, `k${i}`, `t${i}`, 3)
  assert.deepEqual([...m.keys()], ['k2', 'k3', 'k4'], '最老的先淘汰')
  lruSet(m, 'k4', 't4b', 3)
  assert.equal(m.size, 3, '覆盖不重复计数')
})

test('lruGet：读命中挪到队尾（LRU 语义），miss 不动结构', () => {
  const m = new Map([['a', '1'], ['b', '2'], ['c', '3']])
  assert.equal(lruGet(m, 'a'), '1')
  assert.deepEqual([...m.keys()], ['b', 'c', 'a'], '读过的排最后')
  assert.equal(lruGet(m, 'zz'), undefined)
  assert.deepEqual([...m.keys()], ['b', 'c', 'a'], 'miss 不改顺序')
  lruSet(m, 'd', '4', 3)
  assert.equal(m.has('b'), false, '淘汰的是最久未读的')
})

test('ttlGet/ttlSet：过期即视 miss 并清掉条目，值保持字符串形态', () => {
  const m = new Map()
  const seen = new Map()
  const T0 = 1_000_000_000
  ttlSet(m, seen, '777', '测试群', T0)
  assert.deepEqual(ttlGet(m, seen, '777', 3600_000, T0 + 3599_000), { hit: true, value: '测试群' })
  assert.deepEqual(ttlGet(m, seen, '777', 3600_000, T0 + 3600_000), { hit: false, value: undefined }, '到点判过期')
  assert.equal(m.has('777'), false, '过期条目要真的删掉，不是永久堆着')
  assert.equal(seen.has('777'), false)
})

// —— modular-core 接线（源码契约）——
const CORE = readFileSync(new URL('../src/host/modular-core.js', import.meta.url), 'utf8')

test('modular-core：systemTitles 走 200 上限 LRU + 归档清账', () => {
  assert.match(CORE, /SYSTEM_TITLES_CAP\s*=\s*200/)
  assert.match(CORE, /lruSet\(systemTitles,\s*\w+,[^)]*SYSTEM_TITLES_CAP\)/, '写标题必须走 lruSet')
  assert.match(CORE, /lruGet\(systemTitles/, '读标题走 lruGet（touch）')
  assert.match(CORE, /archiveSession[\s\S]{0,320}systemTitles\.delete/, 'archiveSession 里清对应标题')
})

test('modular-core：groupNames 走 1 小时 TTL，值仍是字符串', () => {
  assert.match(CORE, /GROUP_NAME_TTL_MS\s*=\s*3600_000/)
  assert.match(CORE, /ttlGet\(groupNames,\s*groupNameSeen/, '读群名先过 TTL')
  assert.match(CORE, /ttlSet\(groupNames,\s*groupNameSeen,\s*id,\s*String\(info\.group_name\)/, '值保持字符串（prompt-context 直接当名字用）')
})
