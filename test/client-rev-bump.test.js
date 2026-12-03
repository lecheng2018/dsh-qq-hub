// 审计 C-1 / B2（前端侧）：所有直连 post('/save') 必须带并发版本号并处理 stale。
// 面板源码级接线断言（同 outbound-guard 的 SRC 风格）：散点保存一旦漏了 rev，
// 服务端版本闸就被旁路，「切模块开关→系统页保存→开关回跳」的事故会原样复活。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const SRC = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
const PAGE = SRC('../client/src/shell/page.js')
const MODULES = SRC('../client/src/views/modules.js')

test('page.js：主保存带 saveRev 并发号，409/stale 走刷新+改动回填而不是静默覆盖', () => {
  assert.match(PAGE, /const saveRevRef = useRef\(null\)/, '#294 整改：版本号必须有同步 ref')
  assert.match(PAGE, /post\('\/save',\s*\{\s*\.\.\.body,\s*rev:\s*saveRevRef\.current\s*\}\)/,
    'save() 从 ref 取并发版本号（闭包 st 过期会让同事件双 save 撞 409）')
  assert.match(PAGE, /saveRevRef\.current = r\.saveRev/, '回包（成功/部分成功）即时同步版本号')
  assert.match(PAGE, /r\.code === 'stale' \|\| r\.status === 409/, 'stale 要有专门分支')
  assert.match(PAGE, /rebaseDraft/, 'stale 且有本地改动：合并回填而不是静默保留旧 draft')
})

test('modules.js：直连 /save 全部收口到 saveCfg（带 rev + stale 处理）', () => {
  const direct = MODULES.match(/post\('\/save'/g) || []
  assert.equal(direct.length, 1, `modules.js 里 post('/save') 只应出现在 saveCfg 一处，实际 ${direct.length} 处`)
  assert.match(MODULES, /async function saveCfg[\s\S]*rev: st && st\.saveRev/, 'saveCfg 带版本号')
  assert.match(MODULES, /saveCfg[\s\S]*code === 'stale'[\s\S]*reload\(\)[\s\S]*return null/, 'stale：提示 + reload + 返回 null')
  const uses = MODULES.match(/await saveCfg\(/g) || []
  assert.ok(uses.length >= 6, `六处直连保存都要改用 saveCfg，实际 ${uses.length} 处`)
})

test('modules.js：需要版本号的组件都拿得到 st（props 链没断）', () => {
  assert.match(MODULES, /const props = \{ st, draft, setModules, toast/, 'ModuleRow 经 {...props} 拿 st')
  assert.match(MODULES, /function ModuleRow\(\{ m, st,/, 'ModuleRow 形参含 st')
  assert.match(MODULES, /function ExtPanel\(\{ m, st,/, 'ExtPanel 形参含 st')
  assert.match(MODULES, /<ExtPanel m=\{m\} st=\{st\}/, 'ExtPage 把 st 传进 ExtPanel')
})
