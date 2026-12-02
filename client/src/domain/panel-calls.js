/**
 * 内置模块面板 call() 的路径规范化与跨路由白名单（审计 S-5 / F5）。
 *
 * 面板 JS 用 new Function 在面板页面（同源同权限）里求值，call(p) 直通 /qq-hub/api/*。
 * 扩展（非内置）模块的面板带 /ext/<id> 前缀，天然被隔离在自己的路由里；
 * 内置模块面板 base 为空串——不拦的话任何一个内置 panel.js 拼个路径就能打到
 * 别的模块甚至面板核心接口（/save、/persona/delete…）。
 * 这里做两件事：①路径规范化（拒相对穿越、拒协议相对、去 query 后比对）；
 * ②内置模块按「模块 id → 允许前缀」显式白名单放行。清单来源是对各内置模块
 * panel.js 的静态扫描（test/panel-call-allowlist-f5.test.js 有门禁）。
 *
 * 零依赖纯函数，Node 里直接单测。
 */

/** 规范化面板请求路径。非法返回 ''。合法返回去 query/hash 的路径（带前导 /）。 */
export function normalizePanelCall(p) {
  const raw = String(p ?? '').trim()
  if (!raw) return ''
  // 协议相对（//host）与绝对 URL 一律拒：面板只该打本插件 API
  if (raw.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(raw)) return ''
  const path = raw.split('?')[0].split('#')[0]
  if (!path.startsWith('/')) return ''
  // 目录穿越段拒掉（.. 或 a/../b）
  if (path.split('/').includes('..')) return ''
  return path
}

/**
 * 内置模块面板的跨路由白名单（key=模块 id，value=允许的路径前缀数组）。
 * 每条目都对应一次真实的面板调用；新增内置面板路由时在这里登记，
 * 同步过全仓 panel.js 扫描（token-billing 走 /token-usage*；memory-privacy
 * 跨用主记忆库的 /memory/delete 删条目）。
 */
export const BUILTIN_PANEL_CALL_PREFIXES = {
  'memory-privacy': ['/memory-privacy/', '/memory/delete'],
  'purpose': ['/purpose/'],
  'token-billing': ['/token-usage'],
}

/**
 * 这条路径对模块 moduleId 的内置面板是否放行。
 * @param {string} moduleId 内置模块 id
 * @param {string} normalizedPath normalizePanelCall 的结果
 */
export function isPanelCallAllowed(moduleId, normalizedPath) {
  const prefixes = BUILTIN_PANEL_CALL_PREFIXES[String(moduleId || '')] || []
  return prefixes.some((pre) => normalizedPath === pre || normalizedPath.startsWith(pre))
}
