# 更新记录

## 1.6.2

**DSH 0.4.0-rc.1 兼容（2026-12-29）**：修复插件在 rc.1 上一直 pending、无法使用的问题。

### 升级须知

- **不再依赖 timer 服务**：DSH 0.4.0-alpha.2 起把 timer 服务键由 `timer` 改成 `std:timer`，插件原先把 `timer` 写进 `inject`，在 rc.1 上永远等不到服务（日志：`qq-hub (dsh-qq-hub): pending (waiting for service: timer)`）。现在 `inject` 不再包含 timer，看门狗与孤儿会话巡检改用原生 `setInterval`（随 `ctx.effect` 清理），0.3.x / 0.4.x 都能加载。
- 无需数据迁移，旧版记忆与配置直接沿用。

### 验证

- `test/dsh-std-timer-service.test.js` 新增回归用例；全量测试通过。上游兼容性核对：0.4.0-alpha.1 → rc.1 的升级指南中只有 timer 改名触及本插件（其余工作区/搜索/forge 等变更本插件未使用）。

## 1.6.1

**DSH 0.4.x 兼容版（2026-12-26）**：适配 DSH 0.4 工作区接口并放宽版本声明，同时收拢 1.6.0 之后已合入的群聊查证增强（#319）、回复泄漏标签清理（#317）与边界加固（#318）。

### 升级须知

- **`engines.dsh` 放宽到 `<0.5.0-0`**：支持 DSH 0.4.0-alpha.1；此前声明上限 `<0.4.0-0` 会被 0.4.x 以 `incompatible-version` 拒绝。
- **DSH 0.4 工作区接口迁移**：0.4 移除了 `Workspace.path`；插件改从 `workspaceRegistry.environments.mainDirectory(defaultEnvironmentId)` 读主目录（旧宿主回退 `w.path`）。工作区登记/查找、面板工作区列表与删除、重置会话的孤儿归档扫描均已适配，无数据迁移。
- 旧版记忆与配置直接沿用。

### 重点更新

- **DSH 0.4 兼容**：`src/chat/workspace.js` 新增 `workspaceMainDirectory(reg, ws)`；替换 `host.js`、`modular-core.js`、`session-lifecycle.js`、`routes-config.js` 中的 `w.path` 读取，并加回归测试。
- 随版包含：群聊查证意图/补救与统计（#319）、模型泄漏 `</arg_value>` 闭标签清理（#317）、投递与重试边界加固（#318）。

- **剥掉模型泄漏的函数调用闭标签 `</arg_value>`**：2026-12-20 起，回复文本末尾会凭空出现字面量 `</arg_value>`（xing4.1-preview 把函数调用格式的闭标签当收尾习惯带出；系统提示词与工具结果里都没有这个开标签，纯模型生成残留）。在 `reply-segment.js` 的 `pushText` 入口与写坏引用标签一起剥掉，`reply-split-tags.test.js` 加回归用例。危害仅为观感：QQ 里每条回复末尾多一个标签字样。
- **放宽 DSH 版本要求**：`engines.dsh` 由 `^0.2.3-alpha.2`（上限 `<0.3.0`）放宽为 `>=0.2.3-alpha.2 <0.4.0-0`，让插件能在 DSH 0.3.x 上加载、同时排除 0.4.0 及其预发布版本。此前 `0.3.0-rc.2` 会以 `incompatible-version` 拒绝本插件。兼容性核对：patch 引用的全部 DSH 包（persona / time-context / 各 tool-* / compaction-* 等）与插件实际使用的 `sessionController`、`sessionTitle`、`slots` 等接口在 0.3.0-rc.2 中均健在，无改名或移除的表面，属纯声明过期。README 的环境要求同步更新。


## 1.6.0

**v1.5.4 之后的正式版（2026-12-11）**，收拢群只读联网检索增强（#315）与戳一戳开关修复（#314）。

### 升级须知

- **新增配置项 `group.webQa.cacheSeconds`**（默认 60，范围 0~300）：旧配置自动取默认值，无需迁移；想保持「每次必真查」的老行为，把它设为 0。
- 无需数据迁移，旧版记忆与配置直接沿用。

### 重点更新

- **群只读联网检索 web-lookup 1.1.0（#315）**：失败分档、同词短缓存、面板试搜。
- **失败分档**：没配好 / 搜索源未就绪 / 超时 / 连不上 / 返回读不懂 / 空命中，各给各的话，工具返回带 `code`。以前全部塌成「当前环境没配好联网检索」，模型分不清该换词重试还是该直说查不到。上游报错正文、堆栈、密钥、查询词仍然不进日志与会话历史。
- **同词短缓存**（`group.webQa.cacheSeconds`，默认 60 秒，`0` = 关）：同一个关键词在同一个群（或同一个私聊）里 N 秒内复用上次结果，不再打底座、不占每小时额度、不占单轮次数；命中时把上次的证据重新记进本轮，溯源守卫照常认。群里同一个问题被几个人连着问时不再重复烧额度。
- **面板试搜**：模块面板新增「状态」与「试搜一下」—— 探活宿主 `web` 服务、显示当前限额/缓存/溯源守卫，并可真搜一句看结果（试搜不写缓存、不计群额度，但会花一次上游额度）。内置面板白名单登记 `/web-lookup/`。
- 群设置「联网问答」新增「同一个词不重复查」；顺手修正「每群每小时」的说明（单轮上限是 2 次，不是 1 次）。
- **戳一戳回复开关与固定回复真正生效（#314）**：重构曾把 `group.poke.enabled` 检查弄丢（开关只写不读，面板关掉她照样回）；现在戳一戳进回合前先读开关，关掉直接 `poke-ignored` 不烧 token。`group.poke.reply` 填了内容就直接发这句固定回复（不经过模型），带总开关/静音/ACL 安全闸与 `cooldownSec` 冷却（未配置回落 20 秒，显式 0 不限频）；留空保持按人设自由回。

### 验证

- 主套件 3043 tests / 3038 pass / 0 fail / 5 skipped（#315 合入后口径）；`npm run lint` 0 error、`pii:scan` 0 处

## 1.5.4

**v1.5.3 之后的正式版（2026-12-06）**，收拢全仓审计系列（A–F 批）与群聊问答系列（PR #285–#313）的全部合并改动。

### 升级须知

- **面板访问白名单收紧**：Host 校验改为回环 + 本机网卡 IP + 显式 `allowedHosts`；`allowLanIps` 语义收紧为仅本机网卡所在局域网段（#296、#297）。从其它设备访问面板需要先在配置里加 `allowedHosts`。
- **群聊行为默认变化**：静态回答契约（`group.answerContract`）、长回答投递保护（`reply.qaGroupProtection`）、群内主人身份口径统一（`ownerNeutralInGroup`）默认开启；群只读联网检索（`group.webQa`）默认关闭，需要在面板手动开启（#287–#291）。
- **记忆写入更严格**：自动整理的事实必须有原话证据核验，显式「记住…」请求未通过核验会如实告知未保存，不再出现谎称「记下了」的回执（#295、#311、#313）。
- 无需数据迁移，旧版记忆与配置直接沿用。

### 重点更新

- **安全审计系列（#285、#292–#298）**：危险命令闸加固与家目录/凭据路径拦截；副作用防护黑名单翻转为只读白名单；发文件/语音/模块图片目录闸收口，`file://` 旁路与 TOCTOU 修正；解压炸弹像素闸门前置（sharp/ffmpeg 同口径）；`ext.*` 凭据兜底脱敏；群管理接口只读声明与副作用清理（#298）；网络出站总预算与回退链。
- **群聊问答系列（#287–#291、#302）**：M1 静态回答契约、M2 长回答投递保护、M3 群只读联网检索 `qq_web_lookup`、M4 群内主人身份口径统一、M5 漂移复核放行带 `autoReply` 指代的回复；`partnerUids` 收窄为真正的触发者（@/引用/唤醒词/戳一戳），被叫醒后同一人短窗追问保留粘性（#302）。
- **检索与汇报加固（#299、#300、#301、#312）**：群检索适配 DSH `WebSearchResult` 真实返回形状；消除「刚查的/某某说过」汇报腔；【现在】时间锚补齐年份、科技检索引导纯英文关键词；检索证据按回合记账，汇报链路不再引用中间工具文本；fact-guard 已知型号/日期最长匹配。
- **记忆一致性（#295、#311、#313）**：Markdown 原始行读写口径对齐、坏条逐条降级；title 单行化与转义、importance 原值纳入往返对账；`qzone:<主人QQ>` 独立作用域闭环；梦境合并代表条落盘；自动整理事实改为证据核验后才写；显式记忆请求校验与真实回执（#313）。
- **面板与工程（#286、#293、#294、#297）**：更新提示里的安装命令按平台与 profile 生成；面板 HTTP 状态码收口、409 stale 并发版本语义收口（`saveRev`）；面板请求 15s 默认超时与轮询防乱序；全仓 E1–E4 工程门禁（`check-numbers` 仓库根绑定、`src/*.mjs` 纳入 ESLint）。

### 验证

- 主套件 3035 tests / 3031 pass / 0 fail / 4 skipped；`extensions/tieba-reader` 46 / 46 pass；`extensions/distill` 6 / 6 pass
- `npm run lint`（0 error）、`npm run pii:scan`（全仓 0 处）通过

## 1.5.3

**v1.4.6 之后的正式版（2026-11-25）**，收拢 1.4.7-test → 1.5.1-test 及最新修复的全部稳定改动。

### 升级须知

- **内容模块完全解耦到商店**：B 站、抖音、小黑盒、多平台内容解析等实现已从核心包迁出，改为在面板「扩展 → 市场」按需安装（原有配置与数据文件保留）。
- **移除失效的「QQ 增强」七件套**：闪传、群文件、在线与已读、社交动作、Ark 卡片、AI 语音、工作区文件及对应面板入口已移除，旧配置键自动忽略、已下载文件保留。
- **默认工作区改名**：新安装默认工作区由 `Aurabot/qq-chats` 改为 `QQ Hub/qq-chats`；已在使用的老目录会自动沿用或安全迁移，不影响既有会话与文件。

### 重点更新

- **主动搭话与显示层渲染（#253）**：
  - 修复 `purpose.cleanReply()` 清洗顺序、无冒号裸行「内部备忘」漏发与 `deliveryOutcome` 投递回执谎报三层根因；出站清洗与显示层共用 `src/chat/memo-cut.js` 统一切分口径（支持同行顿号 `【目的】无、【状态】跳过` 与 `</inner>` 无换行衔接，不跨行误切单标签）。
  - 聊天流显示层支持 `<inner>` 心智独白与内部备忘折叠，并将 `<face:…>` / `<sticker:…>` / `<voice>…</voice>` / `<poke>` 渲染为徽标 chip；支持 DSH 真实 `MarkdownText` 拆开的相邻文本节点与流式重渲染防重复。
- **记忆系统修复与加固（#252、#220、#226）**：修复人物档案、相处经验与说话方式写入阻断及面板编辑交互；Markdown 记忆往返无损（v2 格式）并规整向量入站文本防止截断 emoji 报 400。
- **网页面板现代化重设计与交互修复（#251、#250、#246）**：简约现代化重设计网页面板与小屏移动端适配；修复数字输入框删不掉（逐键归一与空值被当 0）；修复聊天折叠块交互与叠块问题。
- **表情包与回复链路加固（#249、#247、#238、#233、#200）**：表情包并发写入、容量上限、匹配与图包面板加固；礼让收紧不再压掉显式 `|||` 分条；拦截 DSH「中断续跑」通知与 `[Previous reasoning]` 思考泄漏；修复群聊引用回复脱节与昵称零宽字符降级。
- **会话稳定与人设生效（#241、#207、#198、#197）**：按人设正文指纹自动重建会话并新增「人设生效自检」卡片；支持会话轮换（60 轮 / 24h）、图片进历史预算与 413 上下文过大自动换会话自愈；修复归档会话卡死、Token 配额跨日熔断与断线补收。
- **安全审计与工程门禁（#201–#219、#243、#244）**：核心安全边界加固（写入权限、密钥掩码、写接口方法约束、SSRF/Origin 校验、日记按会话授权）；发布工作流拆分读写权限；新增零依赖 PII/密钥与裸号码扫描门禁及 `check:client` 产物同源校验。

### 验证

- 主套件 2599 tests / 2595 pass / 0 fail / 4 skipped；`extensions/tieba-reader` 46 / 46 pass
- `npm run check:client`、`npm run lint`（0 error）、`npm run pii:scan`、`npm run smoke:pack` 全通过

## 1.5.3 开发期变更明细（1.4.7-test → 1.5.1-test）

### Unreleased · 主动搭话整轮发不出去 + 内部备忘漏发（2026-11-25）

**现象**：11-25 08:00 / 09:40 / 12:32 三次主动搭话，QQ 上一条消息都没收到，
但目的状态里全记成了 `sent`、今日次数也照扣；昨天 09:03 / 12:02 同样中招
（`deliveries.json` 对这几轮零投递记录，可核对）。

**根因是三层，只修一层还会复发**：

1. **清洗顺序反了**：`purpose` 的 `cleanReply()` 直接拿原始回包调 `stripInternalMemo()`，
   而回包是 `<inner>【意图】…【闭环】…</inner>正文|||正文\n\n内部备忘…`。
   `stripInternalMemo` 里的标签池包含 `意图/闭环/情感/备忘`，命中 `<inner>` 内部的行首标签后
   **从那里截断**，把 `</inner>` 和后面的正文一起切掉，整条只剩字面量 `"<inner>"`。
   随后 `parseReply` 把未闭合标签整段剥掉 → 判成沉默 → 一字未发。
2. **裸行小标题认不出**：提示词要求「另起一段写『内部备忘』」，模型实际输出的是
   **无方括号、无冒号**的裸行 `内部备忘`。旧的 `MEMO_HEADER` 只认 `【内部备忘】` /
   `内部备忘：`，于是这四个字作为一条独立气泡漏进私聊。
3. **投递回执谎报**：`runOnce` 用 `typeof r === 'object'` 判成功，而 `reply-delivery`
   在沉默（`state:'silent'`）与失败（`state:'failed'`）时同样返回对象，
   于是没发出去也谎报 `sent`、把没说过的话写进「最近已说过」、投递失败也不会进重试。

**改法**：

- `cleanReply()` 改走完整的 `sanitizeOutbound()`（先剥推理块与 `<inner>`，再剥备忘）。
- `stripInternalMemo()` 对**已闭合**的 `<inner>…</inner>` 区间做等长遮蔽，直接调它也不会
  再把正文切掉（未闭合的泄漏形态仍按备忘截断处理）。
- `MEMO_HEADER` 补上裸行写法（含加粗、标题号、中英引号、`·说明` / `（不发）` 后缀），
  并限定其后必须紧跟换行 / 结尾 / `|||` / 备忘标签 —— 「内部备忘发我看看」这类正常句子不受影响。
- 新增 `deliveryOutcome()`：按回执 `state` 如实映射 `sent` / `silent` / `delivery-failed`；
  无 `state` 字段的旧桩仍兼容为 `sent`。
- 显示层（`client/src/core/inner-fold.js`）：内部备忘段折成「思考 · 内部备忘」；
  `<face:…>` / `<sticker:…>` / `<voice>…</voice>` / `<poke>` 渲染成带底色的 chip，
  不再以裸标签留在正文里（`3<5 且 7>4` 这类比较符号不会被误判）。

**测试**：新增 24 条回归钉住上面根因与评审修复（备忘裸行 / 不误杀 / `<inner>` 遮蔽 /
回执映射 / 独白清洗 / 备忘折叠 / 标记切分与渲染）。全量 2599 tests / 2595 pass / 0 fail。

### Unreleased · 面板数字框删不掉（2026-11-24）

**现象**：聊天页「怎么说话（分条）」里的「群里一条最长 / 私聊一条最长 / 一轮最多几条」删不光 ——
把数字删到空，它自己跳回去。别处同类：回合超时、静默时段、贴吧的浏览间隔、无头浏览器的
「没人用多久就关」、各类「每天最多 N 次」。

**根因是两层，只修一层还会复发**：

1. **前端逐键归一**：`f.num` 在 `onChange` 里就把值 sanitize 一遍。删到空时 `Number('')` 是 0，
   立刻被 `min` 夹到下限；显式给了 `fallback` 的框则被默认值直接顶回去。中间态（`1.`、`-`）
   也会被当场改写，所以连「改成 15」都得先经过一个非法值。
2. **后端把空串当数字**：`config.js` 的 `num()` 里 `Number('') === 0` 且 `isFinite(0)` 为真，
   于是「清空」存下来是一个被钳到下限的值，而不是「恢复默认」。

**改法**：

- 新增 `NumInput`（`client/src/ui/primitives.js`）：输入过程只进暂存，**失焦 / 回车才提交**；
  显示值在渲染期派生 —— 没在编辑时跟着 draft 走（保存 / 撤销立刻生效），正在敲时不被外部值冲掉。
- 换算规则抽成纯函数 `commitNumText`（`client/src/core/utils.js`），单测可直接驱动：
  空 → `''`（= 恢复默认）、`0` 照常保留、超界夹取、`scale` 处理「显示分钟、存毫秒」。
- `num()` 把 `''` / `null` 当「没填」回落默认值（`0` 仍是合法取值，不受影响）。
  于是「清空 = 恢复默认」这条语义在前后端一致。
- 模块设置同口径：`resolveModuleSettings()` 把 `''` 当未填回落 `defaults`，
  面板不再只为 `maxPerDay` 一个字段特批可留空。
- 顺带修的同类框：回合超时（原来是 `Number('') * 60000`）、静默时段两个框（原来连改会互相覆盖）、
  记忆页的整理时间（清空后假装还是 `04:00`）、多平台解析的「这些群不解析」（逐键 split 把逗号吃掉）、
  贴吧面板的数字框（失焦 `|| min` 夹回下限）。
- `turnTimeoutMs` 补登记进 `TAB_KEYS.group`：以前改了不出现「未保存」标记，关掉面板就静默丢失。

回归：`test/panel-numeric-input.test.js`（14 条，含「0 不能被当成空」的反向约束）。

### Unreleased · 表情包加固（2026-11-24）

**并发写入**：收表情是并发触发的（一条消息多张、多个群同时来），旧实现在 `await add_custom_face`
期间还拿着旧索引快照，后写覆盖先写 —— 图片文件还在，索引里却没了。现在所有 `load → 改 → save`
走同一把写入锁，网络请求（下载、收藏 QQ、起名）都在锁外。

**容量与来源**：`maxLibrary` 现在对所有入库路径生效。超限先淘汰最少用的「偷来的」；
手动上传、QQ 收藏导入、图包导入的不自动清，库满时明确返回「表情库满了」而不是悄悄超过上限。
QQ 收藏失败会写进条目的 `qqError`，面板显示「QQ 未同步」，不再只写日志。

**匹配与编辑**：`matchSticker` 同分时改为稳定排序（md5 前缀 > 全名 > 标签 > 名字长度 > md5），
不再用 `Math.random()` 打破平局；`qq_edit_sticker` 遇到同名/同标签多张时返回候选列表并要求用
md5 前缀或完整名字重试；改名撞名会拒绝。批量删除支持按 md5。

**安全与兼容**：QQ 收藏导入不再对网关返回的地址开 `allowLocal`（半可信输入不能读本机文件）；
表情候选新增 summary 兜底（只认完整的 `[动画表情] / [表情包] / [贴纸]`，明确 `sub_type=0` 不认）。

**待起名与媒体**：收下后还没起名的条目标为 `pending`，不进自动配图池；面板上传/工具添加也会
自动起名。新增缩略图接口（ffmpeg / 宿主 sharp，失败退回原图），面板默认加载缩略图；
新增 `webpToJpeg` 开关，发送时用 JPEG 副本，原图保留。

**面板与图包**：表情库支持搜索、按来源筛选、排序、全选/批量删除、拖拽上传；新增 ZIP 图包
导入/导出（单张 8 MiB、整包 64 MiB、最多 600 张，拒绝绝对路径和路径穿越），新增按群策略
（开关、偷表情、自动配图概率、冷却、每小时上限）。

**测试**：新增 `test/sticker-hardening.test.js`（并发、容量、确定性匹配、pending、按群策略、
配置归一化、图包往返/坏 CRC、缩略图）；现有表情测试补了 `rename` 异步等待。

### Unreleased · 中断续跑通知被当成她的正文发进群（2026-11-24）

**现象（真机 08:54:56，群聊）**：群里收到的第一条是
`⚠ The stream was interrupted. Please continue the task you were working on.`，
后面才是她真说的话。`deliveries.json` 里那一轮三条，第一条的内容只有这行字。

**根因**：流被掐断后客户端把这句话当成**用户消息**塞回会话（那一轮 `step/start` 之前有一条
`agent/inbox/spliced`，`removedCount: 1`），模型照着念了一遍 → 它进了 assistant 的正文 text 段 →
出站清洗管线里没有这一条，于是按分条规则原样发成第一条气泡。跟 `|||` 那个 bug 无关。

**改法**：`src/chat/reply.js` 新增 `stripInterruptNotice()`，接在 `extractAndStripInnerMonologue`
之后、`stripInternalMemo` 之前 —— **同一行同时**出现「stream … interrupted」和「continue the task」
才整行丢弃，正常聊天里说一句「刚才那条被中断了」不会被误杀；整段只剩这一行时返回空串，
`parseReply` 直接判沉默（这一轮不说话），代码块里的示例继续走 `protectExamples` 豁免。

**顺带收尾（当日验收）**：

- `bubbleLimit` 里那个没人能开的 `respectExplicit` 逃生开关删掉（配置没有、调用方没有、测试没有）。
- 给 `bubbleLimit` 补上纯函数断言：硬顶 / 显式 `/|||` / 软顶三层，以及 NaN、0 这类脏输入。

**测试**：`test/outbound-sanitize.test.js` 新增五条（整行丢弃、整轮只有通知时沉默、夹在正文中间、
代码块豁免、08:54 真机形状）；`test/reply-rules.test.js` 新增一条 `bubbleLimit` 断言。

### Unreleased · `|||` 分条被四态收尾压成一条（2026-11-24）

**现象（真机 08:16 / 08:18 / 08:21，主人私聊）**：她明明用 `|||` 分了三条，
QQ 那边却收到**一条**带换行的长消息：

```
哦哦 反了 抱歉
阴天加毛毛雨加风 那种湿冷确实比数字冷得多
多穿点 别冻着
```

同一段聊天里 08:20、08:21:17、08:28 的分条又都正常，所以现场看起来像「偶尔抽风」，
她自己也这么判断（「那不是记号的问题 是我这边偶尔抽风」）。

**根因**：四态收尾（US-006）把 `PLAN[YIELDING/CLOSED].maxBubbles = 1` 直接写进
`rules.maxBubbles`，再由 `capBubbles` 把多余的文字气泡**用 `
` 拼成一条**。而这个状态
是按对方回话长度推的——「我的意思是很冷」(7 字，比上一轮 11 字短) → 趋势向下 → YIELDING。
于是**越短的回话，越容易把她自己分好的话粘回一坨**，恰好是主人现场遇到的三轮。

**改法**：

- `src/chat/reply.js`：`parseReply` 数出她显式写的 `|||` 条数（`explicitBubbles`），新增
  `bubbleLimit(rules, explicitBubbles)`——面板 `maxBubbles` 仍是硬顶（1~12），
  场景软顶走 `softMaxBubbles`，只压**自动**切出来的气泡；显式边界至少放行她划的那几条。
- `src/chat/reply-delivery.js`：四态收尾不再改写 `rules.maxBubbles`，改写成
  `rules.softMaxBubbles`（取更小值，仍然「只收紧不放宽」）。
- 群聊那条路不变：解析时 `maxBubbles` 仍是无穷大，条数由 `groupLimit`（≤3）统一合并。

**测试**：`test/us006-closure-wiring.test.js` 新增三条——礼让下三条仍是三条（且气泡里没有
换行拼接）、没有 `|||` 时自动切分照旧被压成 1 条、面板硬顶 2 条时 4 条并成 2 条。

**补充（同日第二版，13:07 真机）**：第一版上线后有两个现场问题 ——

1. **默认展开、点了也不折叠**：`.qqhub-inner-body` 自己写了 `display: block`，按特异性盖掉了
   浏览器默认的 `[hidden] { display: none }`，于是 `body.hidden = true` 形同虚设，独白永远摊在正文上。
   现在样式里显式补 `.qqhub-inner-body[hidden], .qqhub-inner-body[data-collapsed="true"] { display: none !important; }`，
   并把开合收敛成一个 `setOpen()`：同时维护 `aria-expanded`、`hidden` 属性和 `data-collapsed`。
2. **两个一模一样的「思考」块**（12:37 真机）：React 重渲染时把同名文本节点的内容写回原样，
   我们在同一个节点上又折了一次，而上一轮插进去的那条没人收。
   现在每次扫描先 `pruneFolds()`：源文本节点已脱离文档的（流式换节点）、以及**同一个源节点**
   被折了不止一条的，只留最新一条。判据用源节点身份而不是文本内容 —— 同一条消息被 DSH
   渲染在「过程组」和「回复行」两处时是两个不同的节点，各折各的，不会被误删。

**测试**：`test/inner-fold.test.js` 从 10 条加到 13 条 —— 新增「默认折叠且能开合」「重复渲染不叠块」
「源节点被换掉后旧折叠行必须清掉」；假 DOM 补上 `removeAttribute/hasAttribute/previousSibling/
nextSibling/remove` 和根内 `querySelectorAll`。全量 `node --test "test/**/*.test.js"`
2524 tests / 2520 pass / 0 fail（4 skipped，均为既有跳过项）。

### Unreleased · 会话里的 `<inner>` 心智独白折成一行「思考」（2026-11-24）

**现象（真机 07:55，主人私聊 session-7234dde0）**：DSH 会话里那一轮的助手消息长这样：

```
<inner>
【意图】早上报天气，顺手带一句今天要下雨
【闭环】
【情感】刚醒，有点蔫
【备忘】
</inner>早 哥|||今天南宁 16 到 20 度 阴天 毛毛雨 出门概率 84%|||记得带伞 明天还要再凉两度
```

QQ 那边三条投递干干净净（`deliveries.json` 里 `dlv-mwtxc1s3-73-ygkyo7`、`dlv-mwtxc3zn-74-noj40l`、
`dlv-mwtxc5dh-75-pj0jqd`，一个标签都没有），所以**没有泄漏**；难看的是主人自己翻会话的时候。

**根因**：`<inner>` 是 v3.4 起写进人设提示词的心智独白契约（`src/persona/personas.js`），
出站由 `extractAndStripInnerMonologue` 100% 剥离。但它确实是模型**正文 text 段**的一部分，
而 DSH 的聊天视图只把 provider 的 `reasoning` 段折成「思考」行，text 段一律原样当正文渲染。
同一会话前几轮之所以看着正常，是模型那几轮走了推理通道（`reasoning+text`），
这一轮澳龙只回了三段 tool-call + 一条 text，reasoning 一条都没有 —— 折叠块没了，独白露在正文里。

DSH 0.2.3 的聊天视图没有「正文渲染」这类插槽（`conversation.chat.node` 的 `assistant-step` 由 ui-chat
自己注册，markdown 是固定的 `MarkdownText`，只有 `reasoning.body` / `markdown.fence` 可挂），
所以只能在网页侧对已经渲染出来的**文本节点**做一次改写。

**改法**（纯显示层，`client/src/core/inner-fold.js` 新增 + `client/src/entry.js` 挂上）：

- 把正文文本节点里成对的 `<inner>…</inner>` 换成一行「思考」，点开才展开独白原文，样式跟 DSH 的
  思考行同一口径（次级文字色、小箭头、左侧竖线，全部用 `--dsw-alias-*` 主题变量，浅色/深色跟随）。
- **能留就留着原文本节点**（React 拿着它的引用）：开头是正文就留开头那段，否则留结尾那段，全是
  独白时才清空它 —— 否则 React 之后的写入会落到脱离文档的孤儿节点上。
- 只折**完整的块**：没闭合的开标签（流式未写完 / 被截断）整段原样保留，宁可多露字也不能藏正文；
  `<inner/>` 空标签当普通文字；`pre`/`code` 里的 `<inner>`、主人自己的消息、上下文/系统行一律不碰。
- 节流 400ms（流式时每个 chunk 都在改 characterData）：回合结束后不再有变动，一次就折好；
  React 重渲染把节点写回来时会自愈重折。单个节点出错只 `console.warn`，绝不影响聊天视图。

**测试**：`test/inner-fold.test.js` 新增十条 —— 独白在开头/中间/多段、没闭合不藏正文、
`<inner/>` 不吞后续正文、大小写与属性写法、`hasInnerBlock`、产物里带没带这层折叠，
以及用极简假 DOM 跑真实 `foldChatInner()` 钉住「原节点保留、其余节点插在它前后」的顺序。
全量 `node --test "test/**/*.test.js"` 2583 tests / 2579 pass / 0 fail（4 skipped，均为既有跳过项）。

### Unreleased · 正文折叠块默认展开、点不动、还会叠成两个（2026-11-24）

**现象（真机 13:07 / 12:37）**：

1. 包装出来的「思考」块**默认就是展开的**，点箭头也不收起来；
2. 同一条回复下面出现**两个一模一样的「思考」块**。

**根因两条**：

1. **样式压过了 hidden 属性**：`.qqhub-inner-body` 自己写了 `display: block`，按 CSS 特异性
   盖掉了浏览器默认的 `[hidden] { display: none }`。于是 `body.hidden = true` 形同虚设，
   独白永远摊在正文上，点箭头也只是改了个 aria-expanded 属性，肉眼没反应。
2. **重折时旧的折叠行没人收**：React 重渲染会把同一个文本节点的内容写回原样（或者是换了个新节点），
   我们下一轮扫描又折了一次；上一轮插进去的 `.qqhub-inner` 是**非受控节点**，React 不认识它，
   也不会删它 → 一叠就是两个。

**改法**（`client/src/core/inner-fold.js`）：

- 样式显式补 `.qqhub-inner-body[hidden], .qqhub-inner-body[data-collapsed="true"] { display: none !important; }`，
  折叠状态由 `hidden` 属性 + `data-collapsed` 双保险表达，不再指望 UA 那条默认规则。
- 开合收敛成一个 `setOpen(next)`：同时维护 `aria-expanded`、`hidden` 属性、`data-collapsed`，
  点一下真能开、再点真能收。
- 新增 `pruneFolds(root)`：每次扫描前先清残留 —— ① 源文本节点已脱离文档的（流式换节点导致的孤儿）；
  ② **同一个源节点**被折了不止一条的，只留最新那条。
  判据用**源节点身份**（折叠行上记 `FOLD_SRC`）而不是文本内容：同一条消息被 DSH 渲染在
  「过程组」和「回复行」两处时是两个不同节点，各折各的，不会被误删。

**测试**：`test/inner-fold.test.js` 从 10 条加到 13 条 —— 新增「默认折叠、点开、再点收回」、
「重复渲染不叠块」、「源节点被换掉后旧折叠行必须清掉」；假 DOM 补齐
`removeAttribute / hasAttribute / previousSibling / nextSibling / remove` 与根内 `querySelectorAll`。
全量 `node --test "test/**/*.test.js"` 2524 tests / 2520 pass / 0 fail（4 skipped，均为既有跳过项）。

### 1.4.9-test.20261123.2（2026-11-23）

测试版：刷抖音实现整包搬进商店模块（`douyin` 2.3.0），插件删除包内 `src/douyin/`，包内只保留配置与面板。

- **refactor 抖音实现随商店模块**：删掉 `src/douyin/{duty,site,browser,media}.js` 与对应单测；模块 2.3.0 自带完整实现，只经 `api.lib` / `api.core` 注入通用能力，只走共享浏览器（`api.browser()`）。
- **升级须知**：先在「扩展 → 市场」把「刷抖音」升到 **2.3.0**，再升级本插件。旧模块壳 + 新插件会找不到实现；新模块 + 旧插件只是不生效。

### Unreleased · 刷抖音实现搬进商店模块，插件删掉 `src/douyin`（2026-11-23）

**这次改的是职责划分**：抖音（`douyin`）早就是商店模块，但实现一直留在包内 `src/douyin/`，
模块只是壳（`api.lib('douyin/duty.js')`）。这和 B 站 1.2.0、小黑盒 1.7.0、内容解析 1.0.2 的
处理不一致：模块自己的刷流节奏、上限、私信回复都得改插件，模块也没法单独测。

- **插件删掉 `src/douyin/`**（duty / site / browser / media 四个文件）与对应单测；包内不再有抖音实现。
- **商店模块 `douyin` 2.3.0 自带完整实现**（`modules/douyin/lib/{duty,site,browser,media}.mjs`），
  只经 `api.lib` / `api.core` 注入通用能力：`core/store`（数据目录，`douyin.json` 位置不变）、
  `chat/reply`（静默）、`chat/access`（权限档）、`chat/identity-guard`（出站身份闸）、
  `api.workspaceDir`（待发视频目录）、`api.browser()`（共享浏览器）。
- **不再自带专用浏览器**：删掉 legacy 起浏览器 + CDP 副本，只走共享浏览器；没开时明确回
  「共享浏览器没开」，不再偷偷起第二个进程。`minPluginVersion` 因此提到 `1.4.7-test.20261121.1`
  （第一个带 `api.browser()` 的版本）。
- **测试跟着实现走**：解析 / 刷一轮 / 点赞评论 / @主人 / 私信 / 分享 / 验证码停手 / 下载清理 / 接线契约
  全部迁到模块的 `*.test.mjs`（假 site、假 store，不连外网）；插件只留 `test/douyin-config.test.js`
  （开关默认关、权限默认仅主人、旧配置迁移、面板保存改不了 secUid）。
- **发布顺序**：模块 2.3.0 已先上架（tag `douyin-v2.3.0`）；本版插件不再带 `src/douyin/`。
  旧模块壳 + 新插件会找不到实现，所以插件发布必须在模块之后；反过来「新模块 + 旧插件」只是不生效。

**验证**：插件 `node --test "test/**/*.test.js"` 2487 pass / 0 fail / 4 skipped（共 2491 条），`npm run lint` 0 error；模块仓库 384 pass / 0 fail / 1 skipped，
`check.mjs`、`quality.mjs` 通过。
### Unreleased · fix 改了人设不生效：按正文指纹重建会话 + 新增「人设生效自检」（2026-11-23）

**现象（真机）**：面板里改了人设卡正文、切了分群人设、也重开过会话，回复还是旧人格。
排查发现三件事叠在一起：

1. 人设只在**建会话那一刻**渲染进系统提示词（`{{qq_hub_persona}}` 是静态前缀，DSH 之后不重算），
   而每轮的守卫只比 `personaId` —— **改正文不改 id，守卫永远等不到重建**。
   实测：162 个 QQ 会话里 49 个群会话仍带着旧版豆包卡的正文。
2. 渲染期反查不到「这个会话属于哪个聊天」时，**静默回落全局卡**，连一行日志都不留。
   分群/群默认人设失效时，用户完全无从察觉。
3. 面板上「分群人设」允许存在**空值行**（添加了但没选卡），实际一直走群默认，
   界面上却和「配好了」长得一样（真机：某个群的人设行是空值，另一个群连行都没有）。

**改法**：

- **正文指纹守卫**（`src/persona/personas.js: personaHash`）：对卡片正文取 sha1 前 12 位（卡片头
  name/tags 不算，改名字不触发重建），按 mtime+size 缓存。会话记录从 `{personaId}` 变成
  `{personaId, personaHash}`，每轮唯一入口 `sessionForChat` 现在比对 **id + 指纹**：
  换卡或改正文都会归档重开（`modular-core.js: personaStale`）。
- **老映射不 churn**：历史映射没有指纹字段时，若记的卡和现在这张一致，就把当前指纹当基线、不重建，
  但打 `personaHashAssumed` 标记 —— 「这版正文到底是不是会话里那版」无法确认，自检里如实标出。
- **回落留痕**（`src/host.js`）：渲染期反查失败 / 选不出卡 / 卡读不到正文，都会 warn 一次
  （每会话一条），文案直接说明「该会话的分群/群默认人设本次不生效」。
- **建会话即登记反查**：`createSession` 成功后立刻写 `activeChatBySessionId`，
  不再等映射落盘，装配期按对卡渲染的概率大幅提高。
- **`/persona/audit` 自检接口**：对每个聊天输出「预期卡（id/名字/指纹）」vs「会话里固化的卡」
  + `stale`（下一条消息会不会重建）+ `source`（专卡 / 群默认 / 全局 / **空值行回落**）。

**测试**：新增 `test/persona-effective-render.test.js`（指纹稳定/改正文变/改头部不变/缺卡不抛、
期望值来源含空值行）；更新 `persona-switch-reset` / `persona-edit-reset` 的源码断言到新口径。
全量 `node --test "test/**/*.test.js"`：**2543 pass / 0 fail**（4 skipped，均为既有跳过项）。

**面板与兜底（同批次一起做完）**：

- **人设页新增「人设生效自检」卡片**：一次列出每个聊天「该用哪张卡 / 会话里实际是哪个版本 /
  会不会重建 / 期望值来自哪一层」，过期会话可一键重建（走 `/persona/rebuild-stale`，
  默认只出清单，真重建要确认；`personaHashAssumed` 的老映射单独列、默认不动）。
- **空值行说出来**：分群/分人设表里「加了行但没选卡」的行，现在显示「没有选卡 → 跟随群默认（现=茶茶）」，
  不再是看空白的猜谜（这就是「配了没用」最常见的一种）。
- **会话轮换默认 300 轮/168h → 60 轮/24h**：轮换是人设唯一「不用主人动手也会换卡」的时机，
  原来的阈值等于关掉了这个兜底。**一次性迁移**：只有原样没动过老默认的配置才替换，
  主人自己调过的值一律不动，迁移后打 `migrated` 标记不再重复处理。

**存量旧卡会话**：查过了 —— 磁盘上 162 个会话里 50 个带旧版豆包卡正文，**全部已在归档列表里**
（`workspace.json` 记 166 个已归档），跑不了回合，不需要再迁移。剩下 6 个未归档的和 registry 里的
两个聊天，用自检卡片点一次即可。

### Unreleased · 同回合两张一样的表情：正文被覆盖 + 工具直发与 `<sticker:>` 重复（2026-11-23）

**现象（真机 15:01，群 900000001）**：她连发两张一模一样的表情，一个字都没有。群友追问
「你为什么发两次」，她只能回「手滑 发完才看见」。台账里两条纯 `image` 记录
（`contentChars: 0`），第二条只有 mention 的空格占位。

**根因有两层**：模型在**同一步**里写了正文、又调了 `qq_send_sticker`（工具立即直发一张表情），
下一步收尾只补 `<sticker:无语>`。

1. **正文被覆盖**：`modular-core` 取回复文本时只保留**最后一条** `assistant/message` 的 text
   （`lastText = t`），上一步写好的「就写点后端 天天看日志」被覆盖；最终 reply 只剩一个控制标记，
   `parseReply` 解出单条 sticker —— 正文整个消失。
2. **两条表情通路互不相识**：工具直发走 `outbound.sendSticker`，正文走 `<sticker:…>` 协议，
   同一张就发了两遍。

**改法**：

- `src/host/modular-core.js`：按 step 累积本回合文本（`stepTexts`，随 `turn` 变化重置）。
  回合结束时，若末步文本用 `parseReply` 解析后**没有人话**（只有 `<sticker:…>` / `<poke>` / 图片），
  就回退到本回合上一条带人话的步，拼成 `正文\n控制标记` 再交给投递层。末步有人话时行为不变，
  中途的过程旁白（「我先翻一下日志」）也不会跟着发出去。
- `src/chat/turn-stickers.js`（新增）：按 chatKey 记「本回合已经真的发出去的表情 md5」
  （只在拿到回执后记）。`outbound` 的 `sendSticker` / `sendMixed` 负责入账，回合开始与投递结束各清一次。
- `src/chat/reply-delivery.js`：投递前把正文里与本回合已直发表情**同 md5** 的条目摘掉；
  摘空了就整轮不投递（`opts.stickersSentThisTurn` 不传时行为完全不变，后台/系统回合不受影响）。

**测试**：`m4-modular-core` 新增四条（末步只剩控制标记时正文回来；末步有人话时不带上一步旁白；
工具直发那张正文不再重复发；下一回合清账后同一张照常能发）、`reply-delivery` 四条、
`turn-stickers` 四条、`outbound-sticker-accounting` 两条。全量 `npm test` 2558 pass / 0 fail / 4 skipped。

### Unreleased · fix 私聊冒出只有六个字的「【内部备忘】」（2026-11-23）

**现象（真机 10:47 与 12:36，主人私聊）**：正文之后紧跟着单独一条消息，内容只有 `【内部备忘】`；
后面还跟一张表情。`deliveries.json` 里两条 `text` 段可确证（`dlv-mwso0q4h-41-zy7ftj`、`dlv-mwsrwoob-46-eqc4q4`），
第二次是目的引擎 12:35 那轮海景房装机。21:14 又来了一次，而且这次模型给小标题加了修饰：
`【内部备忘·非QQ内容】`（`deliveries.json` 21:14:43）——「备忘 紧接 `】`」的写法认不出它，同一条病又发一遍。

**根因**：目的引擎的提示词要求「发完在回合最后另起一段写『内部备忘』」，
模型照做，还把它当成一条独立气泡输出：

```
刚刷到一个 2500 块装黑色海景房的视频，…透气多了。|||【内部备忘】
【目的】分享海景房装机
【需求】分享
【状态】完成
```

`stripInternalMemo` 只认行首的 `【目的】【需求】…` 标签，且要求**命中两个**才截断——
截断点是第一个标签（`【目的】`），于是 `【内部备忘】` 这行小标题留在了正文尾巴上，
按 `|||` 分条后变成一条独立消息发给主人。同一份规则还漏 `备忘`/`意图`/`情感`/`闭环`/`顺承前情`
（心智独白那套标签，模型漏写 `<inner>` 时同样会直接露在正文里），以及 `【备忘】` 的加粗写法。

**改法**（`src/chat/reply.js: stripInternalMemo`）：
- 新增**小标题识别**：`【内部备忘】` / `【备忘】` / `内部备忘：`（允许加粗、缩进）出现在行首或 `|||` 之后，
  就从该处整段切掉——它是备忘块的开头，后面写什么都不是要发的话。
- **小标题允许带修饰**：模型会给这块自己加说明，方括号里放开成「短前缀 + 备忘 + 至多 12 字后缀」
  （`【内部备忘·非QQ内容】`、`【备忘(不发)】`），带冒号的裸写法同理（`内部备忘（不发）：`）。
  `备忘录` 除外——那是正常词，行首写 `【备忘录】` 照样按正文发。
- **标签池补全**：加上 `备忘`/`意图`/`情感`/`闭环`/`顺承前情`，与心智独白契约同口径。
- 两种切点都命中时取**更靠前**的那个：独白漏写小标题、却把 `【意图】…【备忘】…` 一起漏出来时，
  小标题切点比标签切点靠后，只按小标题切会把前半段独白留在正文里。
- 边界同时认 `|||`：模型把备忘当气泡时，标签前面是分隔符而不是换行。
- 保持不变：单个标签仍是正文（「她问：【目的】是什么意思？」不会被误删）；围栏代码/行内代码里的示例
  由 `protectExamples` 保护，不受影响。

**测试**：`test/pure.test.js` 新增七条回归——`|||` 分隔的真机形状、换行分隔、加粗/冒号写法、
带修饰的小标题（21:14 那条）、`【备忘录】` 不当内部块、只写小标题（含「只有小标题没写标签」）、
漏写 `<inner>` 的独白标签。全量 `node --test "test/**/*.test.js"` **0 fail**
（2562 pass / 4 skipped，均为既有跳过项）。

### Unreleased · fix 群回复目标昵称含零宽字符导致引用失效降级（2026-11-23）

**现象（真机 00:13，群 900000003）**：模型写了 `<reply:☆> 复一次就行了 别把我当复活币使`，出站日志报 `引用的「☆」对不上群里的人，按普通消息发`；引用段被剥离，发出去变成无引用的普通消息，导致紧随其后 `@豆包` 的群友误以为是在回自己，吐槽“雷霆大思考了”。

**根因**：群友真实昵称末尾含有不可见字符（如零宽空格 `\u200B`，编码 `['0x2606', '0x200b']`）。提示词上下文与 `refs` 表保留了原始脏字符，模型在视觉上看到并输出纯净的 `<reply:☆>`；出站投递层 `resolveRef` 使用严格字面量比对 `nick === want`，比对落空，触发安全降级抹掉引用按普通消息单发。

**改法**：
- `src/chat/inbound.js`：定义 `INVISIBLE_CHARS_RE` 并导出 `stripInvisible(text)`，清洗零宽空格（`\u200B-\u200D`）、双向文本控制符（`\u200E-\u200F`、`\u202A-\u202E`）和 `\uFEFF`。
- `src/host/modular-core.js`：`safeNick` 增加 `stripInvisible` 与 `trim()`，保证提示词渲染与 `refs` 账本里的昵称视觉干净，避免隐式 token 差异。
- `src/chat/reply-delivery.js`：`resolveRef` 增加 `cleanNick` 容错比对，无论是 `refs` 中含零宽字符还是模型输出含零宽字符，均能精确匹配目标。
- `src/chat/mentions.js`：`memberNames` 登记群成员时同步登记清洗不可见字符后的名字，保证 `@` 与 `<at:>` 也能识别。

**测试**：
- `test/reply-delivery.test.js` 新增回归：群友昵称含零宽空格 `\u200B` 和方向控制符时，视觉文本 `<reply:☆>` 成功命中并附加引用；
- `test/neutralize-inbound-dsl.test.js` 新增 `stripInvisible` 工具函数测试；
- `test/mentions.test.js` 新增群成员带零宽字符时的真 `@` 匹配测试。

### Unreleased · 小黑盒实现搬进商店模块，完成自包含解耦（2026-11-22）

**职责划分对齐 B 站范式**：小黑盒（`heybox`）作为市场模块，此前包内残留了旧版本 `src/heybox/`（api / site / styles），而商店仓早已演进至支持扫码登录、浏览器验证兜底、共享浏览器与长帖分块的现代版本。
这次彻底清理包内残留，实现完全解耦：

- **插件删掉包内 `src/heybox/`**（`api.js`、`site.js`、`styles.js`），宿主仅保留通用基础设施与面板契约守卫。
- **商店模块 `modules/heybox` 1.7.0 自带完整实现**，彻底去除 `globalThis.aurabot` 与 `__lib` 内部私有路径依赖，通过 SDK 干净注入通用能力（`dataDir`、`guardOutbound` 出站身份闸、图片魔数与工作区目录限制 `isImageBuffer` / `imagePathAllowed`、进程级单例防重入 `__qqhubHeyboxDuty`）。
- **测试跟着实现走**：小黑盒发帖与评论出站身份闸、图片魔数与路径安全、模块装配等测试已全部迁入商店模块自己的 `module.test.mjs`。插件侧保留前端面板契约守卫与配置回归。
- **发布顺序**：商店模块 1.7.0 先上架验证，主仓发布瘦身版本。

### Unreleased · B 站实现搬进商店模块，支持「单独选模型」（2026-11-22）

**这次改的是职责划分**：B 站（`bili`）早就是商店模块，但实现一直留在包内 `src/bili/`，模块只是壳。
这导致「给 B 站单独选个模型」这种模块自己的事得改插件，模块也没法自己测。现在：

- **插件删掉 `src/bili/`**（api / duty / vision / shots 四个文件，含对应单测），只保留通用能力。
- **商店模块 `modules/bili` 1.2.0 自带完整实现**，经 `api.lib` 取 `core/store`（数据目录，`bili.json` 位置不变）、
  `core/llm`（模型调用 / 看图判定）、`core/img`（ffmpeg）、`core/net`（SSRF 校验）、`chat/reply`（静默）、
  `chat/identity-guard`（出站身份闸）。缺 `img`/`net` 时看画面自动跳过，不影响文字流程。
- **新增 `bili.model`**（`{ provider, model, reasoningEffort }`，默认空 = 跟随全局）：模块注册 `api.on('model')`，
  只改 `system:bili*` 这几个后台回合；抽帧看画面也用它（先问模型能不能看图，不能就跳过）。B 站页新增
  「B 站用的模型」下拉，复用 `/models` 列表。
- **测试跟着实现走**：WBI 签名 / playurl / Cookie 解析 / 刷一轮 / 回评论 / 出站闸拦截不计数 / 截图库 /
  抽帧降级 / 单独选模型，全部迁到模块的 `*.test.mjs`（假实现，不连外网）；插件这边只留宿主配置回归
  `test/bili-config.test.js`（Cookie 拆分、面板合并、`bili.model` 归一化、改资料默认仅主人）。
  出站闸 / 记忆出处 / 不记浏览流水 / 截图库等结构锁改成模块里的**行为级**用例。

**发布顺序**：先把「B站」模块 1.2.0 发到市场，再发这个版本的插件。新插件不再带 `src/bili`，市场里的旧壳（1.1.x）
找不到实现会加载失败；反过来「新模块 + 旧插件」是安全的——实现走模块，只是少一个 `bili.model` 下拉。

**验证**：插件 `node --test "test/**/*.test.js"` 2527 pass / 0 fail；模块仓库 `scripts/test.mjs` 328 pass / 0 fail，
`quality.mjs`、`check.mjs` 通过。

### Unreleased · fix 思考内容泄进群：`[Previous reasoning]` 块被原样发出（2026-11-22）

**现象（真机 20:38，群聊）**：两条纯推理气泡发进群——

```
[Previous reasoning]
对方先试探我是不是机器人，按规矩不自证不辩解，随手打发。…
回两条极短的：
对甲：你猜
对乙：炸吧 归你
[/Previous reasoning]
```

群友当场 @ 她「怎么把思考泄露出来了」；同一轮的下一条 `text` 块还把 `[/Previous reasoning]` 和正文 `<reply:…>` 拼在了同一段里，被当成一条气泡发出去。`deliveries.json` 里两条 `text` 段可确证。

**根因**：反代（`openai-completions` 协议，`reasoning_content` 回灌）把**上一轮**推理写进了这一轮的正文 `text` 块，标记是 `[Previous reasoning]`。出站清洗只认紧邻关键词的 `[reasoning]`／`【思考】`，`Previous` 这个前缀让开关闭两条规则都匹配不上；`stripToolOutput` 又不处理方括号，于是 `sanitizeOutbound` 原样放行，`parseReply` 按句末标点把推理切成两条气泡。

**改法**（`src/chat/reply.js`）：显式推理块的正则抽成 `REASON_OPEN` / `REASON_OPEN_STRICT` / `REASON_CLOSE`，前缀（`previous` / `prior` / `last` / `earlier` / `above` / `上一轮` / `此前` / `前面`）可选，中英关键词 + 全角半角括号都认。规则放在 `stripUnmarkedThinking`（`protectExamples` 保护区之内），围栏代码/行内代码里的示例天然豁免。

误伤边界刻意收紧两处：
- 未闭合只在**整段开头**命中「明确的推理标记」时删到结尾，否则正文里正常出现的「[分析]这个方案可行」会被整段吞掉；
- 落单标记只删「带前缀的开标记」和「闭合标记」，裸 `[分析]` / `[思考]`（如「看看[分析]这段」）原样保留。

**测试**：`test/reply-strip-unmarked-thinking.test.js` 新增五条回归——泄露形状（断言两条气泡且推理指纹零残留）、五种标记写法（大小写/全角/中英前缀）、整轮只有推理时沉默、未闭合删到结尾、裸方括号误伤边界。全量 `npm test` 2463 pass / 0 fail。

**未覆盖**：这是出站兜底，不修反代回灌本身。同类文本换成无任何括号的段落式推理仍会漏出；根治要在入站侧只取 `content`、忽略 `reasoning_content` 的回填。

### Unreleased · fix 空间日记按会话授权素材、默认仅自己可见（审计 S07）

**现象**：日记素材过去取「当天所有非 system 会话」的流水混成一份摘要交给模型，
再以第一人称写到 QQ 空间；`visibility` 默认 `all`（所有好友可见）。也就是说
**私聊内容会被改写成说说公开发布**。配图同样只按日期挑，不看来源——表情库里
197/230 条是从别人群里收集的，会被配到公开发布的说说上。

**改法（行为变更，请核对）**：
- 新增 `diary.includeChats`：**哪些会话的聊天内容可以进日记素材**，默认空数组 =
  不引用任何聊天，日记只写她自己的事（今天画了什么、在想什么）。
- `diary.visibility` 默认由 `all` 改为 `self`（仅自己可见）。
- 配图：她自己画的图永远可用；从别人会话收的表情，只有该会话在 `includeChats`
  里时才会被选中。
- 面板「日记」页新增「素材来源」多选，并提示当前是否引用聊天。

**⚠️ 存量用户注意**：升级后日记默认**不再引用任何聊天**，也不再默认公开。
想让日记继续写群里/私聊里的事，请到「日记」页的「素材来源」逐个勾选会话；
想让说说继续对好友可见，请在「谁能看」里改回「所有人可见」。

### Unreleased · fix 记忆提炼提示词加固：显式禁用助手续写与开场白，严格约束闭合 JSON（2026-11-21）

**现象（真机）**：记忆提炼任务偶发失败，日志显示 `模型未返回有效的记忆 JSON 数组`，模型将历史聊天记录当成了对话上下文，直接输出了带有分析或问候的助手回复。

**改法**：
- `memory-extractor.js` / `memory-learning.js` / `memory-reflection.js` / `memory-style.js` 的输入文本区添加明确的任务核心指令区段：明确待处理文本仅为流水原料，严禁以助手身份回复/续写，且强约束只输出合法闭合的 JSON 结构，无新事实直接输出 `[]`。

### 1.4.7-test.20261121.1（2026-11-21）

测试版，收拢 1.4.6 之后主干两个真机修复：

- **fix 断线补收整批被拒**（#197）：`get_group_msg_history` 返回的消息对象缺 `post_type`/`self_id`，补收整批被入站适配层拒收——断线期间错过的消息一条也进不来。网关层出站前补齐事件信封。
- **fix Token 配额跨日永久熔断**（#198）：账本日期冻结在额度烧完那天，主动搭话从 11-14 起每天 00:00 起永久熔断，只有手动重置才恢复。账本与巡检改以真实时钟翻页。

### Unreleased · fix 群聊接话回错人（第二版）：转述另起一行，引用可直接点名（2026-11-20）

**现象（真机）**：群里她已经能看见前情引用，但引用挂到了错的人身上。两个典型：

```
[20] o(900000007)：5.3flash不好用
   → 她 <reply:20>「0.8t/s 这速度豆腐都磨馊了」
      0.8t/s 是别处的话，答的是别人，引用却挂在 o 头上
[9] Струны(900000008)：绝对是降智了啊 ↳ 彼岸花「现在感觉还行，120token/s」
   → 她 <reply:9>「同一池子有人120有人0.8…」
      这句是说给彼岸花的，编号却落在转述人 Струны 头上
```

**根因**：11-16 把引用说明内联进发言人那一行（为了修「脱节段落」），副作用是把「本条发言人在说」和「他在转述谁的话」压成了同一行。模型读到内容、按行首取编号，于是把对 A 的回应挂到 B 头上。全量回放 142 次 `<reply:N>` 投递，编号→人 本身零错误；出错只发生在**这一行带前情引用**时。

**改法**

- **转述另起一行**：前情引用不再挤在发言行里，改挂在发言人这一块的下方并加 `↳ 转述` 前缀：
  ```
  [9] Струны(900000008)：绝对是降智了啊
      ↳ 转述 彼岸花(900000009) 的话：「现在感觉还行，120token/s」
  ```
  仍然不脱出成提示词末尾的孤立段落（那会重演 11-16 的编号错位），只是在块内分层。
- **提示词写死归属**：`↳ 转述` 后面那个名字才是那句话的主人，不是写这条消息的人；拿不准就不引用、在正文里点名。
- **`<reply:…>` 三种写法都收**：编号 `<reply:1>`、昵称 `<reply:初恋>`、QQ 号 `<reply:900000014>`。同名多条取他最近一条。模型不必再数编号，这是叠加的保险。
- **写错不挂错人**：解析不出来（不存在的昵称/号码、坏标签）就当没写引用、按普通消息发出，并且**不会退回 autoReply** 转嫁给「本轮唯一 @ 她的人」——那是另一种挂错人。

**改动的文件**：`src/chat/reply.js`（标签正则放宽）、`src/chat/reply-delivery.js`（`resolveRef` 查表）、`src/chat/group-state.js`（引用表带 `nick`）、`src/host/modular-core.js`（`quoteNote` 前缀 + `block()` 分层 + 提示词）。回归：`test/group-quote-inline.test.js`、`test/reply-delivery.test.js`、`test/pure.test.js`、`test/e2e.test.js`。

**兼容**：只改了群聊提示词的排版与引用解析，投递顺序、分条合并、@ 逻辑不变；私聊路径未触碰。纯数字编号行为与旧版完全一致。

### Unreleased · fix Token 配额跨日永久熔断：账本日期冻结在烧完那天（2026-11-21）

**现象（真机）**：日志从每天 00:00:xx 起整日刷 `Token 配额已用完 → 主动搭话熔断（剩余 0）`，而账本快照里当天额度明明没动过。11-14 起天天如此，主动搭话事实上永久失效，只有手动点「重置」才恢复到当天深夜。

**根因**：账本的 `dateKey` 只有 `allocate` / `record` / `resetDaily` 显式收到「新日期」才会前进，而生产三个入口（启动分配、session/usage 记账、每分钟巡检）**全都不带日期**、`ensureAllocated` 又拿 `snapshot().dateKey` 当「今天」跟自己的分配记录比对——两个陈旧值永远相等，于是：
① `record()` 里 `currentDate() === dateKey` → `rollTo` 直接 return，跨日不清用量；
② 巡检看到「日期没变」→ 永不重新分配；
③ 旧日的上限 + 旧日的用量被沿用 → 某天烧完，之后每天 `remaining` 恒 0、`isExhausted` 恒 true。

**改法**：两处都以**真实时钟**为「今天」——
- `token-ledger.js`：`currentDate()` 在未显式传日期且未钉住（构造没传 `today`）时返回 `todayKey()`，`record` / `isExhausted` / `remaining` 自动跨日翻页；`today` 显式传入仍保持「钉住」语义（测试/运维用）。
- `token-billing/index.js`：巡检改用 `todayKey()` 为基准，发现账本日期漂移（跨日/恢复残留）即强制重分配，`allocate` 显式带当天 `dateKey`。

**测试**：`token-ledger-startup.test.js` 的「缺陷 C」用例改按新机制钉回归（账本被人为钉回旧日 → 巡检拉回真实今天并完成分配）；五个 token 套件 45/45 全绿，全量 `npm test` 2427 pass / 0 fail。

### Unreleased · fix 断线补收整批被拒：历史消息缺 `post_type`/`self_id`（2026-11-21）

**现象（真机 01:34）**：日志每收到一个数据包就刷一行

```
事件无法成键/不支持：legacy 适配器只处理 message/message_sent/poke，收到 (无 post_type)
```

**根因**：`get_group_msg_history` / `get_friend_msg_history` 返回的是**消息对象**，不是 OneBot 事件——没有 `post_type`，也没有 `self_id`（拿网关实测确认）。`triggerBackfill` 把 `it.event` 原样丢给 `dispatchBackfill` → `safeAdapt` → 适配层按事件形状严格校验（fail-closed，不猜），于是**整批补收全部被拒**，断线期间错过的消息一条也进不来。

**改法**：网关层出站前补形状——`asInboundEvent()` 只补 `post_type='message'`、`self_id=botQQ`、缺省 `message_type`（按有无 `group_id` 推），语义字段一律不动；实时链与 legacy hub 分支共用同一个函数。

**测试**：`test/modular-backfill-legacy.test.js` 新增两条回归（私聊 + 群聊），断言补收事件带 `post_type`/`self_id` 且能被真实适配器成键（`private:100` / `group:900`），而不是被拒收。

### Unreleased · fix 系统 → 扩展页手机端横向溢出：单列网格轨道改成可收缩（2026-11-21）

**现象（真机）**：手机上打开「系统 → 扩展」，整页能左右拖动，卡片比屏幕宽出好几倍（393px 视口下卡片实际宽 1344px，多出来的两屏全是空白），要横向拖着才能看到右侧的开关。

**根因**：不是某张卡片写死了宽度，而是 `.ab-grid` 的单列轨道用了裸 `1fr`。`1fr` 的最小值是 min-content，而扩展页「内置模块」分组用的是紧凑行——描述为了只露一行，写的是 `white-space: nowrap` + 省略号，那串 nowrap 文本的最小内容宽约 1264px；于是整条轨道被顶到 1344px，网格里所有卡片跟着变宽。同一个坑 11-15 在 `.ab-g2` 上踩过一次（裸 `Npx` 轨道），当时只改了带 `ab-g2/ab-g4` 修饰的那些页，没管默认的单列 `.ab-grid`。

**改法**：`.ab-grid` 默认轨道写死 `minmax(0, 1fr)`（网格的最小值可以被压到 0，nowrap 内容就地溢出并在卡片内被裁掉，不再撑宽布局）；窄屏媒体查询里 `.ab-g2 { grid-template-columns: 1fr }` 同样改成 `minmax(0, 1fr)`，避免小屏退回同一个坑。

**改动文件**：`client/src/styles/theme.css`、重建的 `client/client.js`。

**回归**：新增 `test/client-layout-css.test.js`，钉住「默认单列轨道必须 `minmax(0, 1fr)`」「窄屏段不能出现裸 `1fr`」「产物与源码同步」。真机等价验证：用 Chromium 在 320/360/393/414 四个宽度下逐页扫 20 个内置标签页 + 8 个模块自有页面，标签栏之外零溢出（修前扩展页 `documentElement.scrollWidth` 1358、`.ab-root.scrollWidth` 1358，修后等于视口宽）；卡片内部仅有 16 处 nowrap 文本按设计省略号截断。

### Unreleased · chore(build): 面板产物同源检查挪到本地 —— `check:client` + pre-push 钩子（2026-11-20）

**现象**：`f1e6100`（#186，只改了 `scripts/build-client.mjs` 的 `postProcess`）与 `bd7f993`（#183）连红两道 Verify，报的都是「`client/client.js` 与 `client/src` 不同步：1 insertion / 2 deletions」。门禁本身没错——错在**只有 push 之后才看得见**：`npm test` 会先现场构建产物，本地全绿，CI 才红，白等一轮。

**改法**（三处，逻辑只有一份）：

1. `scripts/build-client.mjs` 新增 `--check`：构建到内存后与磁盘产物逐字节比对，一致打印大小、不一致打印**第一处差异行**（磁盘值 / 构建值）并 exit 1，**不落盘**（改前那次门禁会顺手把产物写脏）。
2. `npm run check:client` 就是 `--check`；`.githooks/pre-push` 调它，push 前拦下；`npm ci` 经 `prepare` → `npm run setup:hooks` 自动把 `core.hooksPath` 指向 `.githooks`（不在 git 检出里则静默跳过）。
3. `verify` 工作流那道门禁改用同一份 `npm run check:client`，并从测试之后**前移到测试之前** fail fast。

**合并 main 后补的一处修复**：`scripts/setup-hooks.mjs` 原来把状态提示打到 **stdout**，而它由 `prepare` 调用——CI 的 npm 10（node 22.13.0）会把 prepare 的 stdout 混进 `npm pack --json`，`scripts/smoke-pack.mjs` 的 `JSON.parse` 当场崩（`SyntaxError: Unexpected token 'g', "git hooks "... is not valid JSON`）。分支单独的 Verify 没有 `smoke:pack` 步骤所以一直没暴露，main 加上这一步之后才撞出来。现全部提示改走 stderr，并加 `test/setup-hooks-silent-stdout.test.js` 钉住「stdout 必须为空」。

**验证**：

- 当前树：`✅ client/client.js 与构建结果一致（293.2 KB）`，exit 0；
- 在 `bd7f993` 上跑 `--check`：exit 1，报 `最先在第 401 行不同`，`- token: "…完整性",` / `+ token: "…完整性", /* pii-scan:ignore */`，且 `git status` 里 `client/client.js` 保持未改；
- 拿 `bd7f993` 往临时裸库真推一次：被 `pre-push` 拦下，远端一个 ref 都没收到；干净树上同一钩子 exit 0。

### Unreleased · fix 413 自愈被上游误判绕过：pi-ai 路由下连挂 6 轮仍不换会话（2026-11-20）

**现象（真机）**：某个群从 12:45 到 13:01 连续 6 轮「本轮运行失败 413 …请求约 5.x MiB，插件内存上限 64 MiB」，**修复过 413 自愈却没生效**，会话一直卡在同一个超限历史里。

**根因（三层，逐层都有日志实证）**：

1. 该聊天走的不是 DeepSeek 官方适配器，而是 **pi-ai 适配器**（第三方 OpenAI 兼容路由）；
2. `dsh-llm-pi-ai` 的 `isContextOverflow()` 里有一条给 Anthropic 用的 `/request_too_large/i`，而服务端返回的 code 是 **`plugin_request_too_large`** —— **正好含这个子串**，于是被判成「上下文窗口超限」，`turn/end` 的 `reason.error.code` 变成 `CONTEXT_WINDOW_EXCEEDED`，且 pi-ai 路径**不填 `status`**；
3. 我们的自愈判定旧口径要求 `status === 413` 或 `code === 'INVALID_REQUEST'`，两个都不满足 → 一次都没触发。

顺带被这个误判坑到的还有 `dsh-compaction-basic`：它见 `CONTEXT_WINDOW_EXCEEDED` 就压缩重试——**但压缩请求本身也要把同一份超大历史发给模型算摘要，所以它同样 413**。真机日志里 `compaction/end` 的 `error` 字段就是同一条 413 原文；每次压缩 0.4~1.6 秒，主请求 + 压缩两趟，每轮失败耗时 0.9~3.0 秒。

净效果是**空转**：一次注定失败的额外模型调用，摘要算不出来、历史字节一个没少，还把「其实该换会话」这件事拖到下一条消息。

**改法**（`src/host/modular-core.js` 的 `turnFailureLooksOversized`）：改成**文案优先**——只要 message 出现请求体过大的强特征词（`plugin_request_too_large` / `request_too_large` / `context_too_large` / `请求体过大` / `上下文或图片过大` / `插件内存上限` / `request body too large` / `payload too large`），就认定是字节超限，**不看 code、不看 status**。这些词只可能来自「发出去的东西太大」，不会出现在真·token 超限的文案里，所以不误伤。

**验证**：新增 2 例（`test/modular-oversize-auto-reset.test.js`，共 7 例）：

1. `code: CONTEXT_WINDOW_EXCEEDED` + `plugin_request_too_large` 文案 + 无 status → 命中，下一条消息换新会话、旧会话进归档；
2. 真·token 超限（`prompt is too long: 213462 tokens > 200000 maximum`）→ **不**换会话、**不**归档（该走压缩重试）。

全量 `2407` 项测试通过（`2403` 过 / `4` 跳过）。

### Unreleased · fix 服务端 413「上下文或图片过大」把会话永久卡死：识别到就自动换新会话（2026-11-19）

**现象（真机）**：某个 QQ 聊天里每一轮都失败，面板显示「本轮运行失败」，服务端原文是

```
413 {"code":"plugin_request_too_large","message":"本次对话上下文或图片过大：请求约 5.8 MiB，插件内存上限 64 MiB；请新建会话或减少图片后重试","type":"invalid_request_error"}
```

而且是**之后每一轮都失败**——重启插件、等一会儿都不管用，只有手动 `/reset` 能解。

**根因**：这个 64 MiB 是 DeepSeek 服务端按**会话累计**的额度（历史上下文 + 图片字节都在里面），不是单次请求的独立额度。DSH 把 413 归类为 `INVALID_REQUEST`（明确不重试），agent-loop 以 `turn/end reason.kind === 'error'` 结束本轮，插件侧旧实现只是「如实失败、不发回复」，于是：

- 旧会话一个字都没少，下一条消息照样重放同一份超限历史；
- 又一次 413，又「如实失败」……形成一个用户完全无法自愈的死循环。

**改法**（`src/host/modular-core.js`）：

- 新增 `turnFailureLooksOversized(failure)` 判定，认三种口径：结构化 `status === 413`；`INVALID_REQUEST` + 服务端特征文案（`plugin_request_too_large` / 「上下文或图片过大」/「插件内存上限」）；无 code 但 message 里同时出现 413 与过大特征（兜底旧宿主只透传 message）。
- 新增 `handleOversizedTurn()`：记 `oversizedChats` 标记 + 给聊天发一句人话提示（说明为什么这轮没回、下一条会重新开始、旧对话仍可找回）。
- 接在**三个**失败落点上：主链 `turn/end` 的 `finishReply()` 非 completed 分支、`followup` 先于 `turn/end` 拒绝的分支（此处才有 `LlmError.failure` 的 status）、主动回合 `runPromptTurn` 的 `turn/end`（`notify: false`，后台任务不往聊天里灌提示）。
- 真正的归档重建放在**下一条消息进入 `execute` / `runPromptTurn` 时**（与既有超时自愈 `timedOutChats` 同款时序）：不在回合失败路径里立刻归档，避免和事件监听收尾抢时序、也避免把用户正在面板里翻看的会话当场抽走。

**为什么不顺手把图片删光就完事**：那是 `IMAGE_OFFLOAD_REQUIRED` 的路子（DSH 自己在请求超预算时抛、由 `@deepseek-ai/dsh-compaction-image-offload` 永久降级旧图后重试）。服务端这个 413 发生在**它自己算完账之后**，插件拿不到「删哪几张就够」的数量，且此刻请求已经发出去了；换会话是唯一确定能恢复的动作。

**验证**：新增 `test/modular-oversize-auto-reset.test.js`（5 例，全部走真实入口 `dispatchLegacyEvent` / `runPromptTurn`）：

1. `INVALID_REQUEST` + `status: 413` → 本轮不发回复、发提示、**下一条消息**换新会话且旧会话进归档；
2. 只有服务端中文文案、没有结构化字段 → 同样命中（防宿主只透传 message）；
3. 普通错误（`RATE_LIMIT` 429）→ **不**换会话、**不**发提示（不误伤正常失败重试路径）；
4. 纯文本 `HTTP 413 … 上下文或图片过大`（无 code）→ 兜底命中；
5. 主动回合路径同样自愈，且不往聊天里发提示。

### Unreleased · feat 会话轮换：一个聊天用太久/聊太多轮就自动归档重开（2026-11-19）

**背景**：服务端对「会话累计上下文」有硬上限（真机 413 `plugin_request_too_large`：请求约 5.8 MiB、插件内存上限 64 MiB）。DSH 的上下文压缩管的是 **token 窗口**，管不到服务端这种按**会话**计的字节额度；而插件此前只在「换人设 / 换权限档位」时才换会话，一个聊天可以无限长——于是「隔几天再说一句」也会因为历史一直攒着而撞上限。

**改法**（`src/core/config.js` + `src/host/modular-core.js`）：

- 新增配置 `sessionRotation: { enabled: true, maxTurns: 300, maxAgeHours: 168 }`：
  - `maxTurns`：这个会话跑够多少回合就换（默认 300 轮，日常打字大概够用好几周）；
  - `maxAgeHours`：从建会话算起超过多少小时就换（默认 168 = 7 天）；
  - 任一条件到了就换，填 `0` 表示该项不参与判定；`enabled: false` 整个关掉。
  - `normalize` 带上下界（回合数 0~100000、年龄 0~8760 小时，允许小数便于排障）。
- 判定落在 `sessionForChat()`：它是**每一轮的唯一入口**（`execute` 与 `runPromptTurn` 都过这里），放在别处会漏掉主动回合/后台任务。
- 轮换走既有的 `resetChat()`：旧会话归档（DSH 侧栏还能找回）、映射立刻失效、下一条消息自动开新会话；人设、权限档位、图片额度一并跟着重置。
- 顺序放在人设判定之后：人设不对本来就该换，不必再谈退休。
- 对用户是**静默**的（不往 QQ 发提示）——和现在「换人设会悄悄换会话」同一套行为；日志里有 `会话轮换：<chat> 的会话 <id> 已用 N 轮（上限 M），归档重开` 一行可查。

**验证**：新增 `test/modular-session-rotation.test.js`（5 例，走真实入口 `dispatchLegacyEvent` / `runPromptTurn`）：

1. 回合数：`maxTurns=2` 时前 2 轮同一会话，第 3 轮换到新会话且旧会话进归档；
2. 年龄：`maxAgeHours` 设到极小 → 下一轮因超龄换新会话（证明「聊得少但放太久」也会换）；
3. `enabled=false`：连跑 3 轮始终同一会话、零归档（面板能退）；
4. 主动回合（`runPromptTurn`）走同一处判定（否则后台任务会把老会话一直用下去）；
5. 配置默认值与上下界（负值夹到 0 = 该条件不启用）。

另为保持 `test/persona-switch-reset.test.js` 的语义断言（它锁「人设不一致就 resetChat」这一形状），`sessionForChat` 里的人设分支改回 `if (persona.personaId === currentPersona(chatKey)) { …; return }` + 末尾 `resetChat(chatKey)`——行为等价，只是把轮换判定放进「人设正确」那一支里。

### Unreleased · feat 图片进历史的预算：按会话累计，超出的新图不再进上下文（2026-11-19）

**背景**：服务端对「会话累计上下文 + 图片字节」有硬上限（同一天的真机 413 `plugin_request_too_large`：请求约 5.8 MiB、插件内存上限 64 MiB）。图片块和文字不一样：**一旦进了历史，之后每一轮都会重新发一遍**，于是聊得越久、图越多，请求只涨不跌，最后撞上限。DSH 自己的 `dsh-compaction-image-offload` 只在「单次请求超过适配器预算」时才动手（默认 128 MiB / 量化 64 MiB），比服务端这个额度大得多，赶不上。

**改法**：

- 新增配置 `imageBudget: { enabled: true, maxImages: 24, maxMiB: 12 }`（`src/core/config.js`，`normalize` 里带上下界：张数 0~200、字节 0~128 MiB）。
- `src/host/modular-core.js` 的 `admitContent` 前面加一层 `trimToImageBudget()`：按**会话**累计已用张数与字节，额度不够的图片块直接不进内容，改留一句占位文字「这一轮有 N 张图没带进上下文：本会话的图片额度用完了……想让她看新图，可以让她重开一个会话」——宁可让她知道「这几张图不在手上」，也不让她对着空气编。
- 额度按 `sessionId` 记，`cleanupSession()`（换会话/重置都会走）里归零：**重开就能重新看图**，否则「重开」这个逃生口也堵死了。
- 字节估算：`data`（已取字节）与 `base64://` 内联按 base64 长度换算；`http(s)` 地址此刻还没下载，按 400 KB 估。所以字节额度是**近似**的，张数额度才是准的。
- 已知边界（诚实写进来）：计数在内存里，插件热重载/重启后从 0 重算（历史里那些图说不清大小）。所以它是「延缓增长」，兜底仍然是 413 自愈换会话（另一条 PR）。

**验证**：新增 `test/modular-image-budget.test.js`（5 例，走真实入口 `dispatchLegacyEvent`，图片用 `base64://` 内联所以能脱网跑）：

1. 张数额度：`maxImages=2` 时一轮 3 张图只进去 2 张，且补了占位文字；
2. 跨轮累计：第一轮用掉 2 张后，第二轮再发 1 张 **不进**上下文（证明额度不是每轮重置）；
3. `enabled=false`：回到旧行为，一轮 3 张全进；
4. 换会话（`resetChat`）后额度归零，新会话又能看图；
5. 字节额度：1.5 MB 单图超过 1 MiB 额度 → 不进上下文。

另按新形状更新了两条**结构断言**（`test/hub-image-helper.test.js`、`test/inbound-vision-architecture.test.js`）：它们原本锁「核心用一行箭头函数把内容交给共享视觉服务」，现在锁「核心仍只有一处调用 `inboundVision.admit`、并且两条路都带 `sessionId`」——语义没变，只是中间多了一层预算闸。

全量 `2376` 项测试通过（`2372` 过 / `4` 跳过）。

### Unreleased · fix/feat 预算守门员：审核拦截自愈 + 修复无会话暴涨 + 现代可视化 UI 面板（2026-11-17）

- **内容审核自愈全面覆盖**：此前 `isModerationBlock` 正则漏掉了最通用的 `content_filter`、`撤回了已发送的内容` 等厂商拦截特征，导致群聊流水一旦触发审核直接判为常规错误并陷入无限死循环报错。现全面收敛特征，并在被拒时自动缩减流水重试自愈；
- **修复无活跃会话导致的「140万字符暴涨死循环」**：此前若 Bot 在群内尚未建立活跃 DSH 会话，`resetChat` 返回 false 会被误判为「归档失败（`no-reset`）」，不仅丢弃生成的摘要，还导致字符计数从不被重置清空（累积至上百万）。现确认无活跃会话时直接判定就绪并正常完成摘要落盘与计数重置；
- **流水预算优化**：默认流水收集预算由 12000 字合理降为 8000 字，大幅缩短长文本推理耗时，杜绝 150 秒超时和 502 错误；
- **全新现代管理面板 (`panel.js`)**：
  - 顶部增加监控会话数、超限预警数、已压缩总次数等健康度概览；
  - 聊天卡片化展示：自动解析真实群名称与会话身份，彩色进度条直观展示用量百分比；
  - 结构化摘要查看抽屉：支持一键就地展开查看当前生效的五类结构化摘要（话题、背景、进展、未完待办、约定）及完整人话段落；
  - 友好报错诊断与自愈操作：审核拦截时提示保护倒计时，并提供【重置用量】按钮一键解套暴涨的异常计数。

### Unreleased · fix 群聊发言额度：maxPerHour 改名副其实的「说话总条数」，令牌桶按小时均摊（2026-11-17）

**问题一：名义上限被放大 4 倍。** `maxPerHour` 以前只统计 `interjectTimes`（插话次数），而每次插话成功还会白送 `engagedMaxReplies` 条「连聊」额度、连聊又**不吃任何上限也不计数**。所以真实上限是 `maxPerHour × (1 + engagedMaxReplies)`。实测（24 小时、每小时三段爆发、40% 命中兴趣词）：

| 配置 | 24h 总量 | 平均 |
|---|---|---|
| `maxPerHour: 6`、`engagedMaxReplies: 3` | 540 条 | **22.5 条/小时** |
| 名义上限 6/小时应该是 | 144 条 | 6 条/小时 |

而 `engagedMaxReplies` 根本没在面板上 —— 主人把「每小时最多插话」设成 6，看到每小时 22 条，几乎无法自查。

**问题二：额度是先到先得的。** 同一小时的三段爆发（0–8 分、20–28 分、40–48 分）里，她前 20 分钟说了 64% 的量，**第三段爆发一句都说不了** —— 额度早在 28 分钟就用光了。

**问题三（顺带修）：`engagedMaxReplies: 0` 关不掉。** `Number(x) || 默认值` 把 0 兜回 3，而同文件里 `burstMax` 用的是 `??`（0 有效）。同一份代码两种「0」语义。

**改法：**

- **`maxPerHour` 改成令牌桶速率**，插话和连聊吃**同一份**预算（连聊不再白送）。语义：允许最多 `⌈maxPerHour/3⌉` 条连发（接住「一阵猛聊」），之后按 `maxPerHour` 的速率回补一条。纯函数 `replyBudget()` 从「她最近说话的时刻」反推，**不新增持久化状态**（重启/重放一致）。
- **一次性迁移**：老配置的 `maxPerHour` 按 `(1 + engagedMaxReplies)` 折算一次并写 `group.budgetVersion`，升级后观感不变；新安装默认 20。
- **`engagedMaxReplies` / `engagedMaxMs` 现在能真的设成 0**（关掉连聊通道），并且做了归一化与上下界。
- **面板**暴露连聊预算（两个新旋钮），`maxPerHour` 的文案从「每小时最多插话」改成「每小时最多说」（range 放宽到 120）。

改后同一份模拟：每小时稳定 16~18 条（不再 22.5），前 20 分钟占比 **64% → 25%**，第三段爆发 **0 → 6 条**。

> 破坏性提醒：`maxPerHour` 的口径变了。手动调过这个值的配置文件会被折算一次（例如 6 → 24）；如果你本来就想让它少说话，升级后去面板把它调小 —— 现在这个数字是名副其实的「每小时说话总条数」。

### Unreleased · feat 记忆压缩：摘要改成五类结构化，并直读挂起线索与真实群名片（2026-11-17）

- **问题**：压缩摘要以前是一段纯文本流水账。最容易丢的恰好是**「还没了结的事」**和**「说好的约定」**——它们会被「他们聊了些什么」盖过去，而这两类恰恰是下一轮开场最该接的。另外群聊里所有人一律标成「对方」，八个人糊成一个，下一轮就把 A 的经历安到 B 头上（issue #2366 同源问题）。
- **改法**（对照 MaiBot 的 `context_compaction` 复盘）：模型按 `topics / background / progress / pending / agreements` 五类返回，**代码再渲染回一段连贯口语**注入上下文——给模型槽位（丢不掉），给她人话（不破坏拟人感）。`background` 要求区分事实/转述/猜测/玩笑，`progress` 要求「答应或批准不算做完」，`pending` 要求写明归属。
- **挂起线索直读**：压缩时把 `thread-ledger` 里仍挂着的线索（说要洗澡、答应了什么、问了没答）直接塞进 prompt 让它并入 `pending`，而不是指望模型从流水账里自己重新发现。为此给模块开放了 `api.core.threads` 的**只读**视图（`list` / `stats`），写入仍走核心接线。
- **说话人带名片**：压缩原文里她自己叫「你」，其他人用真实群名片；名片里的换行/冒号先中和，不会把「名字：正文」的行结构弄垮。只有 QQ 号没名片时仍退回「对方」。
- **fail-soft**：模型没按格式返回就**当纯文本用**，压缩照常成功——摘要不够漂亮是小事，因为格式不合就整次压缩失败（等于把她对更早对话的记忆清空）才是大事。回归 `test/token-guardian-summary-format.test.js`、`test/token-guardian-structured-summary.test.js`。

### Unreleased · fix 表情包选型：最近使用冷却与相近分抽样，别再老发同一张（2026-11-17）

- **问题**：自动配表情以前是「按标签找到分最高的那张就发」。只要某个标签在库里只有一张命中，她就会**反复发同一张** —— 这是最容易让人看出「这是个机器人」的机械感。
- **改法**（对照 MaiBot 的 emoji 选型复盘）：同一个词命中的多张里，**刚发过的降权**（半小时窗口内最多压掉 65% 的分，但不清零 —— 库里只有这一张时照样发得出去），再在**分数相近的候选里软最大化抽样**，不再永远取最高分。兜底随机（回复里没有任何标签词）同理：只要库里还有「冷的」就只从冷的里挑，全都刚发过才退回全池，不会变成「没有表情可发」。
- **不改的那条**：`matchSticker` 保持确定性 —— `qq_edit_sticker` 靠它定位要改名/删除的那一张，随机取值会删错。回归 `test/sticker-recency.test.js` 钉住这条边界。

### Unreleased · chore 移除「QQ 增强」七件套（2026-11-17）
- **7 个内置模块整体移除**：闪传（`flash-transfer`）、群文件（`group-files`）、在线与已读（`online-status`）、社交动作（`social-actions`）、Ark 卡片（`ark-cards`）、AI 语音（`ai-voice`）、工作区文件（`workspace-files`）。这些能力依赖 SnowLuma / QQ 侧的扩展动作，在当前网关与 QQ 版本上已无法工作，却仍会在面板显示「在跑」，留着只会误导。
- **面板**：删除「QQ 增强」标签页、系统分组导航入口与搜索别名；扩展页的内置模块分组「QQ 增强（SnowLuma 协议）」一并删除。内置功能标签页由 17 个减为 16 个。
- **代码**：删除 `src/modules/<上述 7 个模块>/`、闪传能力层 `src/chat/flash-transfer.js`，以及 `test/` 下 6 个对应回归文件。消息解析仍保留 `flash_file` 段的文字占位，收到闪传不会变成空消息。
- **保留**：`src/onebot/read-actions.js` 的只读白名单注册表（`registerReadActions` / `isReadAction`）留在原位，其它模块继续使用；移除的只是这 7 个模块自己的运行时登记。同一个 PR 里 P1 的「只读白名单迁出为注册表」属于共享基础设施，不在移除范围。
- **归档**：上述实现、面板页与测试已转存到 [dsh-qq-hub-mods](https://github.com/lecheng2018/dsh-qq-hub-mods) 的 `modules/_qq-enhance/`。目录以下划线开头，不参与清单校验、打包与 registry 发布，待日后重新开发并验证可用网关后再拆成正式市场模块。
- **升级影响**：聊天主链、发送出口、记忆与白名单都不受影响；旧配置里这 7 个模块的设置块不再被加载，`modules-data/` 与工作区里已下载的文件原样保留。

### Unreleased · fix 群聊引用回复脱节导致回错人（2026-11-16）

- **群聊引用说明内联至消息行内**：此前群消息如果包含引用，引用说明会被剥离出来作为孤立文本块追加在提示词末尾。当当前批次有 `[1]~[3]` 消息且末尾带有多条引用时，模型容易误将底部的第 2 条引用当成编号 `<reply:2>` 回复，导致错误引用无辜群友（如引用 A 的「爆炒」回复「哪变了」），并在后续引发连环争执。现将引用说明直接内联在对应消息行内（`[N] 发言人：正文 （引用 ...）`），移除末尾孤立段落；同时在提示词中强化 `<reply:编号>` 的规则说明（编号仅限上方方括号数字，前情引用不要当成编号）。

### Unreleased · fix 群聊/私聊人设卡专属生效 + 群插话死锁 + overrides 保存覆盖

- **按会话人设卡真正生效（真机反馈）**：提示词全局变量 `{{qq_hub_persona}}` 原先是零参闭包，只认全局 `current`；会话级通过 `sp.variable` 重写因 DSH 同 scope 重名报错被吞，导致群聊和私聊无论怎么设专卡，模型接收到的永远是全局卡。现 `resolvePersonaForContext` 接收组装上下文，通过 `context.agent.session.id` 反查精确会话域，动态输出该群聊/私聊配置的专属人设；装配层 `provide` 专卡保持跳过避免双卡打架。
- **群插话话题门槛死锁解除**：原 `topicRelevance` 在未配置感兴趣话题词（`interests: []`）且无记忆直接命中时恒返回 0；在默认门槛 `minRelevance: 0.35` 下把所有普通闲聊 100% 阻断（理由「话题和她关系不大（相关度 0.00）」），导致设了再高的插话概率也根本得不到掷骰子机会。现未定义话题词表时返回基础相关度 0.35，基础插话概率正常生效；配置了话题词时依然按命中度加权与门槛过滤。
- **`mergeFromPanel` 防 overrides 抹掉**：原实现粗暴 `next.group.overrides = incoming.group.overrides`，局部 PATCH 会直接抹除未传入的其它群以及群内部字段（如 `minRelevance`）。现改为区分整表表单与局部更新，对群内部属性进行字段级深度合并，保护既有配置不丢失。

### Unreleased · fix 线索判定稳健性 + 人设卡可观测
- **出站思考剥离全覆盖**：排查发现 `sendText`/`sendSegments` 直发路径（模块 `api.sendText`、命令回复等）完全绕过 #147 清洗——现于 outbox（唯一物理出口）入口统一过 `sanitizeOutbound`（含代码块豁免与保护恢复），幂等；主链路二次清洗零副作用。

- **线索判定三层兜底**（真机 2026-11-15：spark-x2.6 把思考混进正文 → 「模型返回的不是合法 JSON 数组」）：①解析前剥掉 `<think>` 等思考块与孤立围栏；②首轮解析失败带更硬的格式要求**重试一次**；③彻底失败时 warn 里带**原文片段**（前 200 字），主人能直接看见模型到底回了什么。
- **人设卡可观测**（真机反馈：不确定「分别设卡」是否生效）：`personaTextFor` 在某会话**实际生效的人设卡变化时**记一条 info（含卡名与此前状态），主人从日志直接确认群聊/私聊专卡生效；有界表（200 会话），首访不记不刷屏。

## 1.4.5-test.20261115.1

本版收拢 1.4.3-test.20261115.2 之后的全部主干变更：模块市场上线、记忆系统三路增强、平台与表达层扩展，以及一轮全仓缺陷排查的集中修复。自上一测试版升级无破坏性变更；新增数据文件（`group-state.json`、`threads.json`）由插件自动创建。 <!-- pii-scan:ignore -->

### 新增

- **模块市场**（#144）：面板「扩展」新增市场页——索引浏览、按需安装/更新/卸载（可连数据与配置清除）、撤回与版本门槛校验、安装进度反馈。内容仓库 [dsh-qq-hub-mods](https://github.com/lecheng2018/dsh-qq-hub-mods) 与打包/校验/索引/发布脚本链同步建立，试点模块「投递异常」已首发。市场默认关闭；安装即进程内代码执行，需主人在面板逐次确认；zip 四重防护（防 zip-slip、拒加密、CRC32、sha256），替换内置模块需显式确认。
- **记忆向量通道**（#140）：可选接入 OpenAI 兼容 embeddings，BM25 主通道不变，语义候选经 RRF 融合；配置门控默认关。向量按作用域落盘 `vectors.bin`，文本修订自动失效重算；密钥进面板掩码清单，「留空保存」不再清空。
- **记忆重排**（#146）：向量融合之后可选接 SiliconFlow 兼容 rerank 模型对候选重排，只调顺序不扩可见性；未启用、候选不足或请求失败一律退回原序（fail-open）。
- **记忆来源归因**（#145）：`/remember` 支持「听X说」前缀自动解析与 `--hearsay` 显式标注，speaker/status 随条目落盘，召回渲染「（听X说）」；自动提炼一律记 guess；人物档案构建排除传闻，全传闻时拒绝落档。
- **云 ASR**（#148）：语音转写链新增云端 ASR（OpenAI 兼容 `/audio/transcriptions`），顺序为本地接口 → 云端 → 网关转写 → DSH，逐级降级；面板提供自检入口。
- **豆包等鉴权云 TTS**（#149）：通用 HTTP TTS 支持 GET/POST 模板占位、自定义鉴权请求头与 JSON 响应内音频提取，可接火山豆包等云 TTS，无专用代码。
- **SnowLuma 能力补齐**（#150）：加群/好友申请登记与处理（仅主人私聊、执行时二次校验）、临时会话回复携带来源群、闪传文件只读感知、卡片消息发送（网关不支持时自动降级文字摘要）。
- **群刹车持久化**（#143）：说话/插话时间序列与话题加入状态落盘 `group-state.json`，重启后刹车不再清零；缓冲/引用等可再生状态不持久化。

### 修复

- **平台出站安全**（#153）：小黑盒发帖配图限制到工作区/数据目录并做图片魔数校验，非图片不再被当「图」上传；抖音公开评论与分享私信接入出站身份闸（与其他平台同口径）；QQ 换头像的网址先过 SSRF 校验再交网关。
- **市场与面板加固**（#154）：市场下载改手动重定向逐跳校验、只允许 https；更新失败回滚旧版本而非新旧两空；`/ext/*` 模块路由纳入跨站防护；面板 JSON 请求体 2MB 上限；精排 API Key 进掩码清单；索引源仅收 https。
- **群与交互安全**（#155）：引用说明的群名片经入站 DSL 中和，堵住群名片伪造标签进上下文的通道；提问回复校验发送者（配置主人后群里他人不能替答）；审批在未配置主人时 fail-closed，不再把审批卡发进群聊；鱼群 pair/乒乓判定补齐「她」侧发言视角（旧版判定在生产恒为空转）。
- **投递诚实性**（#125/#142/#151）：投递异常收件箱改读全局台账路径（旧版读模块私有目录恒「读不到」）；代发消息按返回值与气泡级回执如实区分未发/试运行/部分送达；语音降级文字按实发记账；分条与打字律动共用可注入随机源。
- **记忆正确性**（#152）：记忆总线、替代与去重全链路透传 hearsay 归因，传闻不再被洗成直接事实；向量通道纯摘除也落盘（旧版死向量残留磁盘、重启后复活）；召回提示的条数/字数设置在向量通道关闭时同样生效；梦境归纳改为追加合并，不再整桶覆盖反思经验、不再污染人名。
- **额度与计数如实**（#153）：B 站评论/回复被身份闸拦下或试运行时不再占当日次数、不再记「已评论」记忆；空间评论被拦同样不计数。
- **目的引擎治理**（#156）：手动触发受配额熔断与道别静默期约束（面板提示对应原因）；配额耗尽时不再先烧一次追问的模型调用；熔炉素材按来源会话挂 scope，私聊素材不再落成 global；「主动搭话」与「目的引擎」同时开启时明确告警二选一。
- **人设与唤醒词**（#138/#139）：切卡或改默认人设时立刻重置受影响会话，不再静默漏判；群聊不再自动把人设卡名并入唤醒词，避免同名话题误唤醒。
- **输出清洗**（#147）：剥离模型未标记的思考残片（显式思考块、括号内心段、元信息标签行等），代码块内容豁免。

### 测试与工程

- 全量主套件 CI 全绿；新增回归覆盖市场安全矩阵、记忆归因、平台计数、群交互安全与线索快照（约 60 例）。
- Windows 本机存在一例平台相关的权限位用例失败（POSIX mode 在 Windows 不生效），与代码无关。

---

## 1.4.3-test.20261115.2

本版以面板重构为主体，同时收拢 1.4.2-test.20261113.2 之后的全部主干变更。自稳定版 v1.3.65 升级时，请完整阅读「移除（破坏性变更）」一节。

### Web UI 面板重构

面板整体重写为现代中性设计，并针对真机反馈完成两轮修正。

- **视觉与结构**：设计 token 单次声明，移除旧版末尾覆盖式的「美化」段；底色与文字继续跟随 DSH 深/浅主题。CSS 类名（`.ab-`）与设计变量（`--ab-*`）保持不变，内置模块的自定义面板不受影响。
- **代码层**：`client/src` 迁移至 JSX（esbuild `jsxFactory: 'h'`，运行时仍使用宿主注入的 React，产物协议不变）；组件层新增 `More`（长说明折叠）、`Badge`、`Pill`；`scripts/build-client.mjs` 移除全部产物文本整形补丁。
- **移动端**：新增底部五分组导航与组内页面横滚条；字段行上下堆叠，输入框 16px 防 iOS 聚焦缩放，触控目标 ≥36px，保存栏避让底栏与安全区。
- **性能**：吸顶导航与保存栏移除 `backdrop-filter`——吸顶元素逐帧模糊背景是滚动与点击掉帧的主要来源，改为不透明底色；`/state` 轮询改为序列化比对，内容无变化时跳过整页重渲染与配置深克隆。
- **布局与输入**：页面总宽 1020px，字段控件列限宽 640px；数字输入框加宽至 120px，「留空=沿用 N」占位不再截断；长说明收入「详细说明」折叠；「改资料与名单」长卡片默认折叠（Card 新增 `collapse` 能力）。
- **人格页**：左侧人格列表与头像卡改为固定侧栏（sticky），右侧长编辑区滚动时保持可见；窄屏单列布局自动禁用。
- **修复**：顶栏状态胶囊被导航滚动遮罩条覆盖一半（恢复导航顶部预留间距并注明约束）；窄屏横向溢出——`1fr` 网格轨道的隐式最小内容宽会把整条轨道顶出视口，涉及网格全部改为可收缩轨道，393×852 视口下全部 19 个标签页扫描零溢出；speakup 视图缺失 import 导致的符号改名。
- **无障碍**：导航状态标记补充 `aria-hidden`，标签可访问名不再混入状态提示文本。
- **兼容性**：接口、配置与数据不变；扩展模块面板契约（`ui` 对象、`draftSettings/setSettings`）不变。

### 新增

- **投递异常收件箱**（内置模块 delivery-inbox）：投递台账中的 `unknown / failed / cancelled` 记录提供只读查看出口；内容打码至可辨认为止，不提供重发操作，台账不可读时如实报告而非显示为空（#127）。
- **情感图谱接线**（US-015）：从对话轮识别六类可解释关系信号计入信任图谱——负面信号置信度下限更严，冲突在场时压制正向信号；回复投递完成后结算，同会话同类信号 10 分钟冷却；信任等级 ≥1 时注入简短关系温度提示，等级 0 不注入；`/affective/state` 提供等级分布、信号明细与等级解释。
- **道别后静默期**：对话收尾判定进入 CLOSED 后的一段时间内，主动搭话与目的引擎均不再主动开口；入站回复不受影响（#126）。
- **日志降噪**：群闸不回、ACL 拒绝等逐条重复的否定判定改为「状态变化 + 周期心跳」输出（#133）；张力门禁未配置时不再随核心重启重复刷行（#134）。

### 修复

- **人设上下文**：按聊天人设生效时上下文不再叠加全局人设卡——两条注入通道统一口径，私聊专卡不再被全局卡压掉；跟随全局的会话每轮减少一次重复注入（约 4–5k token），回归钉见 `test/m7-live-parity.test.js`（#130）。
- **群聊插话**：修复入场话题自我续期导致的「一旦入场永不离场」刷屏死循环，改为连聊条数与入场时长双重上限（#131）。
- **群聊媒体**：群闸未触发回复时收到的图片在下一段触发轮按地址去重补投（上限 4 张），不再只剩占位文本（#122）。
- **送达语义**：轮次送达状态不再一律上报 `sent`，按气泡级网关回执如实区分 `sent / partial`（#125）。
- **记忆与召回**：同一条记忆在同一次召回中不再重复出现；目的引擎素材采集改用列表通道，面板「最近想起」不再被定时任务每分钟刷入同一条（#128）。
- **面板输入**：「按群单独设置」的插话概率按百分数字面量解析，输入 1 即 1%，不再跳变为 100（#129）。
- **审计复核**：修复六类真实缺陷——梦境巩固在存储不可写时断路、压缩触发阈值口径、启动期误熔断、目的引擎绕过 Token 配额、人设作用域泄漏、入站零宽字符绕过 DSL 中和（#123）。
- **CI 打包链**：`prepack` 显式构建前端产物；`pack-test` 补齐依赖安装、显式构建与包内容断言；`verify` 新增产物新鲜度门禁（构建后 `git diff --exit-code client/client.js`）；`release` 显式构建步骤。

### 移除（破坏性变更）

自稳定版 v1.3.65 或更早的 1.4.x 测试版升级时，以下能力已移除：

- **心情系统**（1.4.0-beta.4 起）：`/mood` 命令、面板心情卡与心情判定下线；群插话、语音、表情出现概率不再随心情浮动，恒为配置值。`mood.json` 启动时自动改名留档；旧配置残留键自动丢弃；「心情与记忆」页更名「记忆」。
- **翻唱与 RVC 变声**（1.4.0-beta.4 起）：`/sing` 命令与「翻唱」页下线，语音条不再使用翻唱音色变声；换声音走 CosyVoice / GPT-SoVITS / HTTP 等既有路径。旧翻唱环境（约 8 GB）不自动删除，确认不需要后自行清理。
- **资讯池（RSS）与定时任务（scheduler）内置模块**：两个模块整体移除，相关配置键随加载丢弃；定时提醒由「长任务模式」与既有工具覆盖（#132）。
- **fork 过已移除模块的部署**：请自行删除数据目录下对应的 `modules/<id>/` 目录，否则加载失败（启动日志有提醒）。

### 测试与工程

- 全量 2155 通过 / 0 失败 / 3 跳过；tieba 扩展 46/46；lint 0 error。
- 面板测试断言迁移：纯函数类改挂源码或直接 import（不再依赖产物文本格式），渲染类（Persona / Mood / ExtPage 跨包契约）保留于产物并适配新结构（#136）。
- 回归网补齐：打字律动、群张力门禁、上下文连续性 provider（#124）。

---

## 1.4.2-test.20261113.2

- **记忆 JSON 解析加固**：支持 Markdown 围栏、数组外说明和字段内括号，不再用贪婪正则吞入尾部解释；截断时仍不补数组、不提交部分事实。输出预算随输入长度在 3000–6000 tokens 调整，并记录限长诊断。
- **中断批次可恢复**：新增 `GET /memory/batches` 与 `POST /memory/batches/resolve`。running 只能标记重试；pending 可人工确认完成或重试，恢复操作持久化，确认完成后不重复调用模型。pending 不自动视为完整成功，避免丢掉提交中途的剩余事实。
- **验证**：全量 1674 通过 / 0 失败 / 2 跳过，扩展 46/46，lint 和打包检查通过；保留失败日期未恢复前不推进的安全语义。

---

## 1.4.2-test.20261113.1

- **旧内核与旧 SQLite 正式退出**：删除旧 `chat/hub.js`、pipeline、legacy fallback、旧事实后端及 12 个旧管道装配件；旧灰度环境变量不再有效，回滚只能使用固定旧安装包，不能在候选包内切回旧实现。
- **保留当前完整链路**：当前 SessionRegistry、TurnController、ContextAssembly、Shared Outbox、限流、tracing、媒体与独立迁移器继续工作；鱼群密度、pair 对聊冷却、主人豁免和鱼叫人安全规则已迁入当前核心。
- **合入本机记忆抢救策略**：提炼每批 40 行、输出 3000 tokens、整轮超时 300 秒；JSON 无效时同输入改答一次，不提交半截数组；自动失败按 5/15/30 分钟退避，第三次失败暂停，手动完整成功解除，卸载后的迟到 tick 不写状态。
- **验证与边界**：全量 1671 通过 / 0 失败 / 2 跳过，扩展 46/46，lint 通过；实际打包 273 个文件，旧实现零入包，解包 host smoke 通过。实机自检已通过；真实 OneBot 全矩阵、72 小时观察和固定旧包回滚演练仍按 M5/K-03E 继续验收，不以本次候选发布代替。

---

## 1.4.1-test.20261113.1

- **富媒体回复归属当前核心**：文本、语音、表情、图片、混合段、引用/@ 与戳一戳统一经 reply-delivery 和 Shared Outbox；修复轮内票据自锁与群发言重复记账，移除 `legacyDeliver`。
- **会话与主动任务唯一化**：QQ 会话查询、重置、事件、模型同步归当前 SessionRegistry；系统后台回合支持同 key 复用、独立 key、超时释放和卸载，不再写旧 `sessions.json`。
- **旧核心装配退出**：生产不再创建旧 hub 或 pipeline，不读取旧灰度开关；模块改用当前服务的冻结 facade 和发送桥。
- **独立能力服务化**：权限参与者、媒体捕获、最近互动统计、文件/语音文件发送、已发消息识别均归当前服务；文件 unknown 不重试，模拟捕获零物理发送。
- **测试与边界**：全量 1964 通过 / 0 失败 / 4 跳过，扩展 46/46，lint 0 error，打包 307 文件；旧 hub、pipeline 和旧 SQLite 文件暂未删除，真机与 owner 最终放行门禁不变。

---

## 1.4.0-test.20261112.1

- **记忆档案与模型学习分层**：`memory-archive` 独立承担作用域 CRUD、召回和持久化，不依赖 LLM/extractor；模型导入、人物画像、反思、提炼与定时整理统一生命周期，忽略 abort 的模型流也不会卡住 dispose。
- **派生能力同级模块化**：新增独立 reflection/style 模块；自动经验与风格记录来源指纹和版本，reload 后旧派生内容停止注入，手工内容保留，关闭模块不影响事实记忆。
- **人物画像来源失效**：自动画像记录来源事实 ID 与版本；事实增删改、替代或档案重载后旧画像失效，模型在途竞态不写回旧结果。
- **蒸馏所有权归一**：目标、历史画像、历史学习、注入、全部旧路由和派生人设卡统一归 distill 模块；旧 memory 数据只读迁移，历史学习取消后零迟到回写。
- **证据与状态可靠性**：chatlog 作为蒸馏主证据源，支持主人自身发言、群 ID 精确过滤和证据漏斗；pipeline/slang 状态支持有效备份恢复，主备不可恢复时停止自动任务并保留损坏原件。
- **生命周期验收**：真实 memory + reflection/style/distill 连续 20 轮启停，在途任务全部退出、计时器归零、process 监听器不增长。
- 本版不包含旧内核删除；fnOS 真机、owner 放行、回滚演练及 72 小时观察门禁继续有效。

---

## 1.3.66-test.20261112.3

- **回修 1.3.66-test.20261112.1 给压缩摘要请求加的 `reasoningEffort: 'off'`**：对同时声明 `compat.forceAdaptiveThinking: true` 和 `thinkingLevelMap.off: null` 的模型（如 MiniMax-M3.1-Flash），`off` 会被翻成 `thinking.type = "disabled"`，服务端直接拒绝 —— `400 invalid params, model "..." requires adaptive thinking; thinking.type="disabled" (including reasoning.effort=none) is not allowed (2013)`，压缩请求 100% 失败；而 `pickReasoningEffort` 只看 `thinkingLevelMap`、认为 `off` 可用，于是原样下发。改用**最低思考档 `low`**：实测该档 `thinking_tokens = 0`（等于不思考，又不触发 400），`low` / `medium` / 默认档实测思考 token 分别为 0 / 40 / 155，摘要质量一致。
- 摘要 `maxTokens` 补思考余量：思考算进 output 预算，原来只按正文长度 ×1.4 算，思考吃掉后正文被截断甚至为空。改为 `summaryMaxChars × 1.4 + 320`（下限 600、上限 2400）。
- 摘要字数上限写进 system 提示词（`全文控制在 N 字以内`）：模型实测会写 2400~3200 字，而代码在 `summaryMaxChars` 处 `slice` 硬裁，裁出来正好断在句中间；现在让它自己收敛到限额内，而不是事后剪掉。
- 摘要请求默认超时 90 秒 → 150 秒：实测正常 21~32 秒（真实群流水 6k 字），但 API 会抖动越过 90 秒 —— 卡在 90 秒会把本来能成的压缩掐断，然后退避 30 分钟。
- **新增内容审核兜底**：服务端判定 `input new_sensitive`（`500 api_error`）时，不再原样空转重试，而是丢掉**最近**那段流水、保留更早内容和摘要头重试，最多 3 轮（每轮预算 ×0.6，下限 800 字），成功时记一条 info（「改压更早的 N 字后成功，最近那段留到下次压」）。审核拦截单独归类 `reason: 'moderation'`，面板提示「这段聊天被模型内容审核拦了（不是功能坏了）」，不再混进「模型调用失败」里让人以为是代码问题。
- **审核拦截后按冷却重试，不再空烧调用**：同一份内容重试多少次都会被拒，记冷却时间即可，`tickOnce` 在 `moderationCooldownMinutes`（默认 30 分钟，面板可调 5~720）内直接跳过。冷却不因新消息解锁 —— 活跃群每秒都在说话，解锁等于没有冷却（实测每 30 秒仍烧 4 次调用）；也不与指数退避叠加，那是「调用失败」的节奏，内容问题不该等 30+30 分钟。
- 修两个自己引入的 bug：丢尾时用 `slice(-budget)` 保留的恰好是**最近**那段（正是被拦的部分），等于原样重发 —— 改成从最新往回收集、再 join 回原顺序；去掉 `slice(-n)` 之后收集循环失去上限，补 `collectCap` 在收集时就卡住，避免 input 无界增长。
- 新增回归测试：摘要请求必须是 `low` 且绝不 `off`、`maxTokens` 要留思考余量、system 必须带字数上限、默认超时要留余量、丢尾必须更短且保留更早内容、丢尾也过不了要报 `moderation`、重试次数有上限、限流不误判成审核拦截、冷却生效且不被新消息解锁。
- 说明：`reasoningEffort: 'off'` 对蒸馏管线（见 `1.3.66-test.20261112.2`）等确实支持该档位的模型仍然适用，本版只是把**压缩摘要**换回可用档位。

---

## 1.3.66-test.20261112.2

- 蒸馏管线（L1/L2/L3）的模型请求显式关闭推理（`reasoningEffort: 'off'`）：蒸馏是特征提取/聚合的机械任务，推理模型开着思考会把请求拉长，还爱把答案写成画像报告正文而不是约定的 JSON（上线首日 L1 两跑两败，回包开头就是报告体、全程无 JSON，prompt 里「只输出标准 JSON」被无视）。关掉思考后格式遵循和请求时长都显著改善；不支持 `off` 档的模型由 `pickReasoningEffort` 收敛回默认档，行为不变。
- L1/L2/L3 回包解析失败时，当场带纠正提示（「重新只输出 JSON 对象本身」）重试一次：比整批丢掉、等攒够下一批再重跑省一次完整轮次；仍失败才走原有的丢弃/退避路径，且不会无限重试。
- 新增回归测试：纠正重试成功入批、两次失败不无限重试、蒸馏请求必须携带 `reasoningEffort: 'off'`。

---

## 1.3.66-test.20261112.1

- 预算守门员的压缩摘要请求显式关闭推理（`reasoningEffort: 'off'`）：推理模型默认 low 档先思考，会把 `maxTokens` 输出预算吃掉 —— 摘要被截断（实测群摘要只有 64 字且断在句中）甚至正文为空，空回包再触发 `askModel` 整轮重试，合计超过看门狗 90 秒，压缩反复失败（单日 25 次超时、单群连续 30 次失败）。关掉思考后输出预算全部给摘要正文，请求时长大幅缩短；不支持 `off` 档的模型由 `pickReasoningEffort` 收敛回默认档，行为不变。
- 新增回归测试：压缩请求必须显式携带 `reasoningEffort: 'off'`。

---

## 1.3.66-test.20261111.1

- 回退插件面板的第二套管理员鉴权：保存设置、模块管理、工作区维护和 SnowLuma 密码操作不再要求联动密钥，首次配置可直接在面板完成。
- 移除面板密钥输入、校验、标签页存储及相关测试夹具自动带密钥逻辑；面板身份认证由 DSH/fnOS 外层或反向代理负责。
- `/open/*` 仍严格受 `bridge.http` 和联动密钥保护；Host、Origin/CSRF、副作用接口 POST 约束以及密钥不回显、不通过面板 API 轮换均保持不变。

---

## 1.3.65

> **正式发版（2026-11-11）**：模块化新核心正式转正（`FLAG_MODULAR_CORE` 默认开启）、Shared Outbox 统一物理出站与轻量投递台账上线、危险命令启发式与面板安全鉴权全面加固。历经 20 个测试版本真机验证，累计解决 26 项运行期与治理缺口，全量 1778 项自动化测试通过（0 失败）。
> 回滚说明：显式设置环境变量 `FLAG_MODULAR_CORE=false` 并重启即可秒级回到 Legacy 遗留核心，flag-off 逃生通道保持完全兼容。

### 核心架构演进：模块化新核心转正（默认开启）
- **管线闭环**：新核心正式接管全量事件处理链路（`Registry → Turn → Assembly → Outbox`），全面补齐私聊 steer、群聊整段上下文、合并转发、语音转写、引用正文/图片/历史补图、base64 附件、戳一戳与群聊刹车。
- **状态与权限一致**：会话注册表深度集成面板会话列表与重置、人设动态切换、主人权限判定与时间锚计算；主动搭话复用会话并与前台会话串行防竞态。
- **架构精简**：完全移除已弃用的桌宠（desktop-pet）遗留服务（-10,036 行代码）；`host.js` 组合根从 1638 行大幅精简解耦至 405 行，分层清晰，职责明确。

### 出站治理与 Shared Outbox 投递台账（Delivery Ledger）
- **统一出站收口**：所有主动发送（普通消息、富媒体、戳一戳、说说、模块直发）统一收口至 Shared Outbox，单物理出口调度，杜绝并发超车与重复出站。
- **六态投递台账与审计**：建立严格的六态投递台账（`queued / sending / sent / failed / unknown / cancelled`），严格落实 fail-closed；`unknown` 状态绝不盲目自动重发，保障发信确定性。
- **调度保序与富媒体凭票投递**：实现每聊天严格 FIFO、跨聊天高并发；新增富媒体预留位与凭票投递机制，慢语音/图片准备期间同聊天后到文本不可抢占；群聊超限合并完整保留语音、replyTo 引用及媒体时序。
- **台账瘦身与性能跃升**：
  - 投递记录落盘自动精简，审计正文统一裁剪至 2KB 摘要（`contentChars`），真实发送仍透传完整内容；
  - 媒体 base64 不再落盘，自动迁移为 `mediaDigest`（sha256 + 字节数 + 编码标识）；
  - 磁盘台账体积自 13.5MB 骤降至 0.5MB（缩减 96%），写入持久化耗时自 161ms 降至 3ms（提速 50 倍）；默认保留上限 2000 条，淘汰最旧终态记录，永不丢失未决或异常账目。

### 安全防护与权限体系全面重构
- **面板安全与统一鉴权解耦**：
  - SnowLuma 控制台密码与 Bridge 联动密钥不再通过面板 API 回显明文、自动生成或未授权重置；
  - 敏感操作（修改控制台密码、重置密钥、高危配置更改）必须提供有效联动密钥，否则返回标准 HTTP 401；
  - 扩展页新增「联动与管理员密钥」控制面板，密钥仅驻留在当前标签页 `sessionStorage`，支持随时校验，防止跨站或本地明文泄露；
  - 面板管理鉴权与 `/open/*` 开放 HTTP 接口开关完全解耦：开放接口关闭时，有效密钥仍可管理面板，而开放接口严格受开关控制。
- **危险命令守卫（Danger Guard）重构**：
  - 将原本易被绕过且易误报的全局裸正则升级为有界词法分词分析器，精准分离命令位置、参数数据、重定向与 `$()` / 反引号 / `<(...)` 替换；
  - 彻底消除 `grep`、`man`、`echo` 查询中包含 `shutdown`、`mkfs`、`dd` 等关键词导致的误拦截与硬拒绝；
  - 补齐带单双引号的 `printf` / `xxd` 解码执行、命令替换、以及进程替换 `<(...)` 经管道交给 shell 的全面防御；
  - 深入检查进程替换内部实际执行的危险指令（如 `cat <(rm -rf /)`），同时放行正常运维命令（如 `diff <(sort a) <(sort b)`）。
- **身份防泄露（Identity Guard）**：
  - 出站消息自动扫码并脱敏主人 QQ、群号等敏感数字；私聊长文裸数字与群聊拦截口径精准分离，私聊长技术文本不再被误杀。

### 会话容错、文件交互与后台自愈
- **统一入站文件处理**：重构入站文件模块（`inbound-files.js`），文本文件直接供大模型阅读，二进制文件安全落盘至 `qq-inbox` 并生成真实路径；远程网关路径下本机文件无法直读时，10KB~30MB 文件自动优雅回退为 base64 发送。
- **回合超时兜底（Turn Timeout）**：新增 `turnTimeoutMs` 超时配置（默认 10 分钟，支持面板 1~120 分钟自由调节）；超时后发送超时提示、归档旧会话并在下一轮重建，释放串行道，迟到回复绝不投递。
- **Token Guardian（上下文守护）**：
  - 摘要与蒸馏模型调用增加超时限制（90s / 120s）与 AbortSignal 流式取消机制，防止模型挂起导致压缩锁永久泄漏；
  - 压缩失败引入指数退避（30s、1m、5m、15m、30m），告别 30s 盲目重试与日志刷屏；字符估算修正为真实物理字符数，杜绝指数级放大；
  - 修复 `hub.isBusy` 检查时序，模型/工具忙碌时暂停自动压缩。
- **Purpose（主动搭话）稳定性**：
  - 修复 `kindLabel`、`actionForNeed`、`kindForAction`、`emotionCues` 等跨文件符号导出异常；
  - 解决 purpose 模块与普通会话共享 DSH 实例时泄漏【目的】【需求】【情绪】等内部结构化备忘块的问题，统一在出站前通过 `stripInternalMemo` 严密过滤；
  - 补收提示（Backfill）接入真实网关断线时长与时间差，不再写死虚假提示。

### 状态持久化与容灾恢复
- 会话映射（`modular-sessions.json`）、投递台账（`deliveries.json`）、表情索引全面支持 `.bak` 双写备份校验机制；
- 启动遇到文件截断或损坏时，自动从备份文件自愈恢复，并在日志中明确报警且隔离损坏原件，绝不因坏账导致崩溃或重复发信。

### 工程质量与门禁
- 引入 ESLint 静态代码门禁（`no-undef` fail-closed 门禁，消除未声明变量隐患）；
- 新增单元测试与回归测试套件，主仓测试扩充至 1778 条全部通过（0 失败），全面覆盖进程替换、危险命令、鉴权、台账、文件上传、超时等全部历史修复场景。

---

## 1.3.65-test.20261111.9

- 修复 .8 引入的进程替换回归：`<(...)`、`>(...)` 不再拆断外层命令，下载或解码后经管道交给 shell 的检测恢复，包括用户报告的 7 种形式。
- 检查进程替换内部实际执行的命令，支持嵌套、引号和注释边界；正常 diff、只解码不执行及引号内的示例文字继续放行。
- 新增 43 条回归；本地危险命令相关 176/176，全量 1778 通过、0 失败、4 条环境条件跳过。检测仍是静态启发式，不能替代执行隔离。

---

## 1.3.65-test.20261111.8

- 危险命令检测改为检查实际执行位置：grep/man/echo 的查询或说明文本不再因为包含 shutdown、mkfs、dd 等词而误触发审批或拒绝。
- 补齐单双引号 printf 解码后执行，以及 `$()`、反引号、shell 包装形式；区分文本中的管道符与真正的管道，普通解码结果不再脱离执行上下文扫描。
- 危险确认开关和主人权限规则保持原样。这仍是静态检测，不能覆盖所有动态命令、外部脚本，也不替代执行隔离。
- 新增 65 条回归；本地危险命令相关测试 133/133，全量 1735 通过、0 失败、4 条环境条件跳过。

---

## 1.3.65-test.20261111.7

- 修复面板总闸与 SnowLuma 三个 handler 校验口径不一致：开放接口关闭时，有效密钥不再被 `/snowluma/set-password`、`/snowluma/reset-password` 和 `/save` 改密误拒。
- `/open/*` 仍严格遵守开放接口开关；不引入新凭据或新鉴权机制。

---

## 1.3.65-test.20261111.6

- 修复统一鉴权后联动密钥在面板没有使用入口的问题：扩展页新增「联动与管理员密钥」，可粘贴已有密钥、校验、启停开放接口。
- 密钥只保存在当前标签页，不回显、不通过 API 生成或轮换；没有密钥时明确提示到本机配置文件设置。
- 面板管理鉴权与开放接口开关解耦：已有密钥可管理面板，即使 `/open/*` 暂时关闭；开放接口仍严格受开关控制。

---

## 1.3.65-test.20261111.5

- 新核心补齐表情 collectMode/fromGroups/fromPrivate、模型同步和人设切换重建；历史未保存人设 ID 的会话以恢复时配置为基线。
- Shared Outbox 新增预留位置与凭票投递，语音/图片准备期间同聊天其他生产者不能超车；群合并保留 voice、replyTo、媒体顺序和自定义分条上限。
- 会话映射、台账和表情索引支持损坏隔离、备份恢复与明确告警；台账从备份恢复时保守处理未知副作用，关键写入继续 fail-closed。
- 危险命令增加引号、选项、shell 嵌套和常见系统破坏包装检测；文档明确 full 权限与默认关闭确认的风险，不改变默认开关。

---

## 1.3.65-test.20261111.4

- Outbox 直通参数在完成、按次 dryRun 和登记失败时均释放，不再把已发送正文常驻保存在 passMap。
- 台账媒体 base64 不再落盘，只保留 sha256、字节数和编码标记；物理发送继续使用原始媒体。
- 台账默认最多 2000 条，优先淘汰最旧 sent/cancelled；queued/sending/unknown/failed 不因数量上限被删除。

---

## 1.3.65-test.20261111.3

- 出站新增 DSML/Harmony 工具调用、非 final 消息、协议残片和高置信度人设复读清洗；代码块与 JSON 示例隔离保护，正常正文、@、引用和 purpose 过滤保持兼容。
- 面板所有写请求统一要求有效联动密钥并返回真实 HTTP 401；普通只读接口、CSRF 和副作用方法约束不变，联动密钥不能通过面板 API 轮换。
- 修复群聊主人生图：唯一明确 @/引用请求的主人可获得本轮生图权限，群友插话不误拒；多人请求不猜，权限不沿用下一轮，仅限生图。
- 测试夹具显式模拟面板持有管理员密钥，生产鉴权无测试后门。

---

## 1.3.65-test.20261111.2

- 台账加载时立即裁剪历史 sent/cancelled 长记录至 2KB 并写回，现有大文件也会收缩，不再只限制新记录；unknown/failed 继续保留全文用于排障。

---

## 1.3.65-test.20261111.1

- 安全：SnowLuma 控制台密码和 bridge 联动密钥不再通过面板 API 回显、生成或重置；示例不再携带真实密钥。
- 修改或重置 SnowLuma 密码、`/save` 修改密码以及 bridge 密钥重置均要求有效联动密钥，失败返回真实 HTTP 401。面板可在当前标签页临时输入联动密钥。
- 投递台账 enqueue 时只保留每条约 2KB 的审计正文并记录 `contentChars`；真实发送仍使用原始 segments，长报告不再把数 MB 全文写入台账。
- modular 默认路径接入 per-user 令牌桶限流，复用 `QQHUB_RL_CAPACITY` 和 `QQHUB_RL_REFILL_PER_SEC`；每聊天排队默认最多 50 个任务，可用 `QQHUB_MAX_QUEUE` 调整，超限拒绝新任务。

---

## 1.3.65-test.20261110.11

- 收紧内部备忘识别：至少出现两个行首备忘标签才截断，避免正文单独引用【目的】等格式时被误删。
- 保留多标签内部块过滤、仅备忘时沉默、purpose 状态推进和 bot 流水清洗行为。

---

## 1.3.65-test.20261110.10

- 将 purpose 内部备忘剥离下沉到 `chat/reply.js` 的共享 `stripInternalMemo`，所有模型回复在分条前统一过滤，不再只有 purpose 模块自己清洗。
- 修复 purpose 与普通聊天共用 DSH 会话后，普通回复模仿并外发【目的】【需求】【状态】等结构化备忘的问题。
- legacy 与新核心的 bot 流水同步只记录过滤后的正文，避免新增污染记忆整理和蒸馏素材。
- purpose 的 `parsePurposeMemo` 与状态推进保持原样；历史已存在的流水不做数据改写。

---

## 1.3.65-test.20261110.9

- 新增 ESLint 静态门禁：`no-undef` 直接失败，`no-use-before-define` 与 `no-empty` 输出告警；Verify 和 Release 均先执行 `npm run lint`。
- 静态扫描确认 0 个未定义符号；声明前使用逐项区分安全闭包与初始化风险，不机械移动 48 处代码。
- token-guardian 忙时状态读取和 distill 消息计数的异常改为脱敏 debug，不再静默吞掉控制流错误。
- 新增根依赖锁文件，确保 CI 可重复安装；npm audit 为 0。

---

## 1.3.65-test.20261110.8

- 修复 token-guardian 在 `chatId` 初始化前调用 `hub.isBusy()`，异常被吞后忙时保护失效的问题。现在模型或工具正在运行时不会发起自动压缩。
- token-guardian 停止或热重载时会 abort 所有在途摘要请求；旧请求不得再重置会话、写摘要或记录失败状态。
- distill 模型调用新增 120 秒超时与 AbortSignal 取消，L1 失败后释放锁并按 5 分钟退避，后续批次可以恢复。
- 新增 `withAbortTimeout` 共用模型超时封装。主回合 `agent.followup` 的取消协议不在本轮扩大修改。

---

## 1.3.65-test.20261110.7

- 修复 token-guardian 摘要模型请求挂起后永久占用压缩锁的问题。默认 90 秒超时，可在模块设置中调整；超时通过 AbortSignal 取消 DSH 模型流并释放锁。
- 自动压缩失败新增指数退避：30 秒、1 分钟、5 分钟、15 分钟，封顶 30 分钟；不再每 30 秒无效重试和刷屏。成功压缩仍按原冷却时间执行。
- 修复压缩成功后把 token 估算值写回字符数字段、下次再次换算导致放大的问题；`chars` 现在始终保存真实字符数。
- 面板显示是否正在压缩、连续失败次数、最后错误和下次重试时间；字符估算说明统一为 ×1.4。
- 回归覆盖请求挂起、AbortSignal 传递、锁释放、失败退避、成功后的单位与失败状态清理。

---

## 1.3.65-test.20261110.6

- 修复群文件正文进入群缓冲、后续最多 8 轮重复注入的问题。正文只进入当前回合，缓冲仅保留 `[文件 名称]`；群聊当前回合仍能读取完整文件内容。
- 文件、语音、视频消息在聊天流水和 activity 中有明确文本视图，不再记成空文本。
- 直接给 url/base64 的文件也先校验声明大小；第 4 个及后续文件明确标记未下载；小于 1KB 的文件不再显示 `0KB`。
- 回合超时不再立即归档并静默遗忘会话。现在向当前聊天发送明确提示、保留会话映射，下一条消息到来时再归档重建；迟到旧回复仍不投递。
- 面板新增回合超时设置，单位分钟，可设 1～120 分钟，默认仍为 10 分钟。

---

## 1.3.65-test.20261110.5

- 新核心接收入站文件：文本文件将正文交给模型，二进制文件保存到 `qq-inbox` 并提供真实路径；legacy 回滚路径修复异步 `mkdir`/`writeFile` 未导入的问题。
- 新核心回合增加 `turnTimeoutMs`（默认 10 分钟）超时兜底。超时后归档旧会话并释放串行道，下一条消息可开始新回合，迟到旧回复不会投递。
- JSON 卡片恢复标题、摘要和链接，XML 卡片明确显示为卡片消息，不再只剩 `[json]`/`[xml]` 占位。
- 会话重置回收上下文、人设、工具和慢提示缓存；修正私聊人设查询参数，并避免同一回合重复推进时间锚。
- 台账崩溃恢复将未出队的 queued 记录标为 cancelled、sending 标为 unknown，恢复结果立即落盘且不自动重发。
- 验证：入站文件、legacy 文件落盘、超时恢复、卡片、缓存和台账定向回归通过；预发布仍需 fnOS/DSH 真机复核。

---

## 1.3.65-test.20261110.4

- 修复 purpose 主动搭话引擎的四个跨文件符号故障：`kindLabel`、`actionForNeed`、`kindForAction`、`emotionCues`。解决 pending 非空时每分钟反复报 `is not defined`、主动搭话停摆的问题。
- 新增 purpose 全入口回归：使用合法但不完整的 state 条目实际执行素材挖取、目的选择、提示词渲染和状态摘要，覆盖原测试绕过的分支。
- 补收提示使用 gateway 实测断线时长和消息年龄，不再硬编码“约 2 分钟”而与旧消息时间矛盾。
- 验证：purpose 23/23、补收接线 13/13；预发布仍需目标环境复核。

---

## 1.3.65-test.20261110.3

- 修复 Shared Outbox 与 legacy 私聊身份闸口径不一致：私聊裸数字不再误吞长文；群聊拦截新增脱敏 warn。
- 补收消息加入迟到语义；activity 恢复 direct/owner 权重；每轮慢工具都能发送处理提示。
- 修复 Outbox `chain.finally()` 派生 Promise 未捕获导致 Node 进程退出的问题；独立子进程回归覆盖。
- 投递台账采用保守保留策略：超过 7 天的 sent/cancelled 正文裁至 200 字并保留元数据，unknown/failed 永不裁。
- 群刹车计数经源码与 e2e 复核保持现状：新核心与 legacy 的状态实例不同，不删除新核心刹车数据源。

---

## 1.3.65-test.20261110.2

- 修复主人私聊中 `ask_user_question` 不在工具表的问题：`qq-hub-private` 与 `qq-hub-private-long` 现在显式加载 `@deepseek-ai/dsh-tool-ask-user`。
- `qq-hub-social` 仍不开放提问工具，不扩大群聊权限。
- 新增 preset 配置契约测试；修复前明确失败，修复后与服务包装、QQ 答案回填及工具生命周期测试共同通过。

---

## 1.3.65-test.20261110.1

> 模块化新核心全接入测试版。面向 fnOS 上部署的 DSH 插件；仍是预发布，真机发送矩阵、OneBot unknown 与 72 小时观察未完成前不作为稳定版。

- 新核心补齐私聊 steer、群聊整段上下文、合并转发、语音转写、引用正文/图片/历史补图、base64 图片附件、戳一戳与群刹车。
- 会话注册表接入面板列表/重置、人设切换、主人权限与时间锚；主动搭话复用当前 DSH 会话并与前台回合串行。
- 模块命令、activity、完整钩子、热重载、联动工具屏蔽、模拟测试与群引用回复均在新核心默认路径运行。
- 所有模型回复复用既有语音/表情/图片/引用/@/戳/气泡适配，物理发送统一进入 Shared Outbox；模块媒体不再重复补账。
- 修复文件上传接线中的 `chatKey is not defined`；私聊/群文件上传与远程网关路径失败后的 base64 回退均有端到端覆盖，不再只出现空 `[file]` 标记。
- 验证：e2e 70/70、modules 22/22、扩展 46/46；全量 1503 通过、4 跳过，唯一本机失败为既有测试的 `/tmp/aurabot-local-img.png` 跨用户权限冲突，由干净 CI 复核。
- 回滚：显式设置 `FLAG_MODULAR_CORE=false` 并重启回到 legacy；验收步骤见 `docs/refactor/m5-runbook.md`。

---

## 1.3.64

> **发版条目（2026-11-07）**：RFC-0001 洋葱内核重构经 **PR#8** 合并 main，merge commit `95f0c87`
> （分支末梢 `mission/onion-refactor@35b5f3e`）。全部工作发生在该分支（12 个故事 + P4/P5/P6 收口批，提交链 19 commit：
> 7170305→77e15bb→d758a5d→5e27ada→935671e→b6f52b3→edee277→5d03c91→47a94ab→d643b94→0c03f88→47083db→ae78ee0→f34b1cb→a15f53e→73553d2→748b3da→e6eaaee→35b5f3e）。
> 回滚一行话：**四个 env 开关全部不设（或设乱值）= 原行为**——flag-off 路径零改动红线贯穿全链，
> e2e 基线 70/0 与重构前逐字一致。

- **US-001** 洋葱内核 `compose` + `createContext` 纯库（7170305）：double-next 熔断、PipelineError 因果链、meta/reply/state/signal 契约，零接线。
- **US-002** 运行时能力探测 + 声明式条件装载器（77e15bb）：EnvironmentDetector 全注入桩、六道门禁按 RFC 次序短路、剪枝模块 entrypoint 零执行（无头 NAS 剪掉 GUI 件）。
- **US-003** 遗留核心终端化 + `FLAG_USE_PIPELINE` 熔断开关（d758a5d）：hub.js 包成终端中间件、原事件引用送达；P99 延迟增量实测 0.02ms（验收线 1.5ms 的 1/70）。
- **US-004** Tracing & Metrics 中间件（5e27ada）：管道最外层单行 debug 打点（total/mw0/mw1/err/aborted），生产零刷屏。
- **US-005** 出站 Dispatcher + 优先级队列（935671e）：HIGH/NORMAL/LOW 稳定排序、bubbleDelay 同款整形语义、shadow/live 双模内容 hash 比对、abort 计 dropped。
- **US-006** 出口后处理链（b6f52b3）：未闭合 `<think>` 栈守卫截尾 + stripReasoning + 4000 字语义分条；对抗语料外发捕获率 13/13。
- **US-007** 出口切换（edee277）：ALS 携带 ctx，收口点在 `onebot.call` 包装（模拟闸/总开关/试运行**三道安全闸之后**）；`FLAG_EGRESS_SHADOW` 双算观测。**行为变化**：开启态整轮结束才批量外发（边界 flush），多条回复几乎同时落地（delayMs=0）。
- **US-008a** compose abort unwind 语义（5d03c91）：abort 后已派发中间件 bubble 正常回溯——「中断并合并 + 丢弃未 flush 回复」的内核前提。
- **US-008b** 入口合流中间件 + busy steer（47a94ab）：per-chat 窗口聚合/合并参数对齐 hub.pending；`FLAG_INGRESS_AGGREGATOR` 灰度默认关（与 hub 自家合流并存实测丢消息，终局收编后再并进主开关）。
- **US-009** 入口防御链（d643b94）：令牌桶限流 / ACL（复用 access.js 一份权威，fail-closed）/ 聊天域复合键去重；被拒事件出口链零记账；poke/notice 归窗修复。
- **US-010** 人设与记忆装配中间件（0c03f88）：mw-persona 预取快照 + mw-memory 检索写 ctx.state，contextProviders 接管层按 state 供给；`NEW_MEMORY_PIPELINE` 默认关（缺口 A：其余 api.context 模块贡献；B：群 speakersOf 档案拿不到 sessionId——映射文档 §8 留档）。
- **US-011** 命令路由终端中间件（47083db）：16 内置主人命令 router 直答经 ctx.reply；ext 模块命令/混非文本段/提问等待中/非主人 → 透传 legacy（覆盖矩阵与 handler 抛错回滚语义留档）。
- **US-012** 绞杀者收口（ae78ee0）：开关全清单与统一解析口径（`true/1` 才算真、乱值回默认，四开关同规）；限流旋钮配置化 `QQHUB_RL_CAPACITY` / `QQHUB_RL_REFILL_PER_SEC`（缺省 30/5，非法值回默认，改 env 需重启）；README 拓扑简图 + 开关表；映射文档终版落地状态表 + hub.js 存活职责清单（**Phase 4 终局——hub.js 归零、legacy 物理删除——不在本期**，PRD 边界）；三态冒烟与回滚演练实证。
- **P5 review 修复批**（`a15f53e`，外部双模型 review 逐项回应，处置清单见映射文档 §11）：**P0×3**——
  ① 聚合执行暂停：mw-aggregator 退化为逐事件透传（follower 物理丢失、lead 取消连带销毁随吞并语义下线而消失，
  合流仍由 hub 内部 pending 提供）；② 去重拆「处理中键/成功缓存」两层（首次失败后重传可重新准入，在飞键不进
  LRU 逐出）；③ Dispatcher 原子领批（快照+clear 在任何 await 之前，drain 期间新入队条目归下一批，不再被结尾
  clear() 连锅吞掉）。**P1/P2 全量硬化**：compose 监听器卸载+预 abort 不注册+每层 next 资格位+PipelineError.index
  纠偏；context queue 冻结快照/enqueue 深冻结/父取消信号透传/restoreFront+rollbackTo 正规 API；ctx-store
  runWithContext(null) 显式退出+WeakSet 收口标记；dispatcher 跨 drain pacing（单调钟）/同优先级 FIFO/
  canonicalJSON 对齐 JSON 出站语义/jitter 二次 clamp；cutover 模式构造校验/异常轮清队收口/上传回退白名单/
  shadow 账本带状态；loader isDocker 三态（未知≠安全）+QQHUB_RUNTIME_ENV+requiresGUI 政策位+预检补全；
  ratelimit 单调钟+回拨基线不回退+capacity≥1；ACL owner 直通收回 checkAllowed 权威（入口层自此可独立作权限边界）。
  **行为变化**：`FLAG_INGRESS_AGGREGATOR=true` 现在的含义是「挂载暂停透传版」——装载即 warn「聚合执行暂停」，
  不吞并不合流（此前为开旗即开窗合流；灰度默认关的口径不变）。**当时未 bump 版本号**（P5 收口时仍在分支上，随本次 1.3.64 统一发版），
  hub.js/package.json 红线零改动。
- **P5 补评即修**（US-003b，据补评报告 `2026-11-07-dsh-qq-hub-C1C`；处置入账见映射文档 §11.5）：
  **补评即修：F4/F5 + 观测诚实化（F1-a/F8），F1-b/F2/F3 入 roadmap**。
  F4=`legacyEventToEnvelope` 私聊 sender 兜底事件顶层 `user_id`（缺 sender 或 sender 缺 user_id 的
  私聊事件不再被 acl「缺少发送者身份」fail-closed 整条丢弃；notice/poke 通知类形态不变）；
  F5=dedup 把假值但存在的 id（`0`/`'0'`）视同 keyless 放行（对齐 host `seenIds` 真值口径，0 号消息
  二连发不判重传）；F1-a=装配日志「出口=live」补注治理面实况——主聊天气泡由 turn/end 异步投递、命中
  包装器直发分支，不经队列/清洗/pacing/shadow 比对，队列支路（router 直答与 hub 闸门透传）才是治理面；
  F8=shadow 比对零样本时改打 info「无队列支路样本（气泡直发不在治理面）」，不再用
  「match=0 mismatch=0」把空账本冒充比对通过。**无版本号 bump**，hub.js/package.json 红线零改动。
- **P6 gemini38 复核**（`e6eaaee` + `35b5f3e`；裁决全文见 workspace `reports/2026-11-07-gemini38-real-issues-复核裁决.md`，四行处置表见映射文档 §11.6）：外部报告 4 条指控逐条实跑探针裁决——**缺陷2（父信号 `forwardParentAbort` 监听器泄漏）成立**，`context.js` 新增 `dispose()` + `host.js` `dispatchLegacyPipeline` await 后 finally 接线（现产未传父信号，属预炸点先堵）；**缺陷3（缺省 `delayMs=0` 杀死 typing 估时）部分成立**——机制链实测全真，但这是 US-007/A4#4 三选一拍板的接线契约，拒其「兜底改 undefined」补丁（会打红 `kernel-egress-cutover.test.js:166/:458` 两条钉），改为在 `mw-egress-cutover.js` 兜底行上方加契约注释防再误报；**缺陷1（compose「越飞层提前 bubble」）与缺陷4（dedup 并发原子准入）不成立**——二次/闭包泄漏重派 `next` 实测一律 reject PipelineError（`m2Run` 恒 1、在飞层真实 settle 前管道不完成），`has→add` 是让出点在临界区外的同步段；对方两处补丁一个是不可达空改动（`currentIndex > abortBoundary`）、一个会把异步 keyFn 的键写成 `[object Promise]` 而错拦不同消息，全部拒绝，并落 6 条拒绝项回归锁（compose 锁①②③ + dedup 锁①②③，逐条经变异测试自证非空锁）。**无版本号 bump**，hub.js/package.json 红线零改动。

**回滚说明**：四个 env 开关（`FLAG_USE_PIPELINE` / `FLAG_EGRESS_SHADOW` / `FLAG_INGRESS_AGGREGATOR` / `NEW_MEMORY_PIPELINE`）全部不设（或设乱值）= 原行为；unset 重启即回到重构前行为（演练已实证 flag-off→on→off 三进程下旧通道发送调用序列首末全等、开启态外发文本语义一致）。**灰度顺序建议：shadow→pipeline→aggregator→memory**——`FLAG_EGRESS_SHADOW`（双算观测、不改外发）先行，`FLAG_USE_PIPELINE`（live）次之，`FLAG_INGRESS_AGGREGATOR`、`NEW_MEMORY_PIPELINE` 待终局条件成熟再开。两条读数须知：aggregator 现挂载的是**暂停透传**版（P5 起不吞并不合流，合流仍由 hub 内部 pending 提供）；shadow **零样本属正常**——主聊天气泡走直发分支、不在治理面，队列支路样本为空的账本不代表比对失败（见补评 F1-a/F8）。

---

## 1.3.63

### 新增：从聊天历史蒸馏（不用干等）

之前的蒸馏群友只读 chatlog，而 chatlog **每天整理完就被删掉**（只在库里留几天），所以新加一个学习目标就得干等他再攒够 20 句——群里话少的人可能等一周都学不出来。

而 DSH 自己的会话记录（`.dsh/sessions/<工作区>/session-*/session.v4.jsonl.zstd`）留得久得多，而且每一轮都把群友的原话按「名字(QQ号)：内容」写进去了。所以改成：**加完目标可以点「从历史学」立刻提炼**，翻的就是这些记录。

- 新模块 `src/features/session-history.js`：定位工作区对应的会话目录（路径编码规则 `--`/`~0040`）、解压 zstd、按「名字(QQ号)：」解析发言人、按群名过滤、统计每人说了多少句。只读不写。
- `memory.learnDistillFromHistory()`：拿历史里**他本人的原话**当证据（同样要过 20 句门槛），用群里别人的话做对照，走和日常学习同一套提炼+合并逻辑。
- 面板：蒸馏群友卡片加两个按钮——「翻一翻聊天历史」（看历史覆盖多长时间、谁说得最多，帮你判断该学谁）和每个目标上的「从历史学」。
- 日常整理时的学习照旧（读 chatlog 最近 3 天），历史学习是补充，不是替代。

实测本机：11 个会话、944 条群聊发言、跨度 11-05 14:02 → 11-06 16:48，最多的人 132 句。

### 修复：拆分子模块时漏 import，导致目的引擎每隔一分钟报 QUESTION_RE is not defined

1.3.49b 把 `purpose/engine.js`（2287 行）拆成子模块时，`seeds.js` 从 `drives.js` 导入了一长串名字，**漏了四个正则**：`QUESTION_RE`、`PLAN_RE`、`PROMISE_RE`、`DESIRE_RE`。它们在本文件里被当裸标识符使用，而裸标识符在 ESM 里被当成全局——加载时不报错，**只有真走到那一行才抛 ReferenceError**。

于是症状是「偶发」的：只有主人说了带问号的话（或提到计划、承诺、想要什么）才会走到那些分支。表现为目的引擎每分钟报一次 `QUESTION_RE is not defined`，群里安静时又自己消失，极易被误判成环境/缓存问题（我此前确实误判了一次）。

**同类问题一并修掉**：`modules/memory-privacy/index.js` 用了 `createMemoryBus` 也没 import（该文件一个 import 都没有）——它影响的是「记忆分层」的记忆写入工具，调用时会被 catch 成 `{ok:false, message:'createMemoryBus is not defined'}`，比前者更隐蔽（不报错、只是记不进去）。

**防复发**：新增 `test/no-bare-cross-module.test.js`——静态扫描全 `src`，找出「引用了某模块的导出、却没 import 也没在本文件声明」的地方（排除参数/解构/对象键等绑定位置，避免误报；只查全库唯一导出名，避免同名误判）。修复前它精确报出这 5 处，修复后 0 处。这类 bug 以后在测试阶段就会被拦住，不用等线上日志。

### 修复：蒸馏画像的逐字原话被证据条数覆盖（「- 「44」」注入 bug）

主人验证蒸馏效果时发现：注入文本里的「他的原话」渲染成了 `- 「44」`。根因是 1.3.60 给画像加 `samples`（逐字原话数组，few-shot 主信号）时，和 `putDistill` 里已有的 **`samples`（证据句数）** 字段撞了名——`{ ...merged, samples: 句数 }` 把原话数组覆盖成了数字。更糟的是旧测试断言 `samples === 20` 把这个行为锁死了（测试跟着 bug 一起错）。

- `putDistill` 的证据条数改存 `evidenceCount`，`samples` 只放逐字原话数组。
- 存量坏数据自愈：`normalizeProfile` 丢弃纯数字的 samples 条目（渲染和合并都不再把 44 当原话）；`putDistill` 读到数字形态的 samples 时认作条数并入 `evidenceCount`，不丢信息。
- 面板证据数改读 `evidenceCount`（兼容旧数字形态）。
- 已修好前学出的画像**原话已丢**（被覆盖不可恢复）——对目标重学一次（「从历史学」或等整理）即可补回。

### 修复：「从历史学」点了没提炼出东西（主人实测报告）

复现发现三个叠在一起的问题，都在蒸馏链路上：

- **证据被转发刷屏稀释**：目标群里有人一条分享卡片复读 14 遍，44 句「证据」去重后实际 30 句、其中还混着 `[分享卡片]` 这类纯转发垃圾行。模型面对一堆重复卡片自然判「证据不足」。`collectMemberLines` 现在**去重 + 滤纯卡片/纯链接**（日常整理学习同样受益），历史场景门槛相应从 20 降到 15 句（清洗后每句都是真话）。
- **回包被 token 上限截断**：画像要输出五段（原话+三类特征+他不会），`maxTokens: 800` 不够时 JSON 截半、parse 失败，而失败只报一句「发言太碎」把真实原因藏掉了。提到 **1600**，并且解析失败/判空画像现在都把**原始回包片段记进日志**——以后这类问题一眼能定位。
- **文案不再含糊**：「证据不够（说明清洗后差几句）」/「回包没解析成 JSON（记日志可重试）」/「模型判空画像」三种失败分开报。

「世界上另一个我」重学后仍会提示不够（去重后 14 句 < 15）——他在群里的话确实少，等多聊两天，或换群/私聊攒证据。

### 升级：防对聊从「全局计数」改成「配对预算」——第二回合就掐（主人批评乒乓规则孱弱）

乒乓规则要攒 8 条交替消息才报警，等它触发群已经刷花了。按业界做法重构判定单位（[OpenClaw bot-loop-protection](https://docs.openclaw.ai/channels/bot-loop-protection) 的 pair 预算 + [terraphim mention-chain](https://docs.rs/terraphim_orchestrator/latest/src/terraphim_orchestrator/mention_chain.rs.html) 的即时环路阻断 + Telegram 协议级思路的可行子集）：

- **新纯函数 `assessPairLoop`**：只数「我↔这一个对象」互相针对的来回轮数（真人插一句即重置）。**名单/名字已确认是鱼的：2 个来回（4 条）就停**；身份不明的 4 个来回才停（不误伤人机正常问答）。
- **按对冷却 30 分钟**（`pairCooldownMs`）：触发后**只有这一对**静音——它的 @ 不接（堵死「鱼叫人换豁免」的永动机）、它接话不接；群里其他人、别的 bot、主人全部照常。面板可读说明同步更新。
- 全局密度规则（连续/占比）保留作兜底，两者互补：pair 掐单点循环，密度挡群发刷屏。
- 参数全可配：`pairFishRounds(2) / pairUnknownRounds(4) / pairCooldownMs(30min)`。
- `dedupConvo` 从 distill.js 挪进 fish-guard.js（防刷屏工具归防刷屏模块，distill re-export 保持兼容）。

### 移除：「按头衔不理（防机器人互聊）」整条下线（主人拍板）

实际环境证明这条防线的两个前提大多不成立：**很多 bot 根本不挂头衔**；而且 QQ 普通成员的头衔字段在很多 OneBot 实现里压根拉不到（实测全群 titles 为空，防线静默失效还不报错）。头衔没挂 ≠ 不是 bot，这套判定从根上不可靠。

- 防 bot 互聊的职责整体移交给**鱼名单 + 乒乓规则**（上一条修复）：按行为判定，不依赖名字、头衔、权限。
- 想不理某只 bot：把它的 QQ 号填进群页「同类 bot 名单」（fishIds），它 @ 她、戳她、接话都会被拦。
- 删除 `src/chat/title-filter.js`、面板「按头衔不理」卡片、`/groups/titles` 路由、`titleFilter` 配置段（normalize 会清掉旧配置里的死键）。
- e2e 用例改为「旧键被加载层无视 + 普通群友链路无回归」。

### 修复：bot 对聊泉——三处防线都从缝里漏（主人实测：填了 QQ 号照样聊个不停）

群 111222333 里麦麦系 bot「某bot」跟她对聊十分钟。复盘发现三层防线各漏一半：

1. **头衔过滤**：她的 NapCat 接口拉到全群头衔为空（bot 不是管理就查不到/没挂），`title` 判定拿不到依据。
2. **鱼名单形同虚设的豁免洞**：555666777 明明已填进 `fishIds`、密度判定也确实拦过（日志「占比 60%，本轮不参与」），但下一条她**被这只鱼 @ 到**，「被直接叫到就豁免」不分 callers 身份——**鱼每 @ 她一次就把她从冷却里捞回去**，对聊泉永动机。修：叫人的这只如果被判定为鱼（名单/名字），豁免失效，照拦。
3. **对聊模式数不到**：旧规则②③数「连续鱼消息」，但 bot 对聊是 我→鱼→我→鱼 交替，永远不「连续」；④占比要几十条样本才够，等它抓到早聊疯了。新增**规则⑥乒乓**：与**同一只**鱼严格交替接话达到 8 条（4 轮）即拦截——纯行为判定，**叫什么名字、挂没挂头衔都无所谓**；真人插一句、或我自己连发都不算；阈值面板可改（`group.fishGuard.maxPingPong`，4~60）。

### 测试

- 新增 `test/fish-pingpong.test.js`（4 条）：名单 uid 命中、乒乓 8 条拦截、阈值下放行、真人穿插/同侧连发断链、hub 豁免接线。

### 重构：蒸馏画像与卡的模板按业界做法重写（主人质疑触发全网调研）

旧模板本质是「特征清单 + 原话行列表」，调研发现业界蒸馏一个具体的人是另一套结构：

- [SillyTavern 角色卡字段指南](https://sillycard.xyz/blog/st-fields-02-personality-and-examples)：`mes_example`（**一问一答示例对话**）是教「语气、节奏、称呼习惯」的最强字段——教的是**怎么接话**，不是说什么；personality 写「可观察行为」，是锚不是小说。
- [vox-machina 人声模板](https://github.com/Gabicus/vox-machina/blob/main/prompts/custom_voice_prompt_template.md)：独立的 SENTENCE ARCHITECTURE（句子怎么搭）、口头禅必须带**使用语境**（`"搞"（催办时用）`）、NEVER-use 词表、DO NOT 边界清单。
- Digital_Twin_Rag：few-shot 样例 **1~2 条足够**，明确「绝不逐字引用」，只校准 tone/cadence/vocabulary。

新画像字段：`exchanges`（从**真实群聊原文**挑 2~3 组一问一答，回答逐字）/ `syntax`（句子架构）/ `catchphrases`（口头禅+语境）/ `rhetoric`（修辞招式带例）/ `never`（从不用）/ `persona`（可观察行为锚）。小抄（renderDistillHint）与人设卡（renderStyleBlock）都按新结构渲染；**旧字段画像兼容渲染**，存量不白学。学习提示词同步重写：传入按 uid 标好「他：」的交错对话原文（dedupConvo 去过会话轮次重复注入），要求模型从原文里**选对话对**。

### 新增：蒸馏完成自动生成「语感人设卡」

小抄（contextFor 注入）终究是文末附件，权重打不过人设卡——人设卡（complete 模式）就是整个系统提示词，是模型眼里「我是谁」的最高权威。所以学成群友后，**把借来的语感直接写进那个人设卡层**：

- 自动生成一张**该群专属派生卡**（`persona-语感-<群号>.md`）＝ 底卡正文**一字不动** + 追加「【从群友身上借来的说话方式】」段（原话逐字、特征、他不会、不冒充边界），tags 标「自动生成」，人设页可见可查可切走。
- 该群的人设槽位自动指过去；但**只要主人给这个群明确指定过人设（哪怕和默认撞值），蒸馏绝不抢槽位**——接管判定只看「有没有手动表态」。
- 触发：每次学习成功（整理/从历史）自动刷新；面板加「写进群人设卡」按钮可手动重刷。多个目标在同群 → 同一张卡拼多个借用段。
- 底卡改了想跟进？点一次「写进群人设卡」重新派生。

### 改进：注入措辞——旧文案「劝退学习」了

主人实测「蒸馏完还是不像」，除了数据没修好（见上），机制上真问题：旧注入把「你不是他、别自称他、别冒用身份」放在**最后**且占近一半篇幅——模型读完记住的全是「别学」。现在行为指令前置（「照着他的节奏说话：句子长短、用词、标点、接话方式都向他靠」），边界压成一句收尾。期望也要诚实：蒸馏是**语感向参照对象偏移**（词汇、句尾、节奏），不是变成他——她的性格与基本口吻由人设卡定义，那是主人自己的领域，不该被画像覆盖。

### 测试

- 改掉锁死 bug 的旧断言；新增 2 条：samples 必须是原话数组 + 句数进 evidenceCount、存量数字 samples 的自愈（渲染/合并/条数继承）。
- 新增 `test/no-bare-cross-module.test.js`（2 条）：全库漏 import 扫描 + seeds.js 四个正则的回归断言。
- 新增 `test/session-history.test.js`（9 条）：路径编码、带前缀/括号名字的解析、无 QQ 号行不误判、群名过滤、zstd 与明文兼容、坏文件不致命、端到端扫描统计、找不到目录不抛、接线断言、真实数据冒烟。

## 1.3.62 补充（合并 PR #1）

- 合并 [@yaozy2020](https://github.com/yaozy2020) 的 PR：表情包尺寸动态放宽——静态默认 5MB、GIF 动图放宽到 10MB、长宽比容差放宽到 0.4~2.5、超大 GIF 跳过视觉描述防止上下文超时。相关旧断言按新阈值更新。
- 修复 1.3.61 的 /slang 路由 500（`getConfig` → `api.config`）；前端黑话本接口失败不再伪装成「白名单为空」。

## 1.3.62

### 修复：群黑话本接口 500，前端误报「群白名单是空的」

1.3.61 的 /slang 路由里读白名单用了 `getConfig()`——那是宿主作用域的名字，模块作用域里是 `api.config()`。结果接口每次都抛「getConfig is not defined」，前端 catch 后静默当成空列表，显示出误导性的「群白名单是空的，先在权限页加群」（实际白名单有 4 个群）。

- 变量名改正：`api.config()`。
- 前端不再吞错：接口失败会显示「黑话本读不到：<原因>」，不再伪装成空数据。
- 新增 `test/slang-route-regression.test.js`：全文件扫描禁止裸 `getConfig`（防同类错再犯）+ 前端错误可见性。

**需要重启 dsh web 生效**（这次改的是后端路由）。

## 1.3.61

### 修复：群黑话本不好用的三个问题

- **加群选择器**：之前所有群平铺在一页上，学多了根本没法看。现在是一个下拉框选群，一次只看一个群的词表；白名单里的群全部可选（还没学到词的群标「还没学词」，可以直接手填），选中的群显示可读群名。
- **学到什么看得见**：选中群后，这个词表的每条「词＝意思」全部列出，可以在文本框里直接改（一行一条「词＝意思」）再保存，也可以单条删。
- **记忆库「翻一翻」默认收起**：之前几百条记忆平铺，把整页拉得非常长。现在默认只剩一行标题（带总条数），点开才展开列表和搜索框；「手动加一条」等其余控件不受影响。

### 测试

- `test/slang-book.test.js` 补面板断言：群选择器、「翻一翻」默认收起。
- `test/batch-expand-and-privacy.test.js` 里「收纳不等于折叠」的旧断言按本次需求更新（1.3.61 之前的原则是「收纳但不折叠」，主人现在要求的就是折叠）。
- 黑话本的空态文案修正：接口失败不再伪装成「群白名单是空的」（那会误导去权限页加群），而是明确报「读不到 + 原因 + 建议重启」。

## 1.3.60

### 修复：蒸馏群友的提示词是拍脑袋写的，查了资料后重做

主人问「提示词对吗、真的有效果吗」，去查了公开研究和商业实现，确认上一版有三处硬伤。

**查到的依据**：
- [arXiv 2410.03848](https://arxiv.org/html/2410.03848)（用提示词让 LLM 模仿真人语言风格）：效果最好的做法是**把原文样本放进提示词**，只给「特征描述」不够；ToT（多写几版描述再投票）效果更好但成本高，暂不采用。
- [molroo 的 Speaking Style](https://docs.molroo.io/guides/expression/)：建议 **20~30 条样本**才可靠；profile 分词汇/结构/标点/语域；提取时可传 `otherMessages` 做对照，靠「他和别人不一样在哪」定位风格。
- [Style Extraction Prompt](https://gist.github.com/awinogradov/34ce4fd3fc70f15527bedbd1c9a6f602) 的「Test for misreading」：一条描述如果换成谁都能成立，就是废描述。这条方法我原来只在提示词里说了「不许写谁都能贴的标签」，没给模型可执行的自检动作。

**三处硬伤与修法**：

1. **只有特征清单，没有原话** → 模型没具体语言可仿，只能凭形容词猜。现在输出增加 `samples`（逐字摘 3~5 条最能代表他的原话，禁改写、禁补标点），注入时**原话优先**放在最前面做 few-shot，特征退居辅助。
2. **没有负向约束** → 通用聊天腔会渗进来。新增 `avoid`（他从不做的事，2~3 条，如「从不长篇解释」「从不说客套话/请问」），一并注入。
3. **没有对照** → 分不清「他的特征」和「这个群的特征」。学习时把群里**别人**的话也带上（不含他、不含她自己），提示词明确「用来对照出他跟别人的不同，不要学这些」。

**顺带修的两处**：
- 证据门槛 8 句 → **20 句 / 120 字**（对齐 molroo 建议），并且不再只看当天，改成**回看最近 3 天累加**——否则群聊不活跃时永远达不到门槛。
- 提示词加自检硬规矩：「每条在心里换成群里另一个人试一遍，换成谁都成立就删掉」「每条必须能在他某句原话里找到依据」。

**面板**：画像卡新增「他的原话」一行（带引号逐条）和「他不会」一行。

### 测试

- `test/distill.test.js` 扩到 10 条：门槛 20 句、原话优先注入、负向约束、自检规则、对照信号、samples/avoid 的解析与合并。

## 1.3.59

### 新增：蒸馏群友——指定某个群的某个人，学他的说话方式/性格/语气

上一版理解错了需求（做成了「学群里的黑话」）。这一版是真正要的东西：**指定某个群里具体的一个人当数据源，学他的说话方式、性格、语气**。

**和群黑话本的区别**：黑话本学的是**词**（这个群在用什么梗），蒸馏群友学的是**人**（这个人怎么说话、什么脾气、对谁什么态度）。两张卡分开。

**链路**：
1. 面板加目标（群号 + 他的 QQ 号 + 备注名）；
2. 每日整理时，把这个群当天**他本人说的话**捞出来（按 uid 过滤、时间正序），少于 8 句或总字数不足 60 就不学（学出来也是瞎猜）；
3. 一次模型调用提炼三类特征：style（句长/标点/口头禅/语气词/表情与 @ 习惯/一次发几条）、persona（脾气/幽默方式/在意什么/对熟人生人的差别）、tone（对不同场合的态度倾向）——提示词明确要求「具体到能照着写，不许写谁都能贴的标签，证据不足给空数组」；
4. 新画像与旧画像合并（新的在前、去重、每类上限 6/6/4 条），存 s.distill[group:<gid>#<uid>]，记证据句数与时间；
5. 她在那个群聊天时注入：「（你在向群里的「老王」学说话的样子——说话方式：…｜性格：…｜语气：…。可以顺着这个语感聊，但你不是老王、也不能替老王表态，别自称他、别冒用他的身份。）」

**硬边界**：学的是说话的样子，不是冒充这个人。这句写进注入文本也写进提示词——群里真有这个人的时候，被当成他本人是灾难。

**防浪费**：distillLearned[day] 记账，重启不重跑；memory.distill 开关可整块关掉（默认开，但没配目标就零调用）。

**面板**：心情与记忆页新增「蒸馏群友（学一个人的说话样子）」独立卡片——上方一行加目标（群号/QQ号/称呼），下方列出每个目标的画像（说话方式/性格/语气三行 + 依据句数和更新时间），可「不学了」（连带清画像）。

### 测试

- 新增 test/distill.test.js（9 条）：捞人、证据门槛、回包解析、归一合并、注入边界、提示词约束、目标增删去重、画像落库、全链路接线。

## 1.3.58

### 修复：黑话本会被相处经验覆盖（1.3.53 的存储设计错了）

主人问「加面板了吗」，查代码时发现比面板缺失更严重的问题：

1.3.53 把黑话写进 `insights['group:<gid>']`，和相处经验**共用 8 条槽位**。而 `reflect()`（相处经验提炼）每轮整理会**整体覆盖**那个数组，模型完全不知道【黑话】条目的存在 → 当天学到的黑话，下一次整理就被抹掉。加上面板只在「相处经验」里混着显示、标题还写「和这个群相处的经验」，等于既存不住也看不见。

**修法**：

- **独立存储** `s.slang[gid]`，各群一份、容量 12 条、同词更新解释（不新增）、新的在前。和 `insights` 彻底解耦，互不覆盖。
- **独立注入**：`contextFor` 里群聊单独给出「（这个群的黑话，听懂了就用、别硬套：面包片＝平民配装；石化流＝一套打法）」，不再混在「相处的经验」那行里。
- **独立面板**：心情与记忆页新增**「蒸馏群友（群黑话本）」独立卡片**（不再埋在「记忆库」卡片里——那样新功能几乎发现不了），开关就在卡片右上角，卡片内按群分组列出每个词和意思，可直接改（一行一条「词＝意思」保存）、可单条删；开关关着时卡片里给一行提示说明当前只统计不写库。

### 测试

- 新增 `test/slang-book.test.js`（5 条）：独立存储、**reflect 覆盖 insights 后黑话仍在**、12 条上限与排序、单条删除、面板接口与注入路径。
- `test/slang-learn.test.js` 的旧断言（写 insights）更新。

## 1.3.57

### 架构：hub 状态所有权重构（第三批模块化）

chat/hub.js 里 23 个内联 Map 状态是这次重构的真实障碍——不是文件行数，而是**同一份状态被十几个职责交叉读写**，按功能切文件只会把共享状态摊到更多文件里。所以先做「状态所有权」：把纯内存、单键（chatId/groupId）、有明确内联规则的状态剥出来，各自成模块。

**剥离了 14 个 Map（23 → 9）**：

| 新模块 | 接管的状态 | 收拢的规则 |
|---|---|---|
| `chat/interaction-state.js` | 小黄脸去重池、谁戳过她、谁最后说话、戳一戳节流、别处代发补话队列 | 20 秒戳一戳节流、`lastPoker \|\| lastSpeaker` 回退、补话只留 5 条 |
| `chat/group-state.js` | 消息缓冲、引用编号表、话题加入、说话/插话时间序列、群名、群成员缓存 | 40 条缓冲上限、1 小时时间窗、3 分钟话题、10 分钟成员缓存 |
| `chat/activity-state.js` | busy（这一轮在跑吗）、typing（QQ「正在输入」） | **4 分钟卡住保护只有一处实现**、6 分钟 typing 上限 |

**为什么留下 9 个**：`turnState` / `mounted` / `sessionToChat` / `toolDisposers` / `pending` / `quoteCache` / `stickerStash` / `lastTurnAt` / `reportTurns` 与会话生命周期、DSH agent 挂载、连发合并定时器深度耦合，剥离它们需要先把 `flush()` 整条链路拆开——那是另一批工作，混进来只会增加风险。这批先把**能独立测试的部分**拿出来了。

**收益**：3 个新模块 12 条独立测试覆盖了以前只能靠端到端 e2e 才能间接验证的规则（节流边界、窗口边界、缓存过期、卡住保护）。`hub.groupNames` 保持 Map 形态，外部 `features/memory.js` 的 `.get?.()` 无需改动。

### 测试

- 新增 `test/hub-state-modules.test.js`（12 条）。
- `test/token-guardian-fixes.test.js` 的 isBusy 断言跟上新导出形态。

## 1.3.56

### 改进：remember 提示词给了「将来自己」这个读者

设身处地推演她的 4 个输出字段：feeling/comment/share 三个都是即时消费（发评论、发主人），唯一长期字段 remember 却从没被告知「这条记忆将来什么时候被翻出来、给谁看」——所以模型写出来的要么是情绪截图（「太戳我了」，戳什么？），要么是内容简介（「该视频介绍了…」，那是摘要不是记忆）。

- B站/抖音的 remember 提示词补上受众设定：这条是写给你将来自己的——主人问「你最近看啥了」、群里聊到相关话题时靠它想起。写「真正让我停下来注意的东西」：具体细节、戳到我的原话、以前不知道的事实、或它和我已知事情的连接。
- 明确两个反面示例：别写成视频内容简介（那是摘要不是记忆）；别只有情绪（没有信息量）。没有值得记的就空字符串，别硬凑。

### 测试

- 新增 `test/memory-remember-audience.test.js`：受众设定与反面示例的源码锁（防止将来提示词回退），出处标题的既有修复一并锁定。

## 1.3.55

### 修复：她的浏览记忆「不知道看了什么」

主人指出：现在记忆里只剩「在B站刷到了点东西，她的想法：……」——看了**什么**没记，两周后她自己和你都对不上这条说的是哪个视频。1.3.40 去流水化矫枉过正了。

- **B站与抖音的记忆条目带出处**：`看了《视频标题（截30字）》，她的想法：……`；知识条目带前缀 `（来自《标题》）…`。标题只作出处，UP主/播放量/分区那些真流水仍然不记，正文依旧是她的判断。
- **抖音顺带补上 ephemeral**（1.3.52 只改了 B站，这里漏了）：想法条目同样降权 0.3 + 快速淡出。
- 知识正文截断 200→180 字（给出处让位）。
- `test/memory-no-browse-log.test.js` 的源码锁从「不许出现标题」改成新契约：**标题只许作为出处挂在她的话后面**，不许有无出处的裸标题流水；`bili.test.js` / `douyin.test.js` 断言同步更新。

## 1.3.54

### 修复：每日上限输入框把小数放大

1.3.47 的输入过滤用「先删掉所有非数字字符」——用户输入 `3.7`（想要 3），小数点被滤掉后变成 `37`。
修正为按小数点切分：整数段过滤后取整，`3.7 → 3`、`0.5 → 0`、`12.9 → 12`，纯字母/空输入维持 allowEmpty 语义。其余行为不变（0/留空沿用主动搭话、超上限夹住）。

### 测试基建

- `add 性能` 用例标注 `skip`：2026-11-06 对照实验已证实旧代码同样 5~26ms 波动（NAS fsync 抖动），本机跑必假阳性。设 `CI=1` 环境变量时才执行。

## 1.3.53

### 新增：蒸馏群友——每日群黑话提炼进记忆库

按「2+3 组合」方案落地第一阶段：整理时顺带从每个群的聊天里学黑话，学到的写进「和这个群相处的经验」。

**链路**（每群每天一次模型调用，几百 token；没候选就零调用）：

1. **新词发现（纯本地，零成本）**：`src/features/slang-discover.js` 对当天群聊流水跑 tokenize 词频统计，与常用词白名单（寒暄/代词/语气词/平台词/她自己的人设词等约 300 个）求差，挑出高频候选词，每个候选带 2 条原句采样。
2. **模型提炼**：候选 + 最近群聊记录交给一次模型调用，只判断「是不是这个群真在用的黑话/梗/称呼、什么意思、怎么用」，最多 6 条，没有就输出 `[]`。
3. **落库与注入**：写进 `insights['group:<群号>']`（和相处经验同一套存储）——`contextFor` 注入路径、面板「相处经验」卡、删改接口全部自动生效，条目带【黑话】前缀便于辨认。

**防浪费**：`slangLearned` 记账（哪天哪个群提炼过），重启/重放日志不重复花调用；`memory.slang` 开关默认关，面板「心情与记忆」页打开才生效。

**第二阶段（实时夹带）暂不做**：先观察两周提炼质量——面板相处经验里看黑话解释准不准、她说群聊时用不用得上，再决定要不要在 recallHint 里加「命中黑话词时把解释塞进当轮上下文」。

### 测试

- 新增 `test/slang-learn.test.js`（4 条）：候选挑选与白名单、样本不足保护、接线与默认关、insights 落库形态。

## 1.3.52

### 修复：B站浏览把长期记忆库刷成「流水账」

主人拿一条真实记忆开刀（「能看每个专家烧多少 token 太戳我了……」），追查后发现规模性问题：

- 每天最多 6 轮 × 6 视频，每个视频写 2 条（「她的想法」+「知识」）→ **理论上限 72 条/天**；
- 实测线上库 35 条里 34 条是 B站来源（97%）——聊天里真正该记的人和事反而被淹没；
- 检索污染：「在B站刷到了点东西，她的想法：」这个固定前缀 tokenize 后参与打分，拉低命中质量；
- 遗忘曲线对这个流量太慢：importance 0.38 的条目要 ~53 天才会被真正忘掉。

**修法（三处）**：

1. **想法条目降权 + 短寿**：`addEvent` 时 B站「想法」类 importance 0.38 → 0.3，并打上 `ephemeral: true`（临时记忆标记）。
2. **ephemeral 条目快速淡出**：遗忘曲线对 ephemeral 条目 τ 减半——14 天进模糊档（普通条目 14 天还是 vivid→clear 之间），21 天进 trace 档且 `shouldForget` 直接可忘（普通条目要 ~50 天才到这一步）。被想起过的条目 τ 变长，热过的梗不会秒忘。
3. **知识条目收敛**：`remember` 只在「结论本身可复用」时写（提示词里已经这么要求），并在 add 的去重判定前加 B站来源的相似度收紧（0.6 → 0.5，同一个视频的二次提炼更容易被合并而不是新增）。

### 遗留决策（主人拍板）

- 现库里已有的 34 条 B站记忆：不批量删（里面确实有被 recall 命中过的知识条目），靠新遗忘曲线自然淡出；主人想手动清可以在面板按「B站」标签删。
- 「想法」条目是否干脆不写：主人说的是「一点有用消息跟经验都没留下来」——但实测 11/20 条 B站记忆被 recall 命中过，说明检索路径真的在用。本轮先做降权+短寿，观察两周 recall 命中质量再决定去留。

### 测试

- 遗忘曲线的 ephemeral 分支用例（写后 14 天淡出 vs 普通 53 天）。

## 1.3.51

### 修复：两三行的正常聊天分行被当成排版，一半概率粘成一条

线上实锤：她回「今晚刚见证教程没捂热号先凉，你说呢\n不如先吃饭，别赶着送人头」，
两句话是不同话题，本该两条发出，实际粘成一条带换行的消息。

根因有两层叠加：行分类阈值 15 字太紧（行 1 正好 17 字，被判成「长文排版」），
而长文排版的换行是 soft 边界——mergeUnits 里 `rand() < 0.45` 才断，一半概率整段粘发。
15 字阈值是给「每行都是极短句」设计的，漏掉了正常聊天里最常见的一行一句话（16~30 字）。

- 行分类改成：**行数 ≤3 且每行 ≤30 字 = 聊天分行（hard，必断）**；行多或行长（>30 字/行）才是排版长文（soft，能不拆就不拆）。指标汇报（4 行起、行长）照旧整段发，行为不变。
- 新增事故回归用例 + 三行 16~30 字变体。
- 内部函数 `segmentUnits` / `mergeUnits` 加了 export（纯函数，方便单独诊断；主行为无变化）。
- **回归修正（同日）**：上面的行数限制把「7 个超短行」误判成排版（a/b/c/d 被粘发）。最终口径分三档——**短行**（≤15 字）不限行数一律 hard；**中行**（16~30 字）≤3 行 hard；**长行**（>30 字）或中行超 3 行才 soft。全部用例（事故原文、7 超短行、4 行汇报、编号列表、三中行）对齐。

## 1.3.50

### 文档：修掉两处会误导人的漂移

- README 不再教主人用 /unlock：security-lock 模块已按主人要求下线，指令速查表删掉该行，模块清单改为明确标注「已移除」并说明工具审批的现行路径（/approvals + 通过/拒绝）。
- token-guardian 的描述改为实际行为：应用层外置压缩（ask 摘要 + resetChat + api.context 注入 + 摘要写回流水），不碰宿主 compaction 引擎。目录树同步。

### 性能

- 索引缓存补完失效路径：indexFor 本来就有按 rev 的缓存，但两处写入漏 bump rev（add 新增分支、consolidate 的遗忘/模糊分支），缓存会照旧命中旧索引。补齐后写入路径 100% 失效缓存；顺手把缓存检查提到 load() 之前——稳态检索不再做整库深拷贝，2000 条库上 recallHint 从 ~3ms/轮降到 0.09ms/轮（实测），写后首轮重建 3.95ms 保持不变（这是增量失效模型的正确成本）。
- 聊天流水滚动保留：之前只在「整理关着」的分支清 14 天前的文件，开着整理反而永远不清。现在 tick 两条路径都清，保留天数 chatlog.keepDays 可配（默认 30 天，下限 14 天——整理只用 2 天、token-guardian 翻得更深）。

### 安全：danger.js 编码/变形绕过

- 新增解码探测层：明文规则判完后，把命令里的 base64 / hex（\x..、连续 hex 串）/ 反斜杠插空 / 空引号拆词还原出来，再喂同一套规则判一遍。echo cm0gLXJmIC8= | base64 -d | sh、\rm -rf /、r''m -rf / 这类变形不再漏网；命中的标签标注「（编码/变形绕过）」。还原文本只做判定，绝不执行。
- 补 pwsh 高频绕过规则：iex/Invoke-Expression 本体（变量中转 $d=iwr…; iex $d 不再漏）、-ep/-ExecutionPolicy Bypass|Unrestricted、-w hidden/-WindowStyle Hidden；bash 侧补 base64/openssl/xxd/printf -d | sh 管道执行。
- shutdown 规则收紧：shutdown --help 这类只看帮助的不再误拦（/s、/r、-h、-P、Stop-Computer 等真实关机参数照拦）。
- 误报压力测试：解码类、curl/wget 单独下载、正常 pwsh、日常开发命令全部放行。

### 测试

- 新增 test/danger-bypass.test.js（5 条）：明文照旧、base64/hex 管道、解码探测、pwsh 绕过、正常命令零误报。
- 新增 test/memory-leak-regression.test.js（5 条）：人物小档案跨域、无 scope fail-closed、scopeOf 未知类型落私有域、global/群域可见性、主库 recall fail-closed（把泄漏事故的路径钉死）。
- 新增 test/token-guardian-concurrency.test.js（3 条）：per-chatId 锁结构、busy 标记、摘要写回前置条件。
- 全量 1128 条通过。

### 审查意见里未采纳/暂缓的项

- #6 state/summaries 迁 SQLite：暂缓（每聊天几十字节、5 条消息落一次盘，收益不值复杂度；上一轮已说明，维持）。
- #8 热重载安全面：modules 目录已限制在数据目录内、模块由主人在面板显式创建/管理，README 部署注意事项待下一批文档整理时一并补。
- #9 模型切换不重置会话：这是「保留历史换模型」的刻意设计（换模型丢上下文更伤），且模型切换已有 per-chat 粒度。若主人想要「换模型同时清历史」，面板操作顺序：先 /reset 再切模型。暂不改默认行为。
- #10 edge-tts 降级链：Linux 部署目前以 QQ 语音条为主路径，RVC/edge-tts 是可选增强；等真有 Linux 语音需求再补降级链。

## 1.3.49b

### 架构：大文件按职责拆分（第一、二批）

对外接口零变化：所有 import 路径、具名导出、行为完全不变，测试与调用方一行没改。

**purpose/engine.js（2287 行 → 门面 80 行 + 10 个子模块）**：本就是零 I/O 的纯函数库，按职责拆进 `src/purpose/engine/`：

| 子模块 | 职责 |
|---|---|
| shared.js | 常量与小工具（MINUTE/HOUR、clampInt、clip、hashId、tokenSet…） |
| clock.js | 时间与安静时段 |
| config.js | 配置归一化 |
| state.js | 状态层（建态/归一/排程/tick 评估/结局结算/修剪） |
| materials.js | 素材选取 |
| similarity.js | 文本相似度与去重 |
| drives.js | 需求/情绪/人格分析（PURPOSE_NEEDS、DEFAULT_DRIVES 一族） |
| goals.js | 目标层（观察、假设、反馈、修剪） |
| seeds.js | 决策层（挖种子、选目的） |
| prompt.js | 发言层（拼提示词、解析备忘、待续、面板摘要） |

engine.js 变成 barrel（re-export 全部 60 个具名导出），`module.js` 与测试的 import 一字未动。

**features/memory.js（1431 → 1165 行）**：275 行纯函数层拆到 `memory-core.js`（配额/切词/BM25 索引与检索/相似度/时间文案/清晰度与遗忘/回执解析），memory.js 保留状态与副作用（createMemoryStore）并 re-export 全部名字。

**未动的两个**：chat/hub.js（2123 行）——内部 Map 状态（groupBuf/quoteCache/turnState 等）被所有职责交叉读写，拆分要先做一轮「状态所有权」重构，混在本次改动里风险过大；pet/index.js（2280 行）——setup 闭包状态同理。这两个放在下一批，独立成单一目的的 PR。

### 拆分过程修掉的隐患

拆分暴露了两组此前「恰好同文件才没炸」的隐式耦合，已在子模块间显式 import：`enrichMaterial`（挂在 drives 区间却只被 materials 使用）、`clamp01`/`tokenSet`/`hashId`（三处共享的小工具收进 shared）。另外给 engines 子模块的导入做了一次静态扫描（未定义标识符检查），运行时全模块加载 + 全量测试双验证。

### 性能核查（测试暴露的虚惊）

`add 性能` 用例在本次全量里偶发失败（13~26ms/次 vs 阈值 8ms）。用拆分前备份代码（1.3.42 基线）同机对照 6 轮：旧版同样从 5.4ms 抖到 25.7ms，两版分布完全重叠——波动来自宿主 NAS 磁盘的 fsync 抖动，不是回归。该用例的阈值在 NAS 上本就不稳，后续可以考虑把断言放宽或挪到 CI 固定环境。

### 测试

purpose 26 条、memory 35 条（含 SQLite）+ 全量 1118 条通过。

## 1.3.49

### 面板接口前缀跟着挂载路径走（飞牛 App 里「面板读不到插件」的根因）

飞牛 App 从网关进 DSH 时，整个 DSH 被挂在 `/app/Harness/dsh/` 子路径下（页面里注入了 `<base href="./">`，dsh 自己的客户端全用「去首斜杠」的相对路径）。面板半边却把接口前缀写死成 `'/qq-hub/api'`，请求于是掉出挂载点，打到门户根（`http://<nas>:5666/qq-hub/api/state`），拿回来的是飞牛自己的 404 HTML；`r.json()` 解析失败，iOS/Safari 只会抛一句 `The string did not match the expected pattern.`，看着像插件没装上，其实宿主一直在正常跑。

- 新增 `apiBaseFrom(document.baseURI)`：按页面被挂载的目录拼绝对前缀 —— 直连端口（站点根）仍是 `/qq-hub/api`（行为不变），子路径挂载变成 `/app/Harness/dsh/qq-hub/api`；`about:blank` / 非 http(s) 页面退回根路径，和以前一样。头像、表情、截图、`modules/panel.js` 都走同一个 `API`，一起修好。
- `r.json()` 换成 `readJson()`：服务器回 HTML / 空响应 / 401 文本时，消息里带上 `HTTP <状态码>：<正文开头>` 和实际接口地址，不再只剩 Safari 那句看不懂的 TypeError。
- 新增 `test/client-api-base.test.js`（5 条）：站点根、`/app/Harness/dsh/`（带/不带尾斜杠、带 hash、带 index.html）、解析不出 baseURI 的兜底，以及非 JSON 响应的报错文案。
- 验证：本机用 13999 端口复刻 `/app/Harness/dsh` 子路径挂载，面板在 Chromium 里跑到 READY（概览数据、在线状态都有）；直连 13080 的旧用法同样 READY。

### 记忆库：某个作用域超过配额时 add 直接崩（`TOTAL_CAP` 没导入）

1.3.48 把纯函数层拆到 `memory-core.js` 时，`TOTAL_CAP`（全库兜底上限 6000）留在了新文件里却没导出，`memory.js` 的 `evictIfNeeded` 却直接引用它。于是任何一个作用域超过自己的配额（全局 500 / 群 400 / 私聊 300）的那一刻，`add` 就抛 `ReferenceError: TOTAL_CAP is not defined`——新记忆写不进去，日志里只有一句看不懂的错。现在 `memory-core.js` 导出、`memory.js` 导入，口径一致。

- 由 `test/memory-sqlite-store.test.js` 的 3000 条用例发现（先报 ReferenceError，修好后才是性能断言）。

## 1.3.48

### 记忆总线：三轨收成一口

排查确认记忆确实曾经三轨并行：主库（features/memory.js，SQLite 存储）、memory-privacy 自己的 scoped.json 平行库（P0-4 已迁移停用，代码却一直留着）、memory-sqlite（其实是主库的存储层，不是独立轨道）。线上 scoped.json 已是空库（迁移完成），但那段死代码让「加一个记忆源」永远要先纠结写到哪边。

- 新增 `features/memory-bus.js`：`add / addEvent / recall / listFor / recentEventsFor / list / remove` 统一入口，作用域判定（`scopeOf / visibleScopes / isVisible`）以 memory-privacy 导出的纯函数为唯一真相。主库不在时写操作明确失败、读返回空，不静默丢。
- memory 模块返回值叠上总线：其他模块 `api.use('memory')` 从此走统一入口；面板/管理路由继续直连主库的管理接口。`bus.recall` 透传主库语义（无 chat 无 scopes = 主人全库路径），heybox 预览等依赖该行为的调用不受影响。
- memory-privacy 里停用的 scoped.json 代码（add/load/save、migrateIntoMain、`/clear-scope`、`/delete` 路由、stats 里的旧字段）全部删除；面板的「清空分层/清空主库」双按钮收成一个「清空本分区」。
- 模块头部注释重写：本模块职责 = 作用域口径的唯一真相 + 隔离开关 + 面板。

### 报告路径：查数据整条排版，聊天照旧活人感

之前判定锚的是「输出长不像报表」，同一份 RSS 资讯带小标题就整段、不带就被切碎，结果不可控。现在锚「这一轮在干什么」，三层信号：

1. **显式标记（主信号）**：输出协议新增 `<report>…</report>`（和 `<voice>`、`<sticker>` 同一套机制）。提示词写明：主人让查/拉/列/找时整份结果用 `<report>` 包住，里面正常换行、空行、编号排版；标记外照常说一句人话开场。parseReply 在 `|||` 拆分**之前**摘出报告体当一条整段气泡（不参与条数上限，数据不被截断），忘写闭合标记也从开标记到结尾算报告。
2. **工具事件兜底**：hub 监听 `tool/call`，这一轮调过内容型工具（`rss_read`、`bili_watch`、`heybox_feed/watch/hot`、`douyin_watch/recent/browse`、`qq_draw_image`、`qq_song_cover`）就算报告轮，忘了写标记也整段发；记忆/管理型工具（`recall_memory`、`qq_chat_history` 等）刻意不在列。`turn/end` 清掉，只管一轮。
3. **structuredReport 保留**：没标记没工具、但输出确实长得像报表的，照样整段发（原有第三层兜底不动）。

### 测试

- 新增 `test/report-path.test.js`（7 条）：三层信号各自的判定、标记内外混合输出、未闭合标记、hub 接线（tool/call 监听、turn/end 清理、工具清单）。
- 记忆相关 7 个测试文件（61 条）+ modules（22 条）+ bili/heybox/reply/e2e 全部通过。

## 1.3.47

### 目的引擎：每日上限允许留空（留空/0 = 沿用「主动搭话」）

- 面板上目的引擎的「每日上限」原来清不掉：数字框带默认值兜底，清空的瞬间又被顶回来。现在允许留空——空值原样保存，输入框显示「留空 = 沿用 N」的占位提示。
- 口径改齐：**只有填了大于 0 的数字才用目的引擎自己的上限**；0、留空、未设都沿用「主动搭话」页的 `maxPerDay`（原来是 `??` 判空，面板存下来的空字符串会绕过它，被 `Number('')=0` 变成「今天不发」——和文案说的完全相反）。
- 输入校验：非数字内容自动过滤（只留数字），`min≥0` 的框取整，超上限夹住；其他模块的数字框行为不变（不声明 `allowEmpty` 就维持原样）。
- 下方小字说明同步：`0 或留空 = 沿用「主动搭话」页的次数上限；填大于 0 的数才用这里自己的上限`。
- 引擎语义不动：`dailyMax=0` 在引擎里本来就是「不限次」；沿用进来的值照常生效。

### 测试

- 新增 `test/purpose-daily-limit.test.js`（6 条）：覆写口径（>0 生效 / 0、空串、未设沿用）、speakUp 未配时退默认、面板 allowEmpty 与非数字过滤、文案口径。

## 1.3.46

### 分层记忆弹窗：读得清、定位得到、能复制

- 弹窗正文改成 `#e8e8e8`、底部时间/来源元信息改成 `#b0b0b0`：深色卡片上对比度够读了。
- 单条记忆 hover 高亮（`rgba(45,49,58,.95)`），扫一眼就知道在看哪条。
- 每条右下角新增「复制」：一键复制本条记忆，成功后按钮短暂变成「已复制」+ toast 提示。
- 右上角「关」按钮补 hover 反馈（透明度提亮），不改原有样式。
- 卡片圆角、尺寸、布局都不动，整体仍是深色。

### 预算守门员：压缩不再丢更早的对话

对着代码和线上数据把外部审查提的 12 条逐条核了一遍，P0 三条全部属实，已修：

1. **连续压缩丢摘要**：压缩输入原来只从 chatlog 拼原文，第二次压缩时第一次摘掉的那段聊天彻底丢失。现在压缩输入开头带上上一份摘要（作为「上一份检查点」让模型合并），原文吃剩余预算，总输入仍有上限。
2. **摘要 7 天过期后失忆**：过期只影响注入，历史已压缩、chatlog 保留 14 天但没有重建机制。现在压缩成功后把摘要以她的名字（who=bot、带【更早聊天的摘要】标记）写回 chatlog——下次压缩天然带上它，和第 1 条双保险；每日整理（memory consolidate）跳过这些摘要行，不会把摘要再「记」成长期记忆。
3. **压缩没有并发锁**：30 秒轮询和面板「现在压一次」可能同时压同一个聊天。现在 per-chatId 一把锁（busy 集合），重复请求直接拒绝并说明，不同聊天互不挡。

P2 也修了三条：摘要指令补上「旧摘要要合并成一份、最后一条用户发言按原意保留、分清谁说的、整段文字不要列表」（对齐 DSH checkpoint 口径）；`no-reset`（会话暂时归档不了这类暂时性失败）冷却从 2 小时降到约 10 分钟，真打过模型的失败仍吃完整冷却；空闲判定现在会问 hub `isBusy(chatId)`，她正在生图/翻唱/跑工具时不会把正在工作的会话拦腰压缩。

### 其余建议的核实结论（未改动）

- **估算偏差 5~9 倍 / latestByChat 只在内存**：部分过时。代码已有「优先用 session/usage 真实值、字符估算只是兜底」的逻辑，重启后等新流量自然恢复是明确取舍；把真实用量落盘要重新考虑「入向 0/骤降不覆盖大值」的防污染逻辑，收益不值得这个复杂度，暂缓。
- **阈值全局、没有 per-chat 覆盖**：属实但影响有限——真实用量接管后，冷聊天本来就到不了阈值，「压得太勤」更多是估算时代的旧问题。需要时再给 `threshold` 加 overrides。
- **状态 JSON 全量写**：属实但量小（每聊天几十字节、5 条消息才写一次），SQLite 迁移现阶段是过度设计。
- **面板只列 30 个聊天、无摘要预览**：属实，低优先级；摘要写回 chatlog 后，主人本来就能在「聊天记录」里看到每份摘要。
- **摘要沉淀进记忆库（archive 层）**：不建议直接照做——摘要写进主库会按作用域隔离，反而不如现在的「写回 chatlog + 常驻注入」直接；而且压缩摘要里有大量过程性内容，不适合当长期记忆。等真有「记忆移植」需求时再评估。

### 测试

- 新增 `test/token-guardian-fixes.test.js`（6 条）锁住上面的修复。
- `test/token-guardian-single-summary.test.js` 的断言跟上新文案。

## 1.3.45

### 时间感知：每轮一行中文时间锚 + 群聊每条消息的相对时间

现象：她两小时前叫主人去睡觉，主人两小时后再回一句，她还当是刚才。

查下来不是「没注入时间」——DSH 的 `@deepseek-ai/dsh-time-context` 三个 preset 都挂着，会话日志里也能看到注入记录。真正的问题有两个：

1. **默认 10 分钟才刷新一次**（`refreshIntervalMs` 默认 600000）。实测这个群 19:42:20 注入一次后，19:42:58、19:50:51 两条消息都没有新时间戳，她手里还是 19:42 —— 连续聊天时「现在」是冻住的。
2. **消息本身没有时间戳**。她看到的是「某某：快去睡觉」，和「刚刚」没有区别；那行英文 `Elapsed …` 又埋在提示词末尾，容易被当成噪音。

改法：

- 每轮自己加一行中文时间（`src/chat/clockline.js`，现算、不走缓存），私聊放在「【私聊】某某(QQ号)：」那行下面
  （来源行仍然是第一行，插件里所有认 `/^【私聊/` 的地方都不受影响），群聊放在「刚才新说的」标题行下面：
  `【现在】11-05 22:03（周四）｜距上一条消息 2 小时 7 分钟`
- 群聊每条消息标相对时间：`[1] 主人（2 小时前）：快去睡觉`（一分钟以内不标，免得满屏「刚刚」）。
- 「上一次交给她是什么时候」存进 `sessions.json` 的 `lastTurnAt`，重启之后照样算得出来。
- 三个 preset 的 `time-context` 配上 `refreshIntervalMs: 60000`：DSH 那份也不会再陈旧。
- 规则里加一句：看这行判断现在几点、这句话隔了多久，别把很久以前的话当刚说的。

### 测试

- 新增 `test/clockline.test.js`（5 条）：间隔中文写法、时间行格式、相对时间的阈值、接线位置、`lastTurnAt` 落盘。
- e2e 新增两条：私聊把她上次收到消息的时间拨回两小时 → 提示词开头必须是「距上一条消息 2 小时」；群聊的时间行要紧跟在标题行下面。

## 1.3.44

### 按聊天换人设：从「追加覆盖块」改成真正的替换

以前给某个群/私聊指定专用卡时，插件是往提示词里**追加**一块：

```
【本聊天专用人设：X】
这个聊天里你用的是下面这一套，不是通用设定。历史里若出现更早的【本聊天专用人设】段落……全部作废……
```

而系统提示词开头那一份仍然是全局卡。于是同一个提示词里有两套人设同时在场，模型只能自己仲裁谁说了算；这块还跟着用户消息每轮都带一遍，历史里越攒越多。

- 现在改成**遮蔽**：在这个 agent 的作用域里用同一个变量名 `{{qq_hub_persona}}` 再注册一次，scoped 覆盖 global（DSH `systemPrompt.variable` 的作用域语义）。整份提示词从头到尾只有一套人设，覆盖块彻底不生成。
- 面板行为不变：还是在聊天设置里给群/私聊选卡；卡的内容改了下一轮就生效（provider 每轮重读文件，和全局人设一致）；卡被删掉会自动退回全局卡。
- `host.js` 不再注入那块覆盖内容，`contextProviders` 只剩模块给的记忆/近况这类上下文。
- 专用卡也走模块的 `persona` 改写钩子（以前只有全局人设有这一段），扩展模块改写人设时两边行为一致。

### 测试与文档

- `fake-dsh` 支持 agent 作用域变量遮蔽，和 DSH 同语义。
- e2e 新增一条：给群 560 指定测试卡，断言那一轮的 persona 只有专用卡、不含全局卡，上下文里也没有「本聊天专用人设」块。
- README 的人设卡模板里那段「条目之间必须空一行留出阅读呼吸感 / 【加粗中文括号】标注 / Emoji 点缀」同步成 1.3.43 的反报表口径 —— 模板正是各张卡里那条老规则的来源。

## 1.3.43

### 分条：删掉模型断句，只剩规则一个权威

- 删掉「多问一次模型让她挑断点」（`src/chat/llm-split.js` 整个模块）以及面板上的「长回复让她自己挑断点」开关，老配置里的 `reply.llmSplit` 残留会被丢掉。
- 原因：那是第二个判断分条的地方。1.3.38 之后「模型给的断点直接当最终气泡」，它断歪了没人拦；而且断句是在发消息前 `await` 的，免费中转一卡，整条回复就跟着卡住发不出去（文档写着「超时退回规则」，代码里其实从来没实现过超时）。
- 现在分条只有一处判断：规则。她怎么写，就靠提示词教。

### 说话的样子：把「活人感」写扎实

- 共享规则新增【怎么说话：像人在打字】一节，第一次把 `|||` 的分条契约写进提示词：一条消息说一件事，想接着说就写 `|||`；换行和空行只是排版，不能拿来分条。以前这个契约只写在代码注释里，人设卡没人教她，于是她只会糊成一坨、规则再按句号硬切。
- 新增活人感口径：每条都得是完整的一句话（不许半句甩一条）、用嘴说话不要写文章（不要「首先/其次/综上」）、不客服腔、先有反应再讲内容、会接话而不是每句都答完。
- 反报表规则并进同一节：不【小标题】、不空行排版、不逐行罗列指标、不堆 emoji 装饰；要讲清单就「1. … 2. …」平铺在一条里。
- 群聊新增【群里怎么说话】：比私聊更短（一般一到三条），接的是大家正在聊的这件事，不是上一条消息的字面。
- 人设卡 `dafeiyu.md` 里那条「条目之间必须空一行留出阅读呼吸感，标题用【加粗中文括号】标注，用 Emoji 点缀」清掉了——1.3.38 说删过，实际只改了共享规则，卡里的这条一直是报表腔的源头（数据目录里的同名卡一并改了，改前有 `.bak` 备份）。

### 文档与测试

- `docs/回复分条.md` 的「模型断句」一节改成「为什么不做模型断句」，写清三条原因和现在唯一的权威在哪。
- 新增 `test/talk-rules.test.js`（7 条）：守住 `|||` 契约、活人感口径、群聊口径、人设卡不教排版，以及「代码里不许再把分条交给模型」这条回归。

## 1.3.42

### 工作区：补上列出与删除的接口

- 新增只读接口 `/qq-hub/api/workspaces/list`，返回宿主里注册的工作区、路径与会话条数。
- 新增 `/qq-hub/api/workspaces/delete`，按 id 删除工作区登记；删除前会先把还挂在该工作区里的 QQ 会话收掉，避免会话找不到落脚点。文件夹和会话日志按宿主规则保留。
- 用于清理 1.3.41 之前按聊天建出来的「QQ Hub」子工作区。

## 1.3.41

### 工作区：不再按聊天分目录

- QQ 会话默认共用同一个工作区，不再给每个群、每个私聊各建一个子工作区，宿主的「工作区」列表不会随聊天数量增长。
- 跨聊天串台的源头是 dsh-soul 的项目级记忆，那个已经停用；群聊和陌生人会话本来就没有文件工具，共用工作区不会互相看到文件。
- 需要按聊天隔离时，可以在配置里打开 `workspacePerChat` 恢复旧行为。

## 1.3.40

### 记忆：各模块写进去的浏览流水改成「她的想法」

- B 站、抖音自动刷到的视频，不再把视频标题写进长期记忆；只记她刷完之后的判断，没有判断就不记。
- 自动评论、自动回复、点过赞的记录里也去掉视频标题，只留她说过的话。
- 别人发来的视频只记「看了别人发来的一个视频」，标题不进长期记忆。
- 她自己写下的结论打上「知识」标签，长期保留。
- 她自己的作品照旧记：在小黑盒发帖、按提示词画图、唱歌、改签名、换头像。
- 小黑盒逛完的见闻改成「看到这些」，仍按收获记。

## 1.3.39

### 记忆：按条注入、不再腰斩，学着记「谁说的」和「看来的知识」

- 注入预算改成按条收：条数和字数都可配（默认 8 条 / 600 字），放不下就少放一条，不再把记忆正文按 300 字从中间切断加省略号。
- 单条记忆超长时按句读收尾，实在没有句读才用省略号，避免出现半句话。
- 记忆正文一条一行注入，不再用分号压成一整段。
- 提炼提示词重写：明确要记「从看过的内容里学到的可复用知识」（结论 + 适用条件 + 出处），明确不记「今天看了什么」这类浏览流水。
- 每条记忆必须写清是谁说的、关于谁，禁止用「有人」「群友」这类模糊主语，转述要写清转述关系。
- 记忆写成人话，一条 30 到 60 字，带一个具体细节；不再按字段格式写。

### 发送：真报表整段发，技术说明按段落发

- 「整段发」的判定收紧为：两个以上【小标题】，或者三行以上短条目的编号清单。
- 带路径、代码、行号的技术说明不再挤成一条巨块，按空行段落各发一条，段落内不拆。

## 1.3.38

### 修复：聊天里像报表的问题

- 人设提示词里原有一条「小标题用【加粗括号】标注，条目之间空一行，用 emoji 点缀」的排版要求，这是她把额度汇报写成表格状小标题的直接原因，已删除。
- 新增反报表规则：聊天里不要用小标题、不要空行排版、不要堆 emoji 装饰、不要逐行罗列指标，汇报数字和结论用一两句口语说完。
- 排版型内容（两个以上【小标题】，或三行以上逐行短指标）不再送模型断句，整段发一条，避免拆成碎片。
- 模型给出的断点直接作为最终气泡，不再回炉交给规则二次拆解。
- 模型断句的提示词补充约束：一次 2 到 3 条为宜，排版内容返回 no_split。
- 新增测试 4 条，覆盖排版型判定、断点即气泡、提示词不再教排版。

## 1.3.37

### 新增：长回复可以交给模型挑断点

- 规则分条只能整条发出的长回复（没有句末标点的汇报、一行一个要点的排版），长度在 80 到 600 字之间时，多问一次模型，让它按语义给出断点位置。
- 模型只能移动断点，不能改动文字。返回结果去掉空白后必须与原文完全一致，不一致就整条丢弃，按规则重新分。
- 模型回 no_split、调用报错、超时、返回格式不对，四种情况全部退回规则分条，不影响消息发出。
- 面板「聊天 / 说话的样子（怎么分条）」新增「长回复让她自己挑断点」开关，默认开启。
- 文档 docs/回复分条.md 补充模型断句的触发条件、三条纪律与开关位置。

## 1.3.36

### 修复：回复分条重做，换行不再当成消息边界

- 现象：一段额度汇报被拆成 4 条极短消息，后面又跟一条几百字的巨块，读起来像消息被莫名截断。
- 原因一：分条时把模型的每个换行都当成消息边界，一段 12 行的排版被拆成 12 条。
- 原因二：超过 5 条时，把第 5 条以后的内容全部并进最后一条，于是出现「几条极短 + 一坨巨块」。
- 现在换行分两种情况处理：每一行都很短时（她就是在分行说话），换行照样分条；一行一个要点的长文排版不当消息边界，攒成一条发出。
- 真正的边界只有三个：她自己写的 |||、空行分段、句末标点。一截话攒够最短条长才断开，太短的句子不单独成条。
- 超过条数上限时改为均匀合并（默认 6 条），长短接近，不再把剩下的全塞进最后一条。
- 清单、汇报、代码块整段发的规则保留；群聊与私聊的单条上限仍分开可调。
- 面板「说话的样子（怎么分条）」新增「一轮最多几条」，移除已无意义的「按她自己的断句发」开关（该行为现在是默认逻辑）。
- 新增 docs/回复分条.md，记录调研过的两个开源实现（AstrBot、MaiMBot）的分条规则与本次取舍。

## 1.3.35

### 改进：回复分条改成「按她自己断的句」，字数不再一刀切

- 以前是固定规则：超过 30 字就开始按标点切，不管内容是什么，长一点的正常句子也会被切成几截。
- 现在改成她自己说了算：她换行的地方、用 ||| 隔开的地方就是一条消息，程序不再按字数硬拆。只有单条明显过长时才按句子切开，绝不在半句中间断。
- 清单、步骤、结论这类长篇内容（带小标题、编号列表、代码块）整段发出，拆开会让条目对不上。
- 聊天页新增「说话的样子（怎么分条）」：群里一条最长、私聊一条最长分别可调；「按她自己的断句发」与「清单和汇报整段发」两个开关可以单独关掉，回到旧行为。
- 同步调整提示词：长篇汇报整段写完发一条，短对话仍然一句一行。

## 1.3.34

### 修复：时间里的冒号被当成断句点，长消息被切成半截

- 现象：额度汇报里「5小时窗口 今天09:22开的 到14:22 已经烧掉55%」被拆成两条，前一条停在「…到14」，后一条从「22 已经烧掉」开始，冒号也不见了，看起来像消息被莫名截断。
- 原因：发送前把长句拆成短气泡时，逗号层把全角/半角冒号也当成断句点了，于是 `14:22` 从中间断开；随后收尾时又把行尾的冒号抹掉，两处叠加就成了断头话。
- 现在时间、比例这类「数字:数字」的写法在拆分前先整体保护起来，冒号不再作为断句点，也不再被当作行尾标点去掉。拆分仍按句号、逗号、顿号进行，其他内容不受影响。
- 新增回归用例：时间跨气泡、行尾不带冒号。

## 1.3.33

### 修复：跨群记忆串台（每个聊天独立工作区）

- 有群友在一个群里教过她学鲸叫，她在另一个群里张口就提「连鲸叫都学不像」——那个群根本没人教过。
- 根因不在插件自己的记忆库（按聊天隔离是好的），而在宿主的灵魂记忆插件：它按会话工作目录聚合上下文，此前所有 QQ 聊天会话共用同一个工作区，A 群的「上次会话摘要」被注入进 B 群的会话开场。
- 现在为每个聊天创建专属子工作区（群/私聊各自一个目录），灵魂记忆天然按聊天分池，不再互相看见。后台任务（B 站轮值、桌宠、日志等）仍共享主工作区，行为不变。
- 子目录建在主工作区内部，收发文件的白名单校验不受影响。
- 说明：重启后已存在的会话仍挂在原工作区，各聊天下一次自然重建会话（超时/重启/重置）后进入自己的分池；无需迁移历史。

## 1.3.32

### 安全：公开平台出站统一接身份泄露闸

- 此前身份闸只覆盖 QQ 消息出站；B 站评论（自动评论/自动回复/点名评论）、小黑盒发帖与评论、QQ 空间说说与评论这些全网可见的面没有拦截，模型写出账号标识就直接发出去了。
- 现在这五类出站全部先过身份闸：正文里出现主人/机器人的账号标识、「QQ/群号+数字」形态、裸 8~12 位疑似账号一律不发，日志写明拦截原因；空间说说即使设为「仅自己可见」也拦（截图转发收不回）。可配 warn 模式只告警。

### 安全：链接解析重定向逐跳校验内网地址

- 多平台链接解析跟踪短链重定向时，此前不检查每一跳的落点，302 到内网地址也会跟着访问（盲 SSRF）。现在入口和每一跳都先校验目标是公网地址，指向内网就停止跟随。

### 安全：图片读取默认不再接受本地路径

- 读取图片的底层函数此前默认接受本地绝对路径/file://，网关消息里的 path 字段属于半可信输入。现改为默认拒绝、调用点显式声明；需要读本机文件的功能（收表情、发图、语音转写、说说配图）已逐一显式放行。

### 安全：配置文件权限收紧

- config.json 明文含面板密码、HTTP/WS token、图片服务 key、桥接 token，写入权限从 0644 收紧到 0600。

### 安全：模型导入 zip 解压加大小上限

- 导入模型包解压时增加 200MB 总量上限（inflate 阶段就截断），防恶意 zip 膨胀占满内存。

### 修复：审批不再自动选中唯一待办

- 此前只有一个待审批操作时，主人裸发「通过/可以/ok」就会被宽匹配误批。现在无论几个待办都回显编号与工具名，必须带编号确认。

### 修复：私聊里报自己的 QQ 号不再被拦

- 主人在自己私聊问「我的 QQ 号是多少」，此前会被身份闸误拦（私聊场景白名单为空）。现在私聊出站放行主人自己的号码。

### 修复：后台任务读记忆改为显式声明可见域

- B 站选关键词的后台轮此前读全库记忆（含所有私聊作用域）。现在后台读必须显式声明可见域（global + 主人私聊），不给域一律返回空，与检索接口的 fail-closed 纪律一致。

### 修复：记忆配额在小库也生效

- 此前全库不足 400 条时任何作用域都不淘汰，私聊 300 / 单群 400 的配额在小库形同虚设。现在按作用域实际条数与各自配额比较。

### 改进：导入旧档案可选记忆归属

- 导入面板新增归属选择：「只在她的私聊里想起」（默认）或「所有聊天都能想起」。她自己的设定、公开常识选后者，否则群里想不起来。

### 改进：人物小档案/相处经验的存储写入改为原子写

- 档案、经验、说话方式所在的附属文件此前是直接覆盖写，写一半被杀进程会整体静默清空。现改用与其他数据一致的「临时文件+fsync+改名」规程。

## 1.3.31

### 修复：记忆的失效标记和编辑内容重启后丢失

- 存储层做增量写入时用了一个只覆盖部分字段的快速比对，导致「把记忆标为过时」「改记忆的关于谁/标签」这类改动没有写进数据库，重启后又变回原样——面板上删掉的记忆会「复活」。现在改为全字段比较后再决定是否写入，任何字段变更都会落库。

### 修复：迁移失败时的回退行为

- 记忆库从 JSON 迁移到 SQLite 失败时，原来日志说继续用 JSON，实际却拿着一个空数据库在跑，旧记忆看似全部丢失。现在迁移失败会删掉空数据库并抛出错误，真正退回 JSON 存储，日志和行为一致。

### 修复：热重载丢失召回计数

- 记忆模块重载时先落盘未写入的召回计数再关闭数据库，不再丢掉 5 秒窗口内的召回热度数据。

## 1.3.30

### 修复：记忆提炼门槛与召回质量

- 每日整理的触发门槛从 3 行提到 6 行非机器人消息；新增纯寒暄快筛，一段全是「早」「哈哈」这类短招呼的聊天不再交给模型提炼（防止硬凑出「群里早上打招呼」这类占配额的垃圾记忆）。
- 长对话提炼不再只处理最后 240 行：全量按 80 行一段逐段提炼（最多 8 段=640 行），一场长群聊前半场的信息不再丢。
- 主人换号迁移：面板记忆库里新增「主人换号迁移」，旧 QQ 号名下的私聊记忆（含记在旧号名下的小档案）整体搬到新号。
- 召回负反馈：用户明显说「记错了」时，最近一分钟内注入过的重要性降两成，加速衰减——检索不准的记忆会越来越不容易再被想起。
- 自动压缩的字符估算系数从「1 字≈0.83 token」改为「1 字≈1.4 token」（中文为主），旧系数低估三成，上下文 80k 时按 60k 报，压缩该触发不触发。

## 1.3.29

### 修复：提前压缩的判定退回真实用量

- 问题：移除用量遥测时把真实用量信号一并断了，提前压缩只能按字符数估算（比真实值偏小几倍），导致该压缩时压不到。
- 现在 DSH 每轮回复的厂商上报用量（未缓存输入 + 缓存读 + 缓存写）直接转发给预算守门员，判定和面板显示都用真实值。信号只存在内存里：不写数据文件、面板上没有遥测开关，重启后等新流量进来自然恢复。
- 压缩完成后清掉该聊天的旧读数，避免按过期大值反复压缩；标题生成、摘要这类几百 token 的小请求不会把大值冲掉。

## 1.3.28

### 修复：切换人设后旧人设残留在会话里

- 问题：切完人设，旧会话的历史里还留着上一张人设卡的完整段落，模型每轮要多花大量 token 仲裁「我到底是谁」，还可能串台词。
- 现在「切换人格」保存后立刻重置正在用旧人设的会话（此前只有「编辑人设正文」会重置，切换全局人设不重置）；在面板里改人设分流表（分群指定、群/私聊默认、全局）也走同样的重置逻辑，按每个会话实际生效的人设比对，变了才重置，没变的群不动。
- 没有记录过人设的历史会话不再永远跳过比对：首次遇到时补记当前人设作为基线，之后人设变更就能正常触发重置（补记时不重置，避免误伤从未换过人设的群）。

## 1.3.27

### 变更：移除用量遥测

- 按设置整个移除了用量遥测：扩展页不再有「记录用量」开关，不再写 telemetry.jsonl 数据文件。token-guardian 的压缩判定退回按字符估算（估算偏小，自动压缩会比以前更难触发，手动压缩不受影响）。
- 早安/晚安的回归测试拆成独立文件（greeting.test.js），与遥测无关的部分保留。

## 1.3.26

### 问题：分层情况里的「查看」打开是空的

- 问题：各作用域行显示有几十条记忆，点「查看」却提示没有记忆。查看接口还在读已停用的旧分层库（数据早已迁移进主库），永远查不出东西。现在查看直接读主记忆库，按所选作用域过滤，人物小档案的「查看」也一并修好（原来档案根本没有对应的数据源）。

### 问题：记忆列表太长不好翻

- 记忆列表在保持每条全文平铺（不做折叠）的基础上，按时间分段：今天 / 昨天 / 近几天 / 本周 / 本月 / 更早，各段有小标题和条数，长列表有了翻找的结构。

## 1.3.25

### 问题：后台总结类任务偶发拿不到模型回复

- 问题：推理模型偶尔只输出思考过程、不写正文（流正常结束、用量里有输出 token，但正文 0 字），导致人物小档案这类后台任务报「模型没写出东西」。现在遇到空正文会自动再请求一次，并在请求里附上「直接写出结果本身」的提示；带图的请求不适用此重试（图片路径已有自己的降级处理）。

## 1.3.24

### 问题：记忆库列表整体重做

- 问题：记忆列表默认折叠成一行预览，要点一下才能看到内容，几百条时翻看起来费劲。列表改为直接平铺全文，不再折叠：去掉了「批量展开 / 批量折叠」按钮和点击展开逻辑，每条记忆直接显示完整内容、来源和时间。
- 列表上限仍是最近 300 条（超出部分用搜索找），条数提示会说明。

## 1.3.23

### 问题：面板预览与输入细节修复

**记忆隔离**
- 问题：分层面板的「查看」接口带查询参数就能绕过私聊内容打码，设置里的「面板预览私聊分区」开关形同虚设。现在打码只由开关决定，没有参数旁路：开关关着时私聊记忆一律只给条数、不回原文。

**记忆清理**
- 问题：按作用域清空主记忆库时跳过了已失效条目，面板「已失效」分区里清不掉的残留越积越多。现在清空连软删条目一起清。

**输入框**
- 问题：QQ 号名单输入框敲到一半的短数字（如先敲三位）会被立即丢掉，看起来像键盘坏了。现在输入过程保留原文，失焦时才校验位数，不足四位的片段在提交时才清除。

**小黑盒后台会话**
- 问题：后台任务的防重入锁放在模块闭包里，热重载后锁失效，可能两个后台会话并发跑。现在锁挂在进程级单例上，跨热重载有效。

## 1.3.22

### 问题：v1.3.21 复审修复

**面板**
- 问题：记忆库「批量展开」按钮实际执行的是折叠（展开按钮 setCollapsed({}) 后每行仍判定为折叠，展开功能等于没做）。现在批量展开把每行设为展开、批量折叠设为折叠，两个按钮行为正确。
- 问题：记忆行展开态按钮文字写「收起」但点击进入编辑框，行为与文字不符。现在展开态按钮改「改一下」，行为一致。

**记忆隔离**
- 问题：面板的「单会话不隔离」开关是假开关：生效代码在已被停用的旧注入路径里，打开后对真实召回毫无作用。现在开关接到主记忆库的放行挂点（registerScopeOverride），开放的作用域里主人私聊的记忆才会进入该聊天的召回索引。
- 问题：旧开关逻辑在放行时会把这个聊天以外所有作用域全部放开（其他私聊、其他群一并泄漏）。现在只放行主人私聊作用域，其他域仍然隔离。

**消息切割**
- 问题：英文长句没有句号类标点时不做兜底切分，整段发出撑爆气泡。现在句子超长且没有句读时按空格硬切。
- 问题：链接会被切坏（查询串在问号处被切成两条，链接点不开）。现在切分前先把链接占位保护，切完还原。

**清理**
- 移除 memory-privacy 里不再生效的旧注入路径死代码（listFor/recordFilter/过滤日志路由）；过滤日志功能此前已由主库召回日志取代。

## 1.3.21

### 问题：记忆系统安全与质量改造（P0/P1/P2 系列修复）

**作用域隔离（跨域泄漏堵死）**
- 问题：三处后台读取（小黑盒发帖、桌宠、主动搭话素材）绕过作用域直接全库检索，可能把私聊记忆带进群聊。现在检索必须显式声明可见域，未声明一律不给（fail-closed）。
- 问题：面板「按记忆重写」人物档案时没带作用域，会把私聊里的私事提炼成公开档案。现在空作用域直接拒绝重写。
- 问题：memory-privacy 模块维护了一套平行记忆库，与主库重复且几乎不被使用。已合并进主库（存量条目自动迁移），每轮注入改走主库按查询检索。

**人设与摘要残留**
- 问题：切换聊天专属人设后，会话历史里同时存在新旧两份人设描述，模型逐条仲裁导致思考暴涨（实测单群 384K tok）。现在切人设自动归档旧会话开新会话；人设覆盖块改为硬仲裁文案。
- 问题：编辑人设正文后旧会话一直用旧文本。现在保存人设时自动重置正在使用该人设的会话。
- 问题：token-guardian 压缩多次后，历史里堆着多份摘要快照。现在压缩成功（旧会话归档成功）才落新摘要，避免快照堆积。

**存储与性能**
- 记忆库从单文件 JSON 全量读写改为 SQLite（Node 内置 node:sqlite，WAL 模式）增量读写：3000 条库单次写入从 13ms 降到约 5ms；首次运行自动迁移旧 memories.json（备份为 memories.json.pre-sqlite.bak，可回滚）；附属结构（档案/经验/说话方式）存旁边的小 JSON。
- 记忆上限从全局 3000 条改为按作用域配额（global 500 / 单群 400 / 单私聊 300），超限优先淘汰自动来源、低重要度、旧条目，淘汰写日志，不再出现整个作用域被裁空。
- 写盘补 fsync；token-guardian 状态加 30 秒定时落盘。

**记忆质量**
- 问题：去重会把「养猫」「养狗」或「喜欢钓鱼」「不喜欢钓鱼」合并成一条。现在合并前做否定词/反义词校验，语义相反的强制存为新条目；跨作用域的条目永不合并。
- 问题：纯语义提问（「她的宠物是什么动物」）和记忆没有共同字词时完全检不出来。新增概念词表层（20 个日常概念），查询与记忆按概念重叠加分；泛问（「他最近怎么样」）完全无结果时，注入场景退而求其次给最近的重要记忆，不再彻底失忆。
- 群聊召回补说话人消解：群里「他养了什么」现在能把正在说话的那个人的记忆带上。
- 压缩摘要改用该聊天的当前模型生成，不再固定用默认模型。

**其他**
- token-guardian 状态页改用遥测的真实上下文用量；手动压缩返回值区分四种失败原因。

## 1.3.20

本版集中修面板交互与消息切割，另有记忆分层功能扩充。

### 消息切割：按语义边界切，不再按字数一刀切

问题：长汇报、检测类内容按字符上限硬切，容易在句子中间断开。

改动（`src/chat/reply.js`）：

- 多行文本先按空行分段落，段落 ≤ 240 字整块发送
- 段落里每行都是短句（≤ 30 字）时仍一行一条，保持日常聊天的节奏
- 列表内容（序号 / 符号行过半）按整条凑页分页，单条内容永不从中间截断
- 超长单行才按句号类标点兜底切，切点收在句尾

### 面板输入修复

- 插话概率「按群单独设置」改用失焦提交的输入组件：清空后保存稳定写入 0，不再出现 100 或 065
- 同类 bot 两个输入框（按号码 / 按名字）允许输入英文逗号和空格，失焦时按逗号或空格拆分；后端拆分逻辑本就支持，仅移除了前端逐键过滤

### token-guardian

问题：状态面板恒显示「估算」，真实用量从未显示——status 路由引用了回调局部变量，抛错被 catch 吞掉。

改动：改用当前 chatId 查询遥测数据；压缩失败时 429 等原因照旧分开提示。压缩计数与手动 / 自动入口验证正常。

### heybox 后台任务防重入

问题：后台浏览任务最长 240 秒，轮询 60 秒一次，没有防重入，日志连续出现「上一轮还没结束」。

改动：加 inFlight 标志，上一轮没结束时本轮跳过。

### 记忆库与小档案

- 记忆条目默认折叠（时间 + 内容预览），点击展开，新增批量展开 / 批量折叠按钮
- 人物小档案、相处经验每条新增删除按钮（二次确认），后端新增 `/insights/delete`、`/profiles/delete`
- 人物小档案显示所属会话域徽标（通用 / 群 / 私聊）

### memory-privacy 扩充

- 私聊分区可选预览开关（默认不预览）
- 每分区查看弹窗、单分区隔离开关（强制不隔离走 global）、清空本分区（分层 / 主库分开，二次确认）
- 每次投喂前被拦掉的跨域记忆记录到过滤日志（最近 200 条），面板可查看
- 分层记忆不足时可按配置用全局记忆补充
- 参数校验：每次最多带几条、内容长度上限拦截 0 / 负数 / 超大值

### RSS 解析

问题：源内 HTML 列表（多条福利）被合并成一段，名称与描述粘连错乱。

改动：解析时保留 li / p / div 等块级标签后的换行，每条福利独立成行；配合消息切割按条目分页，单条福利内容不会截断。

### purpose 目的引擎

- 状态面板改为显示实际生效值（每日上限实际取 `ext.maxPerDay ?? speakUp.maxPerDay`，此前显示默认值 3 与实际 4 不符）
- 新增模块面板：今天次数、下次触发、上次结果、实际参数、素材 / 观察 / 挂起数，附「现在就让她来找我」「看她在想什么（预览）」

### 验证

全量测试 1007 通过 / 0 失败 / 2 跳过。

## 1.3.19

修：群里出现字面文本「[sticker]」而不是表情图。

### 问题

1.3.9 为了让「回复超过 3 条时的内容不丢」，把多出来的 item 一律拼成字符串：

```js
rest.map((i) => (i.kind === 'text' || i.kind === 'voice' ? i.value : "[" + i.kind + "]")).join(' ')
```

`sticker` / `image` / `poke` 这类非文本 item 被转成了 `[sticker]` 这样的字面文本，
拼进正文发出去 —— 群里看到的就是「…只有白米饭 [sticker]」这几个字，而不是一张表情。

### 改动

合并时把两类分开处理：

- **文本**合并成一个气泡（保留内容，一条不丢）
- **非文本**（表情 / 图片 / 戳）保留成独立 item 原样发送，最多留 2 条
- 总数仍然 ≤ 3 条

实测：5 条文本 + 1 个表情 → `[text, text, sticker]`，表情仍是 sticker 类型。

### 验证

新增 `test/group-merge-sticker.test.js` 六条：表情保持类型、总数不超限、文本一条不丢、
3 条以内不触发、纯文本也能合并、多个表情最多留 2 个。

全量 1006 通过 / 0 失败。

## 1.3.18

修：表情包页面「偷表情」的三个开关挤在同一行，层级不清。

### 问题

原布局把三层不同含义的开关放在一行：

```
偷表情 [开关]  从群里 [开关]  从私聊 [开关]
```

看起来是三个并列开关，实际语义是「总开关 + 两个来源过滤」：后两个只在总开关开启时才有意义。

### 改动

拆成两层，来源和「怎么偷」一样，只在总开关开启时显示：

```
偷表情        [开关]   ← 关掉就完全不收
从哪收  群聊 [开关]  私聊 [开关]
怎么偷  [全都偷 / 她挑 / 只听主人的]
```

判断条件统一为 `collect !== false`（老配置里没有这个键时按默认开启处理）。

### 验证

三种配置下的显示：默认显示三行；老配置无该键显示三行；关掉总开关只显示第一行。

全量 1000 通过 / 0 失败。

### 说明

纯前端改动，刷新面板（Ctrl+Shift+R）即可，不需要重启 DSH。

## 1.3.17

修「面板里配了模型，但非要我去 DSH 会话里一个个换」。

### 排查结论

机制本身是好的，但**生效时机不对**。原来的逻辑是：

```
对方发下一条消息 → ensureSession() → 比对 m.chats[chatId].model 和配置
                   → 不一致才切 → 下一条消息起生效
```

也就是说，你改完配置后要**等那个群/私聊再说一句话**才会切。冷群几小时不动，你看到的就是「配了不生效」。

实测证据：日志里 `group:222333444 的模型切到 huawei::…` 停在 12:04，而它「上次说话 2 小时前」—— 它一直没新消息，所以一直没切。

另外 `cfg.model` 是空的（你只配了 `chatModels.groupDefault = mini/MiniMax`），所以全局走 DSH 默认；群聊按 groupDefault 算 —— 这个逻辑是对的，只是没触发。

### 改动

1. **`hub.syncAllModels()`**：遍历 `sessions.json` 里所有 QQ 会话，逐个算目标模型、切过去、更新记录。
2. **保存配置后自动同步**：`changedModel` 现在也包含 `chatModels` 变化（原来只比全局 `model.provider/model`），一改就立刻抹平到所有会话。
3. **面板新增「应用到现有会话」卡片**：一个「立刻应用到所有会话」按钮，手动触发。只改这个插件管的 QQ 会话，不动你在 DSH 里其他对话。
4. **切不动的会话清掉映射**：如果会话已失效（归档/删了），原来会一直卡在那、每次都失败、永远切不动。现在删掉映射，下一条消息按当前配置重建。
5. **失败消息如实报**：原来 `failed=1` 时还回「没有需要切的会话（都和配置一致）」，现在会说「N 个切不了（会话可能已失效，发条消息让它重建）」。

### 验证

- 端到端：造两个失效会话 → `applied:0 failed:2 dropped:2`，`sessions.json` 被清空（下次按新配置重建）
- 新增 `test/models-apply.test.js` 五条回归
- 全量 **1000 通过** / 0 失败

### 顺带说明

切模型用的是 `agent.session.append('model/selection', ...)` —— 我核对过 DSH 的 `AgentModel.select()` 内部**就是这一句**，所以这条路本身没写错。问题只在「什么时候调用它」。

## 1.3.16

修：压缩失败时面板只说「这次没压成（没有聊天流水或请求失败，看日志）」，把真正的原因藏起来了。

### 实情

点「现在压一次」的失败日志是：

```
[warn] 压缩请求失败（模型报错：429
  上游返回 429: 您的使用量已超出频率限制，将在 2026-11-04 18:35:29 UTC+8 重置
  （所有候选账号对模型 hy4free 均已限额或禁用））
```

**不是功能坏了，是模型额度用完了。** 但面板那句笼统的话会让人以为是代码 bug —— 这次就白查了一轮。

### 改动

`compact()` 从返回 `boolean` 改成返回结构 `{ ok, reason, message }`，四种失败分开说：

| reason | 面板提示 |
| --- | --- |
| `no-transcript` | 还没聊过，没有可压缩的流水 |
| `rate-limited` | 模型额度用完了（429 限流），额度恢复后再试或换个模型 |
| `ask-failed` | 模型调用失败：<具体错误前 80 字> |
| `empty-summary` | 模型没给出可用的摘要 |
| 成功 | 压缩好了（第 N 次，摘要 M 字） |

限流用 `/429|rate.?limit|频率限制|quota|限额/` 识别，覆盖各家不同说法。

**顺带**：自动压缩（每 30 秒 tick）失败时降成 `debug`，不再每半分钟刷一条 warn —— 限流期间那会很吵。

### 验证

端到端注入 429：面板返回 `{"ok":false,"reason":"rate-limited","message":"模型额度用完了（429 限流），额度恢复后再试或换个模型"}`。

新增 `test/token-guardian-reason.test.js` 四条。全量 995 通过 / 0 失败。

### 另外确认（这次重启后的实测）

1.3.14 里「用真实 usage 判定」**已经工作了**：

```
13:38:15 [info] token-guardian：private:444555666 提前压缩完成，摘要 195 字（第 1 次），
         触发时真实上下文 302k token
```

也就是说私聊那个聊天是按 302k 真实值触发压缩的，不是按估算。面板上仍显示「（字符估算）」是因为 1.3.15 的「小请求不覆盖 + 压缩后清零」还没重启生效 —— 且刚压完的那个聊天本来就没有新样本可测。

## 1.3.15

修：压缩在重启后仍然显示「字符估算」，因为真实上下文被小请求冲掉了。

### 实测链条

重启后（v1.3.14）查 `/token-guardian/status`，全部还是「（估算）」。翻 `telemetry.jsonl` 才看清：

```
13:30:52  chatId=group:111222333  ctx=406016   ← 群聊真实上下文 406k
13:38:32  chatId=group:111222333  ctx=128      ← 被这条覆盖了
13:49:09  chatId=group:111222333  ctx=0        ← 又被这条覆盖
```

标题生成、摘要、面板内部小调用**都走同一个 chatId**，它们只有一百多 token。原来的逻辑是「取最新一条」，于是 406k 被 128 冲掉、再被 0 冲掉，token-guardian 看到「上下文只有 128」，永远不压缩。

### 三处修

1. **入向 0 token 不覆盖**：provider 偶尔只报 output，`input + cacheRead + cacheWrite = 0` 这种记录直接跳过（原来会覆盖成 0）。
2. **小于旧值 60% 的不覆盖**：上下文不会一轮之内掉一半，这类当噪音。真压缩的情况由下面第 3 条处理。
3. **压缩成功后 `telemetry.clear(chatId)`**：会话已经重置，旧的大值不该继续挂着 —— 否则压完还按 406k 判定，会反复压。清掉之后下次请求重新测真实值。

### 验证

用真实的 `telemetry.jsonl` 重跑回放：

```
group:111222333     406k ✅（不是 128）
private:444555666  302k
```

新增 `test/telemetry-noise.test.js` 六条回归：小请求不覆盖、正常增长照常更新、0 token 不覆盖、clear 生效、压缩确实调 clear。

全量 991 通过 / 0 失败。

### 顺带确认（这次重启后实测）

- 资讯池正常：拉了 1 条，订阅源「赛博鸡蛋 · 每日 AI 福利」已保存进配置
- 模型列表：11 条（去重生效）
- 模块数：25

> 说明一下：`chatId=""` 的记录是**我们自己这个 DSH 对话**（主会话），不属于任何 QQ 聊天，被排除是正确的。

## 1.3.14

修「资讯池配置了订阅地址，但没有保存按钮」。

### 两个 bug 叠在一起

**① `ExtPanel` 没给模块 panel 传 `draft` / `setDraft`**

它只传 `{ settings, draftSettings, setSettings, save, toast, reload }`。而 `panel.js` 里全程用的是 `props.draft.?rss` 和 `props.setDraft(...)` —— 全是 `undefined`，所以：

- 试拉能成功（截图里那个「可以订阅：赛博鸡蛋 - 每日 AI 福利（1 条）」）
- 但点完「添加」**写不进草稿**，列表永远显示「还没加订阅地址」
- `setDraft` 上的 `&&` 短路让整段静默失败，连报错都没有

现在 `ExtPanel` 收下并转发 `draft` / `setDraft`（只加 props，原来只用 `settings` 的模块完全不受影响）。

**② `TAB_KEYS` 里没有 `rss`**

`tabDirty(id)` 是 `(TAB_KEYS[id] || []).some(...)` —— 没有这个键就恒返回 `false`，于是：

- 就算草稿真的改了，也不标记 dirty
- 底部「保存设置」栏永远不出现
- 表现就是「没有保存按钮」

已补 `rss: ['rss']`。

### 为什么之前没发现

这两个 bug 都**不报错**。试拉那一步是独立请求，成功会正常弹「可以订阅」——看起来像成功了，但真正写草稿的动作被静默吞掉。跟 1.3.9 那批「静默丢失」是同一类。

### 验证

- 模拟真实交互：添加订阅 → 草稿 `rss.feeds` 有值 → `tabDirty('rss')` 返回 `true`（保存栏会出现）
- 新增 `test/rss-panel.test.js` 四条回归：ExtPanel 传参、TAB_KEYS 有 rss、panel 走 draft 不写 ext.rss、setDraft 必须函数式
- 全量 985 通过 / 0 失败

### 顺带说明

配置路径统一在 `config.rss`：面板写 `draft.rss`，模块读 `api.config().rss` —— 同一份。没有用 `settings`（那会写到 `ext.rss`，模块读不到）。

## 1.3.13

资讯池加上「能流到群里」：群友问她就说出来，另外每天精选几条主动说。

### 1. 群友问她 → 她推资讯

`rss_read` 的工具说明原来限制死了：「**只能你自己看**，别把整篇摘要复述进群」。这条把「流到群里」的路堵上了。

现在改成鼓励她用：

> 群友问「有什么新鲜事」「最近有啥好玩的」、你想起个话题、想找点谈资时用。**可以说出来聊**：挑一条讲标题加一两句你自己的看法就够了；别整段照抄摘要、别一口气甩一堆链接（那是资讯机器人，不是群友）。

没有硬拦、也没有改成播报腔 —— 她照常按「群聊不是客服队列」那套规则说。

### 2. 每日精选（默认关）

到点从池子里挑几条，**让模型筛 + 用自己的口气说**，不是列表播报。

- 时间：默认早 9 点（0~23 可配）
- 条数：默认 3（1~6）
- 发到：留空 = 主人私聊，也可以填 `group:群号`
- 频率：靠「今天发过没」判断，重启不重复发也不会漏
- 筛选 prompt：要有信息量、不平淡、群友会想接话；广告/软文/标题党不要。每条写 15~30 字像群友随口一提的话，禁「首先」「值得关注」「强烈推荐」、不复述摘要

**兜底**：模型调用失败或没给出可用 JSON 时，退回「按时间取最新几条 + 标题」，不让这个功能因为一次调用失败就哑掉。

### 3. 修：重启后压缩又退回「字符估算」

1.3.11 让压缩读 telemetry 的真实用量，但 `latestByChat` 只在内存里 —— **重启就空了**，于是又退回估算。你这次重启后的实测：

```
group:111222333   95k（估算）  ← 面板显示
实际 telemetry     384k 真实
```

现在 `createTelemetry` 启动时从 `telemetry.jsonl` 尾部回放（最后 400KB），按 chatId 取 `at` 最大那条重建。重启后立刻就是真实值。

### 4. 面板

「资讯池」页新增「每日精选」卡片：开关、几点发、几条、发到哪、`现在精选一次` 按钮、上次发送时间。

### 验证

- `parseDigestPick` 8 个场景：正常 / 带 markdown 代码块 / 前后有废话 / 序号越界 / 重复序号 / 超 count / 不是 JSON / 空
- 遥测回放：造两份历史记录，确认取 `at` 最大的那个（443k 而不是先遇到的 383k）
- 全量 981 通过 / 0 失败（新增 5 条）

### 模块数

25 个内置模块。

## 1.3.12

新增**资讯池**：RSS / Atom 订阅拉进池子，她需要找话题时自己来查。

### 形态

**只存池子，不主动推送。** 推送会占 QQ 每分钟 10 条的配额（我们已经在限流边缘刷到 `result=299`），而且资讯机器人式的刷屏跟「群友感」是反的。她调 `rss_read` 时才会看到内容 —— 就像真人「刷到过什么」，想用才想起来。

### 三个新文件

| 文件 | 职责 |
| --- | --- |
| `src/rss/feed.js` | RSS 2.0 / Atom / RDF 解析（纯函数，零依赖） |
| `src/rss/pool.js` | 资讯池：按 key 去重、上限截断、关键词查询、按源统计 |
| `src/rss/fetch.js` | 拉取：超时、大小限制、并发、**SSRF 防护** |

### 安全

订阅地址是主人手填、内容来自外网，所以：

- **只允许 http/https**，且目标主机不能是回环/内网/链路本地（实测拦掉 13 种：`127.0.0.1`、`localhost`、`10.x`、`192.168.x`、`172.16-31.x`、`169.254.169.254`（云元数据）、`[::1]`、`[fe80::]`、`0.0.0.0`、`file://`、`ftp://`） <!-- pii-scan:ignore -->
- **重定向逐跳重新检查**，防止「302 到 127.0.0.1」
- 大小上限 2MB、超时 15 秒、单源失败不影响其他源

### 解析容错

实测三个真实源（阮一峰 Atom、少数派 RSS、IT之家 RSS）全部解析成功，23 条入库、去重后重拉新增 0 条。支持的边角：CDATA、HTML 实体（命名/十进制/十六进制）、RDF(RSS 1.0)、`dc:date`、Atom 的 `<link href>` 自闭合、无链接条目、倒序源。

拿到的不是 feed（比如填了个网页地址）时会明确说「这个地址返回的是网页，不是 RSS/Atom」，不静默返回空。

### 面板

新增「资讯池」标签页：

- 总开关、拉取间隔
- 订阅地址列表（添加前会先试拉一次，拉不通的不加进来；可单独开关、可删）
- 池子概览：总条数、上次拉取时间/新增条数/用时、哪些源失败

### 她的工具

`rss_read({ limit, keyword, feedId, unreadOnly })` —— 按关键词搜、只看某个源、只看没看过的。看过的会记账，下次 `unreadOnly` 不会重复给同一批（最多记 3000 条 key）。

### 验证

- 真实三源端到端：拉取 → 解析 → 入库 → 关键词搜索 → 重复拉去重，全通
- 新增 `test/rss.test.js` 18 条回归（解析 10 条 + 池子 5 条 + SSRF 3 条）
- 全量 976 通过 / 0 失败

### 模块数

25 个内置模块（新增 rss）。

> 顺带修：我在加这个模块时用脚本改 `config.js` 误删了 6 行关键代码（`persona/chatModels` 的整表替换、`#` 占位行过滤）。三个 persona 测试立刻红了，已全部恢复并复测通过。

## 1.3.11

压缩判定改用**真实用量**。上一版修了「永远不工作」的三个 bug，但还有个更根本的问题：估算口径本身就是错的。

### 实测差距

owner 的实际数据（`telemetry.jsonl`，666 条真实 usage）：

| 口径 | 数值 |
| --- | --- |
| DSH 上报的真实上下文 | **443k token**（历史最大 799k） |
| token-guardian 的字符估算 | **89k token** |

差 5~9 倍。按估算判定，阈值 300k 永远到不了 —— 这才是「压缩不工作」最底层的原因。

### 改了什么

- **`telemetry` 记住每个聊天的真实上下文**：`input + cacheRead + cacheWrite` 就是这次请求发进去的全部 token，比字符数估算精确得多。新增 `contextOf(chatId)` / `allContexts()`。
- **`token-guardian` 判定优先读真实值**：`tickOnce` 和面板 `/status` 都先用 `telemetry.contextOf()`，拿不到才退回字符估算（比如刚装还没跑过请求）。
- **面板标出口径**：每个聊天后面显示「（真实用量）」或「（字符估算）」，一眼能看出这条数可不可信。
- **压缩日志记下触发时的真实上下文**：`触发时真实上下文 443k token`，方便回看。

### 验证

端到端（同一个聊天两种口径对照）：

```
真实上下文 443k（阈值 300k）→ 触发压缩，compacts: 1、chars 重置为 17  ✅
字符估算   89k（不会触发）    ← 修前就是这种状态，所以永远不压
```

新增 `test/token-guardian-real-usage.test.js` 四条回归。

### 阈值建议

按你现在的真实数据，**两个最大的群已经 440k+**，默认阈值 300k 会在下次空闲时压。如果觉得太晚，可以在面板调高；想让小群也压就调低。

## 1.3.10

修「会话压缩从来不工作」。面板里点「现在压一次」会弹「要先说压缩哪个聊天」，而且所有聊天都显示「压过 0 次」。查下来是三个独立的 bug 叠在一起，任何一个都足以让压缩永远不生效。

### 三个 bug

1. **自动压缩的 chatId 被空串覆盖（致命）**。`tickOnce()` 里写的是
   ```js
   const chat = hub.chatOfSession?.(key)
   const chatId = typeof chat === 'string' ? chat : (st.chatId || key)
   ```
   `key` 本身已经是 chatId（`group:111222333`），但 `chatOfSession()` 要的是 **sessionId**，
   传 chatId 进去恒返回空串 `''`；而 `typeof '' === 'string'` 成立，于是 `chatId` 被置成空，
   `compact()` 因为「没有聊天流水」直接 `return false`。**自动压缩 100% 不可能成功。**
   现在直接用 `st.chatId || key`，只有 key 不是 `group:` / `private:` 形态时才去反查。

2. **框架层没给模块的 req 挂 query（影响了三个模块）**。
   `api.route()` 的 handler 收到的是原始 IncomingMessage，**没有 `query` 属性**，
   所以模块里写的 `req?.query?.xxx` 全是 undefined。中招的：
   - `token-guardian` 的「现在压一次」（恒定回「要先说压缩哪个聊天」）
   - `memory-privacy` 的 `id` / `all` 参数
   - `telemetry` 的 `days` 参数
   已在框架层统一把解析出的 query 挂到 `req.query`，内置模块和用户自写的扩展都能直接用。

3. **摘要里分不清谁说的**。`recentTranscript()` 判断 `r.who === 'self'`，但 chatlog 里
   bot 自己的 who 是 **`'bot'`**（永远不是 `'self'`），所以每行都标成「对方」，
   摘要质量废掉一半。现在两种都认。

### 顺带加固

- 面板按钮从「call(p, body) 发 POST」改成 GET query（`?chatId=…`）。
  `call` 带第二个参数会走 POST 把参数放 body，而后端读 query —— 这是 bug 2 的另一种踩法。
  现在前后端两种都能读，任何一边改都不会再断。

### 验证

- 端到端跑通手动压缩：`/token-guardian/compact-now?chatId=group:111222333` → `{"ok":true,"message":"压缩好了"}`
- 端到端跑通自动压缩：state 里 500000 chars、阈值 1，等 tickOnce 跑一次后
  `compacts: 1`、`chars` 重置为摘要长度 17。
- 新增 `test/token-guardian-compact-route.test.js` 五条回归（含框架层 req.query、tickOnce 的 chatId 形态）。

### 关于阈值

压缩**不会**在 89k 时触发是设计如此：默认阈值 300k，图里最高才 89k。
想更早压就调低阈值（面板「会话压缩」页的「什么时候压」）。

## 1.3.9

这一版全是「静默出错」类修复：消息发着发着少了、模型列表看着重复、表情老用同一张。共同点是**出了问题但不报错**，从日志里几乎看不出来。

### 消息真的会丢

- **修：群消息被限流后直接丢掉**。QQ 群有「每分钟最多 10 条」的硬限制，超了网关返回 `result=299` 拒绝，消息就没了。2026-11-04 实测：她一轮发 3 条，2 条被拒没发出去；而 chatlog 记的是「尝试发送的内容」，所以日志里完全看不出丢过。
  现在加了一层配额器（`src/chat/group-quota.js`）：发之前先看本群最近 60 秒发了几条，快满（留 1 条余量）就等窗口滑过去；万一还是被拒，等 65 秒重试一次。私聊不受影响，业务错误（比如「不在群里」）不重试。

- **修：群里一段回复超过 3 条时，多出来的内容被静默截掉**。原代码是 `if (inGroup && items.length > 3) items = items.slice(0, 3)`。实测她答「备用码」讲了四段，群里只出现第一段，用户看到的是「一个问题没回答完就停了」。现在把多出来的并进第 3 条——宁可这一条长一点，也不让话少一半。

### 句子被切碎

- **修：为了「不以逗号结尾」而把句子切断**。上一版是删掉结尾逗号，结果一句话被劈成三截（「Astra 压我一头」/「Code Arena 登顶」/「API 贵 2.5 倍」），而且条数变多后直接触发上面的 3 条截断。
  现在只在句号类标点（。！？；）处断，逗号不再算句子边界：完整的一句话哪怕 45 字也整条发。只有超过 60 字的真长句才切，且切开处把逗号换成句号（「…差别没那么大。」读起来是完整一句）。

- **修：`<face:捂脸>` 这类标签被长句硬拆切断**，变成 `<face:` + `捂脸>` 两条残缺消息。现在拆之前先把 `<face|sticker|voice|at|reply|poke>` 保护成占位符，拆完再还原。
  （这里踩过一个坑：占位符最初用了控制字符，把源文件写成了二进制；后来换成纯文本占位符。）

### 表情固化

- **修：她反复用同一个小黄脸**。实测一天用 130 次系统表情，前 5 个名字占 88%：得意 32 / OK 28 / 偷笑 23 / 捂脸 17 / 吃瓜 14，群里直接被吐槽「怎么老是配 ok」。
  两层修：提示词加【表情别固化】规则；发送层再兜一层（同一条回复里同名表情只留第一次、与上一条撞名就不夹）。只去重，不一刀切清空。

### 模型列表重复

- **修：同一个模型挂在普通/vision 两个 provider 下会重复显示**（`fan` 和 `fan-vision`、`mini` 和 `mini-vision`…）。
  根因是 `dedupeModelList()` 在 1.3.3 就写好了，但 `listModels()` **一直没调用它**——列表从来没去过重。现在接线了：28 条变 13 条，能力取并集（任一 provider 能看图就算能看图），首选 provider 保持第一次出现的那个（配置里存的 `fan` 才能匹配上列表）。

### 鱼群保护误判

- **修：默认规则把群友「某鱼」当成同类 bot**。原规则里有单独的 `'鱼'` 结尾匹配，于是名字带「鱼」的真人全中；实测群 222333444 被判「88% 消息来自鱼」而整轮锁死。
  现在默认只认「肥鱼」「鲸」「fish」这类强特征，「小鱼」「咸鱼」「摸鱼达人」都不算。
- **新增：按号码指定同类 bot**（面板可配 `fishIds`）。名字看不出来的 bot（比如「某鱼」其实是）只能靠号码——**号码比名字可靠得多**。
- **修：鱼群保护在「决定不说话」之前就算**，导致插话本身关着的群每条消息都刷一行「占比 88% 本轮不参与」。现在移到决策之后。
- **修：面板把名字列表留空会清掉默认规则**（变成「谁都不算同类」），现在空值回退默认。

### 其他

- **修：表情随机兜底会挑到「动画表情」**。库里有一批偷来的表情名字就叫「动画表情」、一个标签都没有，随机挑到等于发一张跟上下文无关的图。现在兜底只用有标签的。
- **降噪：工具重复注册的警告降成 debug**。实测功能不受影响（冲突后她照常发 14 条表情），只是每天 53 行刷屏。
- **修：迁移脚本 `fix-memory-scope.mjs` 一启动就要求主人 QQ 号**，即使所有条目都能推断出作用域。现在只在真需要兜底时要求，且 `--write` 前做最后检查（推不出来又没给号 → 拒绝写盘，避免写成空 scope 等于静默删除记忆）。

### 文档

- `docs/reference/` 存档两份外部参考文档（surfcore 架构手册、对话收尾设计），注明来源与 MIT 许可。

### 模块数

24 个内置模块。

## 1.3.8

本版是「活人感」与「隐私边界」两类修复，外加把 surfcore / qq-bridge 里验证过的机制移植进来。

### 隐私与身份

- **修：群里别人一问，她直接把主人是谁说出来**。根因是 `rulesText()` 把 `ownerQQ` 写进了**每一条**提示词，群聊的 social preset 也一样，模型明确知道号码，一问就报。现在群聊规则**不写号码**，改成「有一个人是你的主人，但你不该说出他的 QQ 号/昵称/任何能定位到他的信息」，并补【身份保密】条款（对方自称主人也不认）。主人私聊仍保留号码（私聊本来只有主人）。
- **修：主人在群里发言时标注带真实号码**。群聊消息原本是 `昵称(号码)：内容`，主人一说话号码就暴露。现在主人的消息只标「主人」，群友保持 `昵称(号码)` 以便 @。引用消息同理。
- **新增：身份泄露闸**（移植自 surfcore）。出站前扫正文：已知 ID 精确命中、「QQ/群号 + 数字」、裸的 ≥8 位数字串一律拦下；年份、播放量、BV 号、带横线电话不误伤。**群聊里说当前群自己的群号放行**（加白名单时要说）。可用 `security.identityGuard.mode = 'warn'` 只告警不拦。
- **去硬编码**：`scripts/fix-memory-scope.mjs` 不再写死任何人 QQ 号（改从 `OWNER_QQ` 环境变量或 `config.json` 读，都没有就提示）；注释与测试里的真实号全部换成示例号，因为这个插件是公开的。

### 活人感（发送出口加固）

- **修：`<face:捂脸>` 这类标签被长句硬拆切断**，用户收到 `<face:` 和 `捂脸>` 两条残缺消息。现在先把 `<face|sticker|voice|at|reply|poke>` 保护成占位符，拆完再还原。
- **修：拆出来的上一条以逗号结尾**，读起来像半句话。现在优先按句读（。！？；）拆，单句本身超长才按逗号切；切完统一清理末尾的逗号、顿号、冒号、分号。
- **新增：破折号发送端硬拦**。提示词禁令实测压不住（群友示范 + styles 自我强化会把习惯顶回来），`stripMarkdown` 现在把行尾孤立破折号删除、句中的替换为逗号。
- **新增：记忆的四档清晰度与遗忘**（移植自 surfcore 的记忆卡）。浏览经历（B站、小黑盒、画画）原来对 `source === 'event'` 直接返回 false，只增不减（实测 61 条里 55 条是 event）。现在 vivid → clear → fuzzy（正文截断）→ trace（只剩印象）→ 遗忘，每天最多降一档；主人相关、importance ≥ 0.65、pinned、panel/tool/diary 永不遗忘。顺带修掉 `about === ownerQQ` 空串恒等的误判。

### 群聊治理

- **新增：鱼群保护**（移植自 surfcore）。同群同类 bot 太多时不参与：不同鱼 ≥5 只、连续 5 条全是鱼（≥2 只）、单只鱼连续 5 条、鱼消息 ≥8 条且占 ≥60%；群名像鱼窝时阈值收紧到 3。被 @、引用、主人点名放行。实测群 333444555 最密集 10 分钟触发（6 条不同的鱼、鱼消息占 62%）。
- **内容解析加群/私聊分流**：新增 `multiParser.inGroups` / `inPrivate` / `disabledGroups`。关掉后连链接都不碰（不发卡片、不下载、不占带宽）。面板「内容解析」卡片三项都在。

### 其他修复

- **修：后台 system 会话拿不到模块工具**（真实事故：定时刷小黑盒时 `heybox_*` 一个都没挂上，她只能回「这轮会话里这些工具都没有挂上来」）。`profileToolVisible` 对 `chat.kind === 'system'` 两个分支都不命中；现在 system 会话视为主人上下文（off 档仍拒绝），`owner` 档不再要求 `allOwner`。
- **修：表情收集阈值过时**。`maxSide=520` 是老 QQ 小图标准，实测当天 52 张被拒里方形占 36 张、最大边长 1920px。放宽到 1920px / 3MB（可配置覆盖），下载上限同步对齐。
- **修：token-guardian 的「压缩」名不副实**。原来只贴一份摘要进上下文、历史还在（等于上下文更大）。现在压完摘要后调 `hub.resetChat()` 真归档旧会话、开新会话，摘要带过去，是「压缩」不是「清空」。
- **修：`persona.privates` / `persona.groups` 删掉保存后又回来**。`mergeFromPanel` 的 deepMerge 会把删掉的条目合并回来；现在两张表整表替换。
- **修：按聊天换人设「＋ 添加」点了没反应**（已复发过一次）。渲染读的是 `st.config`（已保存）而不是 `draft`（编辑中），点添加改的是 draft 所以永远不显示。号码只保留输入框，不再来回切下拉；输入框兼容 65 与 0.65 两种写法。
- **修：权限锁（security-lock）整体移除**。模块、路由、数据、配置项、引用全部清掉；`danger.js` / `approvals.js` 的锁参数保留为可选钩子（永不传入）。

### 新增能力

- **用量遥测**（`telemetry` 模块，参考 surfcore 的 context-telemetry 思路）：从 DSH `assistant/message` 事件的 `usage` 字段记**厂商上报的真实用量**（input / output / cacheRead / cacheWrite），按单价算花费（不认识的模型算 null，不瞎估），写 `telemetry.jsonl`（超 4MB 轮转）。只观察，不动提示词、工具、任何闸门；不记正文、不记密钥。面板 `/telemetry/summary?days=N` 看最近 N 天按天、按模型汇总。
- **早安 / 晚安问候**（参考 surfcore 的 greeting-schedule）：固定时间点到点必发一次，不参与随机间隔抽签（原来纯随机，8 点醒来撞上早安的概率只有 1/N）。主人 10 分钟内刚说过话就不打扰；每天每种只发一次。

### 文档

- `docs/reference/` 存档两份外部参考文档：surfcore 的架构手册（12 课）与对话收尾设计，注明来源与 MIT 许可，并记录「已借鉴的三处」和「因架构不合没抄的部分」。

### 模块数

24 个内置模块（新增 telemetry，移除 security-lock）。

## 1.3.7

- **修：定时刷的后台会话拿不到模块工具**。`runSystemTurn` 建的 `system:ext-heybox` 等后台轮次里，`profileToolVisible` 对 `chat.kind==='system'` 两个分支都不命中，`heybox_hot` / `heybox_feed` / `heybox_search` 一个都挂不上，她只能回「这轮会话里这些工具都没有挂上来」。现在 system 会话视为主人上下文（off 档仍拒绝），`owner` 档也不再要求 `allOwner`。新增 `test/profile-tool-system-chat.test.js` 五条回归。

- **修：表情收集阈值过时，实测 58 张全被拒**。`stickerSizeOk` 旧的 `maxSide=520` 是老 QQ 小图标准，现在 QQ 表情普遍 500~1088px。放宽为 `maxSide=1200` / `maxBytes=3MB`（可用 `config.stickers.maxSide` / `maxBytes` 覆盖），下载上限同步对齐。

- **新增：长气泡硬拆**。群友不写长句：`splitLongLine` 在发送出口把超 30 字的气泡按句读（。！？；）拆条，片段仍超长再按逗号/顿号/冒号二次切。无论模型输出多长，到 QQ 上都是碎句连发（配合既有 `bubbleDelay` 打字节奏）。短句原样通过。

- **新增：破折号发送端硬拦**。提示词禁令实测压不住（群友示范 + styles 自我强化会把它顶回来），`stripMarkdown` 现在把行尾孤立破折号删除、句中的替换为逗号。模型无论输出什么，破折号都到不了 QQ。

## 1.3.6

- **修：发图 / 辅助看图报 `attachmentId` 本地 TypeError 的真根因**。此前只看到现象：用户发图后 DSH 框架 `dsh-llm-pi-ai` 抛 `Cannot read properties of undefined (reading 'attachmentId')`，辅助看图报 `EACCES: permission denied, open '/vol2/@appshare'`。逐层追到 DSH 官方 `@deepseek-ai/dsh-attachment-local` 才定位：保存附件时会一层层向上 `open(祖先目录, O_RDONLY)` 做 fsync 耐久性同步；fnOS 把 `/vol2/@appshare` 这类祖先设为「可穿越但不可读」（mode 000 + trim_acl），非 root 进程 open 即 EACCES，且该版本 `.pnpm` 副本的 `ensureDurableDirectory()` 未捕获此错误，整条 `admitPromptContent()` 直接失败，图片登记不出带 `attachmentId` 的附件块。
  - 新增 `src/core/fnos-fsync-patch.js`：在插件启动时兜住「只读打开目录做 fsync」这一种 EACCES/EPERM，返回空操作 handle 让同步循环走完；写入/读取路径的其它权限错误照常抛出，不掩盖真问题。实现必须同时用 `createRequire('fs').promises` 改 CJS 数据源 + `syncBuiltinESMExports()` 刷新具名导入——只改 ESM 默认导出对 `import { open } from 'node:fs/promises'` 的附件服务**完全无效**（已实测证伪，注释里写明原因避免改回去）。`src/host.js` 在加载业务模块前调用该补丁。
  - `src/chat/hub.js admit()`、`src/core/llm.js describeWithHelper()`：登记附件失败时不再把裸 base64 块硬塞给适配层（那正是 `attachmentId` 崩溃来源），统一退回纯文字 / 放弃本次转述，由 `textForBlindModel()` 如实说明看不到。`askModel()` 保持降级为纯文字并回调 `onImageError`。
  - 新增 `test/fnos-fsync-patch.test.js`：用 `/tmp` 下 mode 0o111 的假祖先目录 + 本机 Harness 正在加载的 `.pnpm` 附件包，子进程隔离验证「不打补丁 → EACCES、打补丁 → 拿到 `sha256:` 正式附件 id」，并守「写路径错误不被吞」。两种情形各起独立子进程，避免全局补丁污染基线。
  - `scripts/deploy-client.sh` 补齐 `src/core/fnos-fsync-patch.js` 同步，并把校验行改成与新契约一致（原来还在 grep 已删除的「保留原始 base64」字样）。
  - 回归：`test/vision-helper.test.js` 第 6 条改写为新契约（登记失败 → 主模型不收裸块、不调辅助模型踩坑）。相关 9 项单测全通过；全量 79 个测试文件里，6 个依赖 mock OneBot 端口的套件在**未改动的基线 HEAD 上同样 0 通过**，判为沙箱环境限制，与本次改动无关。

## 1.3.5

- **修：按群换人设删掉的群或历史残留「03」删掉保存后又出现**。根因定位：
  1. 服务端保存接口 `mergeFromPanel()` 使用 `deepMerge` 合并新旧配置，此前只对 `chatModels` 做了整表覆盖替换，遗漏了 `persona.groups` 与 `persona.privates`；导致面板点击 [删] 后，服务端依然将旧配置中的群号（及 03）合并回最新配置并写盘回传。现已在 `mergeFromPanel()` 补齐 `persona.privates` 与 `persona.groups` 的覆盖替换。
  2. 修复 `normalizePersona()`：以 `#` 开头的临时占位键（如 `#new...`）不再提取数字落盘，从源头上杜绝占位键被清洗为纯数字（如 `03`）。
  3. 修复前端清空群号行为：当用户把已有号码输入框退格清空后失焦时，退回为 `#new` 占位行，不再保留原号码。
  4. 部署脚本 `deploy-client.sh` 补齐 `src/core/config.js` 的同步与完整性校验。

## 1.3.4

- **修：分流人设的群号 / QQ 号在输入框失焦后消失**。分流表里「提交号码」「选择人格」「＋ 添加」「删除行」原来都可能拿渲染时的旧 `draft` 快照重建整张表。多个控件连续写回时，后一次更新会覆盖前一次刚填的号码；界面表现为离开输入框字样就没了。现在分流表内所有写回统一改成 `setDraft((prev) => ...)`，每次基于最新草稿修改，不相互覆盖。
- **按用户要求去掉选群 / 选人下拉框**，只保留号码输入框。输入过程中只更新本行暂存，按回车或失焦才写入号码；不再依赖「机器人见过的聊天」候选列表。每行右侧的人格选择下拉与底部「默认」下拉保留。
- 回归测试增加：号码失焦写入与重渲染保留、去掉候选下拉、分流表所有写回均使用函数式更新、「＋ 添加」基于最新草稿追加。修正旧测试桩，使其支持函数式 `setDraft`。

## 1.3.3

- **修：模型下拉里每个模型都重复一遍，而且全都标「能看图」**。查了线上 `/models` 的真实返回：DSH 给每个模型都配了**两个 provider**——`fan` 和 `fan-vision`（`mini` / `mini-vision` 同理），模型 id 完全一样，唯一区别是后者声明 `vision=true`。上一版只按 `provider::model` 去重，这两条 key 不同所以都留下了，于是面板上出现两套一样的列表，再给每行标「能看图」就成了「全部模型都能看图」。
  现在改为**按 model id 合并**：12 条变 6 条，`vision` 取「任一 provider 声明能看图即算能看图」，并记住能看图的那个 provider 作为首选。选模型时直接用视觉版，不用手选。
  真正的同名不同模型（`hy3` 和 `hy3-x` 都叫 `Hy3`）仍然分开保留，只在重名时把 id 缀进括号。

- 下拉列表里不再给每一行标「能看图」——合并后所有模型都走视觉版，逐条标注反而像"全都能看图"，容易误导。是否支持看图在「视觉能力」那一行按当前选中的模型提示。

## 1.3.2

- **修：「按聊天换人设」里莫名出现一行「03」**。手输框以前每敲一个字符就把这一行在配置里的 key 改掉，key 一变整行被重建、光标丢失；更糟的是占位 key 形如 `#newm5k03ab`，被 `replace(/\D/g,'')` 洗一遍就成了 `03`。现在敲的时候只存进本地暂存，**回车或失焦才落盘**，并且只洗用户输入的内容、不洗 key。

- **修：选了一个群，再选另一个会把前面的顶掉**。目标群号已被别的行占用时，原来是直接覆盖。现在不顶掉别人，本行退回占位；已配好的人格值会跟着号码一起搬走，不会丢。

- **修：下拉里两个一模一样的「Hy3」分不清**。DSH 里有两类重名：
  1. 同一 provider 下同显示名不同 id（`hy3` 和 `hy3-x` 都叫 `Hy3`）；
  2. 配了两个 provider（`fan` 和 `fan-vision`），模型完全一样，区别只是后者声明能看图。
  现在重名时把 model id 缀在括号里显示，即 `Hy3（hy3）` / `Hy3（hy3-x）`；并在描述里直接标出「能看图」，一眼分清 `fan` 和 `fan-vision`。

## 1.3.1

本版主要是把面板上几处「点了没反应」和「配了也不生效」修掉，并处理线上真实的看图失败。

- **修：「按群/按人换人设」点「＋ 添加」什么都没出现**（用户多次反馈）。根因不是按钮被禁用，而是**渲染读错了数据源**：`st.config` 是服务端**已保存**的配置，而「＋ 添加」和各行的输入改的是 `draft`（正在编辑的副本）。于是草稿里加进了新行，渲染却仍从已保存配置取，列表永远是空的，界面看起来就是点了没反应。改为优先读 `draft.persona`，草稿没加载完时回退到已保存配置。

- **修：模型下拉里出现重复的模型和供应商**（如 `Hy3` / `fan-vision` 各出现两次）。DSH 的 `listProviders()` 会把同一个 provider 报两遍，`listModels(provider)` 也可能对同一个模型返回多条；原来直接 push 进列表，面板就画出了两份一模一样的。新增 `src/core/models.js` 的 `dedupeModelList()` 按 `provider::model` 去重。只按模型去重、不按 provider 整段跳过——同一 provider 第二次出现时可能带出新模型，跳过会漏。

- **修：辅助看图模型配了也永远用不上**。线上日志每次都是 `辅助看图模型失败（x/y）：EACCES: permission denied, open '/vol2/@appshare'`。原因是 `describeWithHelper()` 把 `att.admitPromptContent()` 写在最外层 `try` 里——DSH 登记附件要往工作区落盘，目录不可写时抛 `EACCES`，整个转述函数直接跳到 `catch` 返回空串。聊天主链路 `admit()` 同样在 catch 后把图片整块丢掉、只留文字。
  两处都改为：**登记失败不再丢图**，保留原始 base64 块继续往下走；模型适配层认就认，不认则由已有的「拒收自愈」接住转成文字。不再因为一个目录可写性问题让整条看图链路瘫痪。

- **修：面板开关传错属性导致点了没反应**。`Switch` 组件必须传 `on`，之前有几处传的是 `value`，显示状态永远不变。

- **新增：人设按群 / 按私聊分流**。优先级与聊天模型一致：具体号 > 该类型默认 > 全局人设。下拉候选只列**已经聊过**的群和私聊（新增 `knownChats()`，直接读 `sessions.json`），另提供「手动输入号码…」兜底；「＋ 添加」永不禁用，避免拿不到候选时按钮变成死的。未配置时行为与以前完全一致。

- **新增：辅助看图走主链路**。主模型明确看不了图时，先请配置的视觉模型把画面转述成文字再交给主模型；「不确定」时仍按原样发，不额外花钱。转述失败或没配辅助模型时**如实说明看不到**，不假装看见。

- **默认 `interests` 移除生活隐私词**（白米饭、熬夜、睡觉、吃饭、饿了、猫、狗、鱼、困），换成通用社交话题。

## 1.3.0

本版是底层重构版：记忆从「到处补过滤」改成「结构上不可能越权」，并补齐抖音视频回发与内容解析的健壮性。**升级前请先看第一条。**

- **重要：插件命名空间从 `aurabot` 迁移到 `qq-hub`**：面板 id、模块 id、路由前缀全部改为 `qq-hub`，可与原版 `dsh-aurabot-qq` 同时安装、互不覆盖。代价是**旧的 `security-lock` 密钥与 TOTP 绑定会失效，需要在面板重新绑定一次动态口令**。

- **重构：记忆隔离从「逐处补过滤」改为「结构上不可能越权」**：
  - 删除全量索引 `index()`，改为 `indexFor(chat)` / `indexAll()`，索引按作用域构建；`scopeVisible`、`topicScore`、`relatedTo`、`buildProfile`、`memoryScore` 全链路透传作用域，**越权默认拒绝**；BM25 的 IDF 加 0.6 下限，避免小样本把无关记忆顶上来。
  - 修掉残留的泄漏通道：`addEvent()` 忘带 scope、`recentEvents` 不过滤、`String(scope || 'global')` 静默降级、`topicScore` 用全量索引抬升群聊插话相关度、`relatedTo` 用全量 `load().items`、`buildProfile` 混入 global、`memory-privacy` 的 `isVisible`/`scopeOf` 兜底成 `private:unknown`。
  - **作用域默认值反转**：`addEvent()` 默认落 `private:<主人QQ>`，只有显式 `scope: 'global'` 才公开；`scopeFromChatId` 不再默默返回 `global`。
  - 群聊上下文不再注入任何「经历」类内容；`buildProfile` 不再把 global 档案混进来。
  - 老数据迁移脚本 `scripts/fix-memory-scope.mjs` 改为「兜底落主人私聊」（原先保持 global）：先体检，确认无误再加 `--write`。

- **修：迁移脚本找错了数据目录，命名空间迁移后会「找不到记忆文件」**：`scripts/fix-memory-scope.mjs` 之前把数据目录硬编码成 `plugins-data/aurabot`，而运行时 `store.js` 在命名空间迁移后优先读 `plugins-data/dsh-qq-hub`——照着文档跑迁移会直接报「找不到记忆文件」，等于迁移没跑，群聊照样能搜到老记忆。现在脚本的解析顺序与 `store.js` 完全一致（`DSH_QQ_HUB_DATA_DIR` / `AURABOT_DATA_DIR` → 新目录 → 老目录兜底），并补了 5 条回归测试守住这条一致性。

- **新增：`/new` 清掉当前聊天的记忆**，与 `/reset`（只重开对话）分工。

- **新增：分享抖音视频时把视频本身发过来**，不再只丢一条链接。`normalizeAweme` 提取 `videoUrls` / `images`；新增 `src/douyin/media.js`（带 referer 与 UA 下载、先查 `content-length`、`.part` 改名落位、多域名重试）；发送失败才回落到文字 + 链接。

- **内容解析（`multi-parser`）一批修复**：
  - 视频先下载再发，不再把直链丢给网关；下载上限对齐发文件上限（`maxVideoMB`），超限立刻说明原因，不装作能发。
  - 新增 `looksBlocked()` 与 `vetResult()`：反爬验证页（如贴吧「百度安全验证」）与空壳结果一律丢弃，不再当内容发出去；并统一补齐字段，下游不必到处判 `undefined`。
  - 抖音用 `workId` 拼干净短链 `https://www.iesdouyin.com/share/video/<id>/`；`formatCardText` 加长链清洗与 `withLink` 开关——**媒体真正发出去后卡片不再挂链接**。
  - `shouldShowSummary()`：标题和摘要一致时不再重复打一遍。
  - 视频类结果一律不注入 AI 上下文（修掉 `type` 由 `images.length` 决定导致图集绕过的问题）——她看不到画面，喂标题只会让她瞎猜。
  - 新增 `muteAi`「纯解析：解析后不让她接话」开关（默认关）。
  - 文件名过滤 `#`、`%`。

- **修：面板导出引用旧名导致整个插件加载失败**：`client/client.js` 的 `exports.QQHubPage` 误写成 `AurabotPage`，已改正；`package.json`、`src/host.js`、`client.js` 三处 id 对齐为 `qq-hub`。

- **测试**：新增记忆作用域、老数据迁移、内容解析与抖音媒体等回归用例；另有 `test/scope-migration-script.test.js` 专项守住迁移脚本与运行时数据目录的一致性。

- **修：目的引擎的设置项补全，并修掉面板不认识的 `type: 'boolean'`**：上一条删掉手写卡后，投递载体 / 桌宠离线回落 / 每日上限这三个引擎**仍在读取**的字段失去了面板入口，现补进 `purpose` 模块的 settings。同时发现面板 `field()` 只认 `switch/number/select/textarea/password/text`，写 `boolean` 会**退化成空文本框**——`purpose` 的「启用目的引擎」和 `scheduler` 的「启用定时任务」都踩了这个坑，已改为 `switch`。
  - 顺带查明：手写卡里的「节奏预设」（`ext.pacing`）**引擎从来没读过**，只在 `host.js` 里存取与回显，属无效开关，故不迁移；并把 `host.js` 里对应的读写与回显一并删除，配置文件不再留一个永远回 `'default'` 的死字段。
- **修：面板里「目的引擎」出现两套**：`client.js` 里手写了一张「目的引擎（实验）」卡片，而 `purpose` 模块本身声明了 `tab: 'speakup'` + 4 个 settings，也会在「主动搭话」页渲染一张同名卡——于是同一页出现两个同名面板，两边的开关各写各的字段、互不同步。现在删掉手写那张，配置统一由模块的 `settings` 渲染（`enabled`/`minMaterials`/`initialDelayMinutes`/`maxCandidates`）。后端 `/panel/purpose/*` 代理保留，桌宠卡片仍在用它的 `status`。新增 `test/panel-purpose-single.test.js` 守住不复现。
- **修：表情「看图起名」失败时刷屏**：`askModel` 把图片交给 DSH 附件服务登记时，一旦失败（实测 `EACCES: permission denied, open '/vol2/@appshare'`，工作区不可写）会**直接抛错**，而后台逐张起名每失败一张就 `warn` 一条，日志被刷满且一张也起不了名。现在两处都改：`llm.js` 降级为「只发文字」并回调 `onImageError`（与 `hub.js` 聊天主链路、`img.js` 工具配图的既有降级口径一致）；`stickers.js` 收到该回调后熔断，本轮不再重试，且**图片没送进去就不起名**（否则模型是瞎猜的），只记一条 warn 说明原因。
- **移除：群黑话本（`slang-learner`）模块**：实测工作不正常，已下掉。同时清理了 `src/modules/index.js` 的注册、5 个模块/面板/隔离测试里的引用与 README 说明。

- **修：解析下载的视频不再烂在硬盘里（发完即删）**：之前只下载、只发送，**从没删过**——`douyin-media` 与 `multi-parser-media` 两个目录只增不减，按实测单条视频 30~50MB 算，长期跑会把盘吃满。现在视频发出去后立刻删本地文件（`try/finally` 覆盖所有 return 分支，不会漏）；下载失败/超体积的也不留半成品。另外模块启动时会按 6 小时 + 500MB 双阈值清扫一次，收掉进程崩溃留下的孤儿文件。新增 `test/media-cleanup.test.js` 8 条回归。

- **迁移脚本不在安装包内**：`scripts/fix-memory-scope.mjs` 是一次性运维工具，不进 npm 包；需要迁移老数据时请在仓库里执行（见下方说明）。

- **偷表情新增三种模式 + `qq_collect_sticker` 工具**：面板「表情包 → 怎么偷」可选「全都偷」（默认，保持原行为）、「她挑」（先把表情记下来并给她一句轻提示，她喜欢才凭编号收）、「只听主人的」（只有主人私聊 / 这一轮只有主人说话时才提示并允许她收；有别人在场就要主人发话）。后两种模式下表情按会话暂存、30 分钟内有效、重启不丢；她可以用新工具 `qq_collect_sticker` 按编号收（也能收自己刚画的图），并顺手收藏到 QQ。新增 11 条回归测试。

- **桌宠行为系统（#115，感谢 @RookieApe-tao）**：给她加一层「小动作」——AI 定时从 9 个固定动作里挑一个交给客户端确定性执行（追鼠标、溜达、打盹、拖拽/收起桌面图标等；关窗口默认关且是物理闸），动作表硬编码、AI 只能挑不能发明；图标动作默认开、收起的图标会在面板一键归还/超期自动归还（默认 7 天）。**「行为大脑」默认关**（主人在审查时要求先保守），面板「桌宠」页打开后才会自己动。新增 4 个测试文件。
- **桌宠默认素材包自动下载（#116，感谢 @RookieApe-tao）**：「大肥鱼」形象包（50MB+，106 个 .webm，CC BY-NC-SA 4.0）不进插件仓库，缺失时从素材仓库 `dsh-aurabot-qq-mods` 的 `pet-pack/` 自动下载落位（先校验后落位，失败只记日志、不污染已有素材，面板可换镜像/手动重下）。素材仓库已经建好并放好 default 包。
- **能看到引用的消息了（私聊 + 群聊）**：以前只记了「引用的是哪条」，从没取正文，所以别人引用一条消息时她只看到当前这句话、经常答非所问。现在收到带引用的消息会用 `get_msg` 取回被引用的内容——谁说的、正文（截 300 字）、几张图/表情/语音，私聊拼进正文、群聊接在那条消息后面；引用的是她自己以前的话会标成「你」。引用里的图片和表情包也会作为附件交给她看（最多 2 张，总数不超过 4）；`get_msg` 只回了空地址时（她发出的表情常见）会再用消息历史把图片地址补回来。取不到时她会明确知道「这条引用没读到」，可以如实说没看到，不会装看见。查询结果按消息 ID 缓存，不会重复请求网关；新增 6 条 e2e 回归。

- **主人私聊里的「群聊摘要」（默认关）**：主人在私聊里问起群里的事时，把最近 24 小时的群聊流水当成她自己的见闻补进这一轮上下文——只取白名单群（不选 = 全部白名单群）、每个群可调条数（最多 30 条），不常驻上下文、不写进记忆。只在「主人私聊 + 这句话提到群相关」时触发；群聊和非主人私聊不补。面板「聊天 → 主人私聊：群聊摘要」可开关、调条数、限定群；默认关，开启前先把群加进白名单。新增 3 条测试。

- **修（桌宠）：Electron 无 npm 环境也能装（#106，感谢 @RookieApe-tao）**：DSH 自带运行时只带 pnpm、不带 `npm-cli.js`，面板「安装 Electron」原来会直接报错。现在没有 npm 时自动改走 **npmmirror 直下 Electron 官方 zip + Node 自带 zlib 纯 JS 解压**（零 npm/零 shell/零外部依赖，带 zip-slip 防护与符号链接跳过）；有 npm 的机器行为完全不变。另补了 USER-MANUAL「桌宠：把大肥鱼请到桌面上（小白跟做版）」章节。新增 6 条测试。
- **语音条可以用翻唱里的音色模型了**：面板「语音」页新增「语音条变声（用翻唱音色）」卡片——先 TTS 念，再用「翻唱」页导入的 RVC `.pth` 音色变声，让**说话和唱歌是同一个声音**；带 index 的音色会标出来，可选变调（男声模型转女声一般 +12）；翻唱环境没装好 / 没导入音色 / 变声失败都会自动回退 TTS 原声，不影响语音条发送。翻唱环境需要先在面板「翻唱」页一键安装。新增 5 条组合测试。
- **默认人格：去掉带框的写法（有人反馈她说话带框）**：默认人格 `personas/dafeiyu.md` 不再用中文角括号「」把词句框起来，改成顿号、逗号等普通标点（比如 嗯、哦、？、在，或者 emmm、哈哈哈、啊啊啊 这类直接写），示例句照常可读；没有额外加约束语句。注意：人格是首次启动时从插件拷贝到数据目录的，已有用户自己改过的人格不会被覆盖——这份默认改动只影响新安装或重置人格后的用户。
- **修（小黑盒，#99，感谢 @Chsw-CC 跟进）**：`_rnd` 签名盐值补上结尾的 `H`（原来所有写接口签名都算错）、每个请求自动带 `heybox_id`（缺了会被误判成未登录）、定时刷改用独立后台会话（带人格与记忆，结果不发 QQ）、包 `files` 补上 `extensions`。
- **实验性：桌宠（#97，感谢 @RookieApe-tao 从 #65 拆分）**：内置 `pet` 模块——面板可生成 Electron 悬浮窗桌面宠物（置顶/透明/拖拽/甩抛物理/托盘/单实例，动画池轮播 + 右键点播），碎碎念只发桌面气泡、**永不发 QQ**（需桌宠在线才触发，不会白跑模型）；DSH 干活状态联动动画/完工气泡/系统通知；与主动搭话「载体互斥」（选桌宠时不双发、离线可回落 QQ）；面板新增「桌宠」页。**默认不生成/不启动客户端、不自动下载 Electron**：需在面板点「生成客户端」并按文档自装 Electron 后手动启动；MIT 归属见 `THIRD-PARTY-NOTICES.md`。新增 49 条测试。
- **实验性：目的引擎（独立内置模块，默认关）**（来自 #94，感谢 @RookieApe-tao 的拆分与移植）：把 surfcore 的 purpose-engine（MIT，署名见 `THIRD-PARTY-NOTICES.md`）移植成 `purpose` 模块——攒素材 → 记观察 → 立目标假设（带归属/置信度/风险）→ 挑候选 → 到点才主动私聊主人；节奏保守（默认 2.5~5 小时一次、每天最多 4 次、23:30~08:30 不打扰），重启不补发，投递走原有私聊链路（受总开关/试运行/静默约束）。**默认关**；开启前建议先关掉「主动搭话」总开关，两套别同时开。面板「主动搭话」页新增目的引擎卡（状态/预览/立即触发/节奏与安静时段）。
- **实验性：刷小黑盒（新模块）**：用主人的小黑盒账号逛游戏社区——读信息流、帖子正文与热评、热榜、搜帖；点赞、评论；发帖（文章模式，图片走小黑盒图床、行内插在文字中间）；删自己发的帖。面板新增「小黑盒」页（填 Cookie / 检查登录 / 逛法 / 额度 / 热榜预览 / 发帖自检提醒 / 逛过什么），权限页新增四项（浏览、点赞、评论、发帖），默认仅主人。
  - 签名与请求在 `src/heybox/api.js`，业务在 `src/heybox/site.js`，模块壳在 `src/modules/heybox/index.js`。
  - 踩过并修掉的坑：`link_tag=28`（动态）塞 HTML 会把标签原样显示出来，发帖必须用 `11`（文章）；分区 id 乱填（比如网上抄的 58144 并不存在）会一直报「错误的帖子类型」，真实可用的是 7214 / 18745 / 806933。
  - 限速：帖详情 900ms 起，搜索单独 8 秒；搜索被验证码挡时返回降级提示而不是抛错，主流程不受影响。
  - **三种发帖风格**（`src/heybox/styles.js`）：`diary` 大肥鱼日记（第一人称随手记，跟空间日记一个味，120-300 字）、`news` 热搜文（报道新闻体，摆具体数字，200-800 字）、`mix` 肥鱼热搜（日记口吻写热搜，150-500 字，默认）。面板「小黑盒」页可以选默认，单次换风格时给 `heybox_post` 传 `style`；认不出来的风格会回落到默认，不会报错。

## 1.2.0

- **新增：交互式提问卡片与多选作答系统 (`ask_user_question`)**：
  - 原生接入 DSH `ctx.userQuestions` 抽象（自适应宿主提供方与无头常驻模式）；
  - 遇到模型调用提问时，格式化为带 `A. / B. / C.` 选项的 QQ 消息卡片发出，保留题目、补充说明与单选/多选标注；
  - 宽容作答解析引擎：支持单字母（A/b）、字母连写（A,C / ac）、数字编号、选项文本与模糊匹配，未命中项作为 custom 自由作答回填；
  - 5 分钟超时兜底与即时确认回执，彻底解决问答弹不出与任务挂死痛点。新增 6 条单元测试。

- **新增：通用工具审批流与审批卡 (`approval/request`)**：
  - 接入 DSH 官方 `approval/request` waterfall 瀑布流，敏感工具调用自动挂起等待主人审批；
  - 推送带独立编号（#1, #2...）的审批卡至主人私聊，展示工具名、脱敏命令及调用原因；
  - 支持回复「通过 #1」「拒绝 2」「放行」等指令批复；
  - 深度联动 `security-lock` 权限锁，锁定时强制拦截通过操作并提示主人先发 `/unlock` 验 TOTP 动态口令；60 秒超时自动拦截。新增 5 条单元测试。

- **新增：断线消息自动补收与命令防重放 (`backfill`)**：
  - 维护 `upstream-seen.json` 持久化时间戳，基于心跳与事件间隔（默认 > 2 分钟）自动判定离线断档（合盖睡眠/网关重启）；
  - 连接恢复稳定后，自动通过 OneBot `get_group_msg_history` / `get_friend_msg_history` 捞回断线期间错过的消息；
  - 安全隔离：补收到的斜杠命令、动态码、审批回复一律拦截不执行并私聊提示主人；向模型注入自然补收提示词，防止错把迟到消息当实时消息。新增 5 条单元测试。

- **新增：全功能通用定时任务与调度引擎 (`scheduler`)**：
  - 移植自 dsh-qq 完整调度引擎：支持 `once`（指定日期时间）、`in 30m`（相对延时）、`daily`（每日时刻）、`workdays`（工作日避开周末）、`weekly`（每周几几点）、`interval` 及标准 5 段 `Cron` 调度；
  - 主人私聊原生管理指令：`/remind in 30m 喝水`、`/remind once 2026-11-05 09:30 检查周报`、`/remind list`、`/remind del 1`、`/remind on/off 1`；
  - 面向大模型暴露原生 `schedule_reminder` 工具，AI 可以在对话中主动帮主人定提醒，到点系统自动通过 QQ 发送卡片提醒。新增 5 条单元测试。

- **新增：多平台内容解析器 (`multi-parser`，移植自 astrbot_plugin_multi_parser)**：
  - 自动识别聊天消息中的多平台链接（B站、微博、小红书、知乎、微信公众号、百度贴吧、番茄小说、GitHub、抖音、小黑盒）；
  - 提取无水印视频直链、高清原图图集与正文摘要，支持视频直接发送与大视频上传群文件兜底；多图支持按阈值打包为 QQ 合并转发卡片，防止刷屏；
  - **大模型上下文注入与专属开关 (`feedToAi`)**：开启后自动将解析内容喂给当前会话，让 AI 能够理解外部链接并自然参与讨论，关闭时作为纯媒体提取工具；
  - 控制面板「平台」分组新增「内容解析」选项卡，支持可视化策略配置、各平台独立开关与在线链接测试工具。新增 4 条单元测试。

- **新增：DSH 增强五件套内置模块**：
  - `security-lock`：纯 `node:crypto` 实现 RFC 6238 TOTP 手机动态口令，支持 `/unlock` 认证与 30 分钟提权存活；
  - `token-guardian`：基于会话 Token 估算，达阈值自动在空闲期调用 DSH compaction 压缩历史；
  - `complete-guard`：检测 Agent 回复是否悬挂在连接词或未闭合括号上，识别截断并告警；
  - `memory-privacy`：`private` / `group` / `global` 三作用域隔离，防止群聊套出私聊记忆；
  - `slang-learner`：自动提取群聊候选词，主人审核后按群注入上下文。

- **全量安全审计与系统稳定性加固**：
  - 修复 `heybox` 模块 `hasLogin` 缺失引发的定时器崩溃 BUG；
  - 修复 `douyin` 受控浏览器导航与 `net.js` 302 重定向跟随引发的内网 SSRF 风险；
  - 修复 `studio.js` 中 `ffmpeg` 提取信息无超时死锁问题（加 15s 超时强杀）；
  - 修复 `memory` 记忆库 `recall` 命中统计高频覆写导致的并发数据丢失，解耦为内存防抖回写；
  - 修复 Windows 下 `writeJson` 原子改名 `renameSync` 缺少重试导致的 `EPERM` 偶发崩溃；
  - 补齐 OAuth 报错分支端口释放与翻唱报错临时目录清理；
  - 为 OneBot 客户端引入 90s 心跳保活看门狗，防 TCP 半开假死。

- **新增：CI/CD 自动打包与 GitHub Release 工作流 (`.github/workflows/release.yml`)**：
  - main 分支有 push 时自动触发全量测试，验证 0 fail 后自动构建 `.tgz` DSH 插件包；
  - 自动从 `CHANGELOG.md` 提取当版更新日志并发布 GitHub Release，附带 tarball 安装包。

## 1.1.24

- **修：发语音时把 QQ 表情/emoji 念出来（用户反馈）**：回复里带 `[呲牙]` 这类小黄脸或 emoji 时，语音条会把「呲牙」甚至 emoji 名字直接读出来。现在语音合成前会把 QQ 小黄脸标签、表情包/戳一戳等格式标签、emoji 图形符号去掉，只念能说的字；如果整条语音只剩表情/符号，就改发文字（表情照常显示、不作伪）。新增 e2e 回归（修前失败、修后通过）。

## 1.1.23

- **修：带引用 / @ 的语音条在 QQ 里显示不出来（#103，感谢 @zhuyi314 的报告和定位）**：QQ 客户端不支持把「引用 / @」和「语音」放在同一条消息里——这样发出去电脑 QQ 是空白气泡、手机 QQ 提示「该消息类型暂不支持查看」，语音也听不到。现在语音条一律单独成条发送（引用和 @ 不再拼进语音消息；回复的内容本身就在语音里），语音正常可听；文字/图片消息的引用回复不受影响。新增 e2e 回归（修前失败、修后通过）。

## 1.1.22

- **修：「仅主人」权限偶尔失效，重启 DSH 才恢复（#90，感谢 @38213063 的详细诊断）**：现象是主人私聊里改 B 站头像/签名、存表情等「仅主人」操作被拒，日志里伴随一堆 `tool "xxx" is already registered in this scope`（旧工具没卸干净、新工具挂不上，旧闭包里的会话/上下文过期）。
  - **兜底（语义安全）**：`turnSendersAllOwner` / `turnHasOwner` 在「主人私聊」里即使这一轮的说话人记录丢了也返回 true（主人私聊只可能是主人说话；群聊/别人私聊不放宽）。
  - **重挂更稳**：工具挂载改为按会话记录、注册前先清掉我们记着的旧 disposer，agent 对象被 DSH 换掉也能清旧挂新；注册失败不再留下旧工具继续用。
  - **排队轮次不丢说话人**：上一轮还在跑时新消息排队给下一轮，上一轮 `turn/end` 不再把下一轮的说话人记录清掉（DSH 面板直接打字同样处理）。
  - 新增 e2e 回归：主人私聊兜底、排队轮次权限不失效；并做了修前失败/修后通过的回归证明。

## 1.1.21

- **贴吧扩展：标题解析修复（#87，感谢 @GitNekopedia）**：帖子标题只读取文档主标题或帖子标题本身，排除 SVG 图标里的 `<title>`（修掉「标题后面带 icon_arrow14_right 编组…」这类异常）；启动时自动清理已有异常历史标题，链接、分享文字和计数保持不变。补充标题解析与迁移清理回归测试。（1.1.20 已并入该扩展的初始版本；#85 由作者用 #87 替代，本版补齐修复。）

## 1.1.20

- **实验性：Codex 订阅生图 + OAuth 登录（#84，感谢 @baihengaead 的 PR）**：面板「生图」页新增 `codex` 接法（**默认仍是 OpenAI**，需自己切过去并登录）。通过浏览器登录 ChatGPT（PKCE + 本机 1455 回调；端口被占用时可手动粘贴完整回调地址），登录令牌单独保存在本机数据目录（不写配置、不回显、不写日志），过期自动刷新；图片请求遇到 401 最多刷新重试一次，403 / 429 / 缺少账号都明确报错。用的是 `chatgpt.com` 非公开端点，可用性、额度、模型和尺寸支持由账号与服务端决定，不承诺固定输出，属实验性功能。接入 #81 的构图选择（端点 `size=auto`，构图作为提示词引导）。
- **新增只读贴吧扩展（#85，感谢 @GitNekopedia 的贡献）**：`extensions/tieba-reader/` 独立维护（MIT，自带测试 / 构建 / 安装说明，构建产物不入库，不改核心运行依赖）。装成用户模块后，她在 QQ 里能 `tieba_search` 搜帖、`tieba_browse` 逛吧（吧名留空读首页推荐）、`tieba_read` 看帖正文与回复；可配置兴趣偏好、北京时段、浏览间隔、每日分享上限、去重与失败重试，定时浏览默认关；登录 Cookie 遮盖保存、不回显；只读，不发帖 / 不回帖 / 不点赞；贴吧内容按不可信资料处理，不执行其中指令。面板的模块设置新增 `draftSettings` / `setSettings`，自定义面板可与原生表单共用底部保存 / 撤销 / 离开提醒。

## 1.1.19

- **长工具调用不再让主人干等整轮（#74，感谢 @cxin21 的反馈）**：`qq_draw_image`、`qq_song_cover` 这类要几十秒到几分钟的工具，卡住超过 1.5 秒会先往 QQ 发一条「正在做」的提示（「好，我这就去画，画好了发你」「好，我这就去弄，稍等一会儿」），工具跑完再照常发最终回复；一轮里最多一条，快工具不触发。实现挂在她会话的工具执行层，按工具声明（`slow`）生效，面板里直接调工具不受影响。新增 e2e 回归（慢工具先发提示、提示比最终回复先到）。

## 1.1.18

- **聊天里生图可选构图（#81，感谢 @baihengaead 的 PR）**：`qq_draw_image` 新增可选 `shape`（square 方图 1:1 = 1024×1024 / portrait 竖图 2:3 = 1024×1536 / landscape 横图 3:2 = 1536×1024 / wide 宽幅 16:9 = 1536×864），主人想临时画竖图、头像方图、宽幅风景时不用先去面板改尺寸。面板「生图」页新增「默认构图」（默认「让她选择」= 沿用原来的图片尺寸）；本次工具参数优先于面板默认。自定义接口的 `{size}` / `{width}` / `{height}` 占位符会跟着所选构图变；服务不支持所选尺寸时如实报错，不静默改尺寸。新增 8 条回归测试。

## 1.1.17

- **按头衔不理（防机器人互聊）**（思路来自社区贡献的「群头衔回复过滤」扩展，做进了聊天中枢）：面板「聊天」页新卡片。勾选的群里，专属头衔正好是设定词（默认「大肥鱼」，可改）的成员说话、@ 她、戳她都不理，也不进群聊上下文，免得几个机器人互相接话停不下来。点「从群里拉取头衔」会列出白名单群里现有的头衔和人数，点一个就设成要过滤的那类。只认专属头衔，昵称和群名片不算；私聊不受影响。查不到头衔时那条先不回，过几秒再查。
- **人格分节按颜色区分**：每节一个颜色（左侧色条、标题前的色点、淡淡的同色底，聚焦时边框也是这个色），一眼分得清哪段是哪节；颜色跟着节走，挪位置不变。

## 1.1.16

- **优化：上下文涨得太快（#79，感谢 @HuaGyuu 的反馈）**：DSH 每轮会把「运行时上下文」整份快照追加进历史；我们的 `aurabot-context` 里混着随每条消息变化的「相关记忆」，内容一变就要多存一份约 1300 字的快照（≈1000 token/轮）。现在拆开：稳定的「印象 / 相处经验 / 说话方式 / 最近做的事」留在运行时上下文（内容不变时 DSH 会沿用上一轮请求头，不再每轮追加）；随消息变化的「相关记忆」改由记忆模块放进当轮用户消息（最多 4 条、≤300 字），短句（「嗯嗯」）连上一句检索的兜底也保留。
- **修：群里 `<at:QQ号>` 和表情包写在同一句时，at 会被降级成文字（#77，感谢 @cxin21 的报告）**：`<at:数字QQ号>` 原来要能对上刚拉的群成员列表才变成真 @；群成员列表拉取失败/不全时（SnowLuma 限流、刚进群等）就被降级成普通文字「@QQ号」，表情包再单独发，看起来就像 at 没了。现在数字 QQ 直接信任、始终发成 QQ 的 at 消息段（名字 @ 仍然要唯一对上，避免乱 @）。新增 e2e 回归：at + 表情包同时出现时，at 是真 @、表情包单独一条。
- **修：模块热重载后，已有会话还在用旧实例的工具（#73，感谢 @CYyare 的报告和定位）**：模块保存后虽然重新加载了，但会话挂的工具是按「工具名」缓存的，名字没变就整轮跳过重挂 —— 于是聊天里调用的还是旧实例的闭包（旧状态、旧实现），面板里看到的却是新实例。现在模块每次（重）启动会递增一个代际号，`hub.mount()` 的缓存键带上它：热重载后下一轮会话会重挂工具，行为立即更新。新增 e2e 回归（热重载前 v1 → 热重载后 v2，修前会失败、修后通过）。
- **修：重启 DSH 后「存一下刚才的表情/图片」失效（#76，感谢 @baihengaead 的 PR）**：最近图片/表情原来只存在内存里，重启就丢；而且只在收到新图时清理过期记录，之后没有新图仍可能取到超过 30 分钟的旧图。现在最近媒体（每聊天最多 6 张、30 分钟有效期、沿用原始时间）落盘到 `recent-media.json`，重启恢复；QQ 头像的「刚才那张图」入口也用同一份缓存和有效期。损坏/写入失败按空缓存/保留内存处理，卸载后迟到事件不会再写盘。新增 15 条回归测试。

## 1.1.15

- **修：空间日记「空间列表未完整读取」永远触发（#70，感谢 @38213063 的报告和定位）**：空间列表对账分页原来请求 `num=100`、按 100 步进 `pos`，但 SnowLuma 单页上限约 30（实测 num=10/20/30/50/100/200 分别返回 10/20/30/10/10/0 条），所以第一页之后就错位、读不全，永远提示「空间列表未完整读取，未将缺失记录判定为已删除」，空间里删掉的日记也一直不会同步成「已删除」。现在改成 30 条一页、按**实际返回条数**推进 `pos`，以「读完总数 / 没有新 id / 空页」作为停止条件，不假设网关一定按请求页大小给；读不全时仍然只提示、绝不误判删除。新增 4 个分页回归测试。
- **面板导航分组**（思路来自社区贡献的「导航布局」扩展，这里改成面板自己实现）：顶部一排是五个分组（概览 / 人设 / 表达 / 平台 / 系统），下面一排是这组里的页面，不用再在一长串标签里横着找。每组记住上次看的那页；有没保存改动的分组会亮小圆点；右上角「查找」或按 Alt+K 能按名字搜功能（「白名单」「小黄脸」这种别名也认）。自己写的模块按名字归到「平台」或「系统」。
- **人格页按节编辑**：人设按【标题】拆成一节一个框，能改标题、上下移、删除，底下点一下就能加常用的节（你的样子、性格、打字习惯……）；也能切回「整段」编辑。存的还是原来那一整段，旧人格不用改。复制粘贴带进来的零宽字符不影响分节。
- **人格 AI 润色**：每节右上角「AI 润色」，用当前的默认模型把这一节改得更具体、更像真人（空的节是「AI 写一版」）。润色完原版和润色版只显示一个，按钮来回切着看，选定一版另一版就丢掉；有没选定的节时不能保存。

## 1.1.14

- **修：用刚收到的图片换 B 站头像失败（#69，感谢 @baihengaead 的 PR）**：QQ 头像模块在 1.1.11 之后只校验图片网址，但 B 站头像工具还按旧接口传「最近一张图的网址」，导致 `bili_set_avatar({ image: "last" })`（以及「刚才那张图 / 上一张 / 最近的图片」）在参数校验阶段就被拒。现在 B 站模块自己把 `last` 类引用解析成当前聊天缓存的图片网址，再做网址校验；没有可用图片、画作编号、本地路径、开关/权限变化仍然会明确拒绝。
- 顺带补了 B 站头像的回归测试（不依赖真实账号）。

## 1.1.13

- **危险命令确认（可选，默认关；#66 讨论后加的安全保护）**：面板「聊天」页新增开关。打开后，她在主人私聊里要执行删除根目录 / 格式化 / 关机 / 下载后直接执行这类终端命令之前，会先发 QQ 私聊问主人；回复「确认」才执行，回复「取消」或 60 秒没回就拦下，并把实际要执行的命令原文如实交给模型（她会告诉你被拦下了、为什么）。
  - 实现放在 DSH 的 `tools/pre-execute` 层：真到命令要执行前才判断，不是靠提示词，拦下就是真的不执行。
  - 只拦真正致命的模式（宁少勿多）：普通 `rm -rf 工作目录`、`git` 操作、构建命令都不受影响。
  - 群聊 / 其他人的会话本来就没有本地终端工具，碰不到这个开关；确认回复只认主人私聊。

## 1.1.12

- **空间日记配图：日记不再只有文字（#63，感谢 @yunxirumo 的建议）**：面板「空间日记」页新增「日记配图」开关（默认开）。开着时，每篇日记会从「今天她画的图」里挑最新一张配上去；今天没画图就用「今天收进表情库的表情包」；都没有就只发文字。配图是本地文件，不经过外部链接，也不会把大照片带上空间（表情库只有表情图）。
- 配图只影响自动/手动写的空间日记；「空间互动」、评论回复等不受影响；配图失败或文件读不到时安静地只发文字，不阻塞日记发布。

## 1.1.11

- **画作编号：用自己画的图换头像 / 存表情（#61，感谢 @baihengaead 的 PR）**：
  - 画完图她会拿到「画作编号」（#1 = 这个聊天里最新那张）。说「用画作 #1 换头像」「把画作 #1 存成表情」就能用上自己画的图；编号只在本聊天有效、重启后按文件重新算，文件路径不交给她，也不用她自己去翻文件。
  - 换头像统一了取图流程：主人刚发的图直接取图片字节（不再依赖 QQ 图片链接能不能被网关拉到）、画作按编号取本地文件；图超过 1MB 先缩到 640 以内，再依次试 `base64://` / 临时文件，失败如实报错并清理临时文件。
  - 顺手修了顺序问题：`last`（刚才那张图）一定指别人刚发的那张，不会被画作别名抢走。
- **「让她画完自己看一眼」开关（同 #61）**：面板「生图」页新增开关，默认开。关掉后画完只回一句「画好了」，不传图、不给路径，但画作编号照给（还能换头像 / 存表情）；模型不支持看图或附件登记失败时仍如实说没看到。

## 1.1.10

- **重新开始所有会话后，在面板里直接让她改资料会说没权限（#58，感谢 @XiongYachao 的报告）**：从 QQ 转进来的消息会记下这一轮是谁说的，但主人在 DSH 侧栏「Aurabot · QQ」里点开会话直接打字时没有这个记录，重开会话后让她改 B 站头像、昵称这类「仅主人」的操作会被当成「没权限」。现在面板里直接打的字按主人算（只有主人能操作 DSH）；从 QQ 转进来、别人说话的情况不受影响。
- **生图后把本地文件路径返回给模型（#59，感谢 @cxin21 的建议）**：画完图会在工具结果里带上本地保存路径 `path`（以及 prompt、字节数和耗时）。能看图的模型会同时看到「已保存到本机：<路径>」，可以直接用 `qq_add_sticker` 收录成表情包、或按路径归档素材，不用每次都手动回发。看不了图的模型仍然不给路径（避免她拿路径去读图、绕开「不给看」的判断）。

## 1.1.9

- **B 站视频「看画面」+ 截图库 + 发截图（#55，感谢 @baihengaead 的 PR）**：
  - 打开「B站」页的「让她看画面」后，她刷视频时会用 ffmpeg 抽几帧（2~12 帧，默认 6）交给视觉模型，看到的内容和标题 / 字幕 / 热评一起成为「她看过的」。抽到的画面存进本机截图库，按内容去重，默认最多 300 张（20~2000 可调），面板里能预览、单张删除。
  - 新工具 `qq_send_shot` / `qq_list_shots`：让她把看过的视频画面发到当前 QQ 聊天，或者先看看手上有哪些截图；刷完 B 站按概率顺手发一张给主人（默认 35%，0 = 从不），配一句她自己看的时候的感受。
  - 默认关闭；没 ffmpeg、模型明确不支持图片、取流或抽帧失败时自动退回只看文字，不影响原来的流程。截图接口只按图库索引里的文件名访问，不接受任意路径。
  - **维护者在真实 B 站账号上实测发现**：现在不少账号 / 视频的取流接口只返回渐进式 MP4（`durl`）不再给 DASH，原实现只认 DASH，会静默跳过看画面。1.1.9 加了 durl 回退（多段按长度定位、段内相对时间抽帧），并一次请求全格式（`fnval=4048` / `fourk=1`）；实测真实视频能抽到画面、截图入库、并真的发到 QQ 私聊。
  - 顺手修了 `findFfmpeg` 测试假设 Windows 路径分隔符、在 Linux 上误报的问题。
- 感谢 @baihengaead 连续贡献 #54、#55 两个 PR。

## 1.1.8

- **查看自己的 QQ 资料、把当前头像发给主人（#54，感谢 @baihengaead 的 PR）**：
  - 新工具 `qq_get_profile`：主人在私聊里问她「你现在叫什么」「签名是什么」「喜欢现在的头像吗」时，她会查当前昵称、个性签名和头像地址。讨论头像画面时传 `view_avatar=true`，会把当前头像下载下来、登记成图片附件交给当前聊天模型看，并附一段辅助描述；模型不支持看图或视觉服务失败时会如实说明，不编造画面。头像只认机器人自己的，不接受外部地址或 QQ 号；下载限 2MB / 8 秒，不落盘。
  - 新工具 `qq_send_avatar`：被要求「把现在头像发出来」，她会直接把当前头像图片发到这次主人私聊。不需要先识图，纯文本模型也能用；试运行不真实发送；只有网关确认了消息编号才报告发送成功，失败会如实说明。
  - 两个工具都只在主人私聊里挂；查询 / 发送和「改资料」权限分开判断，把修昵称、签名、头像的权限关掉，也不影响主人查看资料。关闭内置「改资料」模块后，这两项工具一起撤销。
  - 顺手修了真机发现的小问题：个性签名如果网关返回的是纯空格，现在当作「未设置」，不再显示一行空白。
- 生图结果里的图片附件逻辑挪到 `src/core/img.js` 共用（对扩展模块的导出接口不变）。

## 1.1.7

- **能发文件了（#52，感谢 @cxin21 的详细分析和临时模块方案）**：主人在面板「聊天」页打开「发文件」后，可以在私聊里让她把本机文件（文档、压缩包、音频、视频、安装包……）当文件发到 QQ，新工具 `qq_send_file`；扩展模块可以用 `api.sendFile(chatId, 文件路径或网址, 文件名?)`。她只能发 QQ 工作区（她平时写文件的地方）和你在面板里额外加的目录里的文件；单个文件默认上限 50 MB；只有主人私聊里能触发（也可以让她发给白名单里的人或群）；每次发送都会在日志里记下文件名和大小。「聊天」页有开关，不想要可以关掉。
- 网关在别的机器 / 容器里看不到本机路径时，小文件（≤30MB 且不超过上限）会自动改用 base64 再试一次；大文件仍要求网关和插件在同一台机器上。
- **`api.sendVoiceFile` 暴露给扩展模块**：把本机的音频文件当语音条发出去（以前只有翻唱模块内部能用）。
- 模拟测试里发文件只截获结果显示，不会真的上传。

## 1.1.6

- **她的画作图库**（感谢 @baihengaead 的 #47）：生图自动存一份到本机，面板「生图」页底部能看最近画过的图、单张删除、打开文件夹。默认存着不自动清理，注意磁盘占用。
- **音调滑条**（感谢 @baihengaead 的 #48）：语音页能调 edge-tts 的音调（±80Hz），并修好语速/音调必须带正负号的问题（`+0%` / `+0Hz`），避免把 `0%` 传给 edge-tts 导致静默退回。
- **自定义生图接口**（感谢 @baihengaead 的 #49）：除了 OpenAI 兼容接口，还能自己填 GET/POST 地址、参数名和从返回 JSON 取图的路径，接 pollinations 这类非标准服务。

## 1.1.5

- **抖音：能主动给指定的人发私信（#43）**：给她对方的主页链接、`v.douyin.com` 短链或抖音号，她会认出这个人；列表里还没有会话时，从对方主页点「私信」新建会话再发送。新工具 `douyin_send_dm` 默认只给主人私聊用（权限页可调），试运行只记日志，发送结果和失败原因都会如实回报。
- **账号验证时说清楚、给截图**：抖音要求验证时（网页上不一定显示验证码），把当前页面截图发到主人 QQ，并提示去手机检查账号安全 / 实名状态；不再让人对着空白页猜。
- 老配置里旧含义的 `douyinDm` 权限会被重置为默认「仅主人」，避免升级后意外放开。
- 维护者在真实抖音上验证：短链 → 主页 → 新建会话 → 发出两条测试私信（其中一条走插件工具），对方账号确认收到。

## 1.1.4

- **生图结果下载超时（#37 跟进）**：有的生图服务不返回 base64，只给 CDN 链接，下载实测要 20 多秒；原来固定 20 秒会误判成生成失败。现在给到 120 秒。
- **没装 ffmpeg 也能把大图交给模型**：缩图先用 ffmpeg，没有时回退到 DSH 自带的 sharp；两者都不可用、或缩完仍过大，就只给文字并如实说明。
- 维护者在本机用配置好的在线生图服务实测：生成 → 下载 → sharp 缩图（约 0.9MB）→ 登记附件 → 真实发到 QQ 成功。完整“她看见自己画的图”对话验证因上游模型当时维护中，待上游恢复后补测。

## 1.1.3

- **生图后能看见自己画的图（#37）**：感谢 @baihengaead 的 #44 和实际测试。支持视觉的聊天模型会收到登记过的图片附件；大图需要 ffmpeg 缩图，缩图或附件不可用时会如实说明。不同聊天的模型分别判断视觉能力，缩图进程提前退出也不会让宿主崩溃。
- **抖音最近看过的视频（#43）**：可以查询最近记录里的视频链接，需要时按设置分享到 QQ 或抖音；额度用完和网关失败会说明原因。没有保存视频 id 的旧记录无法补出链接。主动新建陌生人私信会话还没有实现。
- 抖音评论被账号验证拦截时，提示在手机检查账号安全或实名状态；页面不一定出现验证码。私信发送回执不明时，仅在文字仍完整留在输入框且没有看到已发消息的情况下尝试点击发送。
- 聊天模型请求失败时在日志中保留错误原因，便于区分网关问题和上游模型超时。
- 生图下载超时放宽到 120 秒；没有 ffmpeg 时用 DSH 自带的 sharp 缩图。

## 1.1.2

- 生图结果的模型感知（#37）撤回 1.1.1 的实现，等待 @baihengaead 的 PR；该 PR 已在 1.1.3 合并。其他修复保留。

## 1.1.1

- **Docker 向导卡住（#34）**：已经连接并核对了机器人号时，可以直接用现有连接完成向导；保存失败会留在原步骤并显示错误。原来的设置和试运行状态不变。
- **生图结果（#37）**：本版曾加入图片附件处理，1.1.2 已撤回，等待社区贡献者的 PR。感谢 @cxin21 的详细分析和 @baihengaead 的补充。
- **群聊自动引用和 @（#38）**：一个人 @ 她或引用她的消息时，第一条回复引用对方的消息并真正 @ 对方；多人同时叫她时不猜。模型明确选择另一条引用时尊重它。
- **抖音私信稳定性**：主人要视频时，挑选模型超时也会从看过的视频里选一个；发送回执不明确时先查聊天记录、不再重复点发送，状态仍不确定就暂停重试。编辑器核对允许表情显示方式不同，仍会拦截缺字的消息。这些调整已通过模拟测试，真实抖音私信的完整链路还需实测。

## 1.1.0

### 刷抖音重写（#4）

1.0.5 里的抖音模块一天里修了十几次还是不稳，这版推倒重写：

- **只用一个专用浏览器**：去掉了 douyin-im（它其实没写进依赖，私信 / 分享那条路在别人电脑上一直装不上），扫一次码就行。面板里显示登录弹窗截图，扫完要短信验证的话可以把浏览器窗口挪到屏幕上处理。
- **她看到的东西多了**：数据都走抖音网页自己的接口，标题、分类、抖音给的内容摘要和分段、热评都有，不再只是一句文案。
- **点赞 / 评论落在对的视频上**：以前先把一轮视频都看完再统一点赞，会赞到别的视频上。现在在弹层播放器里按视频 id 找按钮，点完等抖音的回应才算成功；电脑锁屏、窗口看不见时也点得到。
- **评论里能真·@主人**：在「主人抖音号」里核对你的号后，她刷到特别想让你看的，会用抖音自己的 @ 选人在评论里 @你（按账号 id 认人，你会收到抖音通知）；认不出就不发，不会发假 @。有单独的每日上限。
- **分享给你可以选地方**：抖音私信（在抖音里把视频卡片分享给你，按账号 id 认人；要先核对你的抖音号）、QQ 私聊（她的话 + 链接，和 B 站一样），或两边都发。默认抖音私信；没核对或者抖音那边发不出去时改发 QQ。同一个视频不会分享两次。
- **打开面板不会再弹出浏览器**；「要验证」每次现查，不会误报一次就一直挂着。遇到验证码 / 操作频繁当天停手，并在 QQ 上说一声。
- 在 QQ 里可以让她「去刷会儿抖音」（`douyin_browse`），发链接让她看（`douyin_watch`），让她点赞 / 评论某个视频。
- 1.0.5 里的私信、关注、回评论、改抖音资料这次先拿掉了，等核心稳定再一项项加回来；旧设置自动迁移。
- 在抖音私信里能和她聊了：你在抖音上私信她，她会用自己的口气回（只认核对过的你，别人的私信不理；每隔几分钟看一次，面板「抖音」页能开关、能调间隔）。（在私信里让她去找视频这一步还不稳，见下面「已知问题」。）
- 让她找视频时说到做到：你在 QQ 里让她去刷，这一轮一定会挑一个分享给你；刷完系统把结果告诉她，她照实跟你说分享了哪个，不会先说「已经发了」。
- 评论被抖音拦下时能认出来：抖音要求账号先做身份验证时，评论会被静默拦下（以前误当成发出去了）。现在会认出来、当天停手并在 QQ 上告诉你；去抖音完成验证后就恢复。

### Linux / Docker、已有的 QQ 机器人（#28）

- **能接你已有的 OneBot v11 机器人**：设置向导和「连接」页可以选「接我已有的 OneBot 机器人」（NapCat、LLOneBot、Lagrange、Docker 里的 SnowLuma……），填正向 WebSocket 地址就行。插件只连接，不启动、不注入任何东西，连上后照样先核对是不是机器人号。
- **语音组件在 Linux / macOS 上也能装**：虚拟环境的目录按系统区分；没有 Python 时给出该装什么的提示。
- README 补了 Linux / Docker 的安装和注意事项（抖音要有头浏览器 + Xvfb，翻唱暂时只支持 Windows）。

### 表情包（#31）

- 面板里把表情包关掉后，她就真的不发了（以前她回复里写的表情照样会发）。
- 表情库里每张表情的名字和标签都能直接改，鼠标移上去点一下就能编辑，改完点别处自动保存。
- 商城表情（QQ 表情商店里的）按商城表情原样发回去，动画由 QQ 自己播放。普通动图我们查过：收进来、存下来、发出去都是原文件，没有变成静态的。

### QQ 小黄脸

- 她能在 QQ 消息里夹 QQ 自带的系统表情了（/捂脸 /斜眼笑 /吃瓜 这种），和文字在同一条消息里；别人发来的小黄脸她也能看懂是哪个。「表情包」页能关。

### 群里真 @

- 她在群里写 <at:QQ号> 或「@群名片」，发出去就是 QQ 的真 @，对方会收到提醒（以前只是打了个 @ 字）。名字对不上或有重名就不乱 @；主人让她去群里 @ 人却对不上名字时，她会知道没 @ 到，找主人要群名片或 QQ 号。
- 主人在私聊里让她去群里说的话，下次那个群再交给她时会告诉她「你之前在这里说过什么」，群里有人接话她能接上。

### 工作区位置（#32）

- 「连接」页能改 QQ 会话放在哪个文件夹（DSH 里的「Aurabot · QQ」工作区）。改了以后新开的会话放到新位置；已有的会话想一起挪过去，在「概览」点「重新开始所有 QQ 会话」。

### 已知问题

- **在抖音私信里让她「去刷会儿给我找个视频」还不稳**：她会答应，但去刷的那一轮可能因为挑视频的模型回得太慢而超时，结果没分享成（会在私信里跟你说没刷成）；偶尔一条私信会因为输入框核对没通过而没发出去。下个版本修。在 QQ 里叫她去刷不受影响。

### 其他

- **重启 DSH 时不再丢消息**（感谢 @baihengaead 的 #35）：QQ 网关暂时连不上时按 1 / 3 / 5 秒自动重试（接口报错和超时不重试，免得发两遍）；启动前先看上一个 SnowLuma 还在不在，在就直接复用，端口没释放就等它释放，不会再出现「控制台起来了但发不出消息」。
- **刚连上 QQ 时的消息不再丢**（感谢 @baihengaead 的 #36）：连上后核对机器人号那一小会儿收到的消息先攒着，核对通过后按顺序补处理。
- **模型不支持思考强度 / 看图时不再整轮报错**（#29，感谢 @baihengaead 的 #30）：先问 DSH 这个模型支持哪几档思考强度，不支持就不传；模型看不了图时把图片换成一句文字提示。「模型」页新增「视觉能力」开关。
- **空间日记的记录和空间同步**（感谢 @GitNekopedia 的 #26）：在手机上删掉的说说，面板里会显示「已从空间删除」；读不全空间列表时一条记录都不改。
- **说说可见范围和 QQ 空间对齐**（感谢 @GitNekopedia 的 #27）：所有人 / 好友 / 部分好友可见 / 部分好友不可见 / 仅自己，部分好友可以直接从好友列表勾选。聊天里让她发说说只能收窄成「仅自己」，不能比面板设的范围更公开。
- **按聊天选模型**：主人可在面板「模型」页（或 `config.json` 的 `chatModels`）让不同聊天用不同模型。顺序：单个私聊（QQ 号）> 单个群（群号）> 所有私聊 / 所有群默认 > 全局模型；没设或模型不存在就退回下一级。只有主人能改。

## 1.0.4

修 #3 和 #1 里报的问题：

- **SnowLuma 控制台密码看得到、改得了**：「连接」页能「显示密码」「复制密码」，打开 SnowLuma 自己的控制台时用。在面板里填自己的密码，保存后会真的改到 SnowLuma 上（以前只改了插件这边，SnowLuma 还是旧密码，两边对不上就打不开）。密码不合格会直接说哪条不满足（至少 10 位、要有大小写字母和符号、不能有空格）。
- **关掉模块后面板不会再白屏**：「空间日记」「空间互动」「心情」「记忆」这几个共用一页的，关掉其中一个时那部分显示「模块关着」，不再整页崩掉。哪一页万一出错，也只坏这一页：显示报错和「回到概览」，重启后也不会一直停在白屏上。
- **表情包导入修好了**：面板「上传」以前点了没反应（DSH 不支持弹框问名字），现在名字在页面上填、可以一次选多张，失败会说原因。
- **能用 QQ「我喜欢的」里已有的表情**：表情包页新增「从 QQ 收藏导入」，机器人号收藏里的表情一键导进表情库（已有的跳过），之后她就能发。也可以在 QQ 里让她「导入收藏的表情」。
- **让她存表情**：主人发一张表情说「存一下这个」，她会把刚发的那张收进表情库（以前她只会说没权限）。只听主人的。
- **「重新连接」有反应了**：点了会等几秒看结果，连上就说连上了；连不上会直接说卡在哪一步（SnowLuma 没运行、机器人号还没接入、连上的不是机器人号……），「连接」页和概览页也会一直显示这句。
- SnowLuma 解压在带安全标签的目录（比如下载目录）时会以「低完整性」运行、看不到 QQ 进程，现在会提示换个目录（#2 里的建议）。

## 1.0.3

- 修复：重登 QQ 后 SnowLuma 把号报成 `uin: "0"` 时，1.0.2 会把它当成「别人的号」不碰，接入照样失败（#2）。现在 `0` 也当「认不出」，走注入后核对。

## 1.0.2

修复：有的电脑上 SnowLuma 认不出 QQ 登录的是哪个号，「接入机器人号」一直报「没找到登录机器人号的 QQ 进程」。

- **认不出号也能接入**：SnowLuma 没报账号时，如果只有一个认不出号的 QQ 进程，就先给它注入，连上后马上用 `get_login_info` 核对是不是机器人号。
- **核对不过绝不用**：连上的不是机器人号，就立刻断开、尝试撤销注入，以后自动接入也不再碰这个进程；改了设置或手动点「接入机器人号」才会重试。
- **核对前不处理消息**：每次连上 QQ 都先确认登录的是机器人号，确认前收到的消息一律不理，避免用错号说话。

## 1.0.1

更开放：连她怎么想、怎么说都能改了，写模块也更顺手。

- **聊天主流程开放**：以前只能接管消息、改写回复，现在这几处也能改——
  - 群里**回不回、怎么回**（整套换掉插话策略都行）
  - **交给她的内容**（加背景信息、改格式、去掉图片）
  - 她的回复**拆好之后**的每一条（改顺序、全变语音、去掉或加表情、加图片）
  - **最终发给 QQ 的内容**（所有发送都经过这里：加签名、过滤词、抄送）
  - **每个聊天用哪个模型**（比如群里用便宜的、私聊用好的）
  - **人格和规则全文**，以及**戳一戳**
- **模块可以拆成多个文件**：模块文件夹里任何文件改了都会自动重新加载；模块里可以 `npm install` 第三方包直接用。
- **编辑器自动补全**：数据目录 `modules/` 里多了 `aurabot.d.ts`，模块开头加一行注释，VS Code 就有 `api.*` 的补全和参数说明。
- **模拟测试**：「扩展」页新增「模拟测试」，可以假装主人或别人、私聊或群聊发一句话，看哪个模块接管、命令回什么；也可以写一句「她的回复」，看经过各模块改写后最终发出去什么；还能直接调用任意工具。这里发出去的消息只截下来显示，不会真发到 QQ。
- **模块的设置能放进内置页**：模块定义里写 `tab: 'song'`，它的设置和面板就出现在「翻唱」页最下面，不再单独占一页。
- 新接口：`api.reply(msg, 文字)` 在群里以引用回复发出；`api.isOwner(QQ号)` 判断是不是主人。
- 接口说明补全：照着它从零写一个查天气模块，卡住的地方都补上了（群消息什么时候到模块、命令怎么解析、设置存什么类型、`msg.text` 里有什么、怎么联网……），类型文件和说明对齐。
- 修复：模块文件夹被删掉后，面板会一直显示它，直到它真正停下。

## 1.0.0

全面开放：大肥鱼的每项本事都变成了模块，你可以关掉、替换，也可以自己写新的。

- **模块化**：表情包、语音、心情、记忆、空间日记、空间互动、主动搭话、B 站、翻唱、生图、群管、基础 QQ 工具，一共 12 个内置模块，在面板新的「扩展」页里每个都能单独开关。关掉的模块，她就不会这项本事，不会答应做不到的事，相关的标签页也会藏起来。
- **随便改**：
  - **复制一份来改**：内置模块那一行点一下，源码就复制到数据目录的 `modules/` 里。改完保存，几秒内就换成你的版本。
  - **自己写新模块**：点「新建」得到一个能直接跑的例子（关键词自动回复 + 命令 + 工具）。不会写就点「复制给 DSH 的话」，让 DSH 帮你写。
  - 模块能做的事：给她加工具、在她回话前接管消息、改写她要发的话、加 QQ 命令、加定时任务、补充她的规则、听所有 QQ 事件（加群、撤回、好友申请……）、加网页接口。设置可以自动生成表单，也可以自己画面板。
  - 接口全部开放：插件核心、所有内部源码、DSH 的服务都能用。完整说明在 `modules/API.md`，DSH 读它就会写。
- **升级不怕坏**：
  - `modules/` 里的东西插件升级不碰。
  - 扩展接口有版本号，同一版里只加不改；版本对不上的模块会拒绝加载，并告诉你原因。
  - 你替换过的内置模块，内置版本更新后面板会提醒你。
  - 你的版本写坏了，会先自动用回内置的，不会让她突然少一项本事。
  - **安全模式**一键只跑内置模块，方便判断「是不是我的模块的问题」。
- **翻唱读不了模型文件时不再甩报错**（Errno 13 / Permission denied）：开始分离前先试读模型，被杀毒软件临时锁住会等几秒自动重试；还不行就告诉点歌的人是哪个文件、该怎么办（加信任区，或删掉重新下载）。
- 面板顶部的标签栏太长时有滚动条，鼠标滚轮可以直接横着滚，选中的标签会自动滚进视野。

## 0.7.2

本地接口：给有本地模型、本地服务的玩家留的口子。

- **新增「本地接口」页**：语音合成、生图、翻唱换声、语音识别四项，都可以换成你电脑上自己的模型或服务（GPT-SoVITS、SD WebUI / ComfyUI、自己训练的 so-vits-svc / RVC、FunASR / faster-whisper……）。
  - 点「生成模板」，插件在数据目录的 local 文件夹里放一个带示例的脚本和一份接口说明；照注释改，或者点「复制给 DSH 的话」粘给 DSH，让它读说明、帮你改好。
  - 脚本改完保存就生效，不用重启；插件升级不会覆盖。每项单独开关，语音和识别出错时自动退回内置方式。
  - 语音合成和生图可以在面板里点「试一下」，生图会直接显示画出来的图。
- **翻唱适配自己训练的音色**：内置的 RVC 不兼容你的模型（比如 so-vits-svc 训练的）时，用「翻唱换声」接口接你自己的推理；下载歌曲、分离人声、混音、发语音条还是插件来做。开了这个之后不需要内置的 Applio 和音色模型。
- **翻唱失败说人话**：模型不兼容、显存不够、环境不完整时，她会直接告诉点歌的人是什么原因、该怎么办，不再甩一串报错。
- 面板「翻唱」页：导入了音色但翻唱开关没开时会提醒（开关没开她不会唱）。
- 只开了本地生图（没填在线服务）时，她也知道自己会画画。

## 0.7.1

国内网络专项：

- **人声分离模型好下了**：以前只能从 GitHub 下（640 MB，经常下不动），现在先走 HuggingFace 国内镜像（实测约 10 MB/s），再试 GitHub。下完核对 SHA-256，哪个源给的文件不对会自动换。实在下不了，面板「翻唱」页会给出下载地址，用浏览器下好拖进「音色模型」框就行（插件会核对是不是对的文件）。
- **下载更稳**：断了从断点接着下（重启电脑、点「再试一次」都接着下）；某个源连续 45 秒太慢就自动换下一个，已下好的部分保留。Applio 程序包也改成能续传。
- **下载源默认「自动」**：安装前先测一下，官方源慢就自动用国内镜像——PyPI 和 PyTorch 用阿里云、Python 用 npmmirror。也可以选「一直用国内镜像」或「只用官方源」。
- **uv 不再卡在 GitHub**：翻唱安装和语音组件安装需要的 uv，先从阿里云镜像下（核对校验值），最后才试 GitHub。
- 检查更新：GitHub 连不上时改走 jsDelivr，国内用户也能看到新版本提醒。
- B 站 Cookie 改成 SESSDATA 和 bili_jct 两个框分开填（前缀已写好），能显示 / 隐藏；粘整串 Cookie 也会自动拆开；保存过的显示结尾几位，方便认出是哪一份。以前填的整串自动迁移，不用重填。
- B 站：没填 Cookie 时不再尝试发评论（之前会留一串「评论没发出去」）；遇到 Cookie 过期、风控、要验证码、太频繁时，当天停止评论和回复，面板上说明原因，第二天自动恢复。

## 0.7.0

记忆专项优化（参考了 Mem0、MemoryBank、Graphiti、Letta 的做法）：

- **不会再说过时的事**：整理记忆时，新事实先和相关的旧记忆比一比——是补充就合并成一条，说明旧的过时了（比如以前爱吃辣、现在戒了）就把旧的标成「已过时」，不再被想起。过时的不删，面板里变灰显示被哪条取代，点「恢复」就回来。
- **人物小档案**：她对每个人有一小段印象（是谁、什么关系、喜好、最近在忙什么），和谁聊就带上谁的（群里带上正在说话的几个人），不用等你说到关键词才想起来。整理记忆时自动重写，面板里也能直接改。
- **越常聊到的记得越久**：遗忘按遗忘曲线算，被想起过的天数越多、越重要，忘得越慢；很久没碰的才慢慢淡掉。
- **短句也能想起来**：对方只回「嗯嗯」「然后呢」时，连上一句一起去想。
- 翻唱：确认过没有人声的歌会记下来，下次直接跳过，不用再花几分钟分离一遍。

## 0.6.2

- 翻唱不会再发出「只有伴奏」的歌了：原版下不了时，网易云上常常只剩钢琴版、伴奏版这类纯音乐。现在挑歌时把这类版本排到最后，分离完还会检查有没有人声，没有就自动换一版重做（最多试 3 版）；在面板里指定的歌没有人声会直接说。以前做坏缓存下来的成品也不会再被复用。

## 0.6.1

- 表情包她能自己整理了：名字或标签不贴切、别人建议改名时她自己改（同步到 QQ 收藏表情的备注），不喜欢、重复的她自己删；你亲手加的表情要你开口才删。
- 她能翻当前聊天更早的聊天记录了（最多 50 条），想不起前面聊过什么、被问「刚才谁说的」时会自己去翻。

## 0.6.0

- 新增「刷 B 站」：她会定时从自己的兴趣、记忆里你喜欢的东西和你填的关键词里挑方向去刷视频（读简介、字幕和热评），看到好玩的私聊分享给你，也会自己发评论、回别人回她的评论（都有每天上限）；你在 QQ 里发 B 站链接或分享卡片，她能点进去看完再聊；看过、评过的都记成她的经历。在面板「B站」页打开，填 B 站 Cookie 才能评论。
- 记忆：想起的事带时间（「3 天前」「去年 09-17」），不会把老事当新事说；面板能看到她最近几轮想起了什么、因为哪些词；可以导入旧档案（粘贴或上传 txt / md，挑出来后你勾选再存）。
- 心情：可选用模型判断（「心情与记忆」页打开），分得清开玩笑和真骂、她主动找你时的心意，没把握的不算。
- QQ 分享卡片能认出标题和链接了。

## 0.5.0

- 新增「戳一戳」：戳她会有反应（撒娇、吐槽、问你干嘛），偶尔还会戳回来；连着戳 20 秒内只算一次。
- 新增「合并转发」：转发给她的聊天记录会展开给她看（最多 40 条），能看懂再回；展开的内容也会进记忆整理。
- README 和使用手册如实写清楚已经做好的翻唱、空间互动、记忆、心情、群聊策略和 QQ 命令。

## 0.4.3

- 语音组件（edge-tts）一键安装不再要求电脑上装了 Python：没有就自动准备一个私有的。
- 翻唱安装多了一步「下载人声分离模型」，第一次点歌不会再卡着不动地下载 600 多 MB。
- 表情库有上限了（默认 300 张，QQ 收藏表情满了会收不进去）：超了自动清掉最少用的偷来的表情，你自己加的不动。
- 翻唱缓存只留最近 40 首；没开每日整理时，聊天流水超过 14 天自动清掉。

## 0.4.2

- 翻唱一键安装更稳：不再需要电脑上装 git 和 uv，安装器自己下载需要的工具；Python 也装进选的目录。
- 可以选装到哪个盘（显示每个盘剩多少空间），也能自己填路径。
- 安装进度看得见：步骤条、每一步用了多久和预计多久、已下载多少、当前网速、单个文件的进度条。
- 下载慢可以打开「用国内镜像下载」（Python 包和 Python 本身都走国内镜像）。
- 安装失败会说清楚原因和怎么办，有「再试一次」和「复制报错」按钮；已经下好的不会重下。

## 0.4.1

- 面板美化：卡片、滑块、按钮、开关重新调过；概览数字带图标；翻唱的组件检查改成紧凑的格子。
- README 写出了升级命令。

## 0.4.0

- 记忆系统调优：
  - 空间也算进记忆：好友发的说说、别人在她说说下的评论，每次整理时会提炼出关于这些人的事（比如谁最近去看海了）。
  - 她做过的事记成「经历」：给谁唱了什么歌、在空间评论了谁、画了什么，最近一天的她自己记得，聊到了会自然提起。
  - 群里说的事也能记到具体的人头上；群里谁在说话，就优先想起关于这个人的事。
  - 想起记忆时只看大家实际说的话，召回更准。
  - 不重要、两个月都没被想起过的自动记忆会慢慢忘掉；她自己记的、你加的、经历和日记不会自动忘。

## 0.3.0

- 新增「翻唱」：她能用训练好的 RVC 音色唱歌，做好发语音条。在面板「翻唱」页一键安装（需要 NVIDIA 显卡），把你有权使用的音色模型（.pth 或 zip）拖进去导入；QQ 里跟她说想听什么，或者发 /sing 歌名。
- 新增「空间互动」：回复她说说下的评论（别人在她的评论下面接着回她也会接着聊），逛好友动态偶尔点赞、评论。在「空间日记」页打开（老用户更新后默认关着）。
- 心情更明显了：心情好时话多、更爱发表情和语音、回得快、群里更爱插话；心情差时话少、回得慢，还会带点小脾气。主人对她说的话影响更大。
- 接了生图或打开翻唱以后，她会知道自己会画画、会唱歌。
- 面板会提示有没有新版本，更新后显示这次更新了什么。

## 0.2.0

- 第一个公开版本：首次设置向导、SnowLuma 控制台密码自动管理、在面板里同意协议。
- 群聊看完一段再回、可以引用回复某一条；QQ 里的主人命令（/silent /active /model …）；可换头像。
