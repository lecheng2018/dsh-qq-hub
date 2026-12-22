import { asksForCurrentFact } from './fact-guard.js'

const REQUEST = /(?:帮我|麻烦|上网|去|请)?(?:查一下|搜一下|搜搜|查查|查一查|搜一搜|查证|核实|核对|搜索|查下|搜下)|(?:帮我|联网|上网|去)(?:查|搜)|给个出处|\b(?:look up|search for|fact[- ]check)\b/i
const EXCLUDE = /不(?:用|要|许|必)(?:上网|联网)?(?:查|搜|联网)|别(?:上网|联网)?(?:查|搜|联网)|假如|假设|如果你是|你(?:更|最)?喜欢|你觉得|心情|开玩笑|我(?:的)?(?:账号|订单|手机号|余额|剩余|验证码)|聊天记录|你(?:们)?群|群里谁(?:有|在|买|拿了|开了)|你(?:咋|怎么)掉的|掉下(?:悬崖|去)|[\d]{7}|@|https?:\/\//i
const TOPIC = /手机(?:丢|遗失)|认证|资格|额度|限额|上限|订阅|退款|续费|封号|会员|套餐|优惠|活动|政策|规则|条款|机制|原理|步骤|安装|配置|攻略|官网|官方|服务状态|故障|宕机|价格|多少钱|行情|股价|汇率|天气|比分|比赛|赛果|新闻|模型|版本|更新|发布|\b(?:pricing|quota|release|version|verification)\b/i
const ASK = /具体机制|[?？]|怎么|咋|为何|为什么|为啥|什么|啥|多少|如何|哪|能否|有没|能不能|会不会|还有|支持吗|真假|真的假的|区别|原因|条件|依据|吗|么$|呢$|几次|几号|谁赢|讲讲|说说|解释|\b(?:how|when|what|which|why)\b/i
const SHORT = /^(?:[啊哦诶欸那这所以呢嗯你说的\s，,。]*)(?:咋(?:回事|掉的|弄|搞|办|用)|怎么(?:掉的|弄|搞|办|用|回事)|为什么|为啥|真的假的|真的吗|是吗|确定吗|有依据吗|有出处吗|怎么说|还能用吗|还有吗|这俩有啥区别|多少|多久|啥原因|具体呢|什么机制|啥机制|现在呢|几次|\d+[.．]几)[啊呀呢嘛吗哦\s，,。！？!?]*(?:我了解一下)?[。！？!?]*$/
const UNCERTAIN = /没(?:有)?(?:仔细|具体|深入|太)?(?:研究|了解|查过|查到|弄清|搞懂)|不(?:太|敢|是很)?(?:清楚|知道|确定|了解|好说)|拿不准|不瞎编|不乱说|听(?:大家|别人|人|群里)?说|好像是|怕说错|无法(?:确认|核实)/

// 补查只能拼固定的公共词条，不能把群消息、昵称、引用或猜测原样当搜索词。
const PRODUCTS = [
  [/Gemini|谷歌|Google/i, 'Google Gemini'], [/ChatGPT|\bGPT|OpenAI/i, 'OpenAI ChatGPT'],
  [/Claude|Anthropic/i, 'Anthropic Claude'], [/DeepSeek|深度求索/i, 'DeepSeek'],
  [/Kimi|月之暗面/i, 'Kimi'], [/Qwen|通义千问/i, 'Qwen'], [/\bGLM|智谱/i, 'GLM'],
  [/GitHub/i, 'GitHub'], [/Node\.js|NodeJS/i, 'Node.js'], [/iPhone/i, 'Apple iPhone'],
  [/YouTube/i, 'YouTube'], [/Spotify/i, 'Spotify'], [/Discord/i, 'Discord'], [/Steam/i, 'Steam'],
]
const ISSUES = [
  [/学生.{0,6}(?:验证|认证|优惠|资格)|教育优惠|student (?:offer|verification)/i, 'student verification eligibility expiration'],
  [/认证|资格|verification/i, 'verification eligibility'], [/额度|限额|上限|quota/i, 'usage limits'],
  [/退款|续费|订阅|会员|套餐/, 'subscription renewal refund policy'], [/价格|多少钱|pricing/i, 'pricing'],
  [/优惠|活动/, 'promotion eligibility'], [/封号/, 'account suspension policy'], [/故障|服务状态|宕机/, 'service status'],
  [/模型|版本|更新|发布|release|version/i, 'latest release notes'], [/安装|配置/, 'installation documentation'],
]

