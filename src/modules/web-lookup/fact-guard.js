// 回复硬事实溯源（替代已删除的 LLM 核查判官）。
//
// 背景（2026-12-03 真实事故）：模型用 qq_web_lookup 搜到一堆与问题无关的结果
// （官网首页、百度百科、股票页）后，会拿自己训练记忆里的内容冒充「刚搜到的」——
// 思考里写「I searched and found GPT-5.2 released Dec 11」，但 8 条来源里根本没有。
// 旧防线是一个 LLM 判官，连续 42 次超时/失败后按「不查」放行，形同虚设，已被主人删除。
//
// 这里换成**纯代码**核对：不调用任何模型，不会超时、自己也不会幻觉。
// 只盯最高频、最该有出处、也最不容易被误伤的两类硬事实：
//   1. 型号 / 版本词组（GPT-6.2、GLM-5.4、Fable 5.2、Gemini 4 …）——必须能在出处里逐字（归一化后）找到；
//   2. 带月日的日期（11月17号、12月2日、2026-11-17 …）——双方都有年份时年份也必须相同；任一方缺年才按月日匹配。
// 刻意**不**核对的，是为了避免误伤：
//   · 独立小数 / 大数字（1.5 小时、104 万、700 多人）——模型会换算、约数，误伤率太高；
//   · 纯英文代号（Astra、Neon、Loop Transformer）——普通英文词太多，只核对它们带数字的形式；
//   · 不带月份的日子（「11 号」「前天」「上个月底」）——无法确定月份，核对必误伤。
//
// 出处（evidence）= 本轮检索围栏文本 + 用户本轮输入。
// 把用户输入算进去，是因为「复述对方问题里的型号」不算编造（对方问 GPT-6.2，回答里出现 GPT-6.2 天经地义）。

/** 归一化用于型号子串核对：小写、全角转半角、删掉所有非字母数字（连字符/空格/点/中文标点全去掉）。 */
export function normalizeFactText(s) {
  return String(s ?? '')
    .replace(/[＀-￯]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

// 型号 / 版本词组：大写字母开头的型号名 + 一个或多个「分隔符 + 数字版本」。
// 命中 GPT-6.2、GLM-5.4、Fable 5.2、Gemini 4、Mythos 5.2、GPT-6.2 Astra（取到 GPT-6.2）。
// 不命中：纯英文词（API、Live、Astra）、小写开头（iPhone 17e）、无分隔（GPT5）、独立小数（1.5 小时）。
const MODEL_TOKEN_RE = /\b[A-Z][A-Za-z0-9]{1,15}(?:[- ]\d+(?:\.\d+)*)+\b/g

// 带月日的日期（三种写法）：12月2号 / 12月2日 / 2026年12月2日 / 2026-12-02。
const DATED_DATE_RES = [
  /(\d{4})年(\d{1,2})月(\d{1,2})[号日]?/g,
  /(\d{4})-(\d{1,2})-(\d{1,2})/g,
]
const MONTH_DAY_RE = /(\d{1,2})月(\d{1,2})[号日]/g

/** 提取回复里的型号 / 版本词组（原文数组，去重）。 */
export function extractModelTokens(text) {
  const out = new Set()
  for (const m of String(text ?? '').matchAll(MODEL_TOKEN_RE)) out.add(m[0])
  return [...out]
}

function dateFacts(text) {
  const value = String(text ?? '')
  const dates = []
  const covered = []
  const add = (year, month, day, index, end) => {
    const mo = Number(month)
    const d = Number(day)
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return
    dates.push({ year: year === null ? null : Number(year), month: mo, day: d })
    covered.push([index, end])
  }
  for (const re of DATED_DATE_RES) {
    re.lastIndex = 0
    for (const m of value.matchAll(re)) add(m[1], m[2], m[3], m.index, m.index + m[0].length)
  }
  MONTH_DAY_RE.lastIndex = 0
  for (const m of value.matchAll(MONTH_DAY_RE)) {
    if (covered.some(([start, end]) => m.index >= start && m.index < end)) continue
    add(null, m[1], m[2], m.index, m.index + m[0].length)
  }
  return dates
}

function dateMatches(a, b) {
  return a.month === b.month && a.day === b.day && (a.year === null || b.year === null || a.year === b.year)
}

function hasMatchingDate(dates, date) {
  return dates.some((candidate) => dateMatches(candidate, date))
}

/** 从文本里收集所有「月-日」集合（回复与出处共用同一套提取口径）。 */
export function collectDates(text) {
  return new Set(dateFacts(text).map(({ month, day }) => `${month}-${day}`))
}

/**
 * 找出回复里溯源不到的硬事实。
 * @param {string} reply 她的整段回复
 * @param {string} evidence 出处文本（检索围栏 + 用户输入）
 * @returns {string[]} 可疑事实描述；空数组 = 都能溯源，放行
 */
export function findUnsourcedFacts(reply, evidence) {
  const evNorm = normalizeFactText(evidence)
  const evDates = dateFacts(evidence)
  const suspects = []

  for (const token of extractModelTokens(reply)) {
    const norm = normalizeFactText(token)
    if (norm && !evNorm.includes(norm)) suspects.push(`型号「${token}」`)
  }

  for (const date of dateFacts(reply)) {
    if (!hasMatchingDate(evDates, date)) suspects.push(`日期「${date.month}月${date.day}日」`)
  }

  return suspects
}

/**
 * 写入侧防投毒（2026-12-03 自证据循环）：找出「只在她自己说过的话里出现」的硬事实。
 *
 * 投毒链条：她在群里瞎编型号/日期 → 原话进聊天流水 → 夜间提炼把「我：」行也当事实源
 * → 条目注入回她的上下文 → 复读 → 再被提炼「确认」。要断的是第一环之后那步：
 * 聊天流水里**只有她的行**提过、没有任何其他人/外部输入提过的型号与日期，
 * 不该作为「这段聊天里的事实」进长期记忆——那可能是她编的。
 *
 * 与 findUnsourcedFacts 同一套提取口径（型号词组 + 带月日的日期），刻意保守：
 *   · 只做「self 有、other 没有」判定，两边文本缺任何一侧都放行（缺料不误杀）；
 *   · 人名、喜好、约定等不含硬事实的条目完全不受影响。
 * @param {string} entryText 提炼出的条目文本
 * @param {string} selfText  这段流水里她自己（「我：」行）的文本
 * @param {string} otherText 这段流水里其他人/外部输入的文本
 * @returns {string[]} 只在她的话里出现过的硬事实描述；空数组 = 有他人佐证或无硬事实
 */
export function findSelfEchoFacts (entryText, selfText, otherText) {
  const self = String(selfText || '')
  const other = String(otherText || '')
  if (!self || !other) return []
  const selfNorm = normalizeFactText(self)
  const otherNorm = normalizeFactText(other)
  // 日期形状里的空格先抹平：群友写「11 月 17 号」也应当算对「11月17日」的佐证
  // （collectDates 只认紧凑形状，不预处理会把合法佐证漏掉、造成误拦）。
  const otherDates = dateFacts(other.replace(/\s+/g, ''))
  const echoes = []
  for (const token of extractModelTokens(entryText)) {
    const norm = normalizeFactText(token)
    if (norm && selfNorm.includes(norm) && !otherNorm.includes(norm)) echoes.push(`型号「${token}」`)
  }
  for (const date of dateFacts(entryText)) {
    if (!hasMatchingDate(otherDates, date)) echoes.push(`日期「${date.month}月${date.day}日」`)
  }
  return echoes
}
