// 审计 S-6 / D2：图片解码像素上限（解压炸弹）。
// 10KB 的 PNG 头可以声明 100000×100000 画布——解码即 10G 像素，内存打爆。
// 修复三层：① 轻量尺寸头嗅探（PNG/JPEG/WebP VP8/VP8L/VP8X），已知超限直接拒；
// ② ffmpeg 解码器加 -max_pixels；③ sharp 传 limitInputPixels: 25_000_000。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { sniffImageDimensions, assertImageDecodable, MAX_IMAGE_PIXELS } from '../src/core/img.js'
import { shrinkWithSharp } from '../src/core/img.js'

const pngWithSize = (w, h) => {
  const b = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0)
  b.writeUInt32BE(13, 8); b.write('IHDR', 12)
  b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20)
  return b
}
const jpegWithSize = (w, h) => {
  const b = Buffer.alloc(24)
  b.writeUInt16BE(0xFFD8, 0)
  b.writeUInt16BE(0xFFC0, 2)
  b.writeUInt16BE(17, 4) // 段长
  b[6] = 8 // 精度
  b.writeUInt16BE(h, 7); b.writeUInt16BE(w, 9)
  return b
}
const webpVP8X = (w, h) => {
  const b = Buffer.alloc(30)
  b.write('RIFF', 0); b.writeUInt32LE(20, 4); b.write('WEBP', 8)
  b.write('VP8X', 12); b.writeUInt32LE(10, 16)
  b[20] = 0 // flags
  b.writeUIntLE(w - 1, 24, 3); b.writeUIntLE(h - 1, 27, 3)
  return b
}
const webpVP8 = (w, h) => {
  const b = Buffer.alloc(32)
  b.write('RIFF', 0); b.writeUInt32LE(12, 4); b.write('WEBP', 8)
  b.write('VP8 ', 12); b.writeUInt32LE(0, 16)
  b[20] = 0; b[21] = 0; b[22] = 0 // frame tag（关键帧）
  Buffer.from([0x9d, 0x01, 0x2a]).copy(b, 23) // sync code
  b.writeUInt16LE(w, 26); b.writeUInt16LE(h, 28)
  return b
}
const webpVP8L = (w, h) => {
  const b = Buffer.alloc(28)
  b.write('RIFF', 0); b.writeUInt32LE(8, 4); b.write('WEBP', 8)
  b.write('VP8L', 12); b.writeUInt32LE(4, 16)
  b[20] = 0x2f // signature
  const bits = ((h - 1) << 14) | (w - 1)
  b.writeUInt32LE(bits, 21)
  return b
}

test('D2：PNG/JPEG/WebP 尺寸头嗅探（三变体全覆盖）', () => {
  assert.deepEqual(sniffImageDimensions(pngWithSize(800, 600)), { width: 800, height: 600, format: 'png' })
  assert.deepEqual(sniffImageDimensions(jpegWithSize(1024, 768)), { width: 1024, height: 768, format: 'jpeg' })
  assert.deepEqual(sniffImageDimensions(webpVP8X(4000, 3000)), { width: 4000, height: 3000, format: 'webp' })
  assert.deepEqual(sniffImageDimensions(webpVP8(1920, 1080)), { width: 1920, height: 1080, format: 'webp' })
  assert.deepEqual(sniffImageDimensions(webpVP8L(2000, 1500)), { width: 2000, height: 1500, format: 'webp' })
  assert.equal(sniffImageDimensions(Buffer.from('GIF89a')), null, '认不出的格式不误判')
})

test('D2：assertImageDecodable——炸弹拒、正常放行、认不出不误杀', () => {
  assert.equal(MAX_IMAGE_PIXELS, 25_000_000)
  assert.throws(() => assertImageDecodable(pngWithSize(100000, 100000)), /像素|太大/)
  assert.throws(() => assertImageDecodable(webpVP8X(6000, 6000)), /像素|太大/, '36M > 25M')
  assert.doesNotThrow(() => assertImageDecodable(pngWithSize(4096, 4096)))
  assert.doesNotThrow(() => assertImageDecodable(jpegWithSize(5000, 4000))) // 20M ≤ 25M
  assert.doesNotThrow(() => assertImageDecodable(Buffer.from('不知道是什么')))
})

