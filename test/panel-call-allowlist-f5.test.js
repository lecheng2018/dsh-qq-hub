// 审计 S-5 / F5：内置模块面板 call() 的跨路由白名单 + 全仓 panel.js 扫描门禁。
// 面板是同源同权限的 new Function 求值（不是沙箱）；内置模块面板 base 为空，
// 不拦的话任意 panel.js 能拼路径打别的模块甚至面板核心接口。
// 扩展面板带 /ext/<id> 前缀天然隔离，不受白名单约束。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { normalizePanelCall, isPanelCallAllowed, BUILTIN_PANEL_CALL_PREFIXES } from '../client/src/domain/panel-calls.js'

test('F5：路径规范化——拒穿越/协议相对/绝对 URL，去 query 比对', () => {
  assert.equal(normalizePanelCall('/memory/delete?id=1'), '/memory/delete')
  assert.equal(normalizePanelCall('/x#frag'), '/x')
  assert.equal(normalizePanelCall('../secret'), '', '相对穿越拒')
  assert.equal(normalizePanelCall('/a/../../b'), '', '含 .. 段拒')
  assert.equal(normalizePanelCall('//evil.example/x'), '', '协议相对拒')
  assert.equal(normalizePanelCall('http://evil.example/x'), '', '绝对 URL 拒')
  assert.equal(normalizePanelCall(''), '')
})

test('F5：白名单方向——登记前缀放行，越界核心路由拒绝', () => {
  assert.equal(isPanelCallAllowed('memory-privacy', '/memory-privacy/stats'), true)
  assert.equal(isPanelCallAllowed('memory-privacy', '/memory/delete'), true, '跨用主记忆库删除口是登记过的真实调用')
  assert.equal(isPanelCallAllowed('memory-privacy', '/token-usage/reset'), false, '不能借道别的模块')
  assert.equal(isPanelCallAllowed('memory-privacy', '/save'), false, '面板核心写接口绝对拒绝')
  assert.equal(isPanelCallAllowed('purpose', '/purpose/status'), true)
  assert.equal(isPanelCallAllowed('token-billing', '/token-usage'), true)
  assert.equal(isPanelCallAllowed('token-billing', '/token-usage/reset'), true)
  assert.equal(isPanelCallAllowed('no-list-mod', '/anything'), false, '未登记模块一律不放行')
})

