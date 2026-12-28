// QQ Hub · 宿主半边（DSH 插件入口）—— 组合根
//
// 让 DSH 里的 AI 以独立 QQ 号「大肥鱼」住在 QQ 里：
//   SnowLuma（OneBot v11）⇄ 本插件 ⇄ DSH 会话（QQ Hub 自带的 preset + 人格）
// 面板在侧栏「自动化任务」下面（网页半边见 client/client.js），这里提供它要的 /qq-hub/api/* 接口。
//
// 本文件只做「装配」：创建各层、按顺序接线。分层（host.js 1.3.65 拆分，函数体逐字搬运）：
//   src/host/http.js            面板 HTTP 小工具（send/readBody/route…）
//   src/host/gateway.js         QQ 网关连接层（OneBot 客户端 + 登录核对 + 事件分发 + 补收）
//   src/host/models.js          DSH 模型目录（listModels + 缓存）
//   src/host/current-hub.js     当前核心的冻结窄 facade
//   src/host/effects.js         DSH 旁路 seam（审批流/交互提问/会话监听/看门狗）
//   src/host/panel/overview.js  面板聚合视图（overview/脱敏/连接诊断）
//   src/host/panel/routes-*.js  72 条面板路由按域拆分
// 业务能力本身都是模块（src/modules/）：表情、语音、记忆、空间、B 站、生图……
// 能单独关掉，也能用自己写的替换。
//
// ⚠ 安全默认：总开关关、试运行开。不手动打开，一句都不会真的发到 QQ。

import { patchFnosFsync } from './core/fnos-fsync-patch.js'
patchFnosFsync() // 自动应用 fnOS 祖先目录耐久性同步容错，避免图片登记附件抛 EACCES

import { readFileSync, existsSync, renameSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { loadConfig, saveConfig } from './core/config.js'
import { dataDir, readJson, writeJson } from './core/store.js'
import { createLogger } from './core/logger.js'
import { registerSecret } from './core/redact.js'
import { collectSecretValues } from './core/config-secrets.js'
import { createSnowLumaManager } from './snowluma/manager.js'
import { createChatLog, createChatLogApi } from './chat/chat-log.js'
import { createQuestionRegistry } from './chat/questions.js'
import { createApprovalRegistry } from './chat/approvals.js'
import { createRecentMedia } from './chat/recent-media.js'
import { createInboundAudio } from './chat/inbound-audio.js'
import { createQuotedMessages } from './chat/quoted-messages.js'
import { createInboundImages } from './chat/inbound-images.js'
import { createInboundVision } from './chat/inbound-vision.js'
import { workspaceDirOf, migrateLegacyWorkspace, workspaceMainDirectory } from './chat/workspace.js'
import { createLocal } from './local/local.js'
import { createGroupRoles } from './chat/group-roles.js'
import { isStickerCandidate } from './chat/inbound.js'
import { defaultModel, askModel } from './core/llm.js'
import { runCommand, createMutes } from './chat/commands.js'
import { listPersonas, readPersona, currentPersonaText, rulesText, seedPersonas, personaIdFor } from './persona/personas.js'
import { createModules, API_VERSION } from './core/modules.js'
import { createBrowserService } from './browser/index.js'
import { createMarket } from './core/market.js'
import { createBridge } from './core/bridge.js'
import { createDangerGuard } from './security/danger.js'
import { BUILTINS } from './modules/index.js'
import { createSharedOutbox } from './host/shared-outbox.js'
import { createHubEgress } from './host/hub-egress.js'
// 分层后的装配件
import { createHttpKit, openLocalFolder } from './host/http.js'
import { createModelDirectory } from './host/models.js'
import { createGateway } from './host/gateway.js'
import { createModularCore } from './host/modular-core.js'
import { createCurrentHub } from './host/current-hub.js'
import { createModuleSendBridge } from './host/module-send-bridge.js'
import { createHostEffects } from './host/effects.js'
import { createPanelOverview } from './host/panel/overview.js'
import { registerConfigRoutes } from './host/panel/routes-config.js'
import { registerPurposeRoutes } from './host/panel/routes-purpose.js'
import { registerGatewayRoutes } from './host/panel/routes-gateway.js'
import { registerPersonaRoutes } from './host/panel/routes-persona.js'
import { registerModulesRoutes } from './host/panel/routes-modules.js'
import { registerBrowserRoutes } from './host/panel/routes-browser.js'
import { registerMiscRoutes } from './host/panel/routes-misc.js'

export const name = 'qq-hub'
// 注意：不要把 userQuestions 写进 inject。
// cordis 4 的 Fiber._refresh() 会对 inject 里每个 key 做「实现必须存在」判定，
// 缺一个就把 epoch 设成 INACTIVE，插件永远不启动（这正是之前 /qq-hub/api/* 全 404 的根因）。
// userQuestions 在 0.2.2-alpha.2 运行时并不存在，所以只能运行时探测（见 host/effects.js）。
// timer 同理：DSH 0.4.0-alpha.2 起服务键由 `timer` 改名为 `std:timer`，写死任一个都会在另一侧
// 永远 pending（0.4.0-rc.1 上 qq-hub 卡在 waiting for service: timer 就是这个原因）。
// 本插件只在看门狗/孤儿巡检里用过 ctx.interval 这个 mixin，现改为原生定时器，不再依赖该服务。
export const inject = ['agents', 'sessions', 'webServer', 'workspaceRegistry', 'attachments', 'systemPrompt', 'llm']

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PKG = (() => {
  try { return JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) } catch (error) { return { version: '?' } }
})()
const VERSION = PKG.version
// 模块工具代际：本实例内的自增号（热重载会新建实例，配合 mountedTools 的 Map 实现「整套重挂」）
let TOOLS_GEN = 1
const PREFIX = '/qq-hub/api'

