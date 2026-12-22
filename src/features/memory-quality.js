const UNCERTAIN = /听说|据说|传闻|可能|也许|大概|好像|似乎|猜测|不确定|未必|我觉得|我认为|我感觉|probably|maybe|allegedly|rumou?red|i think|i guess|i believe/i
const FIRST_PERSON = /^(?:(?:嗯|那个|其实|就是|对)[，,、\s]*)?(?:我(?:是|有|不|没|想|喜欢|爱|讨厌|一直|平时|经常|通常|需要|不能|不太)|我们(?:是|有|不|没|想|喜欢|需要)|本人(?:是|有|不|喜欢)|自己(?:是|有|喜欢|不)|i(?:'m| am| have| don't| do not| like| love| prefer| hate| work| live)|my\b|we(?:'re| are| have| like| love))/i
const DURABLE = /喜欢|爱吃|不吃|不喜欢|讨厌|偏好|过敏|不能吃|忌口|平时|一直|通常|习惯|每(?:天|周|月|年)|经常|常常|职业|工作|上班|在读|就读|住在|来自|妻子|丈夫|伴侣|父母|孩子|女儿|儿子|约定|答应过|请记得|别(?:给|叫|用)|不想被|长期|(?:i|i'm|i am|my)\s+(?:like|love|hate|prefer|always|usually|work|live|allergic|partner|wife|husband|child|remember)/i
const TRANSIENT = /今天|刚才|刚刚|这次|今晚|明天|后天|下周|下个月|一会儿|刚吃|昨晚|昨天|这两天|最近.{0,6}(?:学|在学)|正在学|开始学|currently learning|recently learning|started learning|today|just now|tonight|tomorrow|next week|last night/i
const POSITIVE = /(?<!不)喜欢|(?<!不)吃|爱吃|爱喝|习惯|偏好|会吃|能吃|想要|愿意|仍然|还在|有|like|love|prefer|can eat|want|still|has/i
const NEGATIVE = /不喜欢|讨厌|不吃|不能吃|忌口|过敏|不想|不再|不会|不愿意|没有|not like|hate|cannot eat|can't eat|allergic|do not want|doesn't want|no longer|does not have/i
const BOILERPLATE = /^(?:哈+|呵呵+|嘿+|嗯+|哦+|啊+|好|好的|好滴|行|可以|收到|在吗|在|来了|吃了吗|睡了|早|早安|晚安|哈哈+|666+|ok|okay|[？?！!~～…。，,.\s])+$/i
const GENERIC = new Set(['我','我们','本人','自己','平时','一直','通常','喜欢','爱吃','不吃','不喜欢','讨厌','偏好','过敏','不能吃','忌口','习惯','经常','常常','每周','每天','记得','约定','答应','不要','别给','别叫','不想','正在','开始','最近','learn','like','love','hate','prefer','always','usually','work','live','allergic','partner','wife','husband','child','remember'])

function comparable(text) {
  return String(text || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
}

function exactClaim(text) {
  return comparable(text).replace(/[^\p{L}\p{N}]/gu, '')
}

function contentTerms(text) {
  const value = comparable(text)
  const terms = new Set(value.match(/[a-z][a-z'-]{2,}/g) || [])
  for (const run of value.match(/[\p{Script=Han}]{2,}/gu) || []) {
    for (let size = 2; size <= Math.min(6, run.length); size++) {
      for (let index = 0; index + size <= run.length; index++) {
        const term = run.slice(index, index + size)
        if (!GENERIC.has(term)) terms.add(term)
      }
    }
  }
  return terms
}

function sourceLines(transcript, structuredSourceLines) {
  const input = structuredSourceLines || (Array.isArray(transcript) ? transcript : null)
  if (input) {
    return input.map((line) => {
      const text = String(line?.text || '').trim()
      return { name: String(line?.who || '').trim(), uid: String(line?.uid || ''), text: text.split(/\r?\n/, 1)[0].trim() }
    }).filter((line) => /^\d{5,}$/.test(line.uid) && line.text && line.name)
  }
  return String(transcript || '').split(/\r?\n/).map((line) => {
    const match = line.match(/^(.{1,80}?)\((\d{5,})\)\s*[：:]\s*(.+)$/)
    return match ? { name: match[1].trim(), uid: match[2], text: match[3].trim() } : null
  }).filter(Boolean)
}

function selfAliases(uid, config) {
  if (uid !== String(config?.ownerQQ || '')) return [uid]
  return [uid, '主人', String(config?.ownerName || '').trim(), '我', '本人', '自己'].filter(Boolean)
}

export function validateAutomaticMemoryCandidate(candidate, transcript, config = {}, structuredSourceLines) {
  if (!candidate || typeof candidate !== 'object') return { ok: false, reason: 'invalid-candidate' }
  const text = String(candidate.text || '').trim()
  const evidence = String(candidate.evidence || '').trim()
  if (text.length < 4 || text.length > 200 || /[\r\n\u0000-\u001f]/.test(text)) return { ok: false, reason: 'invalid-text' }
  if (!evidence || evidence.length < 4 || evidence.length > 200) return { ok: false, reason: 'missing-evidence' }
  if (UNCERTAIN.test(text) || UNCERTAIN.test(evidence)) return { ok: false, reason: 'uncertain-source' }
  if (TRANSIENT.test(text)) return { ok: false, reason: 'transient' }
  if (!DURABLE.test(text) || !DURABLE.test(evidence)) return { ok: false, reason: 'not-durable' }

  const quoted = comparable(evidence)
  const lines = sourceLines(transcript, structuredSourceLines).filter((line) => line.uid !== String(config?.botQQ || '') && comparable(line.text).includes(quoted))
  if (!lines.length) return { ok: false, reason: 'evidence-not-in-transcript' }
  // 同一句原话被多个人说过时无法确定归属，宁可拒绝也不猜。
  const speakers = [...new Set(lines.map((line) => line.uid))]
  if (speakers.length !== 1) return { ok: false, reason: 'ambiguous-evidence' }
  const textSource = lines[0]
  if (!FIRST_PERSON.test(evidence)) return { ok: false, reason: 'not-self-report' }

  const subjectValue = candidate.about_qq
  if (typeof subjectValue !== 'string' && !Number.isSafeInteger(subjectValue)) return { ok: false, reason: 'missing-subject-id' }
  const subject = String(subjectValue).trim()
  if (!/^\d{5,}$/.test(subject) || subject !== textSource.uid) return { ok: false, reason: 'subject-is-not-speaker' }

  const aboutName = String(candidate.about || '').trim()
  const aliases = [...selfAliases(subject, config), textSource.name]
  if (!aliases.filter(Boolean).includes(aboutName)) return { ok: false, reason: 'subject-name-mismatch' }

  const claim = exactClaim(text)
  const quote = exactClaim(evidence)
  if (!claim || claim.length < 4 || !quote.includes(claim)) return { ok: false, reason: 'claim-not-supported-by-evidence' }
  const candidateTerms = [...contentTerms(text)]
  if (!candidateTerms.some((term) => !GENERIC.has(term) && !/^(?:like|love|hate|prefer|always|usually|work|live|allergic|partner|wife|husband|child|remember)$/.test(term))) {
    return { ok: false, reason: 'missing-specific-detail' }
  }
  if (NEGATIVE.test(text) && POSITIVE.test(evidence) && !NEGATIVE.test(evidence)) return { ok: false, reason: 'polarity-mismatch' }
  if (POSITIVE.test(text) && NEGATIVE.test(evidence) && !POSITIVE.test(evidence)) return { ok: false, reason: 'polarity-mismatch' }
  return { ok: true, status: 'direct', evidence, speakerId: textSource.uid }
}

export function isLowSignalConversation(lines) {
  const content = (Array.isArray(lines) ? lines : []).map((line) => String(line?.text || '').trim()).filter(Boolean)
  if (!content.length) return true
  const durableHint = /过敏|忌口|约定|答应过|请记得|长期|一直|每(?:天|周|月|年)|allergic|promise|remember|daily|weekly|always/i
  const substantive = content.filter((text) => {
    if (BOILERPLATE.test(text) || TRANSIENT.test(text)) return false
    return durableHint.test(text) || DURABLE.test(text) || text.length >= 12
  })
  return substantive.length === 0
}
