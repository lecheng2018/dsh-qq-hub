# 配置参考

本文解释 QQ Hub 的常用配置字段。大多数配置可直接通过面板修改。直接编辑 `config.json` 前应停止 DSH 并备份文件。

配置默认位于：

```text
~/.dsh/plugins-data/dsh-qq-hub/config.json
```

老用户可能仍使用 `~/.dsh/plugins-data/aurabot/config.json`。自定义数据目录由 `DSH_QQ_HUB_DATA_DIR` 指定。

## 基础与权限

| 字段 | 含义与注意事项 |
|---|---|
| `enabled` | 插件总开关。关闭后不处理普通聊天，也不发送普通回复；主人仍可用 `/on` 恢复 |
| `dryRun` | 试运行。处理消息并记录准备发送的内容，但不实际投递 |
| `setupDone` | 首次设置向导是否完成；通常由向导维护 |
| `botQQ` | 机器人小号的 QQ 号，连接后应与网关实际登录号一致 |
| `ownerQQ` | 主人账号。只有该账号能执行主人命令和高权限操作 |
| `ownerName` | 提示词和界面中对主人的称呼 |
| `ownerLevel` | 主人私聊权限：`full` 完整工具（默认）、`social` 仅社交工具、`chat` 纯聊天 |
| `workspaceDir` | QQ 会话工作区；留空时用默认目录（用户目录下 `QQ Hub/qq-chats`，可用 `QQ_HUB_WORKSPACE` 覆盖）。老安装继续用 `Aurabot/qq-chats`（已在 DSH 登记成工作区的目录不会自动改名，避免旧会话丢落脚点），面板填过路径的也不动 |
| `longTasks` | 主人私聊长任务模式；开启后增加后台任务和定时任务工具 |
| `allow.private` | 额外允许私聊的 QQ 号数组；主人无需重复添加 |
| `allow.groups` | 允许使用的群号数组 |

默认 `full` 权限可以使用 DSH 提供的本地命令和文件工具，操作权限取决于运行 DSH 的系统账号；主人 QQ、模型上下文或面板失守时可能导致本机数据泄露、删除或任意命令执行。与此同时 `security.dangerConfirm` 默认关闭，默认配置不会对危险命令要求确认。不需要本机工具时应选 `social` 或 `chat`；只把可信账号设为主人，不要为了临时排障降低群聊权限。

## 网关

| 字段 | 用途 |
|---|---|
| `gateway` | 网关类型：`snowluma` 或 `onebot` |
| `snowluma.dir` | Windows 上 SnowLuma 的安装目录 |
| `snowluma.autoStart` | 是否随 DSH 启动 SnowLuma |
| `snowluma.autoAttach` | 是否按面板操作接入机器人 QQ 进程 |
| `snowluma.httpUrl`、`snowluma.wsUrl` | 已存在服务的 HTTP/WebSocket 地址；留空时按配置自动读取 |
| `snowluma.httpToken`、`snowluma.wsToken` | 对应服务的访问令牌 |

使用已有 OneBot 服务时，主要填写 WebSocket 地址和对应令牌。fnOS/Docker 跨容器或跨设备连接不能使用对方的 `127.0.0.1`。

## 模型

| 字段 | 用途 |
|---|---|
| `model.provider`、`model.model` | 插件全局模型；留空时跟随 DSH 默认 |
| `model.reasoningEffort` | 思考强度；可选 `low`、`medium`、`high` 或留空 |
| `model.vision` | 视觉能力：`auto` 自动、`on` 支持、`off` 不支持 |
| `chatModels.privateDefault` | 所有私聊的默认模型 |
| `chatModels.groupDefault` | 所有群的默认模型 |
| `chatModels.privates` | 按私聊 QQ 号覆盖 |
| `chatModels.groups` | 按群号覆盖 |

优先级为：单个聊天 → 所有同类聊天默认 → 插件全局 → DSH 默认。模型从 DSH 删除后退回下一级。

视觉设置影响图片是否交给当前模型。关闭视觉或模型不支持图片时，插件会使用已配置的辅助识图能力或明确说明无法看图。