test('D2：imageToolBlock 入口先过像素闸（超大画布直接不带图，不进解码）', async () => {
  const { imageToolBlock } = await import('../src/core/img.js')
  const bomb = pngWithSize(100000, 100000)
  // 撑到触发缩图分支的体积（>maxBytes），头声明 10G 像素
  const big = Buffer.concat([bomb, Buffer.alloc(600 * 1024)])
  const out = await imageToolBlock({ get: () => null }, big, { maxBytes: 500 * 1024, log: { debug() {} } })
  assert.equal(out, null, '炸弹图只能得到 null（不带图）')
})

test('D2：sharp 走 limitInputPixels=25M；ffmpeg spawn 带 -max_pixels（源码契约）', () => {
  let seenOpts = null
  const fakeSharp = (buf, opts) => {
    seenOpts = opts
    return {
      rotate() { return this },
      resize() { return this },
      jpeg() { return this },
      async toBuffer() { return Buffer.from('x') },
    }
  }
  return shrinkWithSharp(fakeSharp, Buffer.from('img'), 1024).then((r) => {
    assert.ok(r, '假 sharp 正常出图')
    assert.equal(seenOpts?.limitInputPixels, 25_000_000, 'sharp 必须带 25M 像素闸')
    const src = readFileSync(new URL('../src/core/img.js', import.meta.url), 'utf8')
    assert.match(src, /'-max_pixels'/, 'ffmpeg 解码参数要带 -max_pixels')
  })
})

// —— 审计整改 Batch 5（#296 review）：小体积炸弹与 JPEG 填充字节 ——
test('整改 D2：≤maxBytes 的小体积 PNG 炸弹也必须被像素闸拦截', async () => {
  const { imageToolBlock } = await import('../src/core/img.js')
  // 24 字节的 IHDR 声明 99999×99999（远小于 500KB 阈值——旧实现只在超阈值分支才查像素）
  const bomb = pngWithSize(99999, 99999)
  const dsh = { get: () => ({ admitPromptContent: async () => [{ type: 'image', attachment: { ref: 'att-1' } }] }) }
  const out = await imageToolBlock(dsh, bomb, { maxBytes: 500 * 1024, log: { debug() {} } })
  assert.equal(out, null, '小体积大画布炸弹不得进入附件/解码通路（旧实现会直接登记）')
})

test('整改 D2：JPEG marker 游走跳过 0xFF 填充、遇 SOS/EOI 终止', () => {
  // 真实编码常见 SOI 后多枚 0xFF 填充再跟 APPn/SOF——旧游走按「b[i]===0xff」逐步 +2，
  // 遇到连续 0xFF 会错位漏掉 SOF 尺寸。
  const b = Buffer.alloc(40)
  b.writeUInt16BE(0xffd8, 0)
  b[2] = 0xff; b[3] = 0xff; b[4] = 0xff // 填充字节
  b[5] = 0xff; b[6] = 0xc0 // SOF0
  b.writeUInt16BE(17, 7)
  b[9] = 8
  b.writeUInt16BE(4096, 10); b.writeUInt16BE(3072, 12)
  const d = sniffImageDimensions(b)
  assert.deepEqual(d, { width: 3072, height: 4096, format: 'jpeg' }, `0xFF 填充须被跳过：${JSON.stringify(d)}`)
  // SOS 之后的熵数据里出现 0xFFC0 形态不得再被当 SOF
  const s = Buffer.alloc(32)
  s.writeUInt16BE(0xffd8, 0)
  s[2] = 0xff; s[3] = 0xc0; s.writeUInt16BE(17, 4); s[6] = 8; s.writeUInt16BE(100, 7); s.writeUInt16BE(200, 9)
  s[20] = 0xff; s[21] = 0xda // SOS：此后停扫
  s[22] = 0xff; s[23] = 0xc0
  const d2 = sniffImageDimensions(s)
  assert.equal(d2.width, 200, 'SOS 前的真实 SOF 生效')
})
