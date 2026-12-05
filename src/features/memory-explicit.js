const UNCERTAIN = /听说|据说|传闻|可能|也许|大概|好像|似乎|猜测|不确定|未必|我觉得|我认为|我感觉|probably|maybe|allegedly|rumou?red|i think|i guess|i believe/i
const TRANSIENT = /今天|刚才|刚刚|这次|今晚|明天|后天|下周|下个月|一会儿|刚吃|昨晚|昨天|这两天|最近.{0,6}(?:学|在学)|正在学|开始学|currently learning|recently learning|started learning|today|just now|tonight|tomorrow|next week|last night/i
const DURABLE = /喜欢|爱吃|不吃|不喜欢|讨厌|偏好|过敏|不能吃|忌口|平时|一直|通常|习惯|每(?:天|周|月|年)|经常|常常|职业|工作|上班|在读|就读|住|居住|来自|妻子|丈夫|伴侣|父母|孩子|女儿|儿子|约定|答应过|承诺过|保证过|请记得|别(?:给|叫|用)|不想被|长期|(?:i|i'm|i am|my)\s+(?:like|love|hate|prefer|always|usually|work|live|allergic|partner|wife|husband|child|remember)/i
const NON_FACT = /[?？]|如果|假如|假设|要是|比如|例如|举例|开玩笑|不是真的|并非|不是说|只是说|什么意思|是否|unless|what if|for example/i
const INTENT = /^(?:请你|请|麻烦|务必|一定要|你要)?\s*(?:帮我|替我)?\s*(?:记住|记得|记下来|记一下|记录下来|记录一下|存下来|存一下|保存下来|保存一下|别忘了|不要忘记)[，,。；;：:\s]*/i
const SUCCESS = /记下(?:来)?了|记住了|记好了|记着了|存好了|存下(?:来)?了|(?:已(?:经)?|我已经|帮你)(?:保存|记录|存入|写入)|会(?:一直|以后|牢牢)?记得/giu

function unquote(value) {
  let text = String(value || '').trim().replace(/[。！!]+$/u, '').trim()
  for (const [open, close] of [['「', '」'], ['『', '』'], ['“', '”'], ['‘', '’'], ['"', '"'], ["'", "'"]]) {
    if (text.startsWith(open) && text.endsWith(close)) text = text.slice(open.length, -close.length).trim()
  }
  return text
}

function factText(value) {
  return unquote(value).normalize('NFKC')
    .replace(/^(?:(?:嗯|那个|其实|就是|对|好的?)[，,、\s]*)+/, '')
    .replace(INTENT, '').trim()
}

function selfAliases(config, speakerId, ownerAliases = false) {
  return ['我', '本人', '自己', ...(ownerAliases && String(config?.ownerQQ || '') === String(speakerId)
    ? ['主人', '哥', String(config?.ownerName || '').trim()]
    : [])].filter(Boolean).sort((a, b) => b.length - a.length)
}

function hasSelfReport(text, config, speakerId, ownerAliases = false) {
  const alias = selfAliases(config, speakerId, ownerAliases).find((name) => text.startsWith(name))
  if (alias) return /^[，,\s]*(?:是|有|不|没|想|喜欢|爱|讨厌|偏好|过敏|对|不能|忌口|平时|一直|通常|习惯|每|经常|常常|职业|工作|上班|在读|就读|住|居住|来自|约定|答应|承诺|保证)/u.test(text.slice(alias.length))
  return /^(?:i\b|i['’]m\b|i am\b|my\b|we\b|our\b)/i.test(text)
}

function claimKey(value, config, speakerId) {
  let text = String(value || '').normalize('NFKC').toLowerCase().trim()
  const alias = selfAliases(config, speakerId, true).find((name) => text.startsWith(name.toLowerCase()))
  if (alias) text = text.slice(alias.length)
  return text.replace(/爱吃/g, '喜欢吃').replace(/居住在|住在|住于/g, '住').replace(/[^\p{L}\p{N}]/gu, '')
}

function sourceClaims(transcript) {
  const clauses = []
  const quotes = []
  const pairs = new Map([['「', '」'], ['『', '』'], ['“', '”'], ['‘', '’'], ['"', '"'], ["'", "'"]])
  const input = String(transcript || '')
  let clause = ''
  for (let index = 0; index < input.length; index++) {
    const char = input[index]
    const apostrophe = /['’]/u.test(char) && /[a-z0-9]/i.test(input[index - 1] || '') && /[a-z0-9]/i.test(input[index + 1] || '')
    if (!apostrophe) {
      if (quotes.at(-1) === char) quotes.pop()
      else if (pairs.has(char)) quotes.push(pairs.get(char))
    }
    const rumor = /^(?:听说|据说|传闻)(?!(?:我|本人|自己))/u.test(input.slice(index + 1).trimStart())
    if (!quotes.length && (/[。；;\r\n+＋]/u.test(char) || (/[，,]/u.test(char) && rumor))) {
      if (clause.trim()) clauses.push(clause)
      clause = ''
    } else clause += char
  }
  if (quotes.length) return []
  if (clause.trim()) clauses.push(clause)
  const sources = []
  for (const clause of clauses) {
    const evidence = unquote(clause)
    if (!evidence) continue
    if (/^(?:但|不过|可是|只是|仅|除非|其实|不是|开玩笑|可能|也许|不一定|只有|例如|比如|如果)/u.test(evidence) && sources.length) {
      sources[sources.length - 1] += `；${evidence}`
    } else sources.push(evidence)
  }
  return sources.map((evidence) => ({ evidence, text: factText(evidence) }))
}

function redundantFoodReminder(claim, source, config, speakerId) {
  const key = claimKey(source, config, speakerId)
  const food = key.match(/^不吃([\p{L}\p{N}]{1,12})$/u)?.[1]
  if (!food) return false
  const parts = claim.split(/[，,]/u)
  if (parts.length !== 2 || claimKey(parts[0], config, speakerId) !== key) return false
  const reminder = parts[1].replace(/\s+/gu, '')
  const match = reminder.match(/^(?:点菜或做饭|点菜|做饭)时?(?:注意)?(?:别放|不要放|不放|去掉)([\p{L}\p{N}]{1,12})$/u)
  return match?.[1] === food
}

export function validateExplicitMemoryRequest({ text, transcript, config = {}, speakerId }) {
  const claim = String(text || '').trim()
  if (!claim || claim.length > 200 || /[\r\n\u0000-\u001f]/.test(claim)) return { ok: false }
  const normalized = claim.normalize('NFKC')
  if (!hasSelfReport(normalized, config, speakerId, true) || UNCERTAIN.test(normalized) || TRANSIENT.test(normalized) || NON_FACT.test(normalized) || !DURABLE.test(normalized)) return { ok: false }
  const sources = sourceClaims(transcript)
  for (const source of sources) {
    if (source.evidence.length > 200 || !hasSelfReport(source.text, config, speakerId)) continue
    if (UNCERTAIN.test(source.text) || TRANSIENT.test(source.text) || NON_FACT.test(source.text) || !DURABLE.test(source.text)) continue
    if (claimKey(normalized, config, speakerId) !== claimKey(source.text, config, speakerId)
      && !redundantFoodReminder(normalized, source.text, config, speakerId)) continue
    const food = claimKey(source.text, config, speakerId).match(/^不吃(.+)$/u)?.[1]
    if (food && sources.some((other) => /^(?:喜欢吃|喜欢|吃)/u.test(claimKey(other.text, config, speakerId))
      && claimKey(other.text, config, speakerId).replace(/^(?:喜欢吃|喜欢|吃)/u, '') === food)) return { ok: false }
    return { ok: true, text: source.text, evidence: source.evidence, status: 'direct' }
  }
  return { ok: false }
}

export function correctMemoryReply(text, message, required = false) {
  let changed = false
  const corrected = String(text || '').split(/(\|\|\||[。！？!\n])/u).map((part) => {
    const assertions = [...part.matchAll(SUCCESS)]
    if (!assertions.some((match) => !/(?:没(?:有)?|未|不能|不会|不要|别)[^，,；;]{0,12}$/u.test(part.slice(0, match.index)))) return part
    changed = true
    return message
  }).join('')
  if (changed || !required || /未保存|没有保存|没(?:有)?记下|没(?:有)?记住/u.test(corrected)) return corrected
  return !corrected.trim() || corrected.trim() === '[沉默]' ? message : `${message}|||${corrected}`
}
