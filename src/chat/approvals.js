// 通用工具审批流（Tool Approval / approval/request）状态机与审批卡系统
//
// 当模型需要执行高权限或敏感工具时（DSH approval/request waterfall）：
// 1. 生成带编号（#1, #2...）的审批卡推送给主人私聊；
// 2. 挂起工具执行等待主人审批决策；
// 3. 解析「通过 #编号」或「拒绝 #编号」，返回 'allowed-once' 或 'rejected'。

import { redact } from '../core/redact.js'

let nextApprovalId = 1

/**
 * 格式化审批卡文本
 * @param {object} entry 审批条目
 * @param {{timeoutMs?: number}} [meta] 审计 C-4：有效期秒数随 timeoutMs 动态渲染（不再写死 60）
 */
export function formatApprovalCard(entry, { timeoutMs = 60_000 } = {}) {
  const seconds = Math.max(1, Math.round(Number(timeoutMs) / 1000 || 60))
  const parts = []
  parts.push(`📋 待审批操作 #${entry.id}`)
  parts.push(`🔧 工具：${entry.toolName}`)

  if (entry.command) {
    const cmd = String(entry.command).trim()
    parts.push(`💻 命令：${redact(cmd.length > 300 ? cmd.slice(0, 300) + '…' : cmd)}`)
  } else if (entry.args) {
    const raw = typeof entry.args === 'string' ? entry.args : JSON.stringify(entry.args)
    parts.push(`📦 参数：${redact(raw.length > 200 ? raw.slice(0, 200) + '…' : raw)}`)
  }

  if (entry.reason) {
    parts.push(`❓ 原因：${String(entry.reason).trim()}`)
  }

  parts.push(`\n✅ 回复「同意」放行（或 yes / y）\n❌ 回复「拒绝」拦下（或 no / n）`)
  parts.push(`有多条待办时带上编号，例如「同意 #${entry.id}」（${seconds} 秒内有效）`)
  // 审计 C-4：本会话同类操作可一次放行，省得主人反复被同一种工具打断。
  parts.push(`💡 想这次都不用再问：回复「同意 #${entry.id} 并不再问」（只免本会话同类工具）`)
  // 审计 S09：过去只校验「回复者是不是主人」，不校验在哪个会话回复——主人在群里
  // 回「同意」也会放行，等于把高危操作的批准权开放给了群消息链路。
  // 现在绑定发卡私聊，文案先把去处写清楚。
  parts.push(`（请在审批卡所在的这个私聊里回复；在群里回复不会生效）`)
  return parts.join('\n')
}

/**
 * 解析用户在 QQ 里的审批回复
 * @param {string} text 用户回复内容
 * @returns {{ action: 'approve'|'deny', id?: number } | null}
 */