## 消息处理

### 入站防护

- `QQHUB_RL_CAPACITY`：每个用户令牌桶的突发容量，默认 30。
- `QQHUB_RL_REFILL_PER_SEC`：每秒补充令牌数，默认 5。
- `QQHUB_MAX_QUEUE`：每个聊天最多排队的任务数，默认 50。

限流按聊天和用户计算。超限消息不进入模型回合，队列满时拒绝新任务，避免刷屏造成无界排队和持续 token 消耗。环境变量修改后需要重启 DSH。

### 回合超时 `turnTimeoutMs`

新核心等待模型回合结束的最长时间，单位毫秒，默认 `600000`（10 分钟）。面板按分钟设置，可设 1～120 分钟。

超时后释放该聊天的串行调度，并向当前聊天说明旧回复不会补发；此时不立即归档会话。下一条消息到来时再归档旧会话并创建新回合，旧回合迟到的回复不会投递到 QQ。

### 连发合并 `merge`

| 字段 | 用途 |
|---|---|
| `enabled` | 是否合并短时间连续输入 |
| `waitSec`、`maxSec` | 私聊等待时间与最长合并窗口，单位为秒 |
| `groupWaitSec`、`groupMaxSec` | 群聊对应设置 |

### 断线补收 `backfill`

| 字段 | 用途 |
|---|---|
| `enabled` | 是否启用补收 |
| `gapMs` | 判定连接出现断档的阈值，单位毫秒 |
| `settleMs` | 连接恢复后等待稳定再拉取的时间 |
| `maxAgeMinutes` | 允许补收的最旧消息年龄 |
| `maxPerConversation` | 每个会话单次最多补收条数 |

补收消息会带有迟到说明，不会把旧消息伪装成刚收到。命令、审批回复等仍受补收安全规则限制。

### 文件发送 `files`

| 字段 | 用途 |
|---|---|
| `enabled` | 是否提供文件发送工具 |
| `maxMB` | 单文件大小上限，默认 50 MB |
| `dirs` | 除 QQ 工作区外，额外允许发送的目录数组 |

只有主人私聊能触发文件工具，可以发给白名单内的人或群。远程网关无法读取 DSH 本机路径时，小文件可尝试 base64 上传；发送结果不确定时不会自动重发。

## 语音与表情

### `voice`

- `enabled`：语音总开关。
- `engine`：语音合成方式，例如 `auto`、`edge`、`windows`、`cosyvoice`、`gptsovits`、`http`。
- `asr`：是否把收到的语音转成文字。
- `autoChance`、`autoMaxChars`：短文本自动转语音的概率和长度上限。

### `stickers`

- `enabled`：表情功能总开关。
- `faces`：是否使用 QQ 自带小黄脸。
- `autoChance`：回复自动附带表情的概率。
- `collect`：是否收集收到的表情。
- `collectMode`：`auto` 自动收集、`ask` 由模型选择、`owner` 仅主人语境。
- `maxPerHour`：每个聊天每小时最多收几张。
- `maxLibrary`：表情库上限；超出时先淘汰「偷来的」，手动/QQ 收藏/图包导入的不自动清。
- `caption`：收下后是否让视觉模型起备注；起名前不参与自动配图。
- `cooldownSec`、`sendMaxPerHour`：自动配图的冷却和每聊天每小时上限（0 = 不限）；显式发不受影响。
- `webpToJpeg`：WebP 发送前转 JPEG（兼容优先，会丢动画；原图保留）。
- `overrides`：按群覆盖，例如 `{ "123456": { "enabled": false, "autoChance": 0, "collect": false, "cooldownSec": 60, "sendMaxPerHour": 5 } }`；只影响群聊。

普通照片不应因为开启了表情收藏就被当作表情入库。

## 群聊

`group` 保存群聊策略，`group.overrides` 可按群号覆盖。常用项包括：

