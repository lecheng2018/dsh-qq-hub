// 面板样式表的挂载与回收（与 React 无关，方便单测直接驱动）。
//
// 背景：DSH 侧栏壳页在插件升级后可能一直开着，里面还挂着旧版的 `<style id="qq-hub-css">`，
// 新 client.js 一看 id 已存在就跳过，结果新加的样式类（如扩展页的 .ab-modgroup*，真机 1.4.6：
// 分组头渲染成裸按钮）全部裸奔。所以这里按内容比对：一样就复用，不一样就原地替换。
//
// 另一半是卸载：面板是多标签页里的一张卡，切走/热更都会卸载组件。旧写法从不摘样式表，
// 插件停用后 `qq-hub-css` 一直留在宿主 <head> 上，继续影响 DSH 自己的界面（同类泄漏）。
// 用引用计数管住：还有别的实例在用就留着，最后一个走了才摘。

/** 样式元素 id（宿主里只该有一份）。 */
export const STYLE_ID = 'qq-hub-css'

// 审计 U-3（2026-12-02）：旧实现全模块一个 holders 计数器——多文档互相顶数
// （docA 最后一个持有者 release 时因 docB 还在计数而不摘 A 的样式，泄漏进宿主；
// 反向也会误摘），插件升级后新旧两份 bundle 各持私有计数器、同一 <style> 账对不上。
// 现在把引用计数挂到样式元素对象本身（每个文档各自一份元素 → 天然按文档归桶；
// 同文档内任何模块实例 getElementById 拿到的都是同一对象 → 共账），
// 模块级 total 仅作旧 styleHolderCount() 无参调用/排障的近似口径。
const HOLDERS = '__qqhubStyleHolders'

/** 本模块实例见过的持有者总数（近似值，仅供无参旧接口/排障）。 */
let totalHolders = 0

/**
 * 挂载样式表：没有就插一份，有但内容过期就原地改写（升级不刷新页面也能自愈）。
 *
 * @param {Document} doc 目标文档
 * @param {string} css 样式文本
 * @returns {Element} 页面上的那一份样式元素
 */
export function mountStyleSheet(doc, css) {
  totalHolders += 1
  const existing = doc.getElementById(STYLE_ID)
  if (existing) {
    if (existing.textContent !== css) existing.textContent = css
    existing[HOLDERS] = (existing[HOLDERS] || 0) + 1
    return existing
  }
  const style = doc.createElement('style')
  style.id = STYLE_ID
  style.textContent = css
  style[HOLDERS] = 1
  doc.head.append(style)
  return style
}

/**
 * 卸载一个持有者：该文档里最后一个卸载时才真的把样式表摘掉。
 *
 * @param {Document} doc 目标文档
 * @returns {boolean} 这次是否真的摘掉了样式元素
 */
export function releaseStyleSheet(doc) {
  totalHolders = Math.max(0, totalHolders - 1)
  const stale = doc.getElementById(STYLE_ID)
  if (!stale) return false
  // 老数据（本模块升级前就已挂载、无计数属性）按 1 处理：这次 release 即归零。
  const left = Math.max(0, (typeof stale[HOLDERS] === 'number' ? stale[HOLDERS] : 1) - 1)
  stale[HOLDERS] = left
  if (left > 0) return false
  if (typeof stale.remove === 'function') stale.remove()
  else if (stale.parentNode && typeof stale.parentNode.removeChild === 'function') stale.parentNode.removeChild(stale)
  return true
}

/** 本模块见过的持有者总数（测试与排障用；跨文档近似）。 */
export function styleHolderCount() {
  return totalHolders
}

/** 指定文档样式元素的持有者数（测试用；无样式表返回 0）。 */
export function styleHolderCountFor(doc) {
  const el = doc && doc.getElementById(STYLE_ID)
  return el && typeof el[HOLDERS] === 'number' ? el[HOLDERS] : 0
}
