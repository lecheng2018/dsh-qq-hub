// DSH 的 data.turn 是会话内序号，QQ 的 info.turnId 是调度器 id。当前宿主按 chatId
// 串行执行 prompt → turn/start → 工具 → turn/end → reply → group/result。
// prompt 可选接收调度器 turnId；旧宿主沿用上述顺序，只让带回合身份的投递消费证据。
export function createLookupTurns() {
  const sessions = new Map()
  const chats = new Map()
  const endedStaleMs = 5 * 60_000
  const recoveryGraceMs = 60_000

  function close(record) {
    if (!record || sessions.get(record.sessionId) !== record) return
    clearTimeout(record.timer)
    record.controller.abort()
    sessions.delete(record.sessionId)
    chats.delete(record.chatId)
  }

  function refresh(record) {
    clearTimeout(record.timer)
    const ttl = record.ended ? endedStaleMs : Math.max(endedStaleMs, record.turnTimeoutMs + recoveryGraceMs)
    record.timer = setTimeout(() => close(record), ttl)
    record.timer.unref?.()
  }

  function begin(sessionId, chatId, turnId, turnTimeoutMs = 600_000) {
    if (!sessionId || !chatId) return null
    const previous = sessions.get(sessionId)
    const sameTurn = previous && previous.chatId === chatId && previous.turnId != null && turnId != null && previous.turnId === turnId
    if (sameTurn) return previous
    close(previous)
    close(chats.get(chatId))
    const turnTimeout = Number(turnTimeoutMs)
    const record = { sessionId, chatId, turnId, turnTimeoutMs: Math.max(60_000, Number.isFinite(turnTimeout) && turnTimeout > 0 ? turnTimeout : 600_000), controller: new AbortController(), dshTurn: null, ended: false, lastText: '', committedTexts: [], lastStepHasToolCall: false, sources: [], queries: new Set() }
    sessions.set(sessionId, record)
    chats.set(chatId, record)
    refresh(record)
    return record
  }

  function observe(session, event) {
    const record = sessions.get(session?.id)
    if (!record || !event) return
    const data = event.data || {}
    if (event.type === 'turn/start') {
      if (record.ended) return
      if (data.turn != null && record.dshTurn != null && record.dshTurn !== data.turn) {
        if (typeof data.turn === 'number' && typeof record.dshTurn === 'number' && data.turn < record.dshTurn) return
        if (record.lastText && !record.lastStepHasToolCall) record.committedTexts.push(record.lastText)
        record.lastText = ''
        record.lastStepHasToolCall = false
      }
      if (data.turn != null) record.dshTurn = data.turn
      record.lastStepHasToolCall = false
      refresh(record)
      return
    }
    if (record.dshTurn != null && data.turn != null && data.turn !== record.dshTurn) return
    if (['turn/cancel', 'turn/cancelled', 'turn/failed', 'session/dispose'].includes(event.type)) {
      close(record)
      return
    }
    if (record.ended) return
    if (event.type === 'tool/call') {
      record.lastStepHasToolCall = true
    } else if (event.type === 'user/message') {
      if (data.source?.kind !== 'runtime-context' && record.lastText && !record.lastStepHasToolCall) {
        record.committedTexts.push(record.lastText)
        record.lastText = ''
        record.lastStepHasToolCall = false
      }
    } else if (event.type === 'assistant/message' && !data.interrupted) {
      record.dshTurn ??= data.turn
      const parts = Array.isArray(data.message?.content) ? data.message.content : []
      record.lastStepHasToolCall = record.lastStepHasToolCall || parts.some((part) => part && ['tool-call', 'tool_call', 'tool_use'].includes(part.type))
      const text = parts.filter((part) => part?.type === 'text').map((part) => part.text).join('').trim()
      if (text) record.lastText = text
    } else if (event.type === 'turn/end') {
      if (data.reason?.kind !== 'completed' || !record.lastText || (!record.queries.size && !record.sources.length && !record.plan)) {
        close(record)
        return
      }
      record.ended = true
    } else return
    refresh(record)
  }

  function forDelivery(info) {
    const record = chats.get(info?.chatId)
    if (!record || (record.turnId != null && record.turnId !== info?.turnId)
      || (info?.sessionId != null && record.sessionId !== info.sessionId)) return null
    return record
  }

  return {
    begin,
    forRecovery: (info) => {
      const record = forDelivery(info)
      return record?.ended && record.turnId != null && record.sessionId === info.sessionId ? record : null
    },
    forTool: (sessionId, chatId) => {
      const current = sessions.get(sessionId)
      return current?.chatId === chatId && !current.ended ? current : null
    },
    observe,
    active: (record) => record && sessions.get(record.sessionId) === record && !record.ended,
    take: (info, text) => {
      const record = forDelivery(info)
      if (!record?.ended) return null
      // 旧 prompt 未传 QQ turnId。只接受由本轮实际 DSH step 原样组成的投递正文。
      // 不用后缀/包含匹配，避免旁路改写文本消费本轮证据。
      const body = String(text || '').trim()
      const steps = [...record.committedTexts, record.lastText].filter(Boolean)
      const exactBodies = [steps.join('|||'), steps.join('\n'), record.lastText].filter(Boolean)
      if (record.turnId == null && !exactBodies.includes(body)) return null
      close(record)
      return record
    },
    finish: (result) => close(forDelivery(result)),
    dispose: () => { for (const record of sessions.values()) close(record) },
  }
}