/**
 * T3.4：取会话 preset（多层级回落）。
 * DSH `0.2.3-alpha.2` 把 `agentPreset` 挪进了 `session.header.agentPreset`；只读旧字段会让
 * 所有 QQ Hub 会话被当成「别人的网页会话」——分群人设映射失效、危险命令闸整条漏放。
 * 顺序：header 优先，其次旧位置（兼容老 DSH），最后才是裸 scope。
 * @param {object} scope 宿主上下文 / 执行请求（形如 { agent: { session: {...} }, session: {...} }）
 * @returns {string} 取不到时空串
 */
export function agentPresetOf(scope) {
  return String(
    scope?.agent?.session?.header?.agentPreset
    || scope?.session?.header?.agentPreset
    || scope?.agent?.session?.agentPreset
    || scope?.session?.agentPreset
    || scope?.agentPreset
    || '',
  )
}

/**
 * T3.4：构造「这个 DSH 会话是不是 QQ Hub 的」判定（危险命令闸与面板共用同一口径）。
 * @param {{ chatOfSession?: (sessionId: string) => string, isSystemSession?: (sessionId: string) => boolean }} o
 * @returns {(sessionId: string, exec: object) => boolean}
 */
export function makeIsQqSession({ chatOfSession, isSystemSession } = {}) {
  return (sessionId, exec) => {
    try { if (sessionId && chatOfSession?.(sessionId)) return true } catch { /* hub 未就绪时按下面的判定继续 */ }
    if (agentPresetOf(exec).startsWith('qq-hub-')) return true
    try { if (sessionId && isSystemSession?.(sessionId)) return true } catch { /* 系统会话查询失败 = 不是 */ }
    return false
  }
}

