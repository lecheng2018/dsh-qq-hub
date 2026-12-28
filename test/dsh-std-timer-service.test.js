// DSH 0.4.0-alpha.2 把 timer 服务键从 `timer` 改成 `std:timer`：inject 里写死任一个都会在
// 另一侧宿主上永远 pending（0.4.0-rc.1 上 qq-hub 卡在 waiting for service: timer）。
// 插件不该依赖这个会改名的服务：看门狗/孤儿巡检直接用原生定时器，随 ctx.effect 清理。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createHostEffects } from '../src/host/effects.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const noopLog = { info() {}, warn() {}, debug() {}, error() {}, child: () => noopLog }

test('host.js 的 inject 不写死 timer / std:timer 服务键', () => {
  const line = readFileSync(join(ROOT, 'src/host.js'), 'utf8').split('\n').find((l) => l.trim().startsWith('export const inject'))
  assert.ok(line, 'host.js 应有 inject 声明')
  assert.equal(/['"](?:std:)?timer['"]/.test(line), false, `inject 不能写死 timer/std:timer：${line}`)
})

test('effects.js 不再调用 ctx.interval（改用原生定时器）', () => {
  const source = readFileSync(join(ROOT, 'src/host/effects.js'), 'utf8')
  assert.equal(source.includes('ctx.interval('), false, 'effects.js 不应再调用 ctx.interval')
})

test('看门狗与孤儿巡检在没有 ctx.interval 的宿主上也能装上并清理定时器', () => {
  const cleanups = []
  const ctx = {
    effect(fn) {
      const d = fn()
      if (typeof d === 'function') cleanups.push(d)
      return d
    },
  }
  const realSetInterval = globalThis.setInterval
  let intervals = 0
  globalThis.setInterval = (...args) => {
    intervals++
    const t = realSetInterval(...args)
    t.unref?.()
    return t
  }
  try {
    const effects = createHostEffects({
      ctx,
      logger: noopLog,
      log: noopLog,
      getConfig: () => ({ orphanSweep: { enabled: true, intervalHours: 6 } }),
      hub: { sweepOrphanSessions: async () => ({ scanned: 0, archived: 0, skipped: 0 }) },
      mods: null,
      use: () => null,
      snowluma: { detect: () => ({ installed: false }) },
      onebot: { state: 'stopped', start() {}, stop() {} },
      gatewayState: {},
      interactions: {},
      chatKeyOfSession: () => '',
      onSessionEvent: () => {},
    })
    effects.installWatchdog()
    effects.installOrphanSweeper()
    assert.ok(intervals >= 2, `应创建看门狗与巡检两个定时器，实际 ${intervals}`)
  } finally {
    globalThis.setInterval = realSetInterval
    for (const cleanup of cleanups) {
      try { cleanup() } catch { /* 清理失败不影响测试结论 */ }
    }
  }
})