export function parseApprovalCommand(text) {
  const t = String(text || '').trim().toLowerCase()

  // 审计 C-4（2026-12-02）：「同意 #3 并不再问」「都同意」——批准并给本会话同类工具发放行证。
  // 必须排在普通「同意」之前（否则前缀被 approve 分支吞掉）。
  const alwaysMatch = t.match(/^(?:同意|通过|允许|放行|批准|yes|ok)\s*(?:#\s*(\d+)\s*)?(?:并\s*|且\s*)?(?:本会话\s*)?不再(?:问|询问)/i)
  if (alwaysMatch) {
    return { action: 'approve-always', id: alwaysMatch[1] ? parseInt(alwaysMatch[1], 10) : undefined }
  }
  const allMatch = t.match(/^(?:都|全部|总是)(?:同意|通过|放行)(?:\s*#\s*(\d+))?$/i)
  if (allMatch) {
    return { action: 'approve-always', id: allMatch[1] ? parseInt(allMatch[1], 10) : undefined }
  }

  // 匹配：通过 #1, 同意 2, 放行, pass 1, yes, ok #3
  const approveMatch = t.match(/^(?:通过|同意|允许|放行|批准|pass|yes|ok|y)\s*(?:#?(\d+))?$/i)
  if (approveMatch) {
    const id = approveMatch[1] ? parseInt(approveMatch[1], 10) : undefined
    return { action: 'approve', id }
  }

  // 匹配：拒绝 #1, 取消 2, 不行, deny 1, no, 别
  const denyMatch = t.match(/^(?:拒绝|取消|不行|拦下|别|deny|no|n)\s*(?:#?(\d+))?$/i)
  if (denyMatch) {
    const id = denyMatch[1] ? parseInt(denyMatch[1], 10) : undefined
    return { action: 'deny', id }
  }

  return null
}

function extractDisplayReason(displayReason) {
  if (typeof displayReason === 'string' && displayReason.trim()) return displayReason.trim()
  if (displayReason && typeof displayReason === 'object') {
    const picked = displayReason['zh-CN'] || displayReason.zh || displayReason['zh-Hans'] || displayReason.en
      || Object.values(displayReason).find((v) => typeof v === 'string' && v.trim())
    if (typeof picked === 'string' && picked.trim()) return picked.trim()
  }
  return ''
}

/**
 * 创建审批管理器
 */
export function createApprovalRegistry({ deliver, ownerQQ, timeoutMs = 180_000, log } = {}) {
  // id (number) → { id, toolName, reason, command, args, resolve, timer, createdAt, sessionId, chatId }
  const pending = new Map()
  // 审计 C-4（2026-12-02）：「同意并本会话不再问」的进程内放行证：
  // Map<sessionId, Set<toolName>>。只在宿主进程生命周期内有效，插件重载即失效；
  // 只免同类工具、只免这一个会话，跨会话/换工具照常审批。
  const grants = new Map()

  /**
   * 注册一项审批请求并返回 Promise<'allowed-once'|'rejected'>
   */
  async function request(req, { chatId, sessionId, command, args, reason } = {}) {
    const id = nextApprovalId++
    const owner = typeof ownerQQ === 'function' ? ownerQQ() : ownerQQ
    // fail-closed（缺陷：ownerQQ 空值降级）：未配置主人时直接拒绝，绝不把审批卡发进
    // 来源聊天（可能是白名单群，导致群内任何人可批）。
    const targetChat = owner ? `private:${owner}` : ''

    if (!targetChat) {
      log?.warn?.(`[approvals] 未配置主人 QQ，无法发送审批卡，直接拒绝`)
      return 'rejected'
    }

    const toolName = String(req?.toolName || 'unknown')
    // 本会话已放行同类工具：不发卡、不挂起，直接走 DSH 的 allowed-once 语义。
    if (sessionId && grants.get(String(sessionId))?.has(toolName)) {
      log?.debug?.(`[approvals] 会话 ${sessionId} 已放行 ${toolName}（不再询问）`)
      return 'allowed-once'
    }

    const resolvedReason = String(reason || extractDisplayReason(req?.displayReason) || req?.reason || '').trim()
    const entry = {
      id,
      toolName,
      reason: resolvedReason,
      command: command || req?.arguments?.command || '',
      args: args || req?.arguments || null,
      callId: req?.callId,
      sessionId,
      chatId: targetChat,
      createdAt: Date.now()
    }

    const cardText = formatApprovalCard(entry, { timeoutMs })

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (!pending.has(id)) return
        pending.delete(id)
        log?.warn?.(`[approvals] 审批超时 #${id} (${entry.toolName})`)
        resolve('rejected')
        if (typeof deliver === 'function') {
          deliver(targetChat, `⏰ 操作 #${id} (${entry.toolName}) 审批已超时，已自动拦截。`).catch(() => {})
        }
      }, timeoutMs)

      // T3.6：请求进来时就已 abort（回合已取消/超时）→ 立刻早退：不发卡、不挂 pending。
      // 只靠下面的 abort 监听是无效的——事件早就错过了，卡片仍会发给主人并永久挂着。
      if (req.signal?.aborted) {
        clearTimeout(timer)
        resolve('cancelled')
        return
      }

      // 监听 signal 中止
      if (req.signal) {
        req.signal.addEventListener('abort', () => {
          if (!pending.has(id)) return
          pending.delete(id)
          clearTimeout(timer)
          resolve('cancelled')
        }, { once: true })
      }

      pending.set(id, {
        ...entry,
        resolve,
        timer
      })

      // 即刻发送审批卡给主人
      if (typeof deliver === 'function') {
        Promise.resolve(deliver(targetChat, cardText)).catch((error) => {
          log?.warn?.(`[approvals] 发送审批卡失败:`, error.message)
        })
      }
    })
  }

  /**
   * 尝试处理主人在 QQ 里回复的审批指令
   * @param {string} text 用户输入的文字
   * @param {string} userId 发送者 QQ 号
   * @param {string} chatId 所在会话
   * @returns {boolean} 是否被审批处理器处理
   */
  function handleReply(text, userId, chatId) {
    const owner = typeof ownerQQ === 'function' ? String(ownerQQ()) : String(ownerQQ || '')
    // fail-closed（缺陷：ownerQQ 空值时跳过校验）：未配置主人或发送者不是主人都不消费。
    if (!owner || String(userId) !== owner) {
      return false
    }

    // 先判「这到底是不是一条审批指令」，再判会话作用域（审计跟进，2026-11-22 实机）。
    // 过去作用域校验排在解析之前，于是主人在群里说的**任何**话——「你是什么模型？」
    // 「上面有个打广告的」——都会打一条「拒绝非发卡私聊的审批指令」。那句话根本不是
    // 审批指令，日志却把它记成一次审批尝试，排查审批问题时会当成假信号（实机 8 条该日志
    // 里只有 1 条是真的审批指令）。顺序倒过来：非审批指令、以及没有待审批在等时，直接
    // 安静放行，只有「确实是审批指令 + 确实有挂起项」才轮到作用域判定与这条日志。
    //
    // 返回值语义不变：三处 early return 仍都是 false（不消费，交回正常聊天流程）。
    const parsed = parseApprovalCommand(text)
    if (!parsed) return false

    if (pending.size === 0) {
      return false
    }

    // 审计 S09：审批必须绑定发卡私聊。卡片固定投到 private:<主人>，批复也必须
    // 出自同一个会话——主人在群里回「同意」不再放行。这里刻意**不回任何提示**：
    // 在群里提示「请在私聊回复」本身就会向群成员泄露「存在待审批的高危操作」。
    if (String(chatId || '') !== `private:${owner}`) {
      log?.debug?.(`[approvals] 拒绝非发卡私聊的审批指令（chatId=${String(chatId || '')}，待审批 ${pending.size} 条，动作 ${parsed.action}）`)
      return false
    }

    // 匹配待审批条目
    let target = null
    if (parsed.id !== undefined) {
      target = pending.get(parsed.id)
      if (!target) {
        if (typeof deliver === 'function') {
          deliver(chatId, `⚠️ 未找到编号为 #${parsed.id} 的待审批操作（可能已超时或已处理）。`).catch(() => {})
        }
        return true
      }
    } else if (pending.size === 1) {
      // 只有一条待审批：允许不带编号（「同意」/yes/y、「拒绝」/no/n 直接生效）——
      // 主人反馈「同意命令太复杂」，单条时再要求编号纯属多余。
      target = [...pending.values()][0]
    } else {
      // 多条待审批：不自动选中（宽匹配「可以/ok」可能误批别的待办项），回显编号让主人指定。
      const lines = [...pending.entries()].map(([i, t]) => `#${i} ${t.toolName || '操作'}`).join('、')
      if (typeof deliver === 'function') {
        deliver(chatId, `⚠️ 当前有多条待审批：${lines}。请带上编号，例如「同意 #${[...pending.keys()][0]}」`).catch(() => {})
      }
      return true
    }

    pending.delete(target.id)
    clearTimeout(target.timer)

    if (parsed.action === 'approve' || parsed.action === 'approve-always') {
      // 审计 C-4：「同意并本会话不再问」——发放行证（进程内、限会话、限同类工具）。
      if (parsed.action === 'approve-always' && target.sessionId) {
        const key = String(target.sessionId)
        if (!grants.has(key)) grants.set(key, new Set())
        grants.get(key).add(String(target.toolName || 'unknown'))
      }
      log?.info?.(`[approvals] 主人批准了操作 #${target.id} (${target.toolName})${parsed.action === 'approve-always' ? '，本会话同类不再问' : ''}`)
      target.resolve('allowed-once')
      if (typeof deliver === 'function') {
        deliver(chatId, parsed.action === 'approve-always'
          ? `✅ 已批准操作 #${target.id} (${target.toolName})，本会话同类操作不再问，继续执行。`
          : `✅ 已批准操作 #${target.id} (${target.toolName})，继续执行。`).catch(() => {})
      }
    } else {
      log?.info?.(`[approvals] 主人拒绝了操作 #${target.id} (${target.toolName})`)
      target.resolve('rejected')
      if (typeof deliver === 'function') {
        deliver(chatId, `❌ 已拦截操作 #${target.id} (${target.toolName})。`).catch(() => {})
      }
    }

    return true
  }

  /**
   * 取消所有审批
   */
  function clear(reason = '已清空') {
    for (const [id, entry] of pending.entries()) {
      clearTimeout(entry.timer)
      entry.resolve('cancelled')
    }
    pending.clear()
    grants.clear() // 放行证随插件生命周期作废（审计 C-4）
  }

  return {
    request,
    handleReply,
    clear,
    list: () => [...pending.values()],
    count: () => pending.size
  }
}