export function apply(ctx) {
  const logger = createLogger({ dsh: ctx })
  const log = logger.child('core')
  let cfg = loadConfig()
  let mods = null
  let market = null
  let bridge = null
  let hub = null // 当前核心的冻结 facade，在 modular core 成功后创建；失败时不存在旧实例可回退
  let dangerGuard = null // 危险命令确认（security.dangerConfirm 开着才生效）
  let browser = null // 共享浏览器（模块真要用时才启动，见 src/browser/）
  const getConfig = () => cfg
  const chatLogStore = createChatLog({ getConfig, log: logger.child('chat-log') })
  const chatLog = createChatLogApi(chatLogStore)
  ctx.effect(() => chatLogStore.startRetention(), 'qq-hub: 聊天流水保留清理')
  // 遍历**全部已登记敏感路径**（TTS/ASR/向量/精排/各平台 Cookie/模块动态注册的 secret）：
  // 旧写法只登记了 5 个字段，导致 voice.qwenApiKey、ext.memory.vectorApiKey 等
  // 照样以明文出现在日志与错误信息里（redact 找不到它们）。
  const secrets = () => { for (const val of collectSecretValues(cfg)) registerSecret(val) }
  const setConfig = (next) => {
    const before = cfg
    cfg = saveConfig(next)
    // 改机器人号后旧连接的核对结果立刻失效，必须重新核对才能处理消息或完成向导。
    if (before.botQQ !== cfg.botQQ) {
      gatewayState.wrongAccount = ''
      if (gatewayState.onebotState === 'connected') onebot.restart()
    }
    secrets()
    // 联动工具的描述里带着角色名（bridge.builtinTools 走身份中枢 resolveCharacterIdentity），
    // 换人设卡也得重新注册一次，否则别的 AI 看到的工具说明会一直停在启动时那张卡上。
    const personaChanged = JSON.stringify(before.persona || null) !== JSON.stringify(cfg.persona || null)
    if (bridge && (before.bridge.dshTools !== cfg.bridge.dshTools || personaChanged)) bridge.refresh()
    if (mods && (JSON.stringify(before.modules) !== JSON.stringify(cfg.modules) || before.safeMode !== cfg.safeMode)) mods.sync().catch(() => {})
    mods?.emit('config', cfg, before)
    return cfg
  }
  secrets()
  seedPersonas()

  // 默认工作区从 Aurabot/qq-chats 改名为 QQ Hub/qq-chats（1.4.8）：老目录还在、又没在 DSH 里登记过
  // （登记过的会话还挂在这个路径上，宿主没有改路径的接口），就先整体改名带过来；面板里自己填过路径的人
  // 一律不动。失败就继续用老位置，只记一条日志（见 chat/workspace.js）。
  const workspaceRegisteredAt = (dir) => {
    try {
      const reg = ctx.get('workspaceRegistry') || ctx.workspaceRegistry
      const norm = (p) => String(p || '').replace(/[\\/]+$/, '').toLowerCase()
      return Boolean(reg?.list?.().some((w) => norm(workspaceMainDirectory(reg, w)) === norm(dir)))
    } catch {
      return true // 登记表拿不到就当登记过：宁可位置旧，也别把会话落脚点搬丢
    }
  }
  migrateLegacyWorkspace(cfg, { log, isRegistered: workspaceRegisteredAt })

  // ---------- 人格与规则：通过提示词变量注入到 QQ Hub 的三个 preset ----------
  const variable = (n, fn) => ctx.effect(() => ctx.systemPrompt.variable(n, fn), `qq-hub: 变量 ${n}`)
  const rulesOpts = (kind) => (mods ? { off: mods.builtinOff(), extra: mods.rules(kind) } : {})
  // 扩展模块能整段改写人格和规则（同步：提示词变量不能等）
  const rewrite = (event, text, ...args) => { const r = mods ? mods.filterSync(event, text, ...args) : text; return typeof r === 'string' ? r : r === null ? '' : text }

  // 提示词变量：动态感知当前会话（群聊/私聊专属人设卡）。
  //
  // 这里回落到全局卡是**最后一道保险**，不是常态：一旦反查不到「这个会话属于哪个聊天」，
  // 分群/群默认人设就整轮失效，而且旧实现连一行日志都不留 —— 用户看到的就是
  // 「分群人设配了没用」（2026-11-23 排查）。所以回落要留痕，且每个会话只报一次。
  const personaFallbackWarned = new Set()
  function notePersonaFallback(sid, why) {
    const key = String(sid || 'no-session')
    if (personaFallbackWarned.has(key)) return
    personaFallbackWarned.add(key)
    const line = `人设回落全局卡：会话 ${key.slice(-8)} ${why}｜该会话的分群/群默认人设本次不生效`
    // 根 logger 只有 child/recent/onEntry，没有 warn —— 旧的 logger?.warn?.(line) 是空操作。
    // 日志文件靠 log（= logger.child('core')）这一条落盘，面板「日志」页也读它。
    log?.warn?.(line)
  }

  function resolvePersonaForContext(context) {
    const sid = context?.agent?.session?.id || context?.session?.id || context?.sessionId
    // 这个变量是**全局**注册的，DSH 每次组装会对所有会话无条件求值（不只是 QQ Hub 的三个 preset），
    // 所以 subagent / 别的插件的会话也会走到这里。它们本来就不该有分群/群默认人设 ——
    // 过去一律打「映射缺失」告警，每天几十条全是噪音（真机 11-27：19 条/天，解开会话元数据
    // 确认全是 origin=subagent / agentPreset=standard）。只有 QQ Hub 自己的 preset
    // 才可能出现「本该有分群人设但没解析到」这种真问题，其余安静返回全局卡即可。
    // T3.4：DSH 0.2.3-alpha.2 把 preset 挪进了 session.header.agentPreset（顶层与 session 两层都要认），
    // 只读旧字段会让所有 QQ Hub 会话被当成「别人的会话」→ 分群人设映射整条失效。
    const preset = agentPresetOf(context)
    const isQqHubSession = preset.startsWith('qq-hub-')
    try {
      if (sid && hub?.chatOfSession) {
        const chatKey = hub.chatOfSession(sid)
        if (chatKey) {
          const parts = String(chatKey).split(':')
          const chat = parts[0] === 'group'
            ? { kind: 'group', groupId: parts[1], chatId: chatKey }
            : { kind: 'private', userId: parts[1], chatId: chatKey }
          const c = getConfig()
          const want = personaIdFor(chat, c)
          if (want) {
            const p = readPersona(want)
            if (p?.body) return rewrite('persona', p.body)
            notePersonaFallback(sid, `按 ${chatKey} 选中的卡 ${want} 读不到正文`)
          } else {
            notePersonaFallback(sid, `按 ${chatKey} 没选出人设卡`)
          }
        } else if (isQqHubSession && !hub?.isSystemSession?.(sid) && !hub?.isArchivingSession?.(sid)) {
          // 只有 QQ Hub 自己的会话才可能「本该有」分群人设；非 QQ 会话反查不到是常态，不告警。
          notePersonaFallback(sid, '反查不到它属于哪个聊天（会话映射缺失）')
        }
      } else if (isQqHubSession && !hub?.chatOfSession) {
        notePersonaFallback(sid, '当前核心没有 chatOfSession 反查接口')
      }
    } catch (e) {
      // 根 logger 没有 debug/warn 方法（只有 child/recent/onEntry），旧写法 logger?.debug?.() 是
      // 永远不触发的空操作 —— 统一走 log（= logger.child('core')）。
      log?.debug?.(`按会话解析人设变量失败：${e?.message || e}`)
      if (isQqHubSession) notePersonaFallback(sid, `解析时出错：${e?.message || e}`)
    }
    return rewrite('persona', currentPersonaText(getConfig().persona.current))
  }

  // 三个变量的取值函数抽出来复用：新核心按会话再注册一遍（热重载后宿主侧变量可能缺失，
  // 缺了就报 unknown prompt variable "{{qq_hub_rules_private}}" → 整轮直接 error）
  const promptVarText = {
    qq_hub_persona: (context) => resolvePersonaForContext(context),
    qq_hub_rules_private: () => {
      const base = rewrite('rules', rulesText('private', cfg, rulesOpts('private')), 'private')
      // 危险命令确认开着时补一句：被拦下要如实告诉主人，别绕着写
      return base + (cfg.security && cfg.security.dangerConfirm
        ? '\n【危险命令】终端命令如果被安全策略拦下（删根目录/格式化/关机/下载后直接执行等），把命令原文和原因如实告诉主人，等主人回复「确认」后再重试；不要换一种写法绕过。'
        : '')
    },
    qq_hub_rules_social: () => rewrite('rules', rulesText('social', cfg, rulesOpts('social')), 'social'),
  }
  for (const [n, fn] of Object.entries(promptVarText)) variable(n, fn)

  // ---------- QQ 网关（连接层：SnowLuma + OneBot 状态机，见 host/gateway.js） ----------
  const snowluma = createSnowLumaManager({
    getConfig,
    log: logger.child('snowluma'),
    // 控制台密码由插件自动生成并保存，用户不用管
    savePassword: (pw, auto = true) => setConfig({ ...cfg, snowluma: { ...cfg.snowluma, webuiPassword: pw, passwordAuto: auto } }),
  })
  const endpoint = () => {
    const s = cfg.snowluma
    // 接自己的 OneBot 时只认填的地址；用 SnowLuma 时没填的从它的配置里读
    const auto = cfg.gateway === 'onebot' || (s.httpUrl && s.wsUrl) ? null : snowluma.endpoint()
    return {
      httpUrl: s.httpUrl || auto?.httpUrl || '',
      wsUrl: s.wsUrl || auto?.wsUrl || '',
      httpToken: s.httpToken || auto?.httpToken || '',
      wsToken: s.wsToken || auto?.wsToken || '',
    }
  }

  /** 唯一实时事件链：Registry → Turn → Assembly → Outbox。 */
  function dispatchEvent (ev, kind) {
    const sink = (error) => log.error(kind === 'poke' ? '处理戳一戳出错：' : '处理消息出错：', error.message)
    modularCoreApi.dispatchLegacyEvent(ev).catch(sink)
  }
  const gateway = createGateway({
    getConfig, snowluma, endpoint, logger, log,
    getHub: () => hub, getMods: () => mods, getDangerGuard: () => dangerGuard,
    getModularCore: () => modularCoreApi,
    dispatch: dispatchEvent,
  })
  const { onebot } = gateway
  const gatewayState = gateway.state
  const groupRoles = createGroupRoles({ onebot, getConfig, log: logger.child('chat') })
  const local = createLocal({ getConfig, log: logger })
  const mutes = createMutes()
  const models = createModelDirectory({ ctx })

  // 聊天中枢找表情库、语音时，找的是当时在跑的那个模块；模块关着就当没有
  const use = (id) => mods?.use(id) || null
  const stickers = {
    match: (q) => use('stickers')?.match?.(q) ?? null,
    matchAll: (q) => use('stickers')?.matchAll?.(q) ?? [],
    segmentFor: (it) => use('stickers')?.segmentFor?.(it) ?? null,
    markUsed: (md5, chatId) => use('stickers')?.markUsed?.(md5, chatId),
    pickForReply: (t) => use('stickers')?.pickForReply?.(t) ?? null,
    policyFor: (chatId) => use('stickers')?.policyFor?.(chatId) ?? null,
    canAutoSend: (chatId) => use('stickers')?.canAutoSend?.(chatId) ?? true,
    collect: async (s, chatId) => (use('stickers')?.collect ? use('stickers').collect(s, chatId) : { ok: false, reason: '表情包模块关着' }),
    library: () => use('stickers')?.library?.() ?? { items: [] },
  }
  const tts = {
    speak: async (text) => {
      const v = use('voice')
      if (!v?.speak) throw new Error('语音模块关着')
      return v.speak(text)
    },
  }

  const hubSendHook = (message, info) => mods.filter('send', message, info)

  // ---------- 唯一物理发送出口 ----------
  const egressRef = { current: null }
  const sharedOutbox = createSharedOutbox({ onebot, getConfig, log: logger.child('outbox'), ledgerFile: dataDir('deliveries.json'), currentTicket: () => hub?.currentTicket?.() })
  egressRef.current = createHubEgress({ outbox: sharedOutbox, log: logger.child('egress') })
  log.info('Outbox 收口：消息、文件、戳一戳、模块直调与说说统一台账、试运行和身份闸')

  const sharedHooks = {
    message: (msg) => mods.claim('message', msg),
    persona: (text) => rewrite('persona', text),
    reply: (text, info) => mods.filter('reply', text, info),
    deniedTools: () => bridge?.deniedTools() || [],
    groupDecide: (decision, info) => mods.filter('group/decide', decision, info),
    groupParticipate: (decision, info) => mods.claimResult('group/participate', decision, info),
    groupResult: (result) => mods.emit('group/result', result),
    prompt: (content, info) => mods.filter('prompt', content, info),
    items: (items, info) => mods.filter('reply/items', items, info),
    send: hubSendHook,
    model: (sel, chat) => mods.filterSync('model', sel, chat),
    poke: (ev) => mods.claim('poke', ev),
  }

  const recentMedia = createRecentMedia({ log: logger.child('recent-media') })
  const inboundAudio = createInboundAudio({ onebot, dsh: ctx, localApi: local, log: logger.child('inbound-audio'), getConfig })
  const inboundImages = createInboundImages({ onebot, dsh: ctx, log: logger.child('inbound-images') })
  const inboundVision = createInboundVision({ dsh: ctx, log: logger.child('inbound-vision'), inboundImages })
  const quotedMessages = createQuotedMessages({
    onebot, getConfig, log: logger.child('quoted-messages'),
    faceName: (...args) => hub.faceName?.(...args),
    isSentMessage: (id) => hub.wasSent?.(id) ?? false,
  })
  const interactions = {
    questions: createQuestionRegistry({
      deliver: (chatId, text) => hub.sendText(chatId, text, undefined, [], undefined),
      ownerQQ: () => getConfig().ownerQQ,
      timeoutMs: Number(getConfig().questions?.timeoutMs) || 300_000,
      log: logger.child('questions'),
    }),
    approvals: createApprovalRegistry({
      deliver: (chatId, text) => hub.sendText(chatId, text, undefined, [], undefined),
      ownerQQ: () => getConfig().ownerQQ,
      timeoutMs: Number(getConfig().admin?.approvalTimeoutMs) || 180_000, // 审计 C-4：60s 太急（主人常在忙），抬到 180s；卡片秒数动态渲染
      log: logger.child('approvals'),
    }),
  }

  const stickerStash = new Map()
  const stickerTtl = 30 * 60_000
  function loadStickerStash() {
    const stored = readJson(dataDir('sticker-stash.json'), () => ({}))
    for (const [chatId, entry] of Object.entries(stored || {})) {
      if (Array.isArray(entry?.segs) && entry.segs.length && Date.now() - Number(entry.at || 0) < stickerTtl
        && Number(entry.at) >= Number(stickerStash.get(chatId)?.at || 0)) stickerStash.set(chatId, entry)
    }
  }
  function rememberStickers(chatId, segments) {
    loadStickerStash()
    const segs = segments.slice(0, 4)
    if (!segs.length) return 0
    stickerStash.set(chatId, { at: Date.now(), segs })
    const stored = Object.fromEntries([...stickerStash].filter(([, entry]) => Date.now() - entry.at < stickerTtl))
    try { writeJson(dataDir('sticker-stash.json'), stored) } catch (error) { log.debug('表情暂存落盘失败：', error.message) }
    return segs.length
  }
  function stickerOf(chatId, index) {
    loadStickerStash()
    const entry = stickerStash.get(String(chatId))
    if (!entry) return null
    const i = Number(index) - 1
    return Date.now() - entry.at <= stickerTtl && Number.isInteger(i) && i >= 0 ? entry.segs[i] || null : null
  }

  // 装配根不再自带兜底 Outbox：生产路径必须注入 SharedOutbox（唯一物理出口 + egress 审计）。
  // 临时 Outbox（createEphemeralOutbox）只留给测试/降级，绝不能让生产悄悄绕过 egress。
  if (!sharedOutbox) throw new Error('createModularCore 必须注入 sharedOutbox（唯一物理出口）')

  const modularCoreApi = createModularCore({
        dsh: ctx,
        onebot,
        inboundAudio,
        quotedMessages,
        inboundImages,
        inboundVision,
        mods: {
          // 惰性代理：mods 在下方才创建；每事件现取（模块热重载即时生效，与 legacy 同语义）
          contextFor: (args) => (mods ? mods.contextFor(args) : ''),
          commands: () => (mods ? mods.commands() : []),
          use: (id) => (mods ? mods.use(id) : null),
          emit: (event, ...args) => mods?.emit(event, ...args),
        },
        getConfig,
        setConfig,
        logger,
        log,
        personaText: () => rewrite('persona', currentPersonaText(cfg.persona.current)),
        runCommand: async (cmd, msg) => {
          if (cmd.ext) return String((await cmd.ext.run(cmd.arg, msg)) ?? '')
          return runCommand(cmd, msg, { getConfig, setConfig, mutes, hub, memory: use('memory'), qzone: use('diary'), listModels: models.listModels, defaultModel: () => defaultModel(ctx, { model: {} }), extraCommands: mods ? mods.commands() : [] })
        },
        // 真实持久化（报告 §4.4/§5.6）：投递台账 + 会话映射落插件数据目录；fail-closed 由 ledger 承担
        ledgerFile: dataDir('deliveries.json'),
        sessionStoreFile: dataDir('modular-sessions.json'),
        // 群刹车/话题状态落盘：重启后 said/interjects/engaged 不清零，避免重启即刷屏
        groupStateFile: dataDir('group-state.json'),
        // 真机审计补齐：群闸的话题相关度（与 hub 同源注入）、静音、旁路指令、按聊天人设
        memoryScore: (text, chat) => { try { return use('memory')?.topicScore?.(text, chat) ?? 0 } catch { return 0 } },
        isMuted: (chatId) => mutes.muted(chatId),
        // 宿主侧变量缺失兜底：热重载后根作用域的 variable 可能已失效，按会话补注册
        promptVars: promptVarText,
        // 富媒体编排直接使用当前 reply-delivery 与 Shared Outbox，不再回退 legacy hub。
        stickers,
        tts,
        // 模块工具挂载（真机实测：新核心没挂，导致她连 qq_send_sticker / 记忆 / B站 / 群管都没有，
        // 只能拿 bash+curl 自己绕）。与 legacy mount() 同一份工具生成器与代际口径。
        buildTools: (where) => mods.buildTools(where),
        // 面板指定模型的在否校验（转正平账）：与 legacy hub 同一份在线清单缓存，
        // 模型从 DSH 消失时 resolveChatModel 才能「退回下一级」而不是抱着死模型名硬选。
        availableModels: () => models.cache,
        // 本地接口（语音识别等）：面板「本地」页的脚本槽，legacy transcribe 用的同一个 localApi
        localApi: local,
        // 入站聊天流水（记忆整理/日记的数据源）
        logChat: (chatId, who, text, uid) => { try { chatLog.append(String(chatId), String(who || ''), String(text || ''), uid ? String(uid) : '') } catch {} },
        onResetChat: (chatId) => interactions.questions.cancel(chatId, '会话重新开始'),
        collectInboundStickers: (chatKey, segments, userId) => {
          try {
            const cfg = getConfig()
            // 全局配置 + 这个群的覆盖（stickers.overrides[群号]）
            const policy = stickers.policyFor?.(chatKey) || cfg.stickers
            if (!policy?.enabled || !policy.collect) return
            if (chatKey.startsWith('group:') ? !policy.fromGroups : !policy.fromPrivate) return
            const found = (Array.isArray(segments) ? segments : []).filter(isStickerCandidate)
            if (!found.length) return
            const mode = policy.collectMode || 'auto'
            if (mode === 'auto') {
              for (const seg of found) Promise.resolve(hub.collectInboundSticker?.(seg, chatKey)).catch(() => {})
              return
            }
            const count = rememberStickers(chatKey, found)
            return mode === 'owner' && String(userId) !== String(cfg.ownerQQ || '') ? 0 : count
          } catch { /* 收表情是旁路 */ }
        },

        toolsGeneration: () => mods.generation?.() || 0,
        moduleHooks: sharedHooks,
        sharedOutbox,
        isSentMessage: (messageId) => hub.wasSent?.(messageId) ?? false,
        markTurnAt: (chatId) => hub.markTurnAt?.(chatId),
        noteMedia: (chatKey, segments, userId) => { try { recentMedia.rememberSegments(chatKey, segments, userId) } catch {} },
        interceptInteraction: (m) => { try { return !!hub.interceptInteraction?.(m) } catch { return false } },
        personaTextFor: (chat) => {
          try {
            const c = getConfig()
            const want = personaIdFor(chat, c)
            if (!want || want === String(c.persona?.current || '')) return null // 跟随全局
            const p = readPersona(want)
            return p?.body ? rewrite('persona', p.body) : null
          } catch { return null }
        },
      })
  hub = createCurrentHub({
    modular: modularCoreApi, chatLog, recentMedia, inboundAudio, interactions,
    stickerOf, stickers, getConfig, log: logger.child('chat'), egress: egressRef.current,
  })
  log.info('当前核心：实时事件/补收走 Registry→Turn→Assembly→Outbox；无 legacy 装配或回退')

  // ---------- 面板接口的小工具 + 模块前缀路由 ----------
  const http = createHttpKit({ ctx, prefix: PREFIX, getConfig, isAuthorized: (req) => bridge?.authorized(req) === true, log: logger.child('panel') })
  const { send, readBody, readRaw, query, answer, route, guard } = http
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: PREFIX, // DSH 按「路径 = 前缀 或 以 前缀/ 开头」匹配，前缀本身不带结尾的 /
    handler: (req, res) => answer(res, () => {
      // 模块前缀路由与精确路由同一道防护（Host/CSRF、副作用方法约束；/open/* 保留联动密钥鉴权）。
      const g = guard.check(req, { isModuleRoute: true, registeredSideEffect: mods.routeSideEffect?.(new URL(req.url, 'http://x').pathname) })
      if (!g.ok) return send(res, g.code, { ok: false, message: g.message })
      let path = ''
      let qs = {}
      try {
        const u = new URL(req.url, 'http://x')
        path = u.pathname
        qs = Object.fromEntries(u.searchParams)
      } catch (error) {}
      // 模块的 handler 拿到的 req 是原始 IncomingMessage，**没有 query 属性**。
      // 以前模块里写 `req?.query?.xxx` 全是 undefined（token-guardian 的「现在压一次」、
      // memory-privacy 的 id/all、telemetry 的 days 都中招，2026-11-04 排查）。
      // 这里统一挂上去，内置模块和用户自写的扩展都能直接用 req.query。
      try { req.query = qs } catch (error) {}
      return mods.handle(path, req, res)
    }),
  }), 'qq-hub: 模块接口')

  // ---------- 面板聚合视图（overview/脱敏/连接诊断，见 host/panel/overview.js） ----------
  const overviewApi = createPanelOverview({
    ctx, getConfig,
    snowluma, onebot, endpoint,
    gatewayState,
    hub, getBridge: () => bridge, getMods: () => mods,
    use, stickers,
    VERSION, API_VERSION,
  })

  // ---------- 模块 ----------
  const core = {
    hub, chatLog, onebot, snowluma, local, groupRoles, mutes, logger, bridge: null,
    root: ROOT,
    ask: (opts) => askModel(ctx, { cfg: getConfig(), ...opts }),
    listModels: models.listModels,
    defaultModel: () => defaultModel(ctx, { model: {} }),
    http: { body: readBody, raw: readRaw, query, send },
    personas: { list: listPersonas, read: readPersona, current: () => currentPersonaText(cfg.persona.current) },
    getConfig, setConfig,
  }
  // 模块只获得当前服务的冻结发送桥，所有媒体共用 Shared Outbox，并接入非 core 主动推送治理。
  core.hub = Object.freeze(createModuleSendBridge({
    hub,
    outbox: modularCoreApi.outbox,
    log: logger.child('模块出站'),
    unified: true,
    getConfig,
    isMuted: (chatId) => mutes.muted(chatId),
    isProactivelyMuted: (chatId, t) => hub.isProactivelyMuted?.(chatId, t) === true,
    proactiveMuteState: (chatId, t) => hub.proactiveMuteState?.(chatId, t) ?? null,
  }))
  // 共享浏览器：抖音 / 小红书 / 红果 / 贴吧这些要开网页的模块**共用**一套。
  // 一个进程 + 每模块一个标签页 + 任务串行：这台机器可用内存本来就不多，多开必炸。
  // 这里只创建对象，**不启动任何进程**；模块真的 acquire() 时才拉起 Xvfb 和浏览器。
  if (cfg.browser?.enabled !== false) {
    browser = createBrowserService({
      root: dataDir('browser'),
      log: logger.child('浏览器'),
      getConfig,
      policies: {
        douyin: ['douyin.com', 'iesdouyin.com', 'douyinpic.com', 'douyinvod.com'],
        'tieba-reader': ['tieba.baidu.com', 'passport.baidu.com', 'wappass.baidu.com', 'baidu.com'],
        xhs: ['xiaohongshu.com', 'xhscdn.com', 'xhslink.com'],
        hongguo: ['hongguo.com', 'hgsnss.com'],
        kanzhibo: ['douyin.com', 'iesdouyin.com', 'douyinpic.com', 'douyinvod.com'],
      },
    })
    core.browser = browser
  }
  mods = createModules({ ctx, core, getConfig, setConfig, logger, version: VERSION, builtins: BUILTINS })
  // 模块市场「分发半套」：默认 OFF（config.modules.market.enabled），索引多源 failover
  market = createMarket({ mods, getConfig, setConfig, log: logger.child('模块市场'), version: VERSION, builtinDir: join(ROOT, 'src', 'modules') })
  bridge = createBridge({ ctx, getConfig, setConfig, hub, mods, log: logger.child('bridge'), version: VERSION, apiVersion: API_VERSION, overview: () => overviewApi.overview() })
  core.bridge = bridge
  core.modules = mods
  // 危险命令确认（可选保护）：DSH 在真正执行终端工具前会走 tools/pre-execute；
  // 这里只拦 bash / pwsh 的危险命令，其它工具和普通命令原样放行。
  dangerGuard = createDangerGuard({
    getConfig,
    log: logger.child('危险命令'),
    deliver: (chatId, text) => hub.sendText(chatId, text),
    chatOfSession: (sessionId) => { try { return hub.chatOfSession?.(sessionId) || '' } catch (error) { return '' } },
    isQqSession: makeIsQqSession({
      chatOfSession: (sessionId) => hub.chatOfSession?.(sessionId),
      isSystemSession: (sessionId) => hub.isSystemSession?.(sessionId),
    }),
    ownerQQ: () => cfg.ownerQQ,
  })
  core.dangerGuard = dangerGuard
  ctx.effect(() => {
    let off = null
    try { off = ctx.on('tools/pre-execute', (exec, next) => dangerGuard.preExecute(exec, next)) } catch (error) { log.debug('挂危险命令确认失败：', error.message) }
    return () => {
      try { if (typeof off === 'function') off() } catch (error) {}
      try { dangerGuard.dispose?.() } catch (error) {}
    }
  }, 'qq-hub: 危险命令确认')

  // ---------- 宿主旁路 seam（审批流/交互提问/会话监听/看门狗，见 host/effects.js） ----------
  const effects = createHostEffects({
    ctx, logger, log, getConfig, hub, mods, use, snowluma, onebot, gatewayState, interactions,
    chatKeyOfSession: (sid) => modularCoreApi.chatKeyOfSession(String(sid)) || '',
    onSessionEvent: hub.onSessionEvent,
  })
  effects.installApprovalFlow()
  effects.setupUserQuestions()

  // 1.4.0-beta.4：心情、翻唱功能已移除。老数据/老环境只改名留档或提示，不静默删除。
  function retireMoodState() {
    const file = dataDir('mood.json')
    if (!existsSync(file)) return
    try {
      renameSync(file, file + '.removed')
      log.info('心情功能已移除，mood.json 已改名留档：mood.json.removed')
    } catch (error) { log.warn('mood.json 改名失败：', error?.message) }
  }
  function hintRetiredKaraoke() {
    const spots = ['C:\\Aurabot\\rvc', join(homedir(), 'Aurabot', 'rvc'), dataDir('songs'), dataDir('voice-rvc')]
    const found = spots.filter((p) => existsSync(p))
    if (found.length) log.info('翻唱功能已移除。检测到旧翻唱环境（约 8 GB）：' + found.join('、') + '。确认不需要后可自行删除。')
  }
  retireMoodState()
  hintRetiredKaraoke()

  const booted = mods.boot()
  booted.then(() => bridge.refresh())

  effects.installSessionWatcher()
  effects.installWatchdog()
  effects.installOrphanSweeper()

  ctx.effect(() => async () => {
    interactions.questions.dispose('插件卸载')
    interactions.approvals.clear('插件卸载')
    hub.disposeRecentMedia()
    try { core.hub.dispose?.() } catch {}
    mods.dispose()
    // T3.6：卸载回调改为 async 并真正 await —— 逐个 `Promise.resolve(...).catch()` 只是把
    // 失败吞掉，宿主不会等 Chrome/Xvfb/模块市场/新核心真正停完就去卸载插件，
    // 热重载后这些子进程/代理就成了孤儿。allSettled 保证「都等」且「一个炸不影响其它」。
    const results = await Promise.allSettled([
      browser?.dispose?.(),
      market?.dispose?.(),
      modularCoreApi?.dispose?.(),
    ])
    for (const r of results) {
      if (r.status === 'rejected') log.warn('卸载释放资源出错：', r.reason?.message || r.reason)
    }
    onebot.stop()
    snowluma.dispose()
  }, 'qq-hub: 收尾')

  // 「打开文件夹」面板按钮共用（本地脚本目录 / 模块目录）
  // 跨平台 + 无桌面兜底 + spawn error 监听都在 host/http.js 的 openLocalFolder 里（P0：ENOENT 崩宿主）
  const openFolder = (dir) => openLocalFolder(dir, { log })

  // ---------- 面板路由（按域注册，见 host/panel/routes-*.js；注册顺序与拆分前一致） ----------
  registerConfigRoutes({
    route, readBody,
    dsh: ctx,
    getConfig, setConfig,
    snowluma, onebot, gatewayState, hub, getMods: () => mods,
    overview: overviewApi.overview, log, safe: effects.safe, watchdog: effects.watchdog,
  })
  registerPurposeRoutes({
    route, readBody,
    getConfig, setConfig,
    use, log,
    purposeOverview: overviewApi.purposeOverview, redactTokens: overviewApi.redactTokens,
  })
  registerGatewayRoutes({
    route, readBody, query,
    getConfig, setConfig,
    snowluma, onebot, gatewayState, hub,
    connectionProblem: overviewApi.connectionProblem, overview: overviewApi.overview, resetConsent: overviewApi.resetConsent,
    getMods: () => mods, log,
    pkg: PKG, version: VERSION, root: ROOT,
  })
  // 人设变更后的会话重置统一在核心侧做（hub.resetChatsForPersonaChange）：