function terms(text) {
  const products = PRODUCTS.filter(([re]) => re.test(text)).map(([, name]) => name)
  const issue = ISSUES.find(([re]) => re.test(text))?.[1]
  return { products, issue, topic: products.length > 0 || TOPIC.test(text) }
}

export function lookupMode(qa) {
  return ['conservative', 'proactive'].includes(qa?.mode) ? qa.mode : 'balanced'
}

export function groupLookupRule(qa) {
  const mode = lookupMode(qa)
  const policy = mode === 'conservative' ? '其他事实仅明确提问或最新/实时信息时查；认证、资格、额度、机制、规则、操作和原因类具体问题仍需查证。'
    : '产品机制、资格、额度、限制、具体步骤、原因和事实质疑先查证，口语提问也算。准备说「没研究过」「听说」「不确定」时，能公开核实就先查。'
      + (mode === 'proactive' ? '其他拿不准的外部知识也主动检索。' : '')
  const context = qa?.contextAware === false ? '' : '结合引用和最近对话理解「咋掉的」「真的假的」等追问。'
  return `- 群里明确要求查证或问最新、目前、实时或近期事实时必须先调用 qq_web_lookup。${policy}${context}只搜公开关键词，年份按「【现在】」，海外技术用英文；政策先看官方帮助，版本看发布说明，故障看状态页。结果无关且还有次数就换具体词补查，社区经验不当官方结论。只按有来源的内容说，核实不了再说不知道，别编内部机制。自然说结论，别写「刚查的」「我查了下」，追问出处再给链接。闲聊、个人感受、假设、群内私事和明确要求别查时不要搜；不为检索强行插话。`
}

export function classifyQuestion(question, qa, previous) {
  if (!question || question.mode === 'interject') return null
  const text = String(question.text || '').trim().slice(0, 400)
  if (!text || EXCLUDE.test(text)) return null
  const mode = lookupMode(qa)
  const direct = terms(text)
  const follow = qa?.contextAware !== false && (SHORT.test(text) || (text.length <= 30 && ASK.test(text) && direct.topic))
  const recent = [...(question.recent || [])].reverse().map(terms)
  const quoted = terms(String(question.quote || '').slice(0, 500))
  const context = follow ? [quoted, ...recent, previous].filter(Boolean) : []
  const nearby = context.find((item) => item.topic)
  const topic = direct.topic || nearby
  const products = direct.products.length ? direct.products : nearby?.products || []
  const sameProduct = products.length === 1 && nearby?.products.length === 1 && products[0] === nearby.products[0]
  const issue = direct.issue || (!direct.products.length || sameProduct ? nearby?.issue || '' : '')
  let kind
  if (REQUEST.test(text)) kind = 'explicit'
  else if (asksForCurrentFact(text, '') || (topic && /最新|实时|目前|现在|最近|今天/.test(text) && ASK.test(text))) kind = 'current'
  else if (mode !== 'conservative') {
    if (topic && (ASK.test(text) || (follow && SHORT.test(text)))) kind = direct.topic ? 'fact' : 'followup'
    else if (mode === 'proactive' && /(?:是什么原因|有何区别|如何使用|怎么安装|为什么会|原理是什么|是怎么实现的)/.test(text)) kind = 'knowledge'
  } else if (topic && /机制|资格|认证|额度|限制|原理|步骤|原因|规则|条件|依据/.test(text) && ASK.test(text)) {
    kind = direct.topic ? 'fact' : 'followup'
  }
  if (!kind) return null
  const query = products.length === 1 && issue ? `${products[0]} ${issue} official support` : ''
  return { kind, query }
}

export function lookupHint(plan) {
  const focus = plan.kind === 'followup' ? '这是对上文公开事实的追问，先还原话题。' : ''
  return `【本轮查证提醒】${focus}回答前先用 qq_web_lookup 核实公开资料，别直接以没研究过收尾。只提交必要的公开关键词，查不到再说明。`
}

export function needsRecovery(text) {
  return UNCERTAIN.test(text) && !/\[沉默\]|你(?:指|说)的?是|哪一[个种款]|<(?!(?:reply|at)[:：])/.test(text)
}

export function recentAnswer(reply) {
  return terms(String(reply || '').slice(0, 500))
}