- `wakeWords`：唤醒词。
- `interjectChance`：无人直接呼叫时的插话概率。
- `cooldownSec`、`maxPerHour`：插话冷却和每小时上限。
- `burstMax`、`burstWindowSec`：短时间发言刹车。
- `quota.enabled`、`quota.perMinute`：群发送配额。

将插话概率设为 0 可关闭普通插话；被 @、被引用或命中唤醒词仍按必回规则处理。

### 群只读联网检索（`group.webQa`）

默认关闭；关着时既不挂 `qq_web_lookup` 也不注入规则。开启后：

- `enabled`：总开关。环境变量 `QQHUB_GROUP_WEB_QA=off` 可硬关（优先级高于配置）。
- `perHour`：每个群（或每个私聊域）每小时最多检索几次，`0` = 一次都不给。
- `perTurn`：单轮最多几次（默认 2：先查一次，对不上可以换个词再查一次）。
- `timeoutMs`：单次检索最长等多久，到点放弃并如实说没查到。
- `cacheSeconds`：同一个关键词这么多秒内复用上次结果，不打底座、不占 `perHour`/`perTurn`；`0` = 每次重新查。
- `factGuard.enabled`、`factGuard.mode`：回复溯源守卫（`guard` 拦截 / `log` 只记日志）。

检索走宿主 DSH 的 `web` 服务（运行时探测，不写进 inject 硬依赖）；宿主没配搜索源时她会直接说查不了，不会瞎编，也不会去打开谁发在群里的链接。面板「扩展 → 群只读联网检索」里有「状态」和「试搜一下」，可以先看通不通再决定开不开。

## 安全与面板

| 字段 | 用途 |
|---|---|
| `security.dangerConfirm` | 高风险命令是否需要主人确认，默认关闭 |
| `security.identityGuard.enabled` | 是否检查出站内容中的受保护账号 |
| `security.identityGuard.mode` | `block` 拦截或 `warn` 仅告警 |
| `security.panel.allowedHosts` | 允许访问面板的额外域名数组 |
| `security.panel.allowLanIps` | Host 为 IP 字面量时是否放行**局域网段**（默认 `true`）；回环与本机网卡 IP 恒放行，公网 IP 一律需显式登记到 `allowedHosts`。设为 `false` 后连私网 IP 直访也拒绝，仅适合纯域名部署 |
| `bridge.http` | 是否开放 `/open/*` HTTP 联动接口；默认 `false`，不影响面板读写 |
| `bridge.token` | `/open/*` 联动密钥；默认空字符串，开放接口要求非空且匹配 |

`security.dangerConfirm` 仅检查 `bash` 和 `pwsh` 工具的静态命令规则。启用后，命中的主人私聊命令要回复「确认」才放行，取消或超时会拦截；规则可能漏掉动态拼装、其他变形和其他工具，不能替代系统权限隔离、最小授权和备份。

### 开放 HTTP 联动接口

面板读写和首次配置不需要联动密钥，身份认证由 DSH/fnOS 外层或反向代理负责。只有供其他程序调用的 `/open/*` 接口必须同时满足 `bridge.http: true`、`bridge.token` 非空且请求密钥匹配，否则返回 401。

需要开放联动接口时：

1. 停止 DSH，备份数据目录里的 `config.json`（备份也含敏感信息，需限制访问）。如果尚无该文件，先在数据目录创建有效的 JSON 配置文件。
2. 使用密码管理器或其他安全随机源生成独立的高强度随机密钥（建议至少 32 字节随机量）。在 `config.json` 的 `bridge` 对象中将 `http` 设为 `true`，`token` 设为该密钥；保留其他已有字段，不要使用下方占位符作为实际密钥：

   ```json
   {
     "bridge": {
       "http": true,
       "token": "<自行生成的随机密钥>"
     }
   }
   ```

3. 启动 DSH。调用 `/open/*` 时使用 `Authorization: Bearer <密钥>` 或 `X-QQ-Hub-Token: <密钥>` 请求头。密钥轮换同样需要停止 DSH 后修改本机配置；面板 API 不回显、生成或重置密钥。

限制监听地址和网络来源，不要把面板或开放接口直接暴露到公网。Host/同源检查不是身份认证；使用反向代理时，应在代理层配置身份认证和来源限制。

