# DSH QQ Hub

[![Release](https://img.shields.io/github/v/release/lecheng2018/dsh-qq-hub?color=blue)](https://github.com/lecheng2018/dsh-qq-hub/releases)
[![Tests](https://img.shields.io/badge/tests-passing-success)](https://github.com/lecheng2018/dsh-qq-hub/actions)
[![Node](https://img.shields.io/badge/node-%3E%3D22.13.0-brightgreen)](package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

把 QQ 私聊与群聊接入 **DeepSeek Harness（DSH）** 的进程内原生插件。

插件以一个独立的 QQ 小号「住」在 QQ 里：经由 OneBot v11 网关（SnowLuma / NapCat / LLOneBot / Lagrange 等）收发消息，支持看图听语音、按会话隔离的 Markdown 长期记忆、主动生活流、按需安装的扩展模块，以及桌面与手机自适应的网页管理面板。支持 **fnOS NAS、Windows、Linux 与 Docker** 部署。

> **当前版本：v1.5.4** · 完整版本历史与跨版本升级须知请见 [CHANGELOG.md](CHANGELOG.md)。

---

## 目录

- [核心特性](#核心特性)
- [快速开始](#快速开始)
- [日常使用与 QQ 命令](#日常使用与-qq-命令)
- [网页管理面板](#网页管理面板)
- [扩展与模块市场](#扩展与模块市场)
- [安全与权限边界](#安全与权限边界)
- [数据目录与升级迁移](#数据目录与升级迁移)
- [常见问题](#常见问题)
- [开发与验证](#开发与验证)
- [文档导航与许可](#文档导航与许可)

---

## 核心特性

- **统一消息核心**：所有消息流经固定链路 `SessionRegistry → TurnController → ContextAssembly → Shared Outbox`。限流、连发合并、上下文装配、身份泄露闸与投递台账均收口于同一条链路，出站发送唯一出口。
- **多网关兼容**：支持兼容 OneBot v11 的任意正向 WebSocket 网关（NapCat、LLOneBot、Lagrange 等）；Windows 环境亦支持插件托管 [SnowLuma](https://github.com/SnowLuma/SnowLuma/releases) 启停与进程接入。
- **隔离的 Markdown 长期记忆**：以 `memory/<作用域>/memory.md` 为唯一事实源，结合 BM25 召回、遗忘曲线、每日整理、相处经验反思、语感学习与梦境巩固；私聊记忆在代码层物理隔离，群聊无法读取。
- **拟人化多模态表达**：支持语音识别与合成（edge-tts / CosyVoice / GPT-SoVITS / Windows / 本地接口）、表情包库与自动收藏、QQ 小黄脸、图片收发、生图与画作库，以及按规则分条与仿真打字律动。
- **主动生活流**：提供「主动搭话」（轻量随机与追问）与「目的引擎」（素材 → 目标假设 → 目的，默认关闭）两条独立通路，共用道别静默期与每日 Token 配额熔断。
- **远程 Agent 终端**：主人可在 QQ 私聊中调用 DSH 模型与已授权工具，接收交互式提问卡片、审批高风险操作及收发工作区文件。
- **模块化扩展与市场**：B 站、抖音、小黑盒、多平台链接解析、空间互动等内容模块通过面板「扩展 → 市场」按需安装；支持本地自定义模块热重载、fork 内置模块与面板模拟测试。

---

## 快速开始

### 1. 环境准备

- **DeepSeek Harness**：已安装并配置可用模型（要求 `dsh >=0.2.3-alpha.2 <0.5.0-0`、Node.js `>= 22.13.0`）。
- **QQ 小号**：专用于机器人的独立 QQ 账号（**请勿使用主号**）。
- **OneBot v11 网关**（二选一）：
  - **通用（Linux / fnOS / Docker / macOS / Windows）**：已部署并登录的 NapCat、LLOneBot、Lagrange 等服务，开启正向 WebSocket。
  - **Windows 托管**：下载 [SnowLuma](https://github.com/SnowLuma/SnowLuma/releases) 完整版解压，由插件面板辅助启动并接入机器人 QQ 进程。

### 2. 安装插件

#### 在线安装（推荐）

```powershell
# Windows 桌面版（PowerShell）
& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add github:lecheng2018/dsh-qq-hub
```

```bash
# fnOS / Linux / Docker（Bash）
dsh plugin --profile <你的-profile-名称> add github:lecheng2018/dsh-qq-hub
```

#### 离线安装

从 [GitHub Releases](https://github.com/lecheng2018/dsh-qq-hub/releases) 下载对应版本的 `.tgz` 安装包，执行：

```bash
dsh plugin --profile <你的-profile-名称> add ./dsh-qq-hub-<版本号>.tgz
```

也可在 DSH 插件界面直接选择 `.tgz` 文件安装。安装完成后**重启 DSH**。

### 3. 首次配置

重启后，在 DSH 左侧栏「自动化任务」中打开 **QQ Hub**，按设置向导完成初始化：

1. **账号设置**：填写机器人 QQ 小号与主人 QQ 号。
2. **网关接入**：
   - *OneBot 模式*：填写正向 WebSocket 地址与访问令牌（如有）。
   - *SnowLuma 模式（Windows）*：填写解压目录，启动服务并同意协议，再接入已登录机器人小号的 QQ 进程。
3. **白名单**：添加允许对话的群号与私聊 QQ 号（主人私聊默认放行，无需重复添加）。
4. **试运行验证**：默认开启 **试运行（`dryRun`）**，处理消息但仅写日志不实际发送。用主人账号发一句「在吗」，在面板「日志」确认回复与权限正常后，**开启总开关并关闭试运行**即可上线。

### 4. 网络与远程访问须知（fnOS / Docker / 域名）

- **跨容器 / 跨设备通信**：DSH 与 QQ 网关不在同一容器或主机时，网关地址不可填写 `127.0.0.1`，应使用实际可达的宿主机 IP 或容器网络地址，并确认端口映射已放行。
- **域名访问面板**：通过设备 IP 或 `localhost` 访问无需额外配置；若通过 fnOS DDNS 或自定义域名访问，需在 `config.json` 中将域名加入白名单：

  ```json
  {
    "security": {
      "panel": {
        "allowedHosts": ["nas.example.com"]
      }
    }
  }
  ```

- **HTTP 联动接口（可选）**：`/open/*` 接口供外部程序联动使用，**默认关闭**且不影响面板正常读写。如需开启，须停止 DSH 并在 `config.json` 中显式配置 `bridge.http: true` 与高强度随机 `bridge.token`（面板不回显或重置密钥）。详见 [配置参考](docs/CONFIGURATION.md#开放-http-联动接口)。

---

## 日常使用与 QQ 命令

以下命令**仅限主人账号发送**，总开关关闭时仍可通过 `/on` 恢复：

| 命令 | 说明 |
|---|---|
| `/help` | 查看当前可用命令（含已安装扩展的命令） |
| `/status` | 查看网关连接、收发统计与运行状态 |
| `/on` / `/off` | 开启 / 关闭插件总开关 |
| `/silent [分钟]` | 当前聊天暂停发言，可指定自动恢复时长 |
| `/active` | 立即解除当前聊天的静默状态 |
| `/quiet` / `/chatty` / `/normal` | 调整当前群聊的插话积极度档位 |
| `/model` | 查看可用模型；`/model 序号` 切换，`/model 默认` 跟随 DSH |
| `/remember 内容` | 向当前聊天作用域的长期记忆手动录入一条事实 |
| `/reset` | 清空当前对话上下文（保留长期记忆） |
| `/new` | 清除当前聊天的长期记忆（保留对话历史） |
| `/diary` | 立即撰写一篇 QQ 空间日记 |

> **模型优先级**：单个私聊/群覆盖 → 同类聊天默认 → 插件全局模型 → DSH 默认模型。指定模型被删除时自动回退至下一级。

---

## 网页管理面板

面板支持桌面端（两层导航 + `Alt+K` 快速检索）与移动端（底部分组栏 + 横向页签）自适应布局，所有改动经底部保存栏统一提交（`Ctrl/⌘+S`）。

内置 **17 个功能页**，按 5 大分组组织（安装市场模块后会动态扩展）：

| 分组 | 包含页面与核心能力 |
|---|---|
| **概览** | 收发统计、版本更新提示、快捷开关与最近日志；网关连接诊断、工作区路径与 SnowLuma 托管 |
| **人设** | 分节人格卡编辑与 AI 润色（支持按群/按人指定）；主人与白名单权限、权限档位、长任务模式与群管身份 |
| **表达** | 连发合并、分条规则、回合超时、群插话策略与发文件；语音引擎/ASR、表情包库、生图与画作库 |
| **平台** | 空间日记；从模块市场按需安装的 B 站、抖音、小黑盒、多平台内容解析等页面 |
| **系统** | 模型与视觉能力配置；今日 Token 用量与预算分配、上下文压缩与截断守卫；长期记忆档案管理；本地脚本接口、扩展管理与脱敏日志 |

完整字段说明与进阶参数请查阅 [配置参考](docs/CONFIGURATION.md)，面向日常用户的操作指引请查阅 [用户使用手册](docs/USER-MANUAL.md)。

---

## 扩展与模块市场

### 模块按需安装

内容型模块（**B 站、抖音、小黑盒、多平台链接解析、空间互动、投递异常**）不再内置在核心包中，均可在面板 **「扩展 → 市场」** 一键按需安装（内容源：[dsh-qq-hub-mods](https://github.com/lecheng2018/dsh-qq-hub-mods)）。已安装模块可在「扩展」页独立启停、复制魔改或开启「安全模式」一键隔离排障。

| 模块 | 前置依赖 | 说明与限制 |
|---|---|---|
| **语音识别 / 语音条** | 网关转写、本地 ASR 或可用 TTS 服务 | 失败时自动回退文本并说明原因 |
| **生图** | 图片生成接口或本地接口脚本 | 构图与尺寸能力取决于服务端 |
| **B 站**（市场） | 按需配置 Cookie；看画面需 `ffmpeg` 与视觉模型 | 支持独立指定模型；写操作受独立权限与额度约束 |
| **抖音**（市场） | 可用浏览器与扫码登录；无桌面环境需虚拟显示 | 触发验证码或风控时自动暂停写操作 |
| **小黑盒**（市场） | 账号 Cookie（写操作需对应令牌） | 浏览、评论、发帖分别受权限与频率限制 |
| **多平台解析**（市场） | 开箱即用（公开内容） | 默认进上下文与发媒体，不自动唤醒回复 |
| **贴吧阅读** | 可用浏览器（支持自带安装流程） | 纯只读，不提供发帖、回帖与点赞 |
| **目的引擎** | 无 | 默认关闭；建议与「主动搭话」二选一开启 |

### 自定义模块最小示例

无需修改插件源码，在数据目录创建 `modules/hello/index.mjs` 保存后数秒内即自动热加载：

```javascript
export default {
  id: 'hello',
  name: '问候示例',
  api: 1,
  setup(api) {
    api.on('message', async (msg) => {
      if (msg.text !== 'ping') return false
      await api.sendText(msg.chatId, 'pong')
      return true
    })

    api.command({
      name: 'hello',
      desc: '回复一句问候',
      run: (arg) => `你好${arg ? `，${arg}` : ''}`,
    })

    api.rule(() => '你可以在用户说 ping 时用 hello 模块回复 pong。')
  },
}
```

更多工具注册、面板路由、定时任务与生命周期约束，请参阅 [模块 API 文档](src/modules/API.md)。

---

## 安全与权限边界

- **主人私聊权限**：`ownerLevel` 默认为 `full`，允许主人私聊调用 DSH 的本地终端与文件工具，实际权限等同于运行 DSH 的系统账号。**仅将完全可信的账号设为主人**；若无需本机工具，请在面板改用 `social` 或 `chat` 档位。
- **隔离原则**：群聊与非主人私聊绝不加载本地终端与文件系统工具；文件发送仅限 QQ 工作区及面板显式放行的目录，且受单文件大小限制。
- **危险命令确认**：`security.dangerConfirm` 默认关闭。开启后，针对 `bash`/`pwsh` 命中静态高危规则的命令，会向主人私聊发送确认请求（仅作辅助防线，属静态启发式判定而非沙箱隔离，不能替代系统最小权限隔离与备份）。
- **出站脱敏与身份保护**：出站消息均经过身份泄露闸，拦截主人/机器人账号标识；网关令牌、Cookie 等凭据不经面板明文回显，运行日志自动脱敏。
- **面板与接口暴露**：管理面板认证由 DSH/fnOS 或反向代理承担，Host/同源检查不等于身份认证。**切勿将面板或 `/open/*` 接口直接暴露至公网**。
- **账号与模块风险**：QQ 机器人务必使用小号；自定义与市场模块与插件同进程运行，请勿安装来源不可信的代码。

安全漏洞报告与完整边界说明请见 [SECURITY.md](SECURITY.md)。

---

## 数据目录与升级迁移

### 数据目录

所有配置、人格卡、长期记忆、表情包、自定义模块与日志均保存在独立数据目录中，覆盖升级插件不会丢失数据（升级前仍建议备份）：

- **Linux / macOS / fnOS**：`~/.dsh/plugins-data/dsh-qq-hub/`
- **Windows**：`%USERPROFILE%\.dsh\plugins-data\dsh-qq-hub\`
- **自定义覆盖**：通过环境变量 `DSH_QQ_HUB_DATA_DIR` 指定（老版本安装自动沿用 `~/.dsh/plugins-data/aurabot/`）。

默认 QQ 会话工作区位于用户目录下的 `QQ Hub/qq-chats`（老版本沿用 `Aurabot/qq-chats` 不自动改名，以免旧会话失联）。

### 升级与旧版记忆迁移

- **日常升级**：重新执行安装命令并重启 DSH 即可。
- **从 v1.4.6 及更早版本升级**：请务必先阅读 [CHANGELOG.md](CHANGELOG.md) 中 `1.5.3` 的升级须知（内容模块迁至市场、「QQ 增强」七件套移除、默认工作区更名）。
- **旧版 SQLite / JSON 记忆迁移**：现行版本仅读写 `memory/<作用域>/memory.md`，不再自动读取或回退旧版 `memories.db` / `memories.json`。如需迁移旧数据，请先**停止 DSH 并完整备份数据目录**，再执行显式迁移脚本：

  ```bash
  node scripts/migrate-memory-markdown.js "/实际的数据目录/dsh-qq-hub"
  ```

- **手工编辑记忆档案**：修改 `memory.md` 后，在面板「记忆」页点击「重新载入档案」刷新索引。详细恢复边界与批次处理见 [配置参考](docs/CONFIGURATION.md#主要数据文件)。

---

## 常见问题

| 现象 | 排查步骤 |
|---|---|
| **完全收不到回复** | 依次检查：总开关是否开启、试运行是否关闭、网关连接状态、私聊/群白名单、日志报错（群聊可先 `@` 机器人测试）。 |
| **网关地址正确但连不上** | 确认 OneBot 正向 WS 已启动、Token 一致、端口已放行；fnOS/Docker 环境下切勿使用 `127.0.0.1` 指向其他容器或宿主机。 |
| **回复被身份检查拦截** | 查看日志中的脱敏拦截原因；群聊中避免发送主人或其他受保护账号。 |
| **文件未成功发送** | 检查文件是否位于允许目录、是否超出大小限制、网关能否读取路径（远程网关可按配置对小文件尝试 base64 上传）。 |
| **模块改坏导致异常** | 在面板「扩展」页停用对应模块，或开启「安全模式」临时跳过所有自定义模块。 |
| **语音或网页模块不可用** | 语音需可用的 ASR/TTS 服务；抖音、贴吧等网页模块需可用浏览器（无桌面服务器需配置虚拟显示）。 |

更多排障细节请参阅 [用户使用手册](docs/USER-MANUAL.md)。

---

## 开发与验证

项目基于 Node.js `>= 22.13.0` 原生测试运行器构建，普通 CI 使用 fake DSH 与 mock OneBot，不连接真实 QQ。

```bash
# 安装依赖（含贴吧扩展）
npm ci
npm ci --prefix extensions/tieba-reader

# 代码检查与全量测试
npm run lint
npm run test:all

# 面板构建与产物一致性校验（只比对、不落盘）
npm run build:client
npm run check:client

# 基准测试与独立 tarball 冒烟测试
npm run benchmark
npm run smoke:pack
npm run pack:check
```

- 面板源码位于 `client/src/`，修改后需运行 `npm run build:client` 并同步提交 `client/client.js`。
- 建议本地开发前执行一次 `npm run setup:hooks`，挂载 `pre-push` 钩子以防漏提交面板构建产物。

---

## 文档导航与许可

### 文档索引

- **用户文档**：[用户使用手册](docs/USER-MANUAL.md) · [配置参考](docs/CONFIGURATION.md)
- **开发与贡献**：[开发指南](docs/DEVELOPMENT.md) · [贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md)
- **模块开发**：[模块 API 文档](src/modules/API.md)
- **维护者文档**：[功能与测试矩阵](docs/refactor/feature-matrix.md) · [新核心验证台账](docs/refactor/new-core-parity-ledger.md) · [重构文档目录](docs/refactor/handoff.md)
- **变更记录**：[CHANGELOG.md](CHANGELOG.md)

### 许可与致谢

- 本项目源码采用 [MIT License](LICENSE) 开源。
- 项目早期基于 [dsh-aurabot-qq](https://github.com/aureth-labs/dsh-aurabot-qq) 演进。
- 多平台内容解析设计参考 [astrbot_plugin_multi_parser](https://github.com/Qfxaile/astrbot_plugin_multi_parser)。
- 第三方组件与素材许可说明见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
