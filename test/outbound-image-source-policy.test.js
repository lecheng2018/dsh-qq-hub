// 审计 S01 的回归锁：
// 模型回复里的图片来源不能当成本机路径去读。
//
// 攻击面：模型输出 `![](/etc/passwd)` → reply.js 解析成 image 条目 →
// reply-delivery → outbound.sendImage → fetchImage(..., { allowLocal: true })
// → net.js 的 readFileSync(p)。整条路绕开了文件工具的目录白名单，且发生在投递之前。
//
// 修复：模型回复这条通路只接受 http(s) 与 base64。本机文件要么来自扩展/模块的
// 显式调用（那里自己传 allowLocal），要么来自入站媒体缓存句柄，都不走这条。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, writeFileSync, rmSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createOutbound } from '../src/chat/outbound.js'
import { parseReply } from '../src/chat/reply.js'
import { dataDir } from '../src/core/store.js'

const log = { info() {}, warn() {}, debug() {} }

function outboundFixture() {
  const sent = []
  const outbox = {
    request: async (req) => { sent.push(req); return { state: 'sent', raw: { message_id: 1 } } },
    reserve: () => ({ ticket: 't', release() {} }),
  }
  const outbound = createOutbound({
    getConfig: () => ({
      ownerQQ: '1', botQQ: '2', enabled: true, dryRun: false,
      stickers: { enabled: false, faces: false },
      voice: { enabled: false },
    }),
    log,
    onebot: { call: async () => [] },
    outbox,
    groups: { cachedMembers: () => [{}], setMembers() {}, staleMembers: () => [], refs: () => ({}) },
    stickers: { match: () => null, markUsed() {}, segmentFor: () => null },
    tts: {},
    interaction: { facesUsed: () => new Set(), rememberFaces() {} },
    onStats() {},
  })
  return { outbound, sent }
}

test('S01 · parseReply 确实会把 ![](路径) 解析成 image 条目（攻击面存在）', () => {
  // 先钉住上游事实：不修的话模型输出就是这么变成 image 条目的。
  const r = parseReply('看这个![](/etc/passwd)')
  assert.ok(
    r.items.some((i) => i.kind === 'image' && i.value === '/etc/passwd'),
    JSON.stringify(r.items),
  )
})

test('S01 · sendImage 拒绝本机绝对路径，不读文件', async () => {
  const { outbound, sent } = outboundFixture()
  const result = await outbound.sendImage('private:1', '/etc/passwd')
  assert.equal(result, null, '必须发不出去')
  assert.equal(sent.length, 0, '不得产生任何出站请求')
})

test('S01 · sendImage 拒绝 Windows 绝对路径', async () => {
  const { outbound, sent } = outboundFixture()
  const result = await outbound.sendImage('private:1', 'C:\\Windows\\win.ini')
  assert.equal(result, null)
  assert.equal(sent.length, 0)
})

test('S01 · sendImage 拒绝 file:// 与相对路径', async () => {
  const { outbound, sent } = outboundFixture()
  assert.equal(await outbound.sendImage('private:1', 'file:///etc/passwd'), null)
  assert.equal(await outbound.sendImage('private:1', '../../etc/passwd'), null)
  assert.equal(sent.length, 0)
})

test('S01 · sendMixed 里的 image part 同样拒绝本机路径', async () => {
  const { outbound, sent } = outboundFixture()
  // mixed 里只有一个不可发的图片 part：整泡没有可发内容，不应产生出站请求
  const result = await outbound.sendMixed('private:1', [{ kind: 'image', value: '/etc/passwd' }], null, [], 'u1')
  assert.equal(sent.length, 0, '不得把本机文件发出去')
  assert.ok(result === null || result === undefined || sent.length === 0)
})

test('S01 · base64:// 与 http(s) 仍然可用（正常业务不受影响）', async () => {
  const { outbound } = outboundFixture()
  // base64 是最常用的一条（很多来源已经是 base64）：不应该被拦住
  const b64 = await outbound.sendImage('private:1', 'base64://' + Buffer.from('hello').toString('base64'))
  assert.ok(b64, 'base64 图片必须能发出去')
})

