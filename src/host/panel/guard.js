// QQ Hub · 面板入站防护：Host 白名单、CSRF、副作用方法约束与开放接口鉴权
//
// 背景（M1-A 侦察结论，2026-11-08）：
//   面板沿用 DSH/fnOS 外层访问控制；插件层统一 Host/CSRF 和副作用方法约束。
//   面向外部程序的 /open/* 继续单独校验 bridge 密钥，同时保留合法只读访问：
//
//   1. Host 白名单（挡 DNS rebinding + 跨站伪造指向）：
//      只接受 回环名（localhost/127.0.0.1/[::1]/::1）、IP 字面量（v4/v6，含端口），
//      以及 config.security.panel.allowedHosts 里显式配置的域名（如 fnOS 的 DDNS 名）。
//      rebinding 攻击的请求 Host 是攻击者域名（evil.com），直接 403；
//      用 IP 访问面板的正常习惯不受影响。缺 Host 头（HTTP/1.1 必带）视为可疑 403。
//
//   2. 同源校验（挡跨站 CSRF，P1 §4.9 收紧）：
//      只要带 Origin 就必须与 Host 一致——任何方法都查（旧版只对 POST/PUT/DELETE/PATCH 查，
//      跨站 fetch/img 带跨源 Origin 的 GET 能绕过；同域 fetch 带同源 Origin 不受影响，
//      浏览器顶层导航 GET 不带 Origin 也不受影响）；
//      带改写型方法（POST/PUT/DELETE/PATCH）且没有 Origin 时看 Sec-Fetch-Site（cross-site 403）；
//      两者都没有 = 非浏览器客户端（curl/脚本/测试），放行——CSRF 只能由浏览器发起，
//      浏览器一定留下上述证据之一。
//
//   2.5 副作用路径只认提交方法（P1 §4.9 主修）：面板有大批「有副作用但曾挂 GET 也能触发」的
//      接口（发测试消息、重置会话、启停进程、删数据…，逐个处理器判定，见下面
//      SIDE_EFFECT_PATHS 的行内注释）。这类路径遇到 GET/HEAD 等非提交方法一律 405，不进 handler
//      ——挡住「跨站 <img src=…>/顶层链接点一下」这类不带 Origin 的无状态触发；
//      面板前端（client/client.js）对这些全部走 POST，合法流程不受影响；
//      curl/脚本用户同样需要 POST（-X POST）。只读路径（/state /logs /avatar…）仍允许 GET。
//
//   3. 不做来源 IP 限制、不信任 X-Forwarded-*（M1-A「trusted proxy」结论）：
//      面板必须继续支持局域网 IP 直访（限制回环会破坏现有用户，属未声明的行为变化）；
//      防护判定只依赖 Host/Origin/Sec-Fetch-Site，伪造 XFF 头拿不到任何东西。
//      若 DSH 前置反代，remoteAddress 是代理自身——该部署形态的来源限制由宿主层负责
//      （未覆盖形态，已登记 M1-A 证据）。
//
// fail-closed：缺头/解析失败/配置非法一律拒绝或回默认值；每个请求现读 config（热生效）。

import net from 'node:net'
import os from 'node:os'

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '::ffff:127.0.0.1'])
const MUTATING = new Set(['POST', 'PUT', 'DELETE', 'PATCH'])
// 面板接口前缀（host.js 的 PREFIX）：路由都按「前缀 + 子路径」登记，判定前先剥掉
const DEFAULT_PREFIX = '/qq-hub/api'

