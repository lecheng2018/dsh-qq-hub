import { segmentBytes, fetchImage } from '../core/net.js'
import { mimeOf } from './inbound.js'

const MAX_BYTES = 8 * 1024 * 1024

export function createInboundImages({ onebot, dsh, log } = {}) {
  async function bytesOf(seg) {
    const buf = await segmentBytes(seg, onebot, { maxBytes: MAX_BYTES })
    const mediaType = mimeOf(buf)
    if (!mediaType.startsWith('image/')) throw new Error(`不是支持的图片类型（${buf.length} 字节，头 ${buf.slice(0, 12).toString('hex')}）`)
    return { data: buf.toString('base64'), mediaType }
  }

  // 审计 S02：广告位式的 `fetch(url)` 换成统一出口 fetchImage。
  // 过去这里裸 fetch：允许自动跳转、在完整 arrayBuffer() 之后才查大小 —— 网关给的
  // 半可信地址可以把我们带去内网（SSRF），也能用一个不限长的响应把内存吃光。
  // fetchImage 已经做过 assertPublicUrl（逐跳）、redirect:'manual'、流式累计上限即取消，
  // 这里只是复用它，不另起一套策略（两套策略迟早会漂）。
  async function admitBytes(url) {
    const maxBytes = 10 * 1024 * 1024
    const buf = await fetchImage(url, { maxBytes, timeoutMs: 15000 })
    if (!buf.length) throw new Error('下载到 0 字节')
    const mediaType = mimeOf(buf)
    // 审计 T3.10：HTTP 200 也可能是 HTML/JSON 错误页（登录墙、风控页）。过去只查字节数，
    // 错误页会被当成图片塞给模型（轻则整轮失败，重则把页面内容当「图」记进上下文）。
    if (!String(mediaType || '').startsWith('image/')) {
      throw new Error(`不是支持的图片类型（${buf.length} 字节，头 ${buf.slice(0, 12).toString('hex')}）`)
    }
    return { data: buf.toString('base64'), mediaType }
  }

  async function load(msg) {
    const images = []
    let failed = 0
    const segments = [...(msg.stickers || []), ...(msg.images || [])].slice(0, 4)
    for (const seg of segments) {
      try {
        images.push(await bytesOf(seg))
      } catch (error) {
        failed++
        log?.warn?.(`${msg.chatId} 图片读取失败：${error.message}`)
      }
    }
    return { images, failed }
  }

  function attachments() {
    try { return dsh?.get?.('attachments') ?? null } catch { return null }
  }

  async function admit(content, { onImageAdmission } = {}) {
    if (!content.some((block) => block.type === 'image')) return content
    const hydrated = []
    const sources = []
    for (const block of content) {
      if (block.type !== 'image') {
        hydrated.push(block)
        continue
      }
      try {
        const image = block.data
          ? { data: String(block.data), mediaType: String(block.mediaType || 'image/png') }
          : await admitBytes(String(block.url || ''))
        const hydratedBlock = { type: 'image', ...image, name: 'qq-image' }
        hydrated.push(hydratedBlock)
        sources.push({ source: block, hydrated: hydratedBlock })
      } catch (error) {
        log?.debug?.(`图片下载失败，本轮按看不了图处理：${error?.message || error}`)
        hydrated.push({ type: 'text', text: '（对方发来一张图片，但本机没能把它下载下来，这轮看不到）' })
        try { onImageAdmission?.({ source: block, consumed: false, imageBlock: null }) } catch {}
      }
    }
    if (!sources.length) return hydrated
    const service = attachments()
    if (service && typeof service.admitPromptContent === 'function') {
      try {
        const admitted = await service.admitPromptContent(hydrated)
        const imageBlocks = admitted.filter((block) => block?.type === 'image')
        if (imageBlocks.length === sources.length) {
          for (let i = 0; i < sources.length; i++) {
            try { onImageAdmission?.({ source: sources[i].source, consumed: true, imageBlock: imageBlocks[i] }) } catch {}
          }
        } else {
          for (const item of sources) {
            const matched = admitted.find((block) => block === item.hydrated)
            const uncertain = imageBlocks.length > 0 && !matched
            try { onImageAdmission?.({ source: item.source, consumed: Boolean(matched), imageBlock: matched || null, uncertain }) } catch {}
          }
        }
        return admitted
      } catch (error) {
        log?.debug?.(`图片没登记成附件，本轮按看不了图处理：${error?.message || error}`)
      }
    }
    for (const item of sources) {
      try { onImageAdmission?.({ source: item.source, consumed: false, imageBlock: null }) } catch {}
    }
    const text = hydrated.filter((block) => block.type !== 'image').map((block) => block.text ?? '').join('\n').trim()
    const note = '（对方发来一张图片，但本机没能把它登记成附件，本轮按看不到图处理）'
    return [{ type: 'text', text: `${text ? text + '\n' : ''}${note}` }]
  }

  return {
    load,
    admit,
    read: (block) => block.data
      ? { data: String(block.data), mediaType: String(block.mediaType || 'image/png') }
      : admitBytes(String(block.url || '')),
  }
}
