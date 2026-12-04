// 溯源守卫纯函数回归：钉住「幻觉必拦、真实放行、日常数字/模糊时间不误伤」的边界。
import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeFactText, extractModelTokens, collectDates, findUnsourcedFacts, asksForCurrentFact, guardLookupReply } from '../src/modules/web-lookup/fact-guard.js'

test('normalizeFactText：全角转半角、去连字符/空格/点、统一小写', () => {
  assert.equal(normalizeFactText('GPT-6.2 Astra'), 'gpt62astra')
  assert.equal(normalizeFactText('ＧＬＭ-５.４'), 'glm54') // 全角型号
  assert.equal(normalizeFactText('GPT‑6.2'), 'gpt62') // 中文连字符
  assert.equal(normalizeFactText(' Gemini 4  Neon '), 'gemini4neon')
})

test('extractModelTokens：抓带版本的型号，放过普通英文词/小写开头/独立小数', () => {
  const got = extractModelTokens('GPT-6.2 Astra 和 GLM-5.4，还有 Gemini 4 Neon、Fable 5.2，1.5 小时、API、iPhone 17e、104 万')
  assert.deepEqual(got.sort(), ['Fable 5.2', 'GLM-5.4', 'Gemini 4', 'GPT-6.2'].sort())
  assert.equal(extractModelTokens('没有任何型号').length, 0)
  assert.deepEqual(extractModelTokens('GPT-Image-2 是图像产品，GPT-5.2 才是型号'), ['GPT-Image-2', 'GPT-5.2'], '图像模型应当作为完整型号核对')
  assert.deepEqual(extractModelTokens('Series 7000、iPhone 17e、SKU-5、Windows 11、Python 3.12、HTTP 2、TLS 1.3、RTX 4090、Switch 2'), [], '宽泛编号/型号不应被误判')
  assert.deepEqual(extractModelTokens('Claude Opus 4 与 Claude 4 Opus、DeepSeek V3、Qwen3'), ['Claude Opus 4', 'Claude 4 Opus', 'DeepSeek V3', 'Qwen3'])
})

test('collectDates：归一化中文、ISO 与英文日期并保留年份，不采集模糊日子', () => {
  const s = collectDates('2026年12月2日发布，另一篇 2026-11-18T21:00:00.000Z，还有 11月17号、December 2, 2026 和 Nov 18 2026，以及「11号」「前天」「上个月底」')
  assert.ok(s.has('12-2@2026'))
  assert.ok(s.has('11-18@2026'))
  assert.ok(s.has('11-17'))
  assert.equal([...s].length, 3, '「11号」「前天」「上个月底」不该被当成可核对的日期')
})

// 出处样本（对应 2026-12-03 报告里的真实检索）
const GLM = '智谱GLM-5.4 API正式上线。2026年12月2日，智谱宣布GLM-5.4。首款采用Loop Transformer架构。'
const GEMINI = 'December 2, 2026 - Gemini 4 Live. Introducing Gemini 4 Neon Nov 18, 2026. 发布于 2026-11-18T21:00:00.000Z'
const JUNK = 'ChatGPT chatgpt.com OpenAI openai.smapply.org OpenAI_百度百科 OpenAI - GitHub'
const GPT62 = '我们正式推出GPT‑6.2 Astra 和GPT‑6.2 Sol。2026年11月17日. GPT-6.2 Astra and Sol are available in ChatGPT Work and Codex'

test('findUnsourcedFacts：真实有出处的回复放行', () => {
  assert.deepEqual(findUnsourcedFacts('GLM-5.4 刚上线，昨天（12月2号）API 正式发布的', GLM), [])
  assert.deepEqual(findUnsourcedFacts('11月17号双发|||Astra 是旗舰，Sol 是日常款，都在 ChatGPT Work 和 Codex 里能用了', GPT62), [])
  assert.deepEqual(findUnsourcedFacts('Gemini 最新是 4 系列|||上个月底发了 Gemini 4 Neon，前天又上了 Gemini 4 Live', GEMINI), [])
})

test('findUnsourcedFacts：拿训练记忆冒充搜到的必拦', () => {
  assert.ok(findUnsourcedFacts('克劳德那边最新的是 Fable 5.2，11月9号发的', JUNK).length > 0, 'Fable 5.2 无出处')
  assert.ok(findUnsourcedFacts('GPT-5.2 刚发没几天', JUNK).some((s) => s.includes('GPT-5.2')), 'GPT-5.2 无出处')
  assert.ok(findUnsourcedFacts('2025年12月11号', JUNK).some((s) => s.includes('12月11日')), '幻觉日期无出处')
})