// 副作用路径全集（相对前缀的子路径；逐个处理器按「写持久状态 / 对外发消息 / 启停或派生进程 /
// 删数据 / 真执行代码或触发外部计费调用」判定，只读处理器不收）。
// 行号 = 注册处（routes-*.js），注释 = 副作用依据。
// 副作用路径全集（相对前缀的子路径；逐个处理器按「写持久状态 / 对外发消息 / 启停或派生进程 /
// 删数据 / 真执行代码或触发外部计费调用」判定，只读处理器不收）。
// 行号 = 注册处（routes-*.js），注释 = 副作用依据。
// 过渡期（审计 S-3）：外部/商店模块尚未显式声明 sideEffect 时沿用旧清单兜底——
// 既不让第三方模块因升级即 405，也不让已知写接口因「没声明」漏保护；
// 面板精确路由改用 READ_ONLY_PATHS 白名单后，本清单不再参与其判定。
const MODULE_LEGACY_SIDE_EFFECTS = new Set([
  // routes-config.js
  '/save',                 // :70 setConfig + 网关重启 + 会话重置 + SnowLuma 改密
  '/sessions/reset',       // :119 hub.resetSessions 归档全部会话
  '/sessions/sweep',       // :121 hub.sweepOrphanSessions 归档失联会话（写归档集合）
  '/workspaces/delete',    // :31 收会话 + reg.delete 删工作区
  // routes-gateway.js
  '/snowluma/start',       // :19 起进程
  '/snowluma/stop',        // :20 停进程
  '/snowluma/attach',      // :21 attachBot 登录接入 + 可能 onebot.start
  '/snowluma/consent',     // :39 resetConsent + snowluma.consent 写同意记录
  '/snowluma/reset-password', // :45 重置控制台密码
  '/snowluma/set-password',   // :48 改控制台密码
  '/setup/done',           // :49 setConfig（setupDone）
  '/onebot/reconnect',     // :61 onebot.restart
  '/test-send',            // :80 hub.sendText 给主人发 QQ 消息
  // routes-persona.js
  '/persona/save',         // :20 savePersona 写文件 + 重置会话
  '/persona/delete',       // :35 deletePersona 删文件
  '/persona/use',          // :41 setConfig + 重置会话
  '/persona/polish',       // :60 askModel 外部计费调用（仅面板 POST 用）
  '/persona/rebuild-stale',// :95 重建陈旧人格索引（写文件 + 可能调模型）
  // routes-purpose.js
  '/panel/purpose/run',    // :20 跑一轮目的引擎（可能真的发 QQ 消息）
  '/panel/purpose/config', // :27 setConfig
  // routes-modules.js
  '/memory/reload',
  '/memory/import',        // 内置模块：导入外部记忆文件到持久库
  '/modules/reload',       // :17 重新加载并执行模块代码
  '/modules/create',       // :23 写模块目录
  '/modules/fork',         // :29 复制模块目录
  '/modules/open',         // :36 spawn explorer
  '/modules/simulate',     // :49 执行模块命令/钩子代码
  '/modules/tool',         // :83 真执行工具（可能落 onebot 操作）
  '/modules/market/install', // 市场安装：下载并执行进程内代码（仅主人面板 POST）
  '/modules/market/remove',  // 市场卸载：删模块目录（purge 连数据）
  // routes-browser.js
  '/browser/install',      // 下载 deb 并解包（写插件数据目录、起子进程）
  '/browser/shutdown',     // 关掉浏览器与虚拟显示
  '/browser/vnc',          // 起/停 x11vnc
  '/browser/open-folder',  // spawn explorer
  // routes-misc.js
  '/local/open',           // :30 spawn explorer
  '/local/test',           // :31 跑本地 tts/image 脚本、产文件
  '/local/template',       // :25 mkdir + copyFileSync 写模板文件
  '/bridge/token/reset',   // 仅保留 GET 类方法约束；密钥禁止通过 API 轮换
  '/open/send',            // :59 bridge.ops.send 发 QQ 消息
  '/open/think',           // :60 bridge.ops.think 起系统轮次、可能投递回复
  '/open/call',            // :61 bridge.ops.call 调任意模块函数
  '/models/apply',         // :65 syncAllModels 切换所有会话模型
  '/model/ping',           // :88 askModel 外部计费调用（仅面板 POST 用）
  '/avatar/upload',        // :109 writeFileSync 换头像
  '/avatar/reset',         // :119 unlinkSync 删头像
  '/avatar/sync-qq',       // :123 set_qq_avatar 改 QQ 头像
  // ── 审计 S04：内置模块的路由与面板路由同前缀（routePrefixFor 对内置模块返回 ''），
  // 过去这份清单只收面板路由，模块的写接口一个都没进来 —— 跨站 <img>/顶层链接的 GET
  // 能直接触发它们：清空记忆分区、重置用量、安装组件、触发日记对外发布。
  // 逐条按「写持久状态 / 删数据 / 派生进程或下载 / 对外发布 / 触发计费」收进来
  // （与上面面板条目同一口径）；面板前端对这些全部走 POST，合法流程不受影响。
  '/token-usage/reset',           // 重置用量（报告点名）
  '/diary/run',                   // 对外发布说说（高危）
  '/image/codex/cancel',          // 写任务态
  '/image/codex/complete',        // 写登录/任务态
  '/image/codex/login',           // 发起登录（可能拉起浏览器）
  '/image/codex/logout',          // 写登录态
  '/image/gallery/delete',        // 删数据
  '/image/open-folder',           // 派生进程（打开文件夹）
  '/memory-privacy/clear-main',   // 删记忆/档案数据（报告点名）
  '/memory-privacy/set-override', // 写隔离开关（报告点名）
  '/sticker/import-qq',           // 从 QQ 拉取导入（写库＋网络）
  '/sticker/rename',              // 写状态
  '/sticker/upload',              // 上传写库
  '/sticker/delete-batch',        // 批量删除（QQ 收藏里也删）
  '/sticker/pack/import',         // 导入 ZIP 图包（写库）
  '/style/save',                  // 写说话方式
  '/voice/asr-prepare',           // 下载 200MB 模型
  '/voice/asr-last',              // 触发识别（计费）
  '/voice/install',               // 安装 Python 包（派生进程，报告点名）
  '/voice/test',                  // 触发合成（计费）
  // ── 审计 S04 复核补齐：上面那批只覆盖了「报告点名 + 一眼能看出写操作」的 22 条，
  // 模块里其余写接口仍是缺口。逐条核对 handler 与面板调用方后补齐（面板对这些
  // 全部走 POST；以下都是「无 body 的跨站 GET 可直达 handler」的写/计费入口）。
  '/voice/asr-test',              // :85 跑 TTS+ASR 自检（计费；面板 POST）
  '/memory/add',                  // :138 写记忆
  '/memory/update',               // :142 改记忆
  '/memory/delete',               // :146 删记忆
  '/memory/reassign-owner',       // :151 批量搬记忆（换号迁移）
  '/memory/restore',              // :164 恢复已失效条目
  '/memory/import/commit',        // :183 批量导入写库
  '/memory/extract',              // :209 触发记忆提炼（模型计费）
  '/memory/reload',               // :128 重载档案
  '/memory/vector/backfill',      // :159 批量 embed（外部计费调用）
  '/profiles/save',               // :166 写人物小档案
  '/profiles/rebuild',            // :171 按记忆重写小档案（模型计费）
  '/profiles/delete',             // :204 删小档案
  '/insights/save',               // :193 写相处经验
  '/insights/delete',             // :199 删相处经验
  '/qzone/delete',                // diary:69 删说说（对外删除 + onebot 调用）
  '/sticker/delete',              // stickers:196 删表情（QQ 收藏里也删）
  '/purpose/fire',                // purpose:78 跑一轮目的引擎（可能真的发消息）
  '/speakup/fire',                // speakup:64 主动搭话（模型计费 + 私聊投递）

  // ── 商店分发但仍挂无前缀路由的模块（routePrefixFor → CORE_PANEL_IDS）：
  // bili / douyin / heybox / multi-parser / qzone-social 的写接口全部只认 POST。
  // 收录口径：**该 handler 真的会产生副作用**（改配置/落库/驱动浏览器/删文件/对外发送），
  // 且面板本身用 POST/act 调用。面板用 GET 调的只读路由（/xxx/state、/xxx/account、
  // /xxx/shots、/douyin/login/status、/multi-parser/status …）绝不收录，否则会把面板打断。
  '/bili/run', '/bili/replies', '/bili/shot/delete',
  '/douyin/run', '/douyin/login', '/douyin/dms', '/douyin/confirm-owner',
  '/douyin/window',               // douyin:99 显示/收起浏览器窗口（驱动宿主浏览器）
  '/heybox/run', '/heybox/clear-quota', '/heybox/risk/clear',
  '/heybox/qr/start', '/heybox/qr/poll', '/heybox/verify/start', '/heybox/verify/finish',
  '/heybox/login-cookie',
  '/heybox/topics/refresh',       // heybox:186 重拉分区表并落盘
  '/heybox/acts/refresh',         // heybox:194 重拉话题表并落盘
  '/multi-parser/test',
  '/qzone/social/run',
])

