// 审计 U-3 / F3：样式引用计数按文档归桶。
// 旧实现是全模块一个 holders 计数器：
//  · 多文档（面板嵌 iframe / 双壳页各挂一份）互相顶数——docA 的最后一个持有者 release
//    时因为 docB 还在计数而**不摘 A 的样式**（泄漏进宿主），反向也会误摘；
//  · 插件升级后新旧两份 bundle 各有一个私有计数器，同一个 <style> 的账彻底对不上。
// 修复：计数落在样式元素自身的 data-holders 属性上（同一文档内所有模块实例共见），
// 模块级总数仅供旧调用/排障的近似口径。
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { mountStyleSheet, releaseStyleSheet, styleHolderCountFor, STYLE_ID } from '../client/src/styles/style-sheet.js'

/** 极简假 DOM：只实现 style-sheet 用到的面。 */
function fakeDoc() {
  const byId = new Map()
  const doc = {
    head: { children: [], append(el) { this.children.push(el); byId.set(el.id, el) } },
    getElementById: (id) => byId.get(id) || null,
    createElement() {
      const attrs = new Map()
      return {
        id: '',
        textContent: '',
        setAttribute(k, v) { attrs.set(k, String(v)) },
        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null },
        remove() {
          const i = doc.head.children.indexOf(this)
          if (i >= 0) doc.head.children.splice(i, 1)
          byId.delete(this.id)
        },
      }
    },
  }
  return doc
}

test('F3：两个文档各自计数，互不串扰', () => {
  const d1 = fakeDoc()
  const d2 = fakeDoc()
  mountStyleSheet(d1, '.a{}')
  mountStyleSheet(d2, '.b{}')
  assert.equal(releaseStyleSheet(d1), true, 'd1 的最后一个持有者走了就该摘（旧实现被 d2 顶数不摘）')
  assert.equal(d1.getElementById(STYLE_ID), null, 'd1 样式已摘')
  assert.ok(d2.getElementById(STYLE_ID), 'd2 样式不受影响')
  assert.equal(releaseStyleSheet(d2), true)
})

test('F3：计数挂在元素上——另一份模块实例（模拟 bundle 升级双副本）也读到同一本账', () => {
  const doc = fakeDoc()
  const el = mountStyleSheet(doc, '.x{}')
  assert.equal(styleHolderCountFor(doc), 1, '首挂计数 1')
  assert.equal(el.__qqhubStyleHolders, 1, '计数落在元素对象上（跨模块实例共享）')
  mountStyleSheet(doc, '.x{}')
  assert.equal(styleHolderCountFor(doc), 2, '复用同元素也要累加')
  // 模拟「另一个 bundle 副本」直接对同一元素 release：它没见过模块级计数，只认元素账
  assert.equal(releaseStyleSheet(doc), false, '还剩 1 个持有者：不能摘')
  assert.ok(doc.getElementById(STYLE_ID), '样式还在')
  assert.equal(releaseStyleSheet(doc), true, '归零才摘')
  assert.equal(doc.getElementById(STYLE_ID), null)
})

test('F3：旧行为回归锁——同文档多持有者、过期内容原地替换', () => {
  const doc = fakeDoc()
  const first = mountStyleSheet(doc, '.old{}')
  mountStyleSheet(doc, '.old{}')
  const again = mountStyleSheet(doc, '.new{}') // 共 3 个持有者
  assert.equal(again, first, '复用同一元素')
  assert.equal(first.textContent, '.new{}', '过期内容原地改写')
  assert.equal(releaseStyleSheet(doc), false)
  assert.equal(releaseStyleSheet(doc), false, '还剩 1 个持有者：不摘')
  assert.ok(doc.getElementById(STYLE_ID))
  assert.equal(releaseStyleSheet(doc), true, '最后一个才摘')
  assert.equal(releaseStyleSheet(doc), false, '计数不为负（多余的 release 安全无操作）')
})