test('S01 · 不存在的本机路径也不泄露"文件存在与否"', async () => {
  const dir = mkdtempSync(join(tmpdir(), 's01-'))
  try {
    const real = join(dir, 'secret.txt')
    writeFileSync(real, 'TOP-SECRET')
    const { outbound, sent } = outboundFixture()
    // 存在与不存在必须给出同样的结果（都发不出去），否则可被当探测手段
    const a = await outbound.sendImage('private:1', real)
    const b = await outbound.sendImage('private:1', join(dir, 'nope.txt'))
    assert.equal(a, null)
    assert.equal(b, null)
    assert.equal(sent.length, 0)
    assert.ok(existsSync(real), '文件本身不应被删除或改写')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('P2 · 显式传 allowLocal: true 或通过模块发送桥发送本机图片继续可用', async () => {
  // 审计 S-2 后 allowLocal 的契约是「面板允许目录 + 内部缓存豁免」，不再是任意本机路径：
  // 用例落在豁免的 modules-data 缓存里，发送语义与断言和旧版完全一致。
  const dir = join(dataDir('modules-data'), 'bridge-img-probe')
  mkdirSync(dir, { recursive: true })
  try {
    const pngPath = join(dir, 'test.png')
    writeFileSync(pngPath, Buffer.from('FAKE-PNG-DATA'))
    const { outbound, sent } = outboundFixture()

    // 1. outbound.sendImage 显式传 allowLocal: true 可以发送
    const directResult = await outbound.sendImage('private:1', pngPath, null, null, { allowLocal: true })
    assert.ok(directResult, '显式 allowLocal 应返回回执')
    assert.equal(sent.length, 1)
    assert.match(sent[0].segments[0].data.file, /^base64:\/\//)

    // 2. 经过 createModuleSendBridge 模块通道调用
    const { createModuleSendBridge } = await import('../src/host/module-send-bridge.js')
    const bridgeSent = []
    const bridgeOutbox = {
      request: async (req) => { bridgeSent.push(req); return { state: 'sent', gatewayMessageId: 2 } },
    }
    const bridgeHub = {
      sendImage: (chatId, src, replyId, userId, opts) => outbound.sendImage(chatId, src, replyId, userId, { allowLocal: true, ...opts }),
    }
    const bridge = createModuleSendBridge({ hub: bridgeHub, outbox: bridgeOutbox, log, unified: false })
    const bridgeResult = await bridge.sendImage('private:1', pngPath)
    assert.ok(bridgeResult, '模块桥接 sendImage 必须成功')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
// —— 审计整改 Batch 2（#293 review）：file:// URI 不再是本机闸的旁路；TOCTOU 收口 ——
const SRC = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('整改 S-2：file:///etc/passwd 经 allowLocal 也必须被目录闸拒绝', async () => {
  const { outbound, sent } = outboundFixture()
  const r = await outbound.sendImage('private:1', 'file:///etc/passwd', null, null, { allowLocal: true })
  assert.equal(r, null, 'file:// 越界路径不能当图发')
  assert.equal(sent.length, 0, '被拒的请求绝不能到达网关')
})

test('整改 S-2：豁免目录内的 file:// 正常发送（闸不误伤内部缓存）', async () => {
  const dir = dataDir('imagegen')
  mkdirSync(dir, { recursive: true })
  const png = join(dir, 'probe-file.png')
  writeFileSync(png, Buffer.from('89504e470d0a1a0a', 'hex'))
  const { outbound, sent } = outboundFixture()
  const r = await outbound.sendImage('private:1', 'file://' + png, null, null, { allowLocal: true })
  assert.ok(r, '内部缓存的 file:// 应正常发送')
  assert.match(JSON.stringify(sent[0]), /base64:\/\//)
  rmSync(png, { force: true })
})

test('整改 S-2：TOCTOU 收口——hub.sendImage 校验后用 realPath 读盘（源码契约）', () => {
  const SRC_OUT = SRC('../src/chat/outbound.js')
  assert.match(SRC_OUT, /resolveLocalFileInput/, '识别绝对路径与 file:// 两种本机形态')
  assert.match(SRC_OUT, /assertSendableFile\(getConfig\(\), localInput,[\s\S]{0,160}(realPath|= src)/, '取用校验后的真实路径')
  const FILES = SRC('../src/chat/outbound-files.js')
  assert.match(FILES, /if \(!roots\.length \|\| !insideRoots\(/, 'sendFile base64 重试分支：空允许目录 fail-closed')
})