// 审计 S-3（2026-12-02）：副作用防护从「黑名单」翻转为「白名单」——
// 旧 SIDE_EFFECT_PATHS 要逐条记住每个写接口，新加的接口漏登记就是跨站 GET 直触的洞
// （S04 两轮补齐 60+ 条正是这个机制的失败证据）。现在面板精确路由默认按副作用处理，
// 只读接口必须显式登记在下面这份名单（来源：面板 client 的 get(...) 调用面逐个核对）。
// 模块路由（api.route / /ext/*）另走过渡口径：显式声明优先，未声明暂不拦 GET
// （防第三方/商店模块升级即 405），但每次请求留 debug 告警催声明。
export const READ_ONLY_PATHS = new Set([
  // 核心面板
  '/state', '/logs', '/models', '/changelog', '/commands', '/update/check',
  '/personas', '/persona/get', '/persona/audit',
  '/profiles', '/insights', '/memories', '/memory/recalls', '/memory/vector',
  '/panel/chats', '/groups/roles', '/stickers', '/avatar', // /avatar：<img src> 浏览器直取头像（只读）
  '/onebot/test', // 网关连通性探测（只读，无持久状态）
  '/snowluma/agreements', '/snowluma/login-check', '/snowluma/processes',
  '/local/status', '/browser/status', '/voice/asr-status',
  '/snowluma/password', '/bridge/token', '/bridge/examples', // 只回 configured/示例文本（敏感接口不泄明文，测试锁定）
  '/workspaces/list', '/panel/purpose/status', '/panel/purpose/preview',
  '/open/info', '/open/events', // 开放接口的只读面（send/think/call 仍是 POST-only；鉴权在前）
  '/diary/friends', '/diary/history',
  // 模块面板的只读态（精确路径核对自 client 的 get(...) 调用）
  '/modules', '/modules/market', '/modules/market/progress', '/modules/prompt', '/modules/panel', '/modules/tools',
  '/bili/state', '/bili/account', '/bili/shots',
  '/douyin/state', '/douyin/account', '/douyin/login/status',
  '/heybox/state', '/heybox/account', '/heybox/topics',
  '/image/codex/status', '/image/codex/login/status', '/image/gallery',
  '/multi-parser/status', '/qzone/social/state',
])

