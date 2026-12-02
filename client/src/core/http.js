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
const failed = (e) => ({ ok: false, message: '连不上插件：' + (e && e.message ? e.message : e) + '（接口 ' + API + '）' })
const get = (p) => fetch(API + p, { cache: 'no-store' }).then(readJson).catch(failed)
const post = (p, body) =>
  fetch(API + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) })
    .then(readJson)
    .catch(failed)

export { readJson, failed, get, post }
