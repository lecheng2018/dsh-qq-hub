import { readFileSync, existsSync, statSync, realpathSync } from 'node:fs'
import { basename, resolve, relative, isAbsolute, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseChatKey } from './chat-key.js'
import { workspaceDirOf } from './workspace.js'
import { fetchImage } from '../core/net.js'
import { dataDir } from '../core/store.js'

const FILE_TIMEOUT_MS = 120_000
const FILE_BASE64_MAX = 30 * 1024 * 1024
const isExternalFile = (src) => /^(https?:\/\/|base64:\/\/)/i.test(src)

/**
 * 识别「本机文件输入」并归一为绝对路径：裸绝对路径原样返回；file:// URI 解码成本地路径；
 * http(s)/base64 与其它非本机形态返回 null（交回网络分支处理）。
 * 审计整改（#293 review）：file:// 曾是目录闸的旁路（isAbsolute 判不住它），必须与
 * 绝对路径走同一套 assertSendableFile；解码失败按 fail-closed 抛错。
 */
export function resolveLocalFileInput(src) {
  const s = String(src ?? '').trim()
  if (!s || isExternalFile(s)) return null
  if (/^file:\/\//i.test(s)) {
    try { return fileURLToPath(s) } catch (error) {
      const e = new Error(`不合法的 file:// 地址：${error.message}`); e.statusCode = 400; throw e
    }
  }
  if (isAbsolute(s) || /^[a-zA-Z]:[\\/]/.test(s)) return s
  return null
}
const fileLabel = (name, src) => String(name || '').trim() || basename(src.split(/[?#]/)[0]) || '文件'

/**
 * 允许目录一律取「真实规范路径」（解开中间层软链接）；根目录还不存在时退回字面解析。
 * 用字面路径比较就等于把软链接当成目录内的文件（缺陷：软链接可指向任意敏感文件）。
 */
export function fileRootsOf(cfg) {
  return [workspaceDirOf(cfg), ...(Array.isArray(cfg?.files?.dirs) ? cfg.files.dirs : [])].filter(Boolean).map((dir) => {
    try { return realpathSync(String(dir)) } catch { try { return resolve(String(dir)) } catch { return '' } }
  }).filter(Boolean)
}

// 审计 S-2（2026-12-02）：宿主自己写的缓存目录（TTS 落盘、生图、表情、浏览器截图、
// 模块数据）允许直接发/读；用户绝对路径必须落在面板允许目录。assertSendableFile
// 刻意**不含 files.enabled 判断**——面板关掉「发文件」只该拦文件，不该误伤语音条。
export const INTERNAL_CACHE_DIRS = ['voice-cache', 'voice-rvc', 'imagegen', 'stickers', 'tmp', 'browser', 'modules-data']

export function internalCacheRoots() {
  const out = []
  for (const name of INTERNAL_CACHE_DIRS) {
    try {
      const d = dataDir(name)
      try { out.push(realpathSync(d)) } catch { try { out.push(resolve(d)) } catch { /* 拿不到就少一个豁免根 */ } }
    } catch { /* 测试隔离缺 env 时 dataDir 会抛：跳过该缓存目录 */ }
  }
  return out
}

/**
 * 本机文件发送前的统一闸：绝对路径 + 存在 + 是文件 + 目录白名单 + 大小上限。
 * roots 不传时默认「面板允许目录 + 内部缓存目录」；显式传 [] 视为无可用目录（fail-closed）。
 * @returns {{ size: number, realPath: string }} 校验后的真实路径（供读盘，防 TOCTOU）
 */
export function assertSendableFile(cfg, src, { maxBytes, roots } = {}) {
  const s = String(src ?? '').trim()
  if (!isAbsolute(s)) throw new Error('要发本机文件得给绝对路径')
  if (!existsSync(s)) throw new Error(`找不到这个文件：${s}`)
  const stat = statSync(s)
  if (!stat.isFile()) throw new Error(`这不是文件：${s}`)
  const dirs = roots || [...fileRootsOf(cfg), ...internalCacheRoots()]
  if (!dirs.length) throw new Error('没有可发送的目录：工作区与内部缓存都不可用（面板「聊天」页 → 发文件 可以加目录）')
  if (!insideRoots(s, dirs)) throw new Error('这个文件不在允许发送的目录里（面板「聊天」页 → 发文件 可以加目录）')
  if (Number.isFinite(maxBytes) && stat.size > maxBytes) {
    throw new Error(`文件太大（${(stat.size / 1024 / 1024).toFixed(1)} MB），上限 ${Math.round(maxBytes / 1024 / 1024)} MB`)
  }
  let realPath
  try { realPath = realpathSync(s) } catch { realPath = s }
  return { size: stat.size, realPath }
}

/** 目标文件必须真实落在某个允许目录内；realpath 失败（不存在/断链/越权）按拒绝处理。 */
function insideRoots(file, roots) {
  let path
  try { path = realpathSync(String(file)) } catch { return false }
  return roots.some((root) => {
    const rel = relative(root, path)
    // '..' 本身、'../x' 与绝对路径（不同盘/不同根）都算越界
    return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel))
  })
}

export function createOutboundFiles({ getConfig, log, outbox, sendSegments, captureOnly, onStats, deliveryContext }) {
  async function sendVoiceFile(chatId, file, note, opts = {}) {
    const cfg = getConfig()
    // 审计 S-2：语音条同样过目录白名单（内部缓存豁免），并封顶 10MB——
    // files.maxMB 只放宽文件通路，语音条不该能塞整部电影。
    const cfgMax = Math.max(1, Number(cfg.files?.maxMB) || 50) * 1024 * 1024
    const cap = Math.min(cfgMax, 10 * 1024 * 1024)
    const { realPath } = assertSendableFile(cfg, file, { maxBytes: cap })
    const b64 = readFileSync(realPath).toString('base64')
    const result = await sendSegments(chatId, [{ type: 'record', data: { file: 'base64://' + b64 } }], note || '[语音]', { sourceModuleId: opts?.sourceModuleId })
    if (result || getConfig().dryRun || !getConfig().enabled) onStats?.('voice')
    if (!result && getConfig().enabled && !getConfig().dryRun) throw new Error('网关没接受这条语音')
    return result
  }

  async function sendFile(chatId, file, name, opts = {}) {
    const cfg = getConfig()
    const target = parseChatKey(chatId)
    if (!cfg.files?.enabled) throw new Error('发文件没打开（面板「聊天」页 → 发文件），打开后才能发')
    const src = String(file ?? '').trim()
    if (!src) throw new Error('要发哪个文件？')
    const external = isExternalFile(src)
    const maxBytes = Math.max(1, Number(cfg.files.maxMB) || 50) * 1024 * 1024
    let size = 0
    let realPath = ''
    if (!external) {
      // 审计 S-2：目录口径不变（面板允许目录），改走共享闸 + 空目录 fail-closed。
      ({ size, realPath } = assertSendableFile(cfg, src, { maxBytes, roots: fileRootsOf(cfg) }))
    }
    const label = fileLabel(name, src)
    const captured = captureOnly?.(chatId, [{ type: 'file', data: { file: src, name: label } }], `[文件] ${label}`)
    if (captured) return captured

    // 外部 http(s) 文件先由插件侧安全下载（字面地址 + 连接层二次解析双重校验），
    // 再以 base64 交给网关：不把未经校验的 URL 丢给 OneBot 去拉（网关侧没有 SSRF 校验）。
    let wireSrc = src
    if (external && /^https?:\/\//i.test(src)) {
      try {
        const buf = await fetchImage(src, { maxBytes: Math.min(FILE_BASE64_MAX, maxBytes), allowLocal: false, timeoutMs: 30_000 })
        wireSrc = 'base64://' + buf.toString('base64')
      } catch (error) {
        onStats?.('errors')
        throw new Error(`发文件失败：${error.message}`)
      }
    }

    const action = target.kind === 'group' ? 'upload_group_file' : 'upload_private_file'
    const params = target.kind === 'group'
      ? { group_id: Number(target.id), file: wireSrc, name: label }
      : { user_id: Number(target.id), file: wireSrc, name: label }
    const callFile = async (next) => {
      const result = await outbox.request({
        chatKey: chatId, action, params: next, opts: { timeoutMs: FILE_TIMEOUT_MS }, receipt: 'optional',
        note: `[文件] ${label}`, sourceModuleId: opts?.sourceModuleId || 'core', _outboxTicket: deliveryContext?.getStore()?.ticket,
      })
      if (result?.state === 'sent') return result.raw ?? result
      if (result?.state === 'cancelled') return null
      const error = new Error(result?.reason || '文件发送失败')
      error.unknown = result?.state === 'unknown'
      throw error
    }
    const srcLabel = external ? (src.startsWith('base64://') ? 'base64' : '外部地址') : size < 1024 ? size + ' B' : Math.round(size / 1024) + ' KB'
    try {
      const result = await callFile(params)
      if (result === null) return null
      onStats?.('sent')
      log.info(`${chatId}：发文件「${label}」（${srcLabel}）`)
      return result
    } catch (error) {
      const canRetryBase64 = !external && size <= Math.min(FILE_BASE64_MAX, maxBytes) && error?.unknown !== true
      if (!canRetryBase64) {
        onStats?.('errors')
        throw new Error(`发文件失败：${error.message}`)
      }
      try {
        // 回退读盘前用已解析的真实路径再确认一次仍在白名单目录内（防校验后换软链接的 TOCTOU）
        // 审计整改（#293 review）：允许目录解析为空时 fail-closed（与 assertSendableFile 同口径）。
        const roots = fileRootsOf(cfg)
        if (!roots.length || !insideRoots(realPath || src, roots)) throw new Error('这个文件不在允许发送的目录里（面板「聊天」页 → 发文件 可以加目录）')
        const result = await callFile({ ...params, file: 'base64://' + readFileSync(realPath || src).toString('base64') })
        if (result === null) return null
        onStats?.('sent')
        log.info(`${chatId}：发文件「${label}」（网关看不到本机路径，改走 base64）`)
        return result
      } catch (error2) {
        onStats?.('errors')
        throw new Error(`发文件失败：${error2.message || error.message}`)
      }
    }
  }

  return { sendFile, sendVoiceFile }
}
