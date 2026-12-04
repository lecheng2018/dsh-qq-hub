// 只核对带版本的已知型号和月日。独立数字、普通英文名、相对时间缺少可靠的匹配边界。
function canonical(text) {
  return String(text ?? '').normalize('NFKC').replace(/[‐‑‒–—−]/g, '-')
}

export function normalizeFactText(text) {
  return canonical(text).toLowerCase().replace(/[^a-z0-9]/g, '')
}

// 先取完整家族与版本，再按 token 比较。版本中的点有意义（5.2、5.20、52 各不相同）。
const MODEL = /(?<![\w-])(?:GPT(?:[ -]Image)?|ChatGPT|GLM|Gemini|Claude(?:[ -](?:Opus|Sonnet|Haiku))?|Fable|Mythos|Qwen|Llama|Grok|DeepSeek(?:[ -]?[VR])?)[ -]?\d+(?:\.\d+)*(?![\w]|\.\d)(?:[ -](?:Opus|Sonnet|Haiku)\b)?/gi

export function extractModelTokens(text) {
  return [...new Set(canonical(text).match(MODEL) || [])]
}

const modelKey = (token) => token.toLowerCase().replace(/[ -]/g, '').replace(/^claude(opus|sonnet|haiku)([\d.]+)$/, 'claude$2$1').replace(/^claude([\d.]+)(opus|sonnet|haiku)$/, 'claude$1$2')
const MONTHS = 'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?'
const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const monthNumber = (name) => monthNames.indexOf(name.slice(0, 3).toLowerCase()) + 1
const englishMD = new RegExp(`\\b(${MONTHS})\\.?[ \\t]+(\\d{1,2})(?:st|nd|rd|th)?(?:,?[ \\t]+(\\d{4}))?\\b`, 'gi')
const englishDM = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[ \\t]+(${MONTHS})\\b\\.?(?:,?[ \\t]+(\\d{4}))?\\b`, 'gi')

/** 明示年份保留为「月-日@年」，省略年份的回复可以由带年份的同一月日佐证。 */
export function collectDates(text) {
  const dates = new Set()
  const add = (year, month, day) => {
    if (+month >= 1 && +month <= 12 && +day >= 1 && +day <= 31) dates.add(`${+month}-${+day}${year ? `@${year}` : ''}`)
  }
  const value = canonical(text)
  for (const [, y, m, d] of value.matchAll(/(?<!\d)(?:(\d{4})年)?(\d{1,2})月(\d{1,2})(?:[号日]|(?!\d))/g)) add(y, m, d)
  for (const [, y, m, d] of value.matchAll(/(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/g)) add(y, m, d)
  for (const [, m, d, y] of value.matchAll(englishMD)) add(y, monthNumber(m), d)
  for (const [, d, m, y] of value.matchAll(englishDM)) add(y, monthNumber(m), d)
  return dates
}

function evidenceFacts(evidence) {
  const models = new Set(extractModelTokens(evidence).map(modelKey))
  const dates = collectDates(evidence)
  for (const date of dates) dates.add(date.split('@')[0])
  return { models, dates }
}

function suspectsIn(text, { models, dates }) {
  const suspects = extractModelTokens(text).filter((token) => !models.has(modelKey(token))).map((token) => `型号「${token}」`)
  for (const date of collectDates(text)) {
    if (dates.has(date)) continue
    const [md, year] = date.split('@')
    suspects.push(`日期「${year ? `${year}年` : ''}${md.replace('-', '月')}日」`)
  }
  return suspects
}

export function findUnsourcedFacts(reply, evidence) {
  return suspectsIn(reply, evidenceFacts(evidence))
}

const freshness = /最新|实时|目前|当前|现在|今天|今年|最近|刚发布|\b(?:latest|current|today|recent|real[- ]time)\b/i
const topic = /模型|版本|发布|价格|多少钱|行情|天气|比分|赛果|比赛|谁赢|获胜|赢家|股票|汇率|股价|新闻|GPT|Claude|Gemini|GLM|\b(?:model|version|release|price|weather|score|news|available)\b/i
const question = /[?？]|多少|哪[个一种些只位]|有什么|有哪些|是什么|什么|怎么样|如何|是谁|什么时候|能(?:否|不能|用)|可不可以|可用|涨|跌|赢|查(?:一下|一查)|了吗|\b(?:what|when|which|how|check)\b/i

export function asksForCurrentFact(userText, reply) {
  const text = String(userText || '').trim()
  // 报告中的短追问「6.几？」没有复述当前模型的话题，只有回答也明确给模型版本才追查。
  if (/^\d+[.．]几[？?]?$/.test(text)) return /\d+(?:\.\d+)?\s+(?:Astra|Sol|Luna)\b/i.test(reply) || extractModelTokens(reply).length > 0
  if (/多少钱(?:[呢啊呀？?]|$)/.test(text) && !/(?:花了|用了|当时|那时|以前)/.test(text)) return true
  return freshness.test(text) && topic.test(text) && (question.test(text) || /(?:最新(?:模型|版本|价格|比分)|latest (?:model|version|price))$/i.test(text))
}

/** 逐气泡处理确定的断言；一个气泡有疑点时，同轮的其他气泡仍可独立投递。 */
export function guardLookupReply(reply, evidence, missingLookup) {
  const facts = evidenceFacts(evidence)
  const suspects = new Set()
  const bubbles = reply.split('|||').map((bubble) => {
    const missing = suspectsIn(bubble, facts)
    if (missingLookup && !missing.length) {
      const claim = /\d|最新.{0,8}(是|叫)|(?:已|刚)(?:发布|上线)|(?:目前|现在|当前|最新).{0,12}(?:是|叫|为|有|在|可用|支持|涨到|跌到|达到)|晴天|晴朗|转晴|阴天|多云|小雨|阵雨|雷阵雨|雨夹雪|下雨|下雪|大风|(?:获胜|赢(?:了)?|击败|战胜|胜出|领先|上涨|下跌|涨了|跌了)|\b(?:Astra|Sol|Luna)\b|旗舰款|日常款|免费款|\b(?:released|launched|available|won)\b/i.test(bubble)
      if (claim) missing.push('本轮未检索当前事实')
    }
    if (!missing.length) return bubble
    for (const item of missing) suspects.add(item)
    if (missingLookup) return '这轮还没查到可核实的最新信息'
    if (!reply.includes('|||')) return '这个我没查到确切出处，怕给你说错，先不乱编'
    return `${missing.join('、')}还没有确切出处`
  })
  return { text: bubbles.join('|||'), suspects: [...suspects] }
}
