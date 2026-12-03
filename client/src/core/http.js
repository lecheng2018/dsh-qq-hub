import { API } from './api-base.js'

const readJson = (r) => r.text().then((text) => {
  try {
    const data = JSON.parse(text)
    if (data && typeof data === 'object') {
      // 审计 B1：非 2xx 的合法 JSON 也要把 HTTP status 透出来（面板据此区分
      // 409 stale / 413 太大 / 500 服务端炸），响应体自带 status 时不覆盖。
      // 严格判 r.ok === false：真实 fetch Response 必有布尔 ok，缺字段的桩不误伤。
      if (r.ok === false && data.status === undefined) data.status = r.status
      return data
    }
  } catch (e) { /* 不是 JSON，落到下面拼错误消息 */ }
  const snippet = String(text || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140)
  return { ok: false, status: r.status, message: 'HTTP ' + r.status + '：' + (snippet || '空响应') }
})
const failed = (e) => {
  // 审计 U-1：AbortSignal.timeout 掐掉的请求要说人话（不是「连不上插件：The signal has been aborted」）
  if (e && (e.name === 'TimeoutError' || /timeout/i.test(String(e.message || '')))) return { ok: false, message: '请求超时了：插件可能正忙或没在跑' }
  return { ok: false, message: '连不上插件：' + (e && e.message ? e.message : e) + '（接口 ' + API + '）' }
}
// 审计 U-1（2026-12-02）：面板请求默认 15s 超时——插件半死时按钮不再无限转圈。
// 慢接口（润色/试听/市场安装/浏览器安装）传 opts.timeoutMs 放宽到 60s~120s。
const DEFAULT_TIMEOUT_MS = 15_000
const timeoutSignal = (opts) => (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function')
  ? AbortSignal.timeout(Math.max(1, Number(opts && opts.timeoutMs) || DEFAULT_TIMEOUT_MS))
  : undefined
const get = (p, opts = {}) => fetch(API + p, { cache: 'no-store', signal: timeoutSignal(opts) }).then(readJson).catch(failed)
const post = (p, body, opts = {}) =>
  fetch(API + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}), signal: timeoutSignal(opts) })
    .then(readJson)
    .catch(failed)

export { readJson, failed, get, post }
