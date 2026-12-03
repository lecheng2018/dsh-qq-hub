// 审计 S-2 / A3：sendVoiceFile 必须过「目录白名单 + 大小上限」，且 assertSendableFile
// 绝不含 files.enabled 判断——关掉面板「发文件」不能误伤语音条。
// 计划验收点：api.sendVoiceFile('/etc/passwd') 与 api.sendImage('/etc/passwd') 被拒；
// 内部缓存目录（voice-cache / modules-data…）豁免，核心 TTS 落盘不误伤。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_QQ_HUB_DATA_DIR = mkdtempSync(join(tmpdir(), 's2-data-'))

const { createOutboundFiles, assertSendableFile, internalCacheRoots } = await import('../src/chat/outbound-files.js')
const { dataDir } = await import('../src/core/store.js')

function harness(filesCfg = { enabled: false, dirs: [], maxMB: 50 }) {
  const ws = mkdtempSync(join(tmpdir(), 's2-ws-'))
  const sent = []
  const cfg = { enabled: true, dryRun: false, workspaceDir: ws, files: filesCfg }
  const files = createOutboundFiles({
    getConfig: () => cfg,
    log: { info() {}, warn() {} },
    outbox: { request: async (a) => { sent.push(a); return { state: 'sent', raw: { ok: 1 } } } },
    sendSegments: async (chatId, segs, note) => { sent.push({ chatId, segs, note }); return { ok: 1 } },
  })
  return { files, sent, ws }
}

test('语音条：工作区内文件放行——即使面板「发文件」是关的（红线：不含 files.enabled）', async () => {
  const { files, sent, ws } = harness({ enabled: false, dirs: [], maxMB: 50 })
  const wav = join(ws, 'hello.wav')
  writeFileSync(wav, Buffer.alloc(2048, 7))
  await files.sendVoiceFile('private:10001', wav, '[语音]')
  assert.equal(sent.length, 1, 'files.enabled=false 时语音条仍要发出去')
  assert.equal(sent[0].segs[0].type, 'record')
})

test('语音条：允许目录之外的系统路径被拒', async () => {
  const { files, sent } = harness()
  await assert.rejects(() => files.sendVoiceFile('private:10001', '/etc/passwd'), /不在允许发送的目录里/)
  assert.equal(sent.length, 0, '被拒的语音不能真的发给网关')
})

test('语音条：内部缓存目录（voice-cache / modules-data）豁免，不误伤核心 TTS', async () => {
  const { files, sent } = harness()
  const cache = dataDir('voice-cache')
  mkdirSync(cache, { recursive: true })
  const cached = join(cache, 'tts.mp3')
  writeFileSync(cached, Buffer.alloc(1024, 7))
  await files.sendVoiceFile('private:10001', cached)
  assert.equal(sent.length, 1, 'voice-cache 的文件必须放行')
  const mdir = dataDir('modules-data', 'probe')
  mkdirSync(mdir, { recursive: true })
  const mv = join(mdir, 'v.ogg')
  writeFileSync(mv, Buffer.alloc(512, 7))
  await files.sendVoiceFile('private:10001', mv)
  assert.equal(sent.length, 2, 'modules-data 的文件必须放行')
})

test('语音条：10MB 硬顶——files.maxMB=50 也不能放宽（防整部电影塞进语音条）', async () => {
  const { files, sent, ws } = harness({ enabled: true, dirs: [], maxMB: 50 })
  const big = join(ws, 'big.wav')
  writeFileSync(big, Buffer.alloc(10 * 1024 * 1024 + 1, 7))
  try {
    await assert.rejects(() => files.sendVoiceFile('private:10001', big), /太大/)
    assert.equal(sent.length, 0)
  } finally { rmSync(big, { force: true }) }
})

test('assertSendableFile：允许目录解析为空时 fail-closed', () => {
  const ws = mkdtempSync(join(tmpdir(), 's2-ws2-'))
  const f = join(ws, 'a.bin')
  writeFileSync(f, Buffer.alloc(8))
  const cfg = { workspaceDir: ws, files: { enabled: true, dirs: [], maxMB: 1 } }
  assert.throws(() => assertSendableFile(cfg, f, { maxBytes: 1024, roots: [] }), /没有可发送的目录/)
  // 正常路径（内部缓存豁免可见性）：显式 roots 含所在目录时放行
  assert.doesNotThrow(() => assertSendableFile(cfg, f, { maxBytes: 1024, roots: internalCacheRoots().concat(realpathSync(ws)) }))
})
