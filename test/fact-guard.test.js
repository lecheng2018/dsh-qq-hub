// 溯源守卫纯函数回归：钉住「幻觉必拦、真实放行、日常数字/模糊时间不误伤」的边界。
import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeFactText, extractModelTokens, collectDates, findUnsourcedFacts } from '../src/modules/web-lookup/fact-guard.js'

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
})

test('collectDates：三种写法都归一成「月-日」，不带月份的日子不采集', () => {
  const s = collectDates('2026年12月2日发布，另一篇 2026-11-18T21:00:00.000Z，还有 11月17号，以及「11号」「前天」「上个月底」')
  assert.ok(s.has('12-2'))
  assert.ok(s.has('11-18'))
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

test('findUnsourcedFacts：日期有出处时要求年份也一致', () => {
  assert.ok(findUnsourcedFacts('2025年12月2日发布', '2026年12月2日发布').some((s) => s.includes('12月2日')))
  assert.ok(findUnsourcedFacts('2025-12-02 发布', '2026-12-02 发布').some((s) => s.includes('12月2日')))
  assert.deepEqual(findUnsourcedFacts('2026年12月2日发布', '2026-12-02 发布'), [])
  assert.deepEqual(findUnsourcedFacts('12月2日发布', '2026年12月2日发布'), [], '一侧缺年份时按月日兼容')
})

test('findUnsourcedFacts：复述用户输入里的型号不算编造', () => {
  assert.deepEqual(findUnsourcedFacts('GPT-6.2 的细节我没查到', `${JUNK}\nGPT-6.2怎么样`), [])
})

test('findUnsourcedFacts：日常小数/大数字/模糊时间不触发误伤', () => {
  assert.deepEqual(findUnsourcedFacts('这个我花了 1.5 小时才弄明白', GLM), [])
  assert.deepEqual(findUnsourcedFacts('渠道二还在排700多人 估计排到这周末', GLM), [])
  assert.deepEqual(findUnsourcedFacts('哦对 这俩确实是 Gemini 4 的，11月中旬刚发的', GEMINI), [])
})
