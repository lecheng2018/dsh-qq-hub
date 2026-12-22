const DAY = 24 * 3600_000
const MAX_TURNS = 20_000
const counters = () => ({ turns: 0, eligible: 0, covered: 0, missed: 0, calls: 0, recoveries: 0, corrected: 0, requests: 0, ok: 0, cached: 0, empty: 0, quota: 0, errors: 0, searchMs: 0 })

// group/result 才计一轮。同轮换词、命中缓存、接口未就绪均需与“根本没调”分开。
export function createLookupStats(now = Date.now) {
  const active = new Map()
  const history = []
  function prune() {
    const cutoff = now() - DAY
    while (history.length && (history[0].at <= cutoff || history.length > MAX_TURNS)) history.shift()
  }
  function begin(turn) {
    if (!turn.turnId) return
    const current = active.get(turn.chatId)
    if (current?.turnId === turn.turnId) {
      current.counts.eligible = Number(Boolean(turn.plan))
      turn.counts = current.counts
      return
    }
    const counts = counters()
    counts.turns = 1
    counts.eligible = Number(Boolean(turn.plan))
    active.set(turn.chatId, { turnId: turn.turnId, counts, turn })
    turn.counts = counts
  }
  function finish({ chatId, turnId, state, reason } = {}) {
    const item = active.get(chatId)
    if (!item || item.turnId !== turnId) return
    active.delete(chatId)
    for (const timer of item.turn.searchTimers || []) timer.settle()
    const { counts } = item
    if (!counts.calls && !counts.recoveries && (state === 'cancelled' || state === 'failed' || reason === 'prompt-blocked')) return
    counts.covered = Number(counts.eligible && (counts.requests > 0 || counts.cached > 0))
    counts.missed = counts.eligible - counts.covered
    history.push({ at: now(), chatId, counts: { ...counts } })
    prune()
  }
  function snapshot() {
    prune()
    const groups = new Map()
    const total = counters()
    for (const { chatId, counts } of history) {
      if (!groups.has(chatId)) groups.set(chatId, { group: `群 ${groups.size + 1}`, ...counters() })
      const group = groups.get(chatId)
      for (const key of Object.keys(total)) {
        total[key] += counts[key]
        group[key] += counts[key]
      }
    }
    return { total, groups: [...groups.values()].sort((a, b) => b.turns - a.turns), limit: MAX_TURNS }
  }
  return { begin, finish, snapshot, clear() { active.clear(); history.length = 0 } }
}
