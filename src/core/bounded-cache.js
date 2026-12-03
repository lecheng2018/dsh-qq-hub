/**
 * 会话级 Map 的淘汰小工具（审计 C-5 / B5）。
 *
 * modular-core 里两个「进程活多久它涨多久」的表：
 * · systemTitles（后台会话标题）——只增不减，长跑必涨 → 200 条 LRU 上限；
 * · groupNames（群名缓存）——群改名后旧名永驻 → 1 小时 TTL。
 * 值形态刻意不动（都是字符串）：prompt-context 等消费方直接当字符串读。
 */

/** LRU 写入：重复 key 先摘再挂（挪队尾）；超过 cap 从队头（最久未碰）挤掉。 */
export function lruSet (map, key, value, cap) {
  map.delete(key)
  map.set(key, value)
  while (map.size > cap) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
}

/** LRU 读取：命中挪队尾；miss 返回 undefined 且不动结构。 */
export function lruGet (map, key) {
  if (!map.has(key)) return undefined
  const value = map.get(key)
  map.delete(key)
  map.set(key, value)
  return value
}

/** TTL 读：未过期 {hit:true, value}；过期删条目（含时间戳表）并 {hit:false, value:undefined}。 */
export function ttlGet (map, seenAt, key, ttlMs, now = Date.now()) {
  const value = map.get(key)
  if (value === undefined) return { hit: false, value: undefined }
  if (now - (seenAt.get(key) || 0) >= ttlMs) {
    map.delete(key)
    seenAt.delete(key)
    return { hit: false, value: undefined }
  }
  return { hit: true, value }
}

/** TTL 写：值和写入时间一起记（时间戳表与主表同 key）。 */
export function ttlSet (map, seenAt, key, value, now = Date.now()) {
  map.set(key, value)
  seenAt.set(key, now)
}