/** 从 Host 头里剥出主机名（处理 '127.0.0.1:8080' 与 '[::1]:8080' 两种形态）。 */
export function hostNameOf(hostHeader) {
  const raw = String(hostHeader ?? '').trim().toLowerCase()
  if (!raw) return ''
  const bracket = raw.match(/^\[([^\]]+)\](?::\d+)?$/)
  if (bracket) return bracket[1]
  const hostPort = raw.match(/^([^:]+):(\d+)$/) // 无括号 host:port（host 内不含冒号）
  return hostPort ? hostPort[1] : raw
}

/** 取请求路径里「剥前缀、去查询串、去尾斜杠」后的子路径（匹配 SIDE_EFFECT_PATHS 的键形态）。 */
function subPath(req, prefix) {
  const raw = String(req.url ?? '')
  let p = raw
  try { p = new URL(raw, 'http://x').pathname } catch { p = raw.split('?')[0].split('#')[0] }
  if (prefix && p.startsWith(prefix)) p = p.slice(prefix.length)
  p = p.replace(/\/+$/, '')
  return p.startsWith('/') ? p : ''
}

export function createPanelGuard({ getConfig, log, prefix = DEFAULT_PREFIX, isAuthorized, networkInterfaces }) {
  const debug = (msg) => { try { log?.debug?.(msg) } catch {} }

  // 审计 S-4（2026-12-02）：Host 校验去掉「IP 字面量一律放行」——那是无条件洞开
  // （rebinding 到任意公网/路由 IP 也过）。收紧为：回环 + 本机网卡 IP 恒放行；
  // 其余局域网 IP 字面量由 config.security.panel.allowLanIps（默认 true，不打扰老部署）
  // 决定；关掉后非本机 IP 想访问面板，必须把域名/IP 显式登记进 allowedHosts。
  const getNetIfaces = networkInterfaces || (() => { try { return os.networkInterfaces() } catch { return {} } })
  const isLoopbackIp = (ip) => /^127\./.test(ip) || ip === '::1' || /^::ffff:127\./i.test(ip)
  // #296 整改：v4-mapped（::ffff:a.b.c.d）与 IPv6 zone 后缀（fe80::1%eth0）归一
  const canonIp = (ip) => {
    const bare = String(ip).split('%')[0].toLowerCase()
    const mapped = /^::ffff:([0-9.]+)$/.exec(bare)
    return mapped ? mapped[1] : bare
  }
  // 审计整改（#296 review）：allowLanIps 的语义是「局域网段字面量」而非「任意 IP」。
  // 私网/链路本地/ULA 判定；CGNAT 100.64.0.0/10（运营商级 NAT，家用 Tailscale 段常见）
  // 归入局域网一并放行，明确列在此处便于收紧时一眼看到。
  const isLanIp = (ipRaw) => {
    const ip = canonIp(ipRaw)
    if (net.isIP(ip) === 4) {
      const o = ip.split('.').map(Number)
      if (o[0] === 10) return true
      if (o[0] === 172 && o[1] >= 16 && o[1] <= 31) return true
      if (o[0] === 192 && o[1] === 168) return true
      if (o[0] === 169 && o[1] === 254) return true // 链路本地
      if (o[0] === 100 && o[1] >= 64 && o[1] <= 127) return true // CGNAT（见上注释）
      return false
    }
    if (net.isIP(ip) === 6) {
      if (ip === '::' || ip.startsWith('fe80:') || /^f[cd][0-9a-f]{2}:/.test(ip)) return true // link-local / ULA fc00::/7
      return false
    }
    return false
  }
  function localIpSet() {
    const set = new Set()
    try {
      for (const list of Object.values(getNetIfaces() || {})) {
        for (const a of list || []) if (a && a.address) set.add(canonIp(a.address))
      }
    } catch { /* 拿不到网卡就只认回环（fail-closed） */ }
    return set
  }

  function hostAllowed(hostHeader) {
    const name = hostNameOf(hostHeader)
    if (!name) return false // 无 Host：可疑，拒绝
    if (LOCAL_HOSTS.has(name)) return true
    const cfgPanel = getConfig()?.security?.panel || {}
    const extra = (cfgPanel.allowedHosts || []).map((s) => hostNameOf(String(s))).filter(Boolean)
    if (extra.includes(name)) return true
    if (net.isIP(name)) {
      const ip = canonIp(name)
      if (isLoopbackIp(ip) || localIpSet().has(ip)) return true
      // #296 整改：默认只放行局域网段——公网 IP 字面量（如 8.8.8.8）即便 allowLanIps
      // 开着也必须 403，想访问面板请显式登记进 allowedHosts。
      return cfgPanel.allowLanIps !== false && isLanIp(ip)
    }
    return false
  }

  /**
   * @returns {{ok:true} | {ok:false, code:number, message:string}}
   */
  function check(req, { registeredSideEffect, isModuleRoute = false } = {}) {
    const h = req.headers || {}
    // 1. Host 白名单
    if (!hostAllowed(h.host)) {
      debug(`面板 Host 白名单拒绝：${String(h.host || '(缺 Host)')}`)
      return { ok: false, code: 403, message: 'Host 不在允许列表（面板安全防护；如用域名访问，请在 config.json 的 security.panel.allowedHosts 里登记）' }
    }
    // 2. 同源证据：带 Origin 就必须与 Host 一致——不分方法（P1 §4.9：旧版只管改写方法，
    //    跨站 fetch/img/prefetch 带跨源 Origin 的 GET 全绕过了；同域 fetch 带同源 Origin、
    //    顶层导航不带 Origin，都不受影响；Origin 解析失败按 fail-closed 拒）
    const method = String(req.method || 'GET').toUpperCase()
    const path = subPath(req, prefix)
    const origin = String(h.origin ?? '').trim()
    if (origin) {
      let originHost = ''
      try { originHost = new URL(origin).host.toLowerCase() } catch { originHost = '' }
      if (!originHost || originHost !== String(h.host ?? '').toLowerCase()) {
        debug(`面板 CSRF 拒绝：Origin=${origin} Host=${String(h.host || '')} method=${method}`)
        return { ok: false, code: 403, message: '跨站请求被拒绝（CSRF 防护）' }
      }
    }
    // 3. 改写型请求、模块自定义路由（/ext/*）或登记为副作用的路由，且没带 Origin：
    //    cross-site 证据（Sec-Fetch-Site）直接拒；两者都没有 = 非浏览器客户端（curl/脚本/测试）。
    //    same-site（多子域场景下可被兄弟站点改写）同样按跨站处理，只放行 same-origin/none/缺省。
    else if ((MUTATING.has(method) || isModuleRoute || path.startsWith('/ext/') || registeredSideEffect === true) && ['cross-site', 'same-site'].includes(String(h['sec-fetch-site'] ?? '').toLowerCase())) {
      debug(`面板 CSRF 拒绝：Sec-Fetch-Site=${String(h['sec-fetch-site'] || '')} 且无 Origin`)
      return { ok: false, code: 403, message: '跨站请求被拒绝（CSRF 防护）' }
    }
    // 仅开放 HTTP API 要求联动密钥；插件面板沿用宿主的访问控制。
    if ((path === '/open' || path.startsWith('/open/')) && isAuthorized && !isAuthorized(req)) {
      debug(`开放接口鉴权失败：${method} ${path}`)
      return { ok: false, code: 401, message: '需要有效联动密钥' }
    }
    if (path === '/bridge/token/reset') {
      debug('面板联动密钥禁止通过 API 重置')
      return { ok: false, code: 403, message: '联动密钥不能通过面板 API 重置，请在本机配置文件中修改' }
    }
    // 4. 副作用路径只认提交方法：GET/HEAD/OPTIONS/TRACE 等非提交方法一律 405，不进 handler
    //    （挡掉不带 Origin 的 <img>/顶层链接/prefetch 式触发；面板前端对这些全部用 POST）
    // 白名单口径（S-3）：显式 sideEffect:false / method:'GET' 才认只读；面板精确路由
    // 未声明时默认副作用；模块路由未声明走过渡放行（防第三方模块升级即 405），
    // 但留告警催声明。
    let isSideEffect
    if (registeredSideEffect === false) isSideEffect = false
    else if (registeredSideEffect === true) isSideEffect = true
    else if (isModuleRoute || path.startsWith('/ext/')) {
      debug(`过渡期提醒：模块路由未显式声明 sideEffect，暂按旧清单兜底（未来版本未声明一律按副作用）：${method} ${path}`)
      isSideEffect = MODULE_LEGACY_SIDE_EFFECTS.has(path)
    } else isSideEffect = !READ_ONLY_PATHS.has(path)
    if (!MUTATING.has(method) && isSideEffect) {
      debug(`面板副作用路径拒 GET 类方法：${method} ${path}`)
      return { ok: false, code: 405, message: `这个接口有副作用，不接受 ${method} 触发（请通过面板按钮以 POST 调用）` }
    }
    return { ok: true }
  }

  return { check, hostAllowed }
}
