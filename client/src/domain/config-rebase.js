/**
 * 409 stale 后的草稿合并（审计整改 #294 review）。
 *
 * 场景：A 页拿着旧基线保存被服务端拒绝（B 刚在别处存过）。此时不能把 A 的整份旧
 * draft 直接留作待提交内容——下一秒整包覆写就会把 B 刚改的模块开关冲掉；
 * 也不能粗暴丢弃 A 的改动。规则：以服务端最新配置为底，把 A 相对「自己上次看到的
 * 旧配置」真正改过的字段（递归到叶子）合并回来；A 没动的地方一律采纳服务端最新。
 *
 * 零依赖纯函数，Node 直接单测。
 */
const isPlainObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

export function rebaseDraft(oldConfig, draft, serverConfig) {
  const out = structuredClone(serverConfig ?? {})
  mergeUserChanges(oldConfig, draft, out)
  return out
}

function mergeUserChanges(base, mine, into) {
  if (!mine || typeof mine !== 'object') return
  for (const key of Object.keys(mine)) {
    const before = base ? base[key] : undefined
    const value = mine[key]
    if (JSON.stringify(before) === JSON.stringify(value)) continue // 用户没动：保持服务端最新
    if (isPlainObj(before) && isPlainObj(value) && isPlainObj(into[key])) {
      mergeUserChanges(before, value, into[key]) // 嵌套对象只回填真正改动的叶子
    } else {
      into[key] = structuredClone(value)
    }
  }
}