// 按「旧配置预期人设 vs 新配置预期人设」逐聊天比对，改 current、改群/私聊默认、改单独指定
// 三种情况用同一条口径。这里不再需要给面板单独包装一份「裁剪过的 sessions 视图」——
// 那套包装只服务旧的 personaId 比对，而 personaId 只是建会话那一刻的快照，改默认值不会动，
// 于是「改了默认人设却一个会话都不重置」（2026-11-15 真机）。
registerPersonaRoutes({
    route, readBody, query,
    ctx, getConfig, setConfig,
    hub, log,
  })
  registerModulesRoutes({
    route, readBody, query, send,
    getConfig,
    hub, mods, market, openFolder,
  })
  registerBrowserRoutes({ route, readBody, browser, getConfig, logger, openFolder })
  registerMiscRoutes({
    route, readBody, query, send,
    ctx, getConfig,
    logger, local, onebot, hub, bridge,
    models, openFolder,
    avatarPath: overviewApi.avatarPath, avatarInfo: overviewApi.avatarInfo,
    root: ROOT, log,
  })

  log.info(`QQ Hub v${VERSION} 已加载｜总开关 ${cfg.enabled ? '开' : '关'}｜试运行 ${cfg.dryRun ? '开' : '关'}｜工作区 ${workspaceDirOf(cfg)}`)

  return {
    hub, onebot, snowluma, getConfig, setConfig, logger, modules: mods, bridge, ready: booted,
    get stickers() { return use('stickers') },
    get qzone() { return use('diary') },
    get memory() { return use('memory') },
  }
}