### 面板使用域名访问

域名示例：

```json
{
  "security": {
    "panel": {
      "allowedHosts": ["nas.example.com"],
      "allowLanIps": true
    }
  }
}
```

直接通过设备 IP 或 localhost 访问通常不需要添加。使用反向代理时，还应在代理层配置身份认证和来源限制。

## 各功能模块

B 站、抖音、小黑盒、RSS、生图等设置位于各自顶层字段，也可在面板对应页面修改。其中 `bili.model`（`{ provider, model, reasoningEffort }`）是 B 站单独用的模型，留空跟随 `model`。模块是否加载还受「扩展」页开关影响。

通用原则：

- 先完成登录和依赖准备，再开启自动浏览或主动发送。
- 评论、发帖、改资料等写操作另有权限和额度，不因打开浏览开关就自动获得全部权限。
- 外部平台出现验证码、身份验证或风控时，先处理账号状态，不要连续重试。
- 自定义模块放在数据目录 `modules/`，升级插件不会覆盖这些文件。

## 环境变量与回滚

- `DSH_HOME`：覆盖 DSH 数据根目录。
- `DSH_QQ_HUB_DATA_DIR`：覆盖本插件数据目录。
- `FLAG_MODULAR_CORE=false`：显式回退到 legacy 消息处理路径；修改后需要重启 DSH。

其他重构实验开关只用于维护者验证，不建议普通部署随意开启。当前状态见 [新核心验证台账](refactor/new-core-parity-ledger.md)。

## 主要数据文件

| 文件或目录 | 内容 |
|---|---|
| `config.json` | 面板与功能配置 |
| `modular-sessions.json` | 新核心的聊天与 DSH 会话映射 |
| `deliveries.json` | 投递状态、原因和网关回执 |
| `memory/global/memory.md`、`memory/private/<uid>/memory.md`、`memory/group/<gid>/memory.md` | 分作用域的长期记忆正文及画像等档案 |
| `memory/state.json`、`memory/state.json.bak` | 处理进度、命中统计与任务状态；正文成功后才推进进度 |
| `memory/migration.json`、`backups/pre-markdown-migration-*/` | 显式迁移凭据与旧库备份 |
| `memory/quarantine/memory.md` | 无作用域旧条目隔离区，不参与活动召回 |
| `memories.json`、`memories.db`、`memories.meta.json` | 旧版迁移来源，运行时不读、不回退 |
| `stickers/` | 表情库 |
| `modules/`、`modules-data/` | 自定义模块及其数据 |
| `logs/` | 脱敏运行日志 |

长期记忆恢复与写入边界：

- 正常运行只读写 Markdown 档案，不回退旧库。旧数据迁移须停写、完整备份后执行 README 中的显式 CLI；已有目标档案而无成功凭据时拒绝覆盖，不自动合并新旧内容。
- `state.json` 损坏时尝试备份；主备都不可用会保留 `.corrupt-*` 原件并暂停自动任务。即使重载或重启，也不会把缺失的进度当作新安装清零重跑；须人工核对并修复状态文件，不能通过删除进度“恢复”。
- 手改档案后使用面板「重新载入档案」，或同源 `POST /qq-hub/api/memory/reload`。该接口有副作用，拒绝 GET/HEAD；重载会取消在途整理、刷新缓存，并返回 `health` 中的坏文件与状态错误。
- 坏档案不会被当作空档案覆盖。保存前检查外部修改、作用域和体积，正文成功后才保存进度；原子性是单文件级别，不是跨所有作用域的整库事务。磁盘 I/O 中途失败时，可能已有部分正文写入但进度未推进，须检查诊断后再重试。
- 记忆整理不再删除消费过的共享聊天流水；滚动过期清理目前仍由记忆 tick 调度，后续迁至独立流水服务，不能把这一步视为已完全解耦。

台账中超过 7 天的 sent/cancelled 记录只保留前 200 字正文和元数据；unknown/failed 不裁切，便于后续审计。