test('F5 全仓扫描门禁：panel.js 用到的每个跨路由都已进白名单（面板零打断）', () => {
  const modsDir = fileURLToPath(new URL('../src/modules', import.meta.url))
  const hits = []
  for (const id of readdirSync(modsDir)) {
    let src
    try { src = readFileSync(`${modsDir}/${id}/panel.js`, 'utf8') } catch { continue }
    for (const m of src.matchAll(/call\(\s*'([^'?#]+)/g)) hits.push([id, m[1]])
  }
  assert.ok(hits.length >= 10, `应扫到内置面板的全部 call 路径，实际 ${hits.length}`)
  for (const [id, path] of hits) {
    const norm = normalizePanelCall(path)
    assert.notEqual(norm, '', `${id} panel.js 的 ${path} 规范化失败`)
    assert.equal(isPanelCallAllowed(id, norm), true, `${id} 的 ${path} 必须已在 BUILTIN_PANEL_CALL_PREFIXES 登记（否则面板打断）`)
  }
})

test('F5：ExtPanel 接线——call 走守卫 + 面板挂同源同权限警示（源码契约）', () => {
  const modules = readFileSync(new URL('../client/src/views/modules.js', import.meta.url), 'utf8')
  assert.match(modules, /normalizePanelCall/, 'ExtPanel 引入路径规范化')
  assert.match(modules, /isPanelCallAllowed/, '内置模块过白名单')
  assert.match(modules, /\/ext\/' \+ m\.id[\s\S]{0,400}isPanelCallAllowed|base === ''[\s\S]{0,400}isPanelCallAllowed/, '仅内置（无前缀）路径需要白名单')
  assert.match(modules, /同源同权限|不是沙箱|非沙箱/, '面板要如实提示权限模型（不伪称沙箱）')
  const api = readFileSync(new URL('../src/modules/API.md', import.meta.url), 'utf8')
  assert.match(api, /同源同权限|不是沙箱|非沙箱/, 'API.md 同步写明权限模型')
  assert.match(api, /BUILTIN_PANEL_CALL_PREFIXES|跨路由白名单/, 'API.md 写明内置面板 call 白名单约束')
  assert.ok(Object.keys(BUILTIN_PANEL_CALL_PREFIXES).length >= 3)
})

// —— 审计整改 Batch 6（#297 review）：反斜杠/编码穿越与段边界 ——
test('整改 F5：反斜杠、控制字符、%2e 变形、协议相对一律拒绝', () => {
  assert.equal(normalizePanelCall('/memory-privacy/..\\..\\save'), '', '反斜杠穿越拒')
  assert.equal(normalizePanelCall('/..\\..\\save'), '')
  assert.equal(normalizePanelCall('/\\evil.example/x'), '', '反斜杠打头形态拒')
  assert.equal(normalizePanelCall('/%2e%2e/save'), '', 'URL 编码的 .. 拒')
  assert.equal(normalizePanelCall('/a%00b'), '', '解码出控制字符拒')
  assert.equal(normalizePanelCall('/memory-privacy/list?scope=x'), '/memory-privacy/list', '正常带 query 仍可')
})

test('整改 F5：前缀匹配按路径段边界（/token-usage 不得放行 /token-usage-evil）', () => {
  assert.equal(isPanelCallAllowed('token-billing', '/token-usage'), true)
  assert.equal(isPanelCallAllowed('token-billing', '/token-usage/reset'), true)
  assert.equal(isPanelCallAllowed('token-billing', '/token-usage-evil'), false, '段边界！')
  assert.equal(isPanelCallAllowed('memory-privacy', '/memory-privacy/list'), true)
  assert.equal(isPanelCallAllowed('memory-privacy', '/memory-privacy-evil/stats'), false)
})

test('整改 F5：ExtPanel 用规范后的安全路径发请求，不拼原始 p（源码契约）', () => {
  const modules = readFileSync(new URL('../client/src/views/modules.js', import.meta.url), 'utf8')
  assert.match(modules, /const target = safePanelPath\(p\)[\s\S]{0,700}get\(base \+ target\)/, '请求 URL 由净化后的安全路径构成')
  assert.doesNotMatch(modules, /body === undefined \? get\(base \+ p\)/, '不得再把未处理的 p 直接拼 URL')
})

test('整改 F1：慢接口调用点补全 timeoutMs（voice/install、asr-test、extract、backfill、rebuild、diary/run）', () => {
  const voice = readFileSync(new URL('../client/src/views/voice.js', import.meta.url), 'utf8')
  assert.match(voice, /post\('\/voice\/install'[^)]*\{[^}]*timeoutMs: 1\d{5}/, '/voice/install 120s')
  assert.match(voice, /post\('\/voice\/asr-test'[\s\S]{0,120}timeoutMs/, '/voice/asr-test 放宽')
  const mem = readFileSync(new URL('../client/src/views/memory.js', import.meta.url), 'utf8')
  assert.match(mem, /post\('\/memory\/extract'[^)]*\{[^}]*timeoutMs/, '/memory/extract 放宽')
  assert.match(mem, /post\('\/memory\/vector\/backfill'[^)]*\{[^}]*timeoutMs/, 'backfill 放宽')
  assert.match(mem, /post\('\/profiles\/rebuild'[\s\S]{0,80}timeoutMs/, 'rebuild 放宽')
  const diary = readFileSync(new URL('../client/src/views/diary.js', import.meta.url), 'utf8')
  assert.match(diary, /post\('\/diary\/run'[\s\S]{0,40}timeoutMs/, 'diary/run 放宽')
})
