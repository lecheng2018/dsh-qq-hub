// 审计 M-5 / C4：memory-privacy 面板列表的 mask 必须字段完备。
// previewPrivate=false（默认）时，私聊条目只把 text 打码远远不够——
// history（改写前原文数组）、evidence（来源与依据）、title、revision 全是正文级泄露；
// 且 C3 新增的 qzone:<主人> 域同属私聊级内容，面板默认也要遮。
import { test } from 'node:test'
import assert from 'node:assert/strict'

import privacy from '../src/modules/memory-privacy/index.js'

function harness(previewPrivate, items) {
  const routes = new Map()
  const specifics = {
    settings: () => ({ previewPrivate }),
    route: (path, handler) => routes.set(path, handler),
    use: (name) => (name === 'memory' ? { list: () => items } : null),
    log: { info() {}, warn() {}, debug() {}, error() {} },
    core: { http: { body: async () => ({}) } },
  }
  const api = new Proxy(specifics, { get: (t, k) => (k in t ? t[k] : () => {}) })
  privacy.setup(api)
  return routes.get('/memory-privacy/list')({ query: { scope: '' } })
}

const leaky = (scope) => ({
  id: 'x1', scope, text: '主人在私聊说的秘密',
  title: '秘密标题', evidence: '2026-11-30 私聊原话', revision: '上一版写着别的秘密',
  history: [{ text: '更早的私聊原文', at: 1 }, { text: '再早的私聊原文', at: 2 }],
  hits: 3, at: 9,
})

test('C4：preview 关闭时私聊条目的 history/evidence/title/revision 一并打码', () => {
  const r = harness(false, [leaky('private:10000001')])
  assert.equal(r.ok, true)
  const m = r.items[0]
  const secret = /私聊原话|私聊原文|秘密标题|别的秘密|秘密/
  assert.equal(secret.test(m.text), false, `text 泄露：${m.text}`)
  assert.equal(secret.test(String(m.evidence || '')), false, `evidence 泄露：${m.evidence}`)
  assert.equal(secret.test(String(m.title || '')), false, `title 泄露：${m.title}`)
  assert.equal(secret.test(String(m.revision || '')), false, `revision 泄露：${m.revision}`)
  for (const h of m.history || []) {
    assert.equal(secret.test(String(h.text || '')), false, `history 泄露：${h.text}`)
  }
  assert.equal(m.hits, 3, '非内容字段（计数/时间）不该被清')
  assert.equal(m.at, 9)
})

test('C4：qzone 域条目（空间提炼）默认同样打码；global/group 原样', () => {
  const r = harness(false, [
    leaky('qzone:10000001'),
    { id: 'g1', scope: 'global', text: '全局事实', title: '', evidence: '', revision: '', history: [] },
    { id: 'p1', scope: 'group:777', text: '群里事实', title: '', evidence: '', revision: '', history: [] },
  ])
  const [z, g, p] = r.items
  assert.match(z.text, /不预览|已隐藏|私聊/, 'qzone 条目默认要打码')
  assert.equal(/空间原话|私聊原话/.test(String(z.evidence || '')), false, 'qzone 的 evidence 也要遮')
  assert.equal(g.text, '全局事实')
  assert.equal(p.text, '群里事实')
})

test('C4：previewPrivate=true 调试开关开 → 全字段原样（行为不缩水）', () => {
  const r = harness(true, [leaky('private:10000001')])
  const m = r.items[0]
  assert.equal(m.text, '主人在私聊说的秘密')
  assert.equal(m.evidence, '2026-11-30 私聊原话')
  assert.equal(m.title, '秘密标题')
  assert.equal(m.revision, '上一版写着别的秘密')
  assert.equal(m.history[0].text, '更早的私聊原文')
  assert.equal(r.preview, true)
})

// —— 审计整改 Batch 4（#295 review）：supersededText 遮蔽 ——
test('C4 整改：已替代条目的 supersededText 也要遮蔽（旧正文同为私聊内容）', () => {
  const leakySuperseded = {
    id: 's1', scope: 'private:10000001', text: '新说法', title: '', evidence: '', revision: '', history: [],
    supersededText: '这条以前写着：主人私下说过的秘密原文', invalidAt: 123,
  }
  const r = harness(false, [leakySuperseded])
  const m = r.items[0]
  assert.equal(/秘密原文/.test(String(m.supersededText || '')), false, `supersededText 泄露：${m.supersededText}`)
  const open = harness(true, [leakySuperseded])
  assert.equal(open.items[0].supersededText, leakySuperseded.supersededText, 'preview 开启时原样')
})
