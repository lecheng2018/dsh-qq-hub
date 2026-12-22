// 联网检索面板：先看「通不通」，再试搜一句，不用等群里出了事故才发现检索是坏的。
//
// 只能调本模块登记过的路由（内置模块面板 base 为空，必须过 panel-calls 白名单）：
//   /web-lookup/status  只读，探活宿主 web 服务 + 报当前限额/缓存
//   /web-lookup/test    真搜一次（会花上游额度，但不写缓存、不计群额度）

const { useState, useEffect } = React

const S = {
  row: { display: 'flex', gap: 8, alignItems: 'baseline', marginBottom: 6 },
  k: { minWidth: 140, color: 'var(--ab-muted, #9aa3b2)' },
  v: { fontWeight: 600 },
  bar: { display: 'flex', gap: 8, marginTop: 10 },
  input: { flex: 1, minWidth: 180 },
  box: {
    whiteSpace: 'pre-wrap', fontFamily: 'monospace', fontSize: 12, lineHeight: 1.6,
    maxHeight: 340, overflow: 'auto', background: 'rgba(0,0,0,.25)',
    border: '1px solid rgba(255,255,255,.1)', borderRadius: 8, padding: 10, marginTop: 10,
  },
  item: { borderBottom: '1px solid rgba(255,255,255,.08)', padding: '6px 0' },
  url: { color: '#7fb2ff', wordBreak: 'break-all', fontSize: 12 },
}

