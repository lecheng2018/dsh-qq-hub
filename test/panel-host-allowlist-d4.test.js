// 审计 S-4 / D4：面板 Host 白名单收紧。
// 旧逻辑 net.isIP(name) => true 是无条件洞开：rebinding 到任意 IP 都能过。
// 新逻辑：回环 + 本机网卡 IP 恒放行；其余 IP 字面量由 config.security.panel.allowLanIps
// （默认 true，老部署零打扰）决定；关掉后必须显式登记 allowedHosts。
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createPanelGuard } from '../src/host/panel/guard.js'
import { normalize } from '../src/core/config.js'

const NIC = { eth0: [{ address: '192.168.66.2' }, { address: 'fe80::dead' }], lo: [{ address: '127.0.0.1' }] } // pii-scan:ignore

function mk(cfg = { security: { panel: { allowedHosts: [], allowLanIps: true } } }, netIf = NIC) {
  const guard = createPanelGuard({ getConfig: () => cfg, log: null, prefix: '/qq-hub/api', networkInterfaces: () => netIf })
  return (host) => guard.check({ method: 'GET', url: '/qq-hub/api/state', headers: { host } })
}

test('D4：回环名与任意 127.x / ::1 恒放行；未登记域名照旧拒', () => {
  const hit = mk()
  for (const h of ['localhost:5666', '127.0.0.1:5666', '127.9.9.9:5666', '[::1]:5666']) {
    assert.equal(hit(h).ok, true, `${h} 应放行`)
  }
  assert.equal(hit('evil.example:5666').ok, false, '未登记域名必须拒')
})

test('D4：allowLanIps 默认开——局域网 IP 字面量放行（老部署零打扰）', () => {
  const hit = mk({ security: { panel: { allowedHosts: [] } } })
  assert.equal(hit('10.10.10.77:5666').ok, true) // pii-scan:ignore
  assert.equal(hit('[::ffff:10.10.10.77]:5666').ok, true) // pii-scan:ignore
})

test('D4：allowLanIps 关掉——非本机 IP 拒，本机网卡 IP 仍放行，登记后恢复', () => {
  const strict = mk({ security: { panel: { allowedHosts: [], allowLanIps: false } } })
  const r = strict('10.10.10.77:5666') // pii-scan:ignore
  assert.equal(r.ok, false, '关掉局域网 IP 后 foreign IP 必须 403')
  assert.equal(r.code, 403)
  assert.equal(strict('192.168.66.2:5666').ok, true, '本机网卡 IP 不受开关影响') // pii-scan:ignore
  const registered = mk({ security: { panel: { allowedHosts: ['10.10.10.77', 'nas.home'], allowLanIps: false } } }) // pii-scan:ignore
  assert.equal(registered('10.10.10.77:5666').ok, true, '显式登记的 IP 放行') // pii-scan:ignore
  assert.equal(registered('nas.home:80').ok, true, '显式登记的域名放行')
})

test('D4：拿不到网卡时 fail-closed（只认回环与登记项）', () => {
  const hit = mk({ security: { panel: { allowedHosts: [], allowLanIps: false } } }, () => { throw new Error('boom') })
  assert.equal(hit('192.168.66.2:5666').ok, false, '网卡不可用时连本机 IP 也不放行（fail-closed）') // pii-scan:ignore
  assert.equal(hit('127.0.0.1:5666').ok, true)
})

test('D4：config 默认值与归一化（只新增 security.panel.allowLanIps，默认 true）', () => {
  const n = normalize({})
  assert.equal(n.security.panel.allowLanIps, true, '默认开')
  assert.equal(normalize({ security: { panel: { allowLanIps: false } } }).security.panel.allowLanIps, false)
  assert.equal(normalize({ security: { panel: { allowLanIps: 'nope' } } }).security.panel.allowLanIps, true, '脏值回落默认（bool 口径）')
})

// —— 审计整改 Batch 5（#296 review）：allowLanIps 语义收紧为「仅局域网段」——
test('整改 D4：默认配置放行私网 IP，但公网 IP 字面量也必须 403（旧实现一律放行）', () => {
  const hit = mk({ security: { panel: { allowedHosts: [] } } }) // allowLanIps 默认 true
  assert.equal(hit('10.10.10.77:5666').ok, true, 'RFC1918 私网照常放行（默认语义保持）') // pii-scan:ignore
  assert.equal(hit('172.20.3.4:5666').ok, true, '172.16/12 放行') // pii-scan:ignore
  assert.equal(hit('192.168.1.9:5666').ok, true, '192.168/16 放行') // pii-scan:ignore
  assert.equal(hit('169.254.10.10:5666').ok, true, '链路本地放行') // pii-scan:ignore
  assert.equal(hit('fd12:3456:789a::1:5666').ok, true, 'IPv6 ULA 放行') // pii-scan:ignore
  assert.equal(hit('[::ffff:10.10.10.77]:5666').ok, true, 'v4-mapped 私网放行') // pii-scan:ignore
  const pub = hit('203.0.113.5:5666')
  assert.equal(pub.ok, false, `公网 IP 默认必须拒：${JSON.stringify(pub)}`)
  assert.equal(pub.code, 403)
  assert.equal(hit('8.8.8.8:5666').ok, false, 'DNS 公网 IP 拒')
  // 关掉开关后公网同样拒（开关只影响局域网段语义不变）
  const strict = mk({ security: { panel: { allowedHosts: [], allowLanIps: false } } })
  assert.equal(strict('203.0.113.5:5666').ok, false)
  // 公网 IP 显式登记后放行
  assert.equal(mk({ security: { panel: { allowedHosts: ['203.0.113.5'] } } })('203.0.113.5:5666').ok, true)
})

test('整改 D4：本机网卡 v4-mapped / zone suffix 形态归一后匹配', () => {
  const nic = { eth0: [{ address: '172.16.0.9' }, { address: 'fe80::1%eth0' }] } // pii-scan:ignore
  const hit = mk({ security: { panel: { allowedHosts: [], allowLanIps: false } } }, nic)
  assert.equal(hit('172.16.0.9:5666').ok, true, '网卡 v4 命中') // pii-scan:ignore
  assert.equal(hit('[::ffff:172.16.0.9]:5666').ok, true, '网卡 v4 的 mapped 形态也命中') // pii-scan:ignore
  assert.equal(hit('[fe80::1]:5666').ok, true, '网卡 link-local 去 zone 后命中')
})
