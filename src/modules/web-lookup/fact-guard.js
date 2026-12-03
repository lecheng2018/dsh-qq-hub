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
//   2. 带月日的日期（11月17号、12月2日、2026-11-17 …）——出处里得有同一个月日。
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
const DATE_RES = [
  /(\d{4})年(\d{1,2})月(\d{1,2})[号日]?/g,
  /(\d{4})-(\d{1,2})-(\d{1,2})/g,
  /(\d{1,2})月(\d{1,2})[号日]/g,
]

/** 提取回复里的型号 / 版本词组（原文数组，去重）。 */
export function extractModelTokens(text) {
  const out = new Set()
  for (const m of String(text ?? '').matchAll(MODEL_TOKEN_RE)) out.add(m[0])
  return [...out]
}

function addDates(text, set) {
  for (const re of DATE_RES) {
    re.lastIndex = 0
    for (const m of String(text ?? '').matchAll(re)) {
      const nums = m.slice(1).map((x) => Number(x))
      const [mo, d] = nums.length === 3 ? [nums[1], nums[2]] : [nums[0], nums[1]]
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) set.add(`${mo}-${d}`)
    }
  }
}

/** 从文本里收集所有「月-日」集合（回复与出处共用同一套提取口径）。 */
export function collectDates(text) {
  const set = new Set()
  addDates(text, set)
  return set
}

/**
 * 找出回复里溯源不到的硬事实。
 * @param {string} reply 她的整段回复
 * @param {string} evidence 出处文本（检索围栏 + 用户输入）
 * @returns {string[]} 可疑事实描述；空数组 = 都能溯源，放行
 */
export function findUnsourcedFacts(reply, evidence) {
  const evNorm = normalizeFactText(evidence)
  const evDates = collectDates(evidence)
  const suspects = []

  for (const token of extractModelTokens(reply)) {
    const norm = normalizeFactText(token)
    if (norm && !evNorm.includes(norm)) suspects.push(`型号「${token}」`)
  }

  const replyDates = collectDates(reply)
  for (const md of replyDates) {
    if (!evDates.has(md)) suspects.push(`日期「${md.replace('-', '月')}日」`)
  }

  return suspects
}