test('findUnsourcedFacts：复述用户输入里的型号不算编造', () => {
  assert.deepEqual(findUnsourcedFacts('GPT-6.2 的细节我没查到', `${JUNK}\nGPT-6.2怎么样`), [])
})

test('findUnsourcedFacts：日常小数/大数字/模糊时间不触发误伤', () => {
  assert.deepEqual(findUnsourcedFacts('这个我花了 1.5 小时才弄明白', GLM), [])
  assert.deepEqual(findUnsourcedFacts('渠道二还在排700多人 估计排到这周末', GLM), [])
  assert.deepEqual(findUnsourcedFacts('哦对 这俩确实是 Gemini 4 的，11月中旬刚发的', GEMINI), [])
})

test('findUnsourcedFacts：带年份日期核对年份，英文月份不吞相邻词', () => {
  assert.ok(findUnsourcedFacts('发布于 December 2, 2025', 'December 2, 2026').some((fact) => fact.includes('2025年12月2日')))
  assert.deepEqual(findUnsourcedFacts('发布于 December 2, 2026', 'December 2, 2026'), [])
  assert.deepEqual(findUnsourcedFacts('12月2号', '2nd December 2026'), [])
  assert.equal(findUnsourcedFacts('December 2, 2026', '12月2号').length, 1)
  assert.deepEqual([...collectDates('notDecember 2 或 Dec 20thCentury')], [])
  assert.deepEqual([...collectDates('Nov 18')], ['11-18'])
})

test('明确时效查询识别口语追问，排除过去事实和普通闲聊', () => {
  assert.equal(asksForCurrentFact('今天的天气怎么样？', '晴天'), true)
  assert.equal(asksForCurrentFact('今天哪只股票涨？', '科技股上涨'), true)
  assert.equal(asksForCurrentFact('现在谁赢了？', '主队赢了'), true)
  assert.equal(asksForCurrentFact('现在什么模型能用？', '目前是 Astra'), true)
  assert.equal(asksForCurrentFact('现在多少钱？', '目前是 20 元'), true)
  assert.equal(asksForCurrentFact('6.几？', '6.1 Sol'), true)
  assert.equal(asksForCurrentFact('昨天的天气怎么样？', '下雨'), false)
  assert.equal(asksForCurrentFact('最近玩什么？', '我在玩 GPT-6'), false)
})

test('没有检索时拦确定事实，不误伤澄清或附带不确定话术的日常回复', () => {
  for (const reply of ['晴天', '阴天', '主队赢', '主队赢了', '科技股上涨', '目前是 Astra', '今天股价是 42 元', '我不知道，但目前是 Astra']) {
    assert.ok(guardLookupReply(reply, '', true).suspects.length > 0, reply)
  }
  for (const reply of ['你想问哪家？', '我不知道', '不确定，要不我帮你查一下？']) {
    assert.deepEqual(guardLookupReply(reply, '', true).suspects, [], reply)
  }
})

test('来源存在时只替换无出处的气泡，其他分条原样保留', () => {
  const reply = '型号 GLM-5.4 已发布|||今天还挺忙的，晚点再聊|||GPT-6.2 已经上线'
  const result = guardLookupReply(reply, GLM, false)
  assert.deepEqual(result.text.split('|||'), [
    '型号 GLM-5.4 已发布',
    '今天还挺忙的，晚点再聊',
    '型号「GPT-6.2」还没有确切出处',
  ])
  assert.deepEqual(result.suspects, ['型号「GPT-6.2」'])
})

test('型号按完整家族与完整版本对齐，兼容全角和非 ASCII 连字符', () => {
  assert.deepEqual(findUnsourcedFacts('GPT-Image-2', 'gpt image 2'), [])
  assert.deepEqual(findUnsourcedFacts('GPT-Image-2', 'Image-2'), ['型号「GPT-Image-2」'])
  assert.deepEqual(findUnsourcedFacts('GPT-5.2', 'GPT-5.20 和 GPT-52'), ['型号「GPT-5.2」'])
  assert.deepEqual(findUnsourcedFacts('ＧＰＴ‑６.２', 'GPT-6.2'), [])
  assert.deepEqual(findUnsourcedFacts('Claude Opus 4', 'Claude 4 Opus'), [])
  assert.deepEqual(findUnsourcedFacts('Nov 18', 'Nov 18 2026'), [])
  assert.deepEqual(findUnsourcedFacts('DeepSeek V3 与 Qwen3', 'DeepSeek V3，Qwen3'), [])
})
