// 检索失败的分档与人话。
//
// 以前所有失败都塌成同一句「当前环境没配好联网检索」：没配搜索源、超时、连不上、
// 返回读不懂、0 条结果，模型看到的字一模一样 —— 它既不知道该不该换词重试，
// 也不知道能不能直说「查不到」。这里按**下一步该干什么**分档，每条都写成
// 对模型可执行的指令；同时守住原来的红线：只吐固定文案，不透传上游报错正文、
// 堆栈、密钥或查询词（见 failureFor 的兜底）。

/** 分档文案。key 同时是工具返回里的 code，测试与面板都按它断言。 */
export const LOOKUP_MESSAGES = {
  /** 总开关关着（group.webQa.enabled=false 或环境变量硬关）。 */
  off: '这会儿联网问答没开着，先不查',
  /** 本轮已经结束，迟到的工具调用不再检索。 */
  closed: '本轮已结束，不能继续检索',
  /** 本群本小时额度用完。 */
  quota: '这个群这一小时的检索次数用完了：先用手上的信息答，拿不准就明确说「没法核实」，别凭记忆补成事实',
  /** 本轮检索次数用完（perTurn）。 */
  perTurn: '这一轮查得够多了，先用手上的信息说；还查不到就直说不知道',
  /** 同一个关键词重复查。 */
  dup: '刚才用的就是这个关键词，没查到就说没查到；要再查就换个更具体、带上产品名或型号的说法，别拿同一个词重复查',
  /** 查询词清洗后为空。 */
  blank: '要查什么都没说清楚，先问明白再查',
  privacy: '查询包含个人资料、凭据、链接或群聊流水，请改用必要的公开关键词',
  /** 宿主没有 web 服务 / provider 明确不可用。 */
  setup: '当前环境没配好联网检索，先不瞎编：如实说查不了，别用记忆补成当前事实',
  /** 有 web 服务但 searchReady 为 false（搜索源没配好）。 */
  ready: '联网检索没配好（搜索源未就绪），先不瞎编：别重试，如实说查不了',
  /** 超时（含本地守卫计时器）。 */
  timeout: '这次检索超时了：可以换一个更短、更具体的词再试一次；再超时就如实说没查到，别编',
  /** 连不上 / 5xx / 其他未归类异常。 */
  network: '暂时连不上检索服务：别立刻重试，如实说这会儿查不到，别编',
  /** 返回体读不懂。 */
  format: '检索服务返回了读不懂的结果：别重试，如实说没查到，别编',
  /** 检索成功但没有可核验来源（0 条 / 全被过滤）。 */
  empty: '换一个更具体的词再试一次——带上产品名、型号，或改用英文；仍然没有就如实说没查到，别编数字、别把猜测当结论',
}

export const LOOKUP_CODES = Object.keys(LOOKUP_MESSAGES)

/** 宿主 DSH 的 WebError 家族：provider 不可用 / 未配置 / 有歧义 → 都算「没配好」。 */
const PROVIDER_CODE = /^WEB_PROVIDER_/

/**
 * 把任意异常归类成 LOOKUP_CODES 里的一档。
 * 只认白名单特征（错误码、错误名、本地守卫的标签），其余一律 network ——
 * 宁可让她说「连不上」，也不把上游原文当诊断信息塞进会话历史。
 * @param {unknown} error
 * @returns {keyof typeof LOOKUP_MESSAGES}
 */
export function classifyLookupError(error) {
  const code = String((error && error.code) || '')
  const name = String((error && error.name) || '')
  const message = String((error && error.message) || '')
  if (PROVIDER_CODE.test(code)) return 'setup'
  if (name === 'TimeoutError' || name === 'AbortError') return 'timeout'
  if (code === 'WEB_FETCH_TIMEOUT' || code === 'WEB_ABORTED') return 'timeout'
  // 本地守卫计时器抛的是 new Error('web-search-timeout' / 'web-ready-timeout')
  if (/-timeout$/.test(message)) return 'timeout'
  if (/format|parse|json/i.test(code) || /format|parse|json/i.test(message)) return 'format'
  return 'network'
}

/**
 * 取某一档的固定返回体（ok:false + code + 文案）。
 * @param {keyof typeof LOOKUP_MESSAGES} code
 */
export function failureFor(code) {
  const safe = Object.hasOwn(LOOKUP_MESSAGES, code) ? code : 'network'
  return { ok: false, code: safe, message: LOOKUP_MESSAGES[safe] }
}