return function WebLookupPanel(props) {
  const { Card, Btn } = ui
  const [d, setD] = useState(null)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [r, setR] = useState(null)
  const toast = (m, k) => props.toast && props.toast(m, k)
  const load = () => call('/web-lookup/status').then(setD).catch(() => setD({ ok: false, detail: '读不到状态' }))
  useEffect(() => { load() }, [])

  const run = async () => {
    const query = String(q || '').trim()
    if (!query) return toast('先写一句要查的', 'err')
    setBusy(true)
    setR(null)
    try { setR(await call('/web-lookup/test', { query })) } catch (error) { setR({ ok: false, message: String((error && error.message) || error) }) } finally { setBusy(false) }
  }

  const line = (k, v) => h('div', { style: S.row }, h('span', { style: S.k }, k), h('span', { style: S.v }, v))
  const on = Boolean(d && d.ok && d.enabled)
  const ready = Boolean(d && d.ok && d.ready)
  const state = !d ? '读着呢…' : (!d.ok ? '读不到' : (on ? (ready ? '开 · 就绪' : '开 · 检索源没就绪') : '关'))

  const coverage = (s) => s.eligible ? (100 * s.covered / s.eligible).toFixed(1) + '%' : '—'
  const stats = d && d.stats
  const total = stats && stats.total
  const summary = (s) => s.turns + ' 轮 · 应查 ' + s.eligible + ' · 覆盖 ' + coverage(s) + ' · 未覆盖 ' + s.missed
  const calls = (s) => '工具调用 ' + s.calls + ' · 补查尝试 ' + s.recoveries + ' · 重写 ' + s.corrected + ' · 上游请求 ' + s.requests
  const outcomes = (s) => '有来源 ' + s.ok + ' · 空结果 ' + s.empty + ' · 缓存 ' + s.cached + ' · 限额 ' + s.quota + ' · 错误 ' + s.errors
  return h('div', null,
    h(Card, { title: '状态', desc: '群里那个 qq_web_lookup 到底能不能用，看这一行就够了；「就绪」只代表宿主的搜索服务探活通过，不代表结果质量。' },
      line('总开关', state),
      d && d.ok ? line('宿主 web 服务', d.hasService ? '有' : '没有（DSH 太旧或没装搜索插件）') : null,
      d && d.ok ? line('每小时上限', d.perHour + ' 次／群') : null,
      d && d.ok ? line('单轮上限', d.perTurn + ' 次') : null,
      d && d.ok ? line('单次超时', Math.round(d.timeoutMs / 1000) + ' 秒') : null,
      d && d.ok ? line('同词缓存', d.cacheSeconds ? d.cacheSeconds + ' 秒（当前缓存 ' + d.cacheSize + ' 条）' : '关') : null,
      d && d.ok && d.factGuard ? line('溯源守卫', d.factGuard.enabled === false ? '关' : (d.factGuard.mode === 'log' ? '只记日志' : '拦截')) : null,
      d && d.ok && d.detail ? h('div', { className: 'ab-note warn', style: { marginTop: 8 } }, d.detail) : null,
      d && d.ok && d.envOff ? h('div', { className: 'ab-note warn', style: { marginTop: 8 } }, '环境变量 QQHUB_GROUP_WEB_QA 把这项能力硬关了，改配置也不会生效。') : null,
      d && d.ok && !d.enabled ? h('div', { className: 'ab-note', style: { marginTop: 8 } }, '总开关在「群设置 → 联网问答（只读）」里，现在是关的。下面试搜不受总开关影响，可以先拿来看通不通。') : null,
      h('div', { style: S.bar }, h(Btn, { small: true, kind: 'ghost', onClick: load }, '重新探活'))),

    total ? h(Card, { title: '群聊查证 · 最近 24 小时', desc: '仅本次模块启动后的最近 ' + stats.limit + ' 个群回合。应查由策略估计；覆盖率 = 应查回合中发起过上游请求或命中缓存的比例，同轮多查只算一轮。下方次数按调用计，含未识别为应查的回合。' },
      line('策略', ({ conservative: '保守', balanced: '均衡', proactive: '积极' })[d.mode]),
      h('div', null, summary(total)), h('div', null, calls(total)), h('div', null, outcomes(total)),
      line('探活与检索总耗时', (total.searchMs / 1000).toFixed(1) + ' 秒'),
      h('div', { style: S.bar }, h(Btn, { small: true, kind: 'ghost', onClick: load }, '刷新统计')),
      stats.groups.length ? h('div', { style: S.box }, stats.groups.map((s) => h('div', { key: s.group, style: S.item },
        h('strong', null, s.group), h('div', null, summary(s)), h('div', null, calls(s)), h('div', null, outcomes(s))))) : null) : null,

    h(Card, { title: '试搜一下', desc: '真打一次宿主搜索（会花一次上游额度），结果不写缓存、不计入群里的每小时次数。查 AI / 科技 / 海外产品时用纯英文关键词更准。' },
      h('div', { style: S.bar },
        h('input', {
          className: 'ab-input', style: S.input, value: q, placeholder: '例如：OpenAI latest model 2026',
          onInput: (e) => setQ(e.target.value),
          onKeyDown: (e) => { if (e.key === 'Enter') run() },
        }),
        h(Btn, { kind: 'primary', disabled: busy, onClick: run }, busy ? '查着呢…' : '试搜')),
      r && r.ok
        ? h('div', null,
            h('div', { className: 'ab-small ab-muted', style: { marginTop: 10 } },
              r.code === 'ok' ? '拿到 ' + (r.items || []).length + ' 条带来源的结果' : (r.code === 'empty' ? '一条带来源的都没拿到（这就是群里会听到「没查到」的情况）' : String(r.code || ''))),
            (r.items || []).length
              ? h('div', null, (r.items || []).map((it, i) => h('div', { key: it.url + i, style: S.item },
                  h('div', { className: 'ab-small' }, (i + 1) + '. ' + (it.title || '（无标题）') + (it.date ? '｜发布于 ' + it.date : '')),
                  h('div', { style: S.url }, it.url),
                  it.excerpt ? h('div', { className: 'ab-small ab-muted', style: { marginTop: 2 } }, it.excerpt) : null)))
              : null,
            h('div', { style: S.box }, String(r.message || '')))
        : null,
      r && !r.ok
        ? h('div', { className: 'ab-note err', style: { marginTop: 10 } }, '[' + (r.code || 'error') + '] ' + (r.message || '没成功'))
        : null),
  )
}
