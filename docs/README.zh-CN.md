# dsh-pi

[![npm version](https://img.shields.io/npm/v/%40deepseek-harness-pi%2Fdsh-pi?color=5B58FF)](https://www.npmjs.com/package/@deepseek-harness-pi/dsh-pi)
[![license](https://img.shields.io/npm/l/%40deepseek-harness-pi%2Fdsh-pi)](../LICENSE)
[![bun](https://img.shields.io/badge/runtime-Bun-f472b6?logo=bun)](https://bun.sh/)
[![CI](https://github.com/lanshi17/dsh-pi/actions/workflows/ci.yml/badge.svg)](https://github.com/lanshi17/dsh-pi/actions/workflows/ci.yml)
[![DSH](https://img.shields.io/badge/DSH-0.4.x%20preview-5B58FF)](https://github.com/deepseek-ai/deepseek-harness)

[English](../README.md) · **中文** · [实机演示](#实机演示) · [快速上手](#快速上手) · [仓库详情](#仓库详情) · [命令速查](#常用命令) · [配置](#配置)

**dsh-pi 把 OMP 终端接到 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）上。** OMP 提供编辑器、Markdown 渲染和终端组件，DSH 负责执行智能体任务。dsh-pi 负责把两者接起来，并提供插件、存储和工作流。

在同一个终端里审阅 Git 差异、就地运行测试、体验模型驱动的 `Tab` / `→` 幽灵预测补全、实时查看 Token 与 KV 缓存命中率、管理加密凭据，并调度多智能体工作流——交互终端、print/JSON、RPC、SDK 与 ACP 共用同一智能体内核。

![dsh-pi v0.18.0-rc.4 中文实机演示：/git diff 查看包邮条件改动，!bun 运行边界测试，真实调用 deepseek-v4.1-flash-fast 核对 @shipping.mjs 并输出汇总表格](https://raw.githubusercontent.com/lanshi17/dsh-pi/master/docs/assets/demo-review.zh-CN.gif)

*真机实录（`deepseek-v4.1-flash-fast`）：先用 `/git diff` 查看 `>` 改为 `>=` 的 1 字符改动，再运行 `!bun shipping.test.mjs` 验证 `49→5`、`50→0`、`51→0` 三档订单，最后引用 `@shipping.mjs` 让模型核对边界并输出 Markdown 汇总表格。*

## 核心特性

- **内嵌文件预览与改动浏览**：预览内嵌在主界面右侧三分之一栏，不再弹出居中窗口。每次任务完成且有文件改动时，默认自动打开本轮「任务改动」供查阅（可在 `/settings` 关闭「任务完成后自动打开改动」）。按 `F4` 切换 Git 改动，输入 `/changes` 分组浏览冲突、已暂存、未暂存与未跟踪文件，`Tab` 在补丁与磁盘原文间切换，`/changes chat` 按文件汇总当前会话中成功完成的工具编辑；`/preview README.md:11` 直接跳到指定行，按 `m` 在 Markdown 排版与带行号原文间切换，`Esc` 关闭预览并回到草稿，也支持 `⌘+左键` / `Ctrl+左键` 点击会话或输入框里的本地路径。
- **终端回滚与命令历史**。滚轮翻阅终端输出，空输入框下按 `↑`、`↓` 浏览历史命令。直接拖选文字并使用终端的复制快捷键。
- **模型驱动输入预测补全（`v0.17.0` 新增）**：每轮对话结束或输入停顿后，模型自动在输入框生成暗色幽灵预测；输入匹配前缀自动行内收窄，按 **`Tab`** 或 **光标位于行尾时按 `→`** 一键填入，`Esc` 取消，支持在 `/settings` 随时开关。
- **消息队列与双回车立即发送**：运行中发送的消息会引导或排队在输入框上方，可用 `Alt+Up`/`Shift+Up` 或 `/queue` 重新编辑最后一条；连按两下 `Enter` 会中断回复并立即发送全部排队消息，按 `Esc` 取消回复并把队列按顺序撤回输入框。
- **非阻塞提问与 `Shift+←` 重新调出**：`ask_user_question` 默认使用 DSH 的定时模式：前台等待（`timeout`，默认 120 秒；模型可指定其他时长或 `-1` 永久等待）结束后本轮继续独立工作，未回答的问题仍可稍后回答。在定时或已继续的问题上按 `Esc` 仅收起而不取消，按 `Shift+←` 可重新打开最近一条未回答的问题并提交（打开中的请求走 waterfall，超时后的 continued 调用走 `ctx.userQuestions.answer`）。
- **模型故障切换**：**Model failover** 内置插件在鉴权失败、额度用尽、限流或上游服务失败时，针对同一模型先轮换当前供应商配置的各把 API 密钥；该供应商的全部密钥失效或额度用尽后，切换到下一个提供同一模型的供应商并继续当前回合。不会切换到其他模型；若所有供应商都不提供该模型，则保留原始错误结束当前回合，且不覆盖已保存的默认模型。
- **全视口页面与实时侧栏**：`Ctrl+B` 呼出右侧实时会话栏（模型、目录、任务、目标、用量、KV 缓存与上下文占比）；`/status`、`/context`、`/settings`、`/dsh hub`、`/dsh stats`、`/tool`、`/keys`、`/theme`、`/resume` 统一采用全视口页面：带图标标题栏、分隔线、中性加粗分组标题、仅用于焦点与主操作的强调色、内联状态行和一致的底部按键提示；`/model` 等快速输入与表单仍保留居中对话框。
- **内置供应商目录与 DeepSeek 原生接口**：支持 DeepSeek Responses、Anthropic Messages 与 OpenAI 兼容路由；`/provider add` 搜索目录、遮罩录入一个或多个 API 密钥至 AES-256-GCM 加密库（鉴权失败、额度用尽、限流或上游服务失败时先轮换下一把密钥，再进入其他重试），保存后打开可搜索的默认模型选择器，由你选择新会话使用的模型。内置供应商只填密钥；自定义地址与模型通过 `~/.dsh-pi/agent/models.yml` 注入。
- **文档 OCR 与 11 引擎联网搜索**：通过 `/settings ocr` 与 `/settings search` 实时配置 DeepSeek OCR、MinerU（自建 `/file_parse`、官方 `precise` Token 接口或免 Token 的 `agent` 云端预设）、PaddleOCR（自建 `/layout-parsing`/`/ocr` 或需 Token 的 `cloud` PaddleOCR-VL 任务预设），以及多引擎回退搜索链。
- **DevLex 术语检索插件**：**DevLex 术语检索**内置插件默认启用（可在 `/marketplace` 切换），通过 `~/.dsh-pi/devlex.json`（或 `DEVLEX_ROOT` 指定的 DevLex 检出目录）连接 DevLex MCP 服务，注册模型可调用的 `devlex` 工具。可将开发者黑话、口语描述与 UI/UX 现象解析为规范概念和英文检索关键词，用于代码检索与技术问答；反向模式将目标效果转换为 GitHub、Dribbble、Behance、Awwwards 检索关键词。
- **自进化服务**：**自进化**内置插件默认启用（可在 `/marketplace` 切换），提供 `/dsh evolve` 与 `dsh_evolve`，通过 SkillRegistry 检出目录的版本化候选、审批与落地流程，提出、验证并评估系统提示词和技能库候选改动。
- **数据中心与多智能体编排**：`/data` 集中管理跨工作区会话、快照备份与加密供应商密钥，`/secrets` 仅临时保存当前会话的密钥或密码；`/supervisor`、`/team` 与 `dsh_decide`/`dsh_dispatch`/`dsh_assess` 驱动原生子智能体协作。
- **插件市场**：`/marketplace` 打开插件市场页面。内置插件随包安装且默认启用，选中后按 Enter 可停用或重新启用，重启 dsh-pi 后生效。可通过「联网搜索 dsh-plugin…」或 `/marketplace search <文字>` 经 HTTPS 查询社区 dsh-plugin 插件目录，确认后调用 `dsh plugin --profile dsh-pi add <spec>` 安装；`/marketplace install|remove` 仍按精确包名管理。
- **统一配置中心**：`/config` 打开一个铺满整个视口的全屏 TUI 管理页面，统一管理设置、供应商、模型、插件以及数据中心等其他管理面板。`1–5`、`Tab` 或 `←/→` 切换分区，`Enter` 修改当前行；`/config providers` 等直接进入指定分区。
- **DSH 0.4 预览内核**：本版本固定 DSH `0.4.1-alpha.1`，同时兼容全部 0.4 系列预发布版本及后续 0.4.x 正式版（`>=0.4.0-0 <0.5.0-0`）与 Cordis `4.3.1-alpha.1`、Schemastery `3.21.1-alpha.1`，采用 `ctx.agents.create()`/`resume()`/`createFromData()` 与 `AgentHandle` 生命周期、`agent.ctx` 作用域、`ctx.subagents` 命名提供方与 Agent Teams（`ctx.agentTeams`）、`ctx.goals`、Session Event + Inbox 状态，以及带稳定存储标识和合并 `session-persistence/flush` 通知的 `SessionData` / `SessionPersistence`。消息来源扩展与仅类型 LLM 导入统一改挂 `@deepseek-ai/dsh-llm/types` 类型面。同时保留任务级辅助模型配置（`/config models` 可编辑共享默认值与会话标题、时间线、翻译、自动审查四项覆盖）、`agent/request-finish` 恢复事件、PTC `run_code` 工具注册（`workflowz` 关键字改为驱动 `run_code` 程序）、引用近期对话、按路由匹配摘要推理强度与超限重试的上下文压缩。预览通道 `next` 与正式通道 `latest` 均使用该 DSH `0.4.1-alpha.1` 内核。
- **目标轮次压缩**：**目标轮次压缩**内置插件默认启用（可在 `/marketplace` 切换），每次 `/goal` 自动续行轮次结束后在下一轮开始前触发空闲上下文压缩，避免长时间目标运行溢出上下文窗口；已完成、暂停、阻塞或轮次额度用尽的目标会跳过压缩。
- **Hooks**：**Hooks** 内置插件默认启用（可在 `/marketplace` 停用）；通过 `/hooks` 查看并信任/撤销 `.dsh-pi/hooks.json` shell hooks；`/settings hooks` 编辑 Hooks 开关与按事件过滤。

## 实机演示

以下所有动图均来自隔离环境下真实 `dsh-pi v0.18.0-rc.4` 终端录制；对话演示实时运行在 `deepseek-v4.1-flash-fast` 上。

### 1. 文件预览与 Git 改动浏览（`F4` / `/changes` / `/preview`）

按 `F4` 或输入 `/changes` 在主界面右侧三分之一栏浏览已暂存、未暂存与未跟踪文件；任务完成且产生文件改动时，该栏默认自动打开本轮改动：`Tab` 切换补丁和磁盘上的当前原文；`/preview README.md` 打开排版后的 Markdown，按 `m` 切换带行号源码，`/preview README.md:11` 直接跳到第 11 行，`Esc` 关闭并回到草稿，全程不提交草稿。

![dsh-pi v0.18.0-rc.4 中文实机演示：F4 Git 改动列表、Tab 切换补丁与原文、/preview Markdown 与源码切换](https://raw.githubusercontent.com/lanshi17/dsh-pi/master/docs/assets/demo-previews.zh-CN.gif)

### 2. 模型预测幽灵补全（`Tab` / `→` 一键填充并执行）

首轮解释完 `shipping.mjs` 为何在恰好 $50 时仍收 $5，并建议把 `>` 改成 `>=` 后，模型自动在输入框预测下一句（`现在按你说的改文件吧。 · Tab 填充`）。按 `Tab` 填入、回车提交后，智能体真实执行 `Edit` 并用内联 `Bash` 验证 `49.99`、`50`、`51` 三档（输出 `5 0 0`），右侧自动打开「任务改动」面板；`Tab` 在补丁与原文间切换。

![dsh-pi v0.18.0-rc.4 中文实机演示：模型预测下一句、按 Tab 填充、真实修改 shipping.mjs 并自动打开任务改动面板](https://raw.githubusercontent.com/lanshi17/dsh-pi/master/docs/assets/demo-predict.zh-CN.gif)

### 3. 实时会话侧栏、统一配置中心、插件市场与诊断面板

先用一句话解释 `shipping.mjs`，再依次演示 `Ctrl+B` 右侧会话面板、`/context` 上下文占用构成、`/config` 统一配置中心的五个分页（设置、供应商、模型、插件、高级）、`/marketplace` 插件市场（内置插件与联网搜索 dsh-plugin 入口），以及 `/dsh stats`（DSH 统计）与 `/status`（会话状态）全视口页面。

![dsh-pi v0.18.0-rc.4 中文实机演示：Ctrl+B 侧栏、/context、/config 配置中心分页、/marketplace 插件市场、/dsh stats 与 /status 页面巡览](https://raw.githubusercontent.com/lanshi17/dsh-pi/master/docs/assets/demo-panels.zh-CN.gif)

### 4. 供应商目录引导与遮罩密钥录入

<details>
<summary>查看供应商接入实机演示 · 目录搜索、掩码密钥录入、选择默认模型</summary>

![搜索 DeepSeek，在掩码框中输入 API 密钥并选择默认模型](https://raw.githubusercontent.com/lanshi17/dsh-pi/master/docs/assets/demo-provider.gif)

</details>

## 快速上手

安装 [Bun](https://bun.sh/) ≥1.4.4，并按 DSH CLI 的要求选择 Node 版本。`0.18.0-rc.4` 在预览通道 `next` 与正式通道 `latest` 均使用 DSH `0.4.1-alpha.1` 验证，对应 Node `^24.22.3 || >=26.13.1`。安装时请保留可选依赖，OMP 通过它分发平台二进制。line-diff 工具和 macOS 的 Command 键探测均以 TypeScript 实现；Bun 构建通过 FFI 调用系统框架，不再需要本地 Rust 工具链。

**升级或卸载前，先退出所有实例，并备份 `dsh-pi data` 显示的整个目录。** 旧安装目录内的数据、JSONL 或其他程序的会话不会被导入。详见[升级与维护](#升级与维护)。

```sh
bun install -g @deepseek-ai/dsh @deepseek-harness-pi/dsh-pi
dsh-pi
```

1. **浏览项目。** 键入 `/` 浏览命令，用 `/git diff` 查看未暂存的修改，按 `Ctrl+B` 切换右侧实时会话栏，按 `Esc` 回到输入框。
2. **接入模型。** 输入 `/provider add`，搜索并选择供应商，在掩码框中填入 API 密钥；按 `Enter` 保存该密钥并打开默认模型选择器，选择高亮模型并按 `Enter` 设为新会话默认值，按 `Esc` 可跳过并保留当前默认。连通性检查期间可按 `Enter` 跳过模型发现并保留预设默认模型。已有密钥时用 `↑`/`↓` 选择已有密钥槽进行替换，或选择新增密钥槽追加下一把，选中已有密钥槽后按 `Delete` 再按 `Enter` 确认删除该密钥；留空按 `Enter` 可复用已有密钥。同一厂商的不同套餐会归入可展开的树形分组（`Enter`/`→` 展开，`←` 折叠；输入搜索时直接平铺匹配项）。内置供应商不再提供自定义表单；自定义地址、协议或模型请写入 `~/.dsh-pi/agent/models.yml`。
3. **试着提问。** 输入 `解释 @README.md 里的第一个示例`。运行期间按 `Ctrl+O` 切换工具详情级别；回合完成后按 `Tab` 或行尾 `→` 直接采用预测的下一句提问。

新会话默认使用 `danger-full-access` 权限预设：文件沙箱不限制修改，工具调用也不会弹出审批。可在当前对话中执行 `/permission read-only` 或 `/permission workspace-write`（或按 `Shift+Tab` 循环切换），或在启动前设置 `DSH_PERMISSION_MODE=workspace-write` 修改所有入口的默认值；详见[默认权限模式](CONFIGURATION.md#default-permission-mode)。

## 常见工作流

| 想做什么 | 在终端里怎么做 |
| --- | --- |
| 切换界面语言 | 界面默认使用英文。输入 `/settings`，选中 **Language（语言）**，按 `Enter` 在英文和中文之间切换。选择立即生效并自动保存。也可以直接输入 `/lang zh` 或 `/lang en`。 |
| 采用模型预测的下一句 | 在输入框直接按 `Tab` 或行尾 `→` 填充；`Esc` 忽略，或在 `/settings` 中开关「输入预测补全」。 |
| 发送或撤回消息队列 | 回复过程中连按两下 `Enter` 会中断当前回复并立即发送队列中所有待发消息；按 `Esc` 取消当前回复，并将排队消息按顺序撤回输入框。 |
| 稍后回答提问 | 在非阻塞 `ask_user_question` 对话框按 `Esc` 收起，之后按 `Shift+←` 重新打开最近一条未回答的问题（包括超时后 continued 的调用）。 |
| 尝试另一种实现 | 用 `/fork` 分出一条新对话，保留原会话。用 `/tree` 查看分支关系。 |
| 找回之前的决定 | 用 `Ctrl+F` / `/find` 搜索会话内容，用 `Ctrl+P` / `/history` 找回并复用提问。 |
| 排查上下文与缓存命中 | 用 `/context` 查看每条消息 Token 占比，或按 `Ctrl+B` 打开右侧实时状态栏。 |
| 拆分审阅任务 | 输入 `/supervisor --plan 审阅接口和测试` 预览分工。去掉 `--plan` 后执行，用 `/team` 查看团队任务板。 |
| 复用项目约定 | 在 `/dsh` 管理规则、记忆、技能和提示命令，让新会话沿用项目习惯。 |
| 在 SSH 中传图 | 本机执行 `dsh-pi attach`，再到远端粘贴。用 `/copy code` 把回答里的代码块复制回来。 |
| 分享排查过程 | 用 `/export` 导出可离线阅读的 HTML，或用 `/save` 保存 Markdown。 |

DSH 负责智能体、模型、工具、权限与会话。交互终端、print/JSON、RPC、SDK 和 ACP 共用同一智能体循环。继续阅读 [命令行用法](#用法)、[交互终端概览](#交互终端概览) 或 [升级与维护](#升级与维护)。

## 数据中心

输入 `/data`，用 ↑/↓ 选择项目，Enter 打开，Esc 关闭。各页也可以直接进入：

| 入口 | 操作 |
| --- | --- |
| `/data sessions [关键词]` | 跨工作区查找标题、目录和消息，预览最近十条文字消息，打开、改名、归档。改名与归档只影响数据中心，不改原始记录。 |
| `/data archived` | 查看与取消归档。运行中的会话不能归档。 |
| `/data providers` | 添加、编辑或移除自定义供应商，查看对应模型与密钥引用。 |
| `/data models` | 切换当前模型、单独设置新对话默认模型、移除声明模型。移除最后一个模型请改为移除供应商。 |
| `/data keys` 或 `/login` | 查看来源，新增、更换或删除加密凭据。先填引用名（如 `EXAMPLE_API_KEY`），再在掩码框中填密钥。删除后环境变量可能仍生效。 |
| `/data backups` | 创建、校验、恢复或删除 SQLite 快照。快照在 `data/dsh/backups/`，恢复先退出当前程序，再由启动器执行。 |
| `/data maintain` | 运行 `PRAGMA integrity_check` 和 `foreign_key_check`，截断 WAL，并清理未被数据库或任何 SQLite 快照引用的 `blobs/` 孤立文件。 |

无需启动聊天也可通过 `dsh-pi data --help` 管理。`dsh-pi data` 仍只输出数据目录。示例：

```sh
dsh-pi data summary
dsh-pi data sessions 关键词
dsh-pi data providers
dsh-pi data models
dsh-pi data keys
dsh-pi data backup
dsh-pi data maintain
dsh-pi data backups
dsh-pi data verify <备份ID>
dsh-pi data restore <备份ID> --yes
```

恢复前关闭其他实例。程序校验内容摘要、SQLite 完整性及凭据解密能力，替换前自动保存回退快照，输出的 `rollback` 是其 ID。恢复会覆盖所有工作区的数据库内容，包括备份之后的会话、路由和密钥变更。**快照不含 `credentials.key`、附件、规则或导出文件，不能替代升级前的完整目录备份。** 仅恢复可信的本机备份。密钥已更换或吊销时，恢复旧记录不会使供应商重新启用它。

## 数据存储

运行 `dsh-pi data` 查看当前 `data/` 绝对路径。通过 Bun 安装在 `node_modules` 下的版本共用宿主用户的 `~/.dsh-pi/data`，源码检出仍使用仓库自己的 `data/`。启动器为子进程设置专用的 `HOME`、`DSH_HOME`、缓存和临时目录，忽略外部 `DSH_HOME`。单独运行 `dsh` 使用宿主自己的目录。

- `data/dsh/dsh-pi.sqlite` 保存会话事件、分工作区的提示历史、模型、供应商、默认选择、预设和凭据。DSH 在本地 profile 保留一份模型配置投影，只在新会话启动时读取。会话文本和附件本身没有加密。
- `data/dsh/credentials.key` 是本机自动解密用的主密钥。凭据使用 AES-256-GCM 加密和 HMAC-SHA-256 校验。能同时读取数据库和主密钥的人可以解密凭据，请保护整个目录。
- `data/dsh/attachments/` 保存附件。`data/dsh/workspaces/<工作区路径摘要>/` 保存各项目的规则、记忆、导出文件和笔记。`/save`、`/export` 的文件名相对于该目录，不能指向目录外。
- `data/.dsh-pi/` 保存界面设置、置顶列表、录屏和后台日志。工作区中的命令、技能等仍可作为输入。用户要求的项目编辑、Git 操作、外部程序及向模型发送请求不受存储目录约束。

SQLite 数据库带有显式的应用标识和 schema 版本：更新版本、无法升级的旧版本或外来的数据库会在任何服务读取之前被拒绝，未版本化的当前 dsh-pi 数据库在首次打开时写入当前标识。只读取当前会话格式；旧格式或更新格式的会话会拒绝读取，单条损坏或不支持的会话会被记录警告并跳过，不再导致其他对话全部从 `/resume` 消失。不支持从 JSONL 或其他程序的会话库导入。

## 升级与维护

首次交互启动会从 `@deepseek-ai/dsh-base` 和本包创建 `data/dsh/profiles/dsh-pi`。`dsh-pi setup` 显式创建 profile，`dsh-pi doctor` 检查 DSH 运行时与 profile。

**升级或卸载前请先退出所有进程，备份 `dsh-pi data` 显示的整个目录。** 单独的 SQLite 快照不含 `credentials.key`、附件和偏好。

运行中的会话不会被热替换：打包的 profile 补丁禁用 DSH HMR，profile 配置、模型目录投影和包更新只对新启动/重启的会话生效。升级 dsh-pi（`dsh-pi update` 或手动 `bun install -g`）仍会原地替换包文件；升级前请关闭其他会话，让每个窗口都从新包启动，需要继续旧对话时用 `/resume` 或 `dsh-pi --resume`。如确实需要热重载，可在 profile 的 `cordis.patch.yml` 显式添加 `- id: hmr` 与 `disabled: false`，此时任何 profile 配置或包变更都会重载所有启用 HMR 的会话。

安装版始终使用 `~/.dsh-pi/data`，源码检出始终使用仓库内 `data/`；旧安装目录中的 `data/`、旧 JSONL 和旧偏好不会被自动迁移或导入，重新安装也不会恢复已删除的数据目录。丢失 `credentials.key` 会导致已保存的密钥无法解密。

交互启动直接使用兼容范围内的已安装 DSH（例如 `0.4.0`），不会因为存在更新的兼容版本而强制更新，也不修改全局 `dsh`。仅在没有可用兼容宿主时（最多每六小时）尝试自动安装托管的 DSH；安装失败则报告当前版本不受支持。headless、`acp`、`sdk` 命令、`setup` 和 `doctor` 不自动安装。设置 `DSH_PI_AUTO_UPDATE=0` 可关闭无兼容宿主时的自动安装，设置 `DSH_PI_DSH` 可指定 DSH 可执行文件；`dsh-pi update-dsh` 手动检查并更新托管的 DSH。

`dsh-pi update [--check]` 更新 dsh-pi 自身：预发布版跟随 `next` dist-tag，稳定版跟随 `latest`，由拥有当前全局安装的包管理器（bun 或 npm）安装精确版本并校验包版本；源码检出拒绝自更新，请用 `git pull` 后重新构建。交互启动不会强制自更新到最新发布版，只要当前安装可正常启动就保留现有版本；更新只在显式执行 `dsh-pi update` 或终端 `/update` 时安装。切换 dist-tag 可用 `--tag <latest|next|版本>`，强制重装用 `--force`。终端内 `/update [--check]` 只检查并报告可用版本；`/update` 在确认有新版本后通过启动器交接退出、持独占安装锁安装并重启会话，没有启动器交接时提示运行 `dsh-pi update`。

### 凭据

通过 `/provider add` 接入内置供应商时，保存密钥后会列出目录或接口返回的模型，默认高亮目录推荐模型，由你确认或改选新会话默认模型；连通性检查期间按 `Enter` 可跳过模型发现并保留预设默认模型；按 `Esc` 跳过默认模型选择则只保留已保存的路由，之后可用 `/model` 选择。新配置的 DeepSeek 使用 `openai-responses`，其他内置 pi-ai 路由沿用宿主目录；宿主目录未描述的打包预设会显式写入接口地址、协议与模型列表。内置路由只录入 API 密钥；多把密钥依次保存在主引用与 `_2`、`_3` 等引用中，遇到鉴权失败、额度用尽、限流或上游服务失败会先轮换。自定义路由通过 `~/.dsh-pi/agent/models.yml` 注入，`apiKey` 填写凭证引用名；默认路由也可在启动环境设置 `DEEPSEEK_API_KEY`。请勿把密钥放在聊天、命令参数、网关地址或配置文件中。

TypeSafe 是内置插件 **TypeSafe judge**，默认启用（可在 `/marketplace` 停用）；`typesafe: auto` 会在配置了 `opencode-zen`、`opencode-go` 或 `antdigital` 供应商路由时，自动启用该路由的免费 System One 判断模型。OpenCode 使用 `jev-1.13-free`（通过该路由的 `OPENCODE_API_KEY` 鉴权）；AntDigital MaaS 使用限时免费的 `lingdt-decision-1.0`（`https://maas-api.antdigital.com/v1/systemone`，通过 `ANTDIGITAL_API_KEY` 鉴权）。免费期限可能随时结束；`typesafe: false` 可关闭，`typesafe: true` 使用显式配置的 TypeSafe 端点。进入 `/settings` → **TypeSafe**，或直接运行 `/settings typesafe`，可以保存开关、审批和选择题策略、模型、服务地址、密钥引用、置信度阈值和超时。显式模式的密钥通过遮罩输入，保存在 DSH 加密凭据库，优先于启动环境中的 `TYPESAFE_API_KEY`。开启后会把相关请求和工具参数发送到配置的服务。`/dsh judge on` 和 `/dsh judge off` 只切换当前进程，`/dsh judge status` 查看来源与状态。详见 [TypeSafe judge](FEATURES.md#typesafe-judge)。

### DeepSeek 文档问答与联网

已有路由可用 `/provider edit deepseek` 管理密钥；密钥框只显示可编辑的密钥槽与输入框，编辑模式下默认选中第一把密钥，可用 `↑`/`↓` 切换槽位替换或新增，按 `Delete` 再按 `Enter` 确认删除所选已有密钥，不展示也不能修改地址、协议或模型列表。DeepSeek 的固定地址为 `https://api.deepseek.com`，协议为 `openai-responses`；已有配置不会自动迁移。

- `/model deepseek/deepseek-flash` 支持原生图片、文档问答和按需加载工具。执行 `dsh-pi attach 报告.pdf` 后将附件粘贴到对话，输入问题。Files API 保存文件 24 小时，同进程、相同凭据和解析用途下复用上传结果。重启后可能重新上传并计费。
- `/model deepseek/deepseek-v4-pro` 使用服务端网页搜索，附件通过 OCR 提取文字。Flash 使用延迟工具或自定义补丁时沿用 DSH 搜索。可在[配置](CONFIGURATION.md#deepseek-with-openai-responses)中切换。
- `/tokens` 和 `/stats` 分别展示缓存、推理用量和服务端网页搜索、抓取、图片搜索次数。推理 Token 已包含在输出中。

### 文档 OCR

在对话中输入“用 `dsh_ocr` 识别 `合同.pdf`，逐页列出付款条件”。默认优先使用当前 DeepSeek 路由的 API Key。需要保留版面坐标时，可指定 `rich_layout_recognition`。工具会上传工作区内的整份文件，识别结果会进入对话。DeepSeek 按页计费，断开连接后仍可能计费。

可在 `dsh-pi` 配置或 `/provider ocr` 中选择 MinerU 预设：`custom` 指向自建 `/file_parse`（`ocrMineruEndpoint`）；`precise` 使用 MinerU 云端精准解析接口，需通过 `ocrMineruApiKeyEnv`（默认 `MINERU_API_KEY`）提供 Token，dsh-pi 会自动申请上传地址、轮询批量任务并读取结果 ZIP 中的 `full.md`；`agent` 使用免 Token 的轻量化 Agent 接口（文件需不超过 10 MiB）。PaddleOCR 同样提供 `custom` 与 `cloud` 预设：`cloud` 调用 PaddleOCR-VL（默认 `PaddleOCR-VL-1.8`）云端任务接口，通过 `ocrPaddleApiKeyEnv`（默认 `PADDLEOCR_API_KEY`）提供 Token，dsh-pi 上传文件并轮询任务后将结果 JSONL 转为 Markdown 页面；`custom` 仍可填写 `ocrPaddleEndpoint` 接入自建服务。免密服务只需填写地址；需要密钥时，在 `/data` 的密钥管理中添加凭据并填写对应引用名称。用 `/dsh config` 查看当前策略。详见[配置示例](CONFIGURATION.md#document-ocr)。

## 用法

```sh
dsh-pi                                   # 交互终端，或附带一条初始提示
dsh-pi -p '总结这个仓库'                  # 原生 DSH 一次性回答
git diff | dsh-pi                        # 原生 DSH 从 stdin 读取任务
dsh-pi --mode json '解释这个模块'          # 原生 DSH 换行分隔事件
dsh-pi headless --help                   # 原生 DSH headless 选项
dsh-pi acp                               # 通过 stdio 提供 Agent Client Protocol
dsh-pi agent build "修复解析器测试"        # 在同一 SDK 会话内规划、实现、验证
dsh-pi sdk                               # 通过 stdio 提供 DSH SDK JSON-RPC
dsh-pi -c                                # 继续当前目录最近的可用对话，没有则新建
dsh-pi -c --cwd ../project               # 继续指定目录的最近对话
dsh-pi --resume <dsh-session-id>         # 恢复 DSH 会话
dsh-pi update [--check] [--force]        # 更新 dsh-pi 自身（--check 只检查）
dsh-pi update-dsh                        # 更新托管的 DSH 运行时
```

`-c`（`--continue`）按最近活动时间选择当前目录的对话，不包含父目录或子目录，跳过空对话、已归档、正在使用以及子智能体会话。可追加提示，如 `dsh-pi -c "继续修复"`。不能与 `--resume` 或 `-r` 同用。

在用户目录（`~`）、`/root` 或文件系统根目录 `/` 启动 `dsh-pi` 时，新会话默认在 `<目录>/tmp/` 下创建并执行，目录按需自动创建，避免把临时文件混进用户目录或根目录。其他目录（包括 Git 仓库根目录）保留自身工作区。显式工作区（`--cwd`、`/move`、worktree 切换）和恢复已有会话（`--resume`、`/resume`）仍使用指定的目录；从上述根目录运行 `-c` 时会在默认的 `tmp/` 工作区查找最近会话。

`-p`、`--print`、`--json`、`--mode text|json`、管道 stdin 或重定向 stdout 都会选择原生 `headless` DSH profile，而不是交互式 `dsh-pi` profile；`bin/headless.patch.yml` 仍会挂载 `dsh-pi` 宿主行的核心提示段与技能，并共享同一份启动器级内置插件启用状态，只是不挂载终端行。交互终端中，位置参数组成启动后提交的一条初始提示；以 `-` 开头的提示需在 `--` 之后传入。脚本可用 `dsh-pi headless` 直接向 DSH 传递选项。headless 恢复时需要从会话记录的工作区运行并传入 `--session-id`（或经启动器传入 `--resume`）。

`dsh-pi acp` 通过 JSON-RPC stdio 运行 DSH 自带的 `acp` profile，并用 `bin/acp.patch.yml` 挂载同一套 `dsh-pi` 宿主行（persona、规则/记忆、技能、hooks 与工具）。在 Zed 等 ACP 客户端中把命令设为 `dsh-pi`、参数设为 `acp`；默认路由来自已保存的供应商/模型选择，客户端可创建、列出、恢复和取消持久化会话，stdout 只承载协议消息。

使用 [dsh-pi ADK](SDK.zh-CN.md#dsh-pi-adk) 可以在 TypeScript 或 JavaScript 中定义智能体、复用会话并流式接收事件。

`dsh-pi sdk` 通过 JSON-RPC stdio 运行 DSH 自带的 `sdk` profile，并用 `bin/sdk.patch.yml` 挂载同一套 `dsh-pi` 宿主行。在应用代码里可用包自带客户端调用：

```ts
import { DshPiHarness } from '@deepseek-harness-pi/dsh-pi/sdk'

const harness = new DshPiHarness()
try {
  const result = await harness.run('用一句话总结这个仓库。')
  console.log(result.finalResponse)
} finally {
  await harness.close()
}
```

省略路由时客户端自动读取 dsh-pi 保存的默认供应商/模型；`dsh-pi --profile sdk` 也兼容 DSH 官方 TypeScript 与 Python SDK 客户端的参数。会话复用、命令与图片、流式通知、选择题、审批及官方客户端示例见 [SDK 接入文档](SDK.zh-CN.md)。

## 交互终端概览

| 方面 | 要点 |
| --- | --- |
| 转录 | 轮次执行期间显示紧凑的操作日志，完成后发布一条最终 Markdown 报告，失败以警告形式呈现。`/details`、`/view`、`/tool` 用于查看输出与历史轮次。 |
| 编辑器与 shell | 多行编辑、`@file` 与参数补全、括号粘贴；运行中发送的引导与 `/queue` 排队的消息显示在输入框上方，按 `Alt+Up`（或 `Shift+Up`）或运行 `/queue` 可将最后一条排队消息放回输入框重新编辑（`/queue` 面板中按 `d` 可移除）；回复过程中连按两下 `Enter` 中断回复并立即发送全部排队消息（`doubleEnterMs` 默认 350，设 0 禁用），按 `Esc` 取消回复并把全部排队消息按顺序撤回输入框（`escRecallsQueue` 默认开启）。`!<command>` 在工作区执行 shell 命令；`/secrets` 中带变量名的当前会话条目仅导出到 shell 子进程的环境变量：`!<command>` 命令（可直接使用 `$变量名`）以及模型为同一会话调用的 shell 工具；模型只能看到变量名，看不到变量值，未命名条目不导出；当命令请求 sudo 密码、SSH 口令或其他密码时，终端显示 `*` 遮罩输入框等待手动输入并将密码仅发送给子进程，也可用 `↑`/`↓` 选择 `/secrets` 中当前会话已保存的密钥复用（`Esc` 取消）；`/bg` 运行后台命令。 |
| 会话 | `/new` 在进程内新开会话，`/resume` 选择已持久化的会话；`/fork`、`/rewind`、`/tree`、`/pin`、`/title` 管理谱系与标题。 |
| 模型 | `/model` 选择路由，`/provider` 管理供应商密钥，`/effort` 设置推理强度；选择会持久化为默认值。 |
| 搜索与历史 | `/find` 搜索提问、回复、工具调用与结果；`/history` 搜索已提交提示；`/status`、`/context` 显示诊断与上下文占用。 |
| 显示与导出 | `/theme`、`/color` 调整配色，`/scroll`、`PgUp`/`PgDn` 翻页，`/save` 导出 Markdown 或 JSON。 |
| 文件预览 | 按 `F4` 或输入 `/changes` 浏览 Git 改动。`/changes chat` 按文件汇总当前会话视图中成功执行的工具编辑。`/preview docs/README.zh-CN.md:20` 直接跳到第 20 行。 |
| 扩展 | `/dsh` 管理规则、记忆、技能、关键词与工作流；`lsp`、`dap`、`browser`、`/security`、`/collab` 等内置插件默认启用、可在 `/marketplace` 或 `/config` 停用；`/marketplace` 联网查询 dsh-plugin 目录并管理 profile 的软件包。 |
| 滚动与复制 | 默认使用终端原生回滚、拖选和复制。默认模式启动时清空当前屏幕和旧回滚记录，之后保留本次会话的输出。输入框固定在实时视图底部，向上回滚时可查看较早的输出。部分终端在全屏时会把滚轮转换为方向键，可用 `PgUp`、`PgDn` 翻页。 |

如需在应用内滚动和跨屏拖选，在 `/settings` 开启「全屏（备用屏幕）」和「全屏时接管鼠标」（`mouseTracking`，默认关闭）并重启。以下说明仅适用于开启接管后的全屏会话。

按住 `⌘`（Command）并用左键点击会话、输入框或改动列表中的文件路径，可在终端内只读预览。支持 `src/app/index.ts:42:3`、`README.md#L20` 和带引号的空格路径。如果终端拦截了组合键，或 SSH、tmux 没有转发修饰键，请用 `Ctrl+左键` 或 `/preview 路径`。

在 Mac 的 Ghostty 里通过 SSH 使用 shpool 或 tmux 时，保持鼠标上报开启。在会话区按住左键拖选并滚动滚轮，松开后按 `Ctrl+C` 复制，再到本机其他窗口按 `Cmd+V` 粘贴。

如果 tmux 进入复制模式，先按 `q` 退出该模式。重新连接 shpool 后若滚轮无响应，按 `Ctrl+L` 重绘并重新开启鼠标上报。若已有高亮但本机粘贴内容没变，运行 `/copy test`，在本机粘贴出 `dsh-pi-copy-test` 即表示 OSC 52 写入成功。

关闭全屏后，可用终端原生快捷键复制（通常是 `Ctrl+Shift+C` 或 `Cmd+C`）。两种模式都可以用 `Ctrl+Shift+V` 或 `Cmd+V` 粘贴。不超过 10 行且不超过 1000 字符的文本可直接编辑，超过时显示编号和前四行预览。`/copy` 复制完整回答，`/copy code` 复制代码块。支持 OSC 5522 的终端可直接粘贴截图；否则在本机运行 `dsh-pi attach`，再到远端粘贴。

在输入框键入 `/` 可查看当前模型、上下文用量、任务数和队列。失败后 `/retry` 会置顶，按原请求和附件开启新一轮，若之前调用过工具会先请求确认；也可以直接按 `F5` 重试。`/reload-plugins` 在智能体空闲时重载提示命令和技能，刷新智能体预设并重启已启用的托管 MCP 服务。已有智能体沿用原预设；profile 声明以及扩展钩子和工具代码变更需重启会话（打包的 profile 已禁用 DSH HMR）。`/btw` 可浏览本次打开聊天期间的旁支问答。

### 会话控制与自动任务

- `/restart` 保存会话并在原目录重启。先完成或取消正在运行的回合、任务和定时消息。`/pause` 暂停模型输出及后续工具调用，再次输入可继续。已启动的外部程序仍可能运行。
- `/schedule 10m 检查进度` 或 `/schedule at 14:30 检查进度` 在本次聊天内定时发送。`/schedule list` 查看，`/schedule cancel 1` 取消。SSH 下按远端机器的时区计算。
- `/loop 3 检查未通过的测试` 最多执行三轮。省略次数则持续运行，`/loop off` 停止后续轮次。`/autoresearch 3 降低解析耗时` 使用基线和验证结果比较实验。自动轮次会消耗模型额度，关闭或切换聊天会清除任务。
- `/guided-goal 改进解析器` 让模型询问范围与验收标准。回答后用 `/guided-goal start` 创建目标，或用 `/guided-goal cancel` 取消。
- `/sampling temperature 0.3 maxTokens 512` 设置采样参数。`/modelpreset save careful` 保存当前模型、推理强度和采样参数，`/modelpreset careful` 恢复。`/prewalk 提供商/模型` 只切换下一轮的模型。
- `/compact` 立即通过宿主压缩服务压缩较早历史，结果显示为 `284K → 224K tokens` 箭头（不接受参数）；`/shake` 精简旧工具输出与粘贴上下文，保留最近一轮和原始会话日志。`/export` 导出离线 HTML，`/save` 导出 Markdown。
- `/commit` 只提交当前打开的聊天及子智能体通过编辑、写入或补丁工具完成且能确认归属的改动。终端脚本修改、恢复会话前的修改需要手动处理。

### 浏览文件改动

`/changes` 和 `/git status` 分组显示冲突、已暂存、未暂存和未跟踪文件。同一文件如果有两种改动，会在两个分组中分别显示。非 Git 目录中的 `/changes` 自动转到会话改动。用 `/view 1` 固定某一轮后，`/changes chat` 只看这一轮的工具编辑。

右侧预览栏默认占屏幕三分之一：用 `↑↓` 选择文件，`Tab` 切换差异与磁盘上的当前原文，`Enter` 展开预览。`PgUp`、`PgDn` 翻页，`Home`、`End` 跳到首尾，`r` 刷新，`Esc` 返回或关闭并把焦点还给输入框。每次任务完成且有文件改动时会自动打开本轮的「任务改动」预览；可在 `/settings` 中用「任务完成后自动打开改动」（`autoPreview`）关闭。按 `F4` 开关预览，按 `Ctrl+B` 切换到右侧会话面板。键盘操作也适用于非全屏模式。直接预览仅读取工作区内的 UTF-8 普通文件，最多显示前 256 KiB 或 5,000 行。预览内容不会作为消息发给模型。

直接打开 Markdown 文档时默认显示排版，指定行号时显示原文。按 `m` 在两种视图间切换。用 `⌘+左键` 或 `Ctrl+左键` 点击文档内的本地链接可继续阅读，相对路径从当前文件所在目录解析。按 `Esc` 返回上一页。

SSH 粘贴附件、工作风格、规则与记忆、技能与魔法关键词、Prompt 命令与 TypeSafe judge 见 [功能文档](FEATURES.md)。

## 常用命令

输入 `/` 触发补全；`/help` 查看命令分组，`/help <command>` 查看单条命令，`/help <text>` 搜索命令与技能。常用命令：

| 命令 | 用途 |
| --- | --- |
| `/model` | 选择模型路由。 |
| `/new`、`/resume`、`/fork`、`/rewind` | 新建、重开、分叉或回退会话。 |
| `/find`、`/history`、`/view` | 搜索转录或提示历史，或固定查看某一轮。 |
| `/status`、`/context`、`/tokens` | 诊断、上下文构成与 token 用量。 |
| `/save`、`/copy`、`/open` | 导出、复制或打开会话输出。 |
| `/dsh` | 查看状态并管理规则、记忆、技能、关键词、advisor、judge 与工作流。 |
| `/exit` | 退出终端（`/q`、`/quit` 为别名）。 |

完整命令（含 `/dsh` 子命令与隐藏别名）见 [命令文档](COMMANDS.md)。

## 配置

profile 的 `cordis.patch.yml` 中，`dsh-pi` 行配置宿主扩展，`tui` 行配置终端（`fullscreen`、`fullscreenExitTranscript`、配色与提示模板）。全部键、默认值与环境变量见 [配置文档](CONFIGURATION.md)，终端 schema 见 [`src/terminal/core/config.ts`](../src/terminal/core/config.ts)。源码按职责分层见 [`docs/ARCHITECTURE.md`](ARCHITECTURE.md#source-layout)。

在不影响现有 DSH home 的情况下查看 profile 实际配置：

```sh
DSH_HOME=/tmp/dshpi dsh plugin --profile dsh-pi add "$PWD"
DSH_HOME=/tmp/dshpi dsh --profile dsh-pi --dump-config
```

## 仓库详情

| 项目 | 内容 |
| --- | --- |
| **包名** | [`@deepseek-harness-pi/dsh-pi`](https://www.npmjs.com/package/@deepseek-harness-pi/dsh-pi) |
| **当前版本** | `0.18.0-rc.4`（预览与正式通道） |
| **宿主** | 预览与正式通道均使用 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) `>=0.4.0-0 <0.5.0-0` |
| **运行时** | [Bun](https://bun.sh/) `>=1.4.4`，Node 版本按所装 DSH CLI 的要求选择 |
| **入口** | 交互终端、print/JSON（`-p`、`--mode json`、管道 stdin）、RPC、`dsh-pi sdk` 与 `dsh-pi acp`，全部共用同一 DSH 智能体循环 |
| **发布平台** | Linux x64/arm64、macOS x64/arm64 与 Windows x64，使用 OMP 对应的平台包 |
| **存储** | 安装版使用 `~/.dsh-pi/data`，源码检出使用仓库内 `data/`：SQLite 会话、路由、备份与 AES-256-GCM 加密凭据 |
| **终端栈** | 同版本的 `@oh-my-pi/pi-tui` 和 `@oh-my-pi/pi-natives` |
| **上游来源** | DSH 宿主行以及改编自 MIT 许可 oh-my-pi / Pi 的终端、技能与提示资源，详见 [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md) |

### 架构概览

```mermaid
flowchart LR
  CLI["bin/dsh-pi 启动器"] --> TUI["src/terminal 交互终端"]
  CLI --> HEADLESS["headless / ACP / SDK patch 覆盖层"]
  TUI --> HOST["src 宿主行：persona · 规则 · 记忆 · 技能 · 工具"]
  HEADLESS --> HOST
  HOST --> LOOP["DSH 智能体循环 · 工具 · 权限 · 会话"]
  LOOP --> SQLITE[("SQLite 会话 + 加密凭据")]
  TUI --> OMP["OMP pi-tui"] --> NATIVE["OMP pi-natives"]
```

交互终端、headless、ACP 与 SDK 挂载同一宿主行以及同一份供应商/模型选择，区别只在于是否挂载终端行。profile 结构、服务接缝与包不变量见 [`ARCHITECTURE.md`](ARCHITECTURE.md)。

### 仓库结构

| 路径 | 内容 |
| --- | --- |
| `bin/` | `dsh-pi` 启动器、profile 覆盖层（`headless`、`acp`、`sdk`、`workspace`）、自更新、DSH 更新与迁移入口 |
| `src/app/` | 组合根：宿主行、profile、SDK/JSON-RPC、自更新、内置插件注册表、终端桥实现 |
| `src/shared/` | 宿主与终端共享的契约与内核：`contracts/`、`config/`、`providers/`、`runtime/`、`text/` |
| `src/providers/` | 模型协议与路由：`anthropic/`、`responses/`、`keys/`、`models/`、流式传输与媒体适配 |
| `src/tools/` | 模型工具与集成：`browser/`、`dap/`、`devlex/`、`lsp/`、`memory/`，以及 OCR、搜索、技能、自定义工具等 |
| `src/security/` | 安全扫描、TypeSafe judge、hooks、规则、信任存储与 persona |
| `src/storage/` | 持久化：`sqlite/` 会话/凭据/目录、`data/` 备份/历史/数据中心/维护、`credentials/` |
| `src/commands/` | 宿主斜杠命令实现 |
| `src/orchestration/`、`src/evolution/`、`src/capability/` | 多智能体编排、自进化服务、多根配置发现注册表 |
| `src/session/` | 会话工作区准备 |
| `src/terminal/` | 交互终端：`app/` 组合根，`core/` 叶级 UI 原语（i18n/文本/主题/提示注册/配置默认值/设置文件/屏幕/鼠标/剪贴板/快捷键表/计时），`chat/` 按 `commands/`、`settings/`、`session/`、`composer/`、`git/`、`workspace/`、`automation/`、`marketplace/`、`providers/`、`host/`、`shared/` 分类，`components/` 按 `dialogs/`、`layout/`、`transcript/` 分类，另有 `extension/` 与 `omp/` 适配层 |
| `native/` | macOS 本地鼠标点击时的 Command 键状态探测 |
| `prompts/`、`skills/` | 静态 Handlebars 提示模板与内置技能 |
| `scripts/` | 构建、原生/打包/架构/manifest 检查、doctor 与上游同步验证工具 |
| `test/` | Bun 单元测试、PTY 应用启动集成测试、预览、供应商接入、编排与上游检查 |
| `docs/` | 功能、命令、配置、架构、编排参考与演示素材 |

## 文档

| 文档 | 内容 |
| --- | --- |
| [FEATURES.md](FEATURES.md) | 交互终端界面、SSH 粘贴附件、规则/记忆/技能、Prompt 命令、TypeSafe judge。 |
| [COMMANDS.md](COMMANDS.md) | 全部终端命令与 `/dsh` 子命令。 |
| [CONFIGURATION.md](CONFIGURATION.md) | `dsh-pi` 与 `tui` 配置键、默认值与环境变量。 |
| [UPSTREAM-DESIGN.zh-CN.md](UPSTREAM-DESIGN.zh-CN.md) | 0.18 预览版的 OMP 与 DSH 集成边界、自动更新和回退。 |
| [ARCHITECTURE.md](ARCHITECTURE.md) | 宿主插件、profile 结构与打包约束。 |
| [SDK.zh-CN.md](SDK.zh-CN.md) | SDK 服务端、内置客户端、会话、流式通知、审批与官方客户端接入。 |
| [ORCHESTRATION.md](ORCHESTRATION.md) | 多智能体委派、编排审计与默认关闭的蜂群准入实现。 |
| [GLOSSARY.md](GLOSSARY.md) | 领域术语的规范定义与主要源码位置。 |
| [智能体蜂群设计与实现](planned/agent-swarm/README.md) | 设计文档与默认关闭的 P1 资源准入实现：百任务调度、内存保护、任务状态机、流式有界输出与验收场景。不是当前版本的默认行为说明。 |
| [CHANGELOG.md](../CHANGELOG.md) | 发布历史。 |
| [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) | 上游归属说明。 |

## 开发

```sh
bun install
bun run check           # build + native/size + upstream + 类型检查 + 架构/manifest/打包检查 + 测试
bun run test            # 完整 Bun 测试套件，包含 PTY 应用启动测试
bun run typecheck
bun run pack:dry        # 查看发布包内容
bun scripts/doctor.mjs  # 检查运行时、profile 与包健康状态
bun run upstream:check          # 检查两个上游通道
bun run upstream:sync --dry-run # 预览联合更新和锁文件解析
bun run upstream:verify         # PATH 中的 DSH CLI 需与开发依赖版本一致
bun run omp:diff --latest       # 查看兼容范围外的版本变化
```

[上游工作流](../.github/workflows/upstream.yml) 每六小时检查两个上游。兼容的更新一起验证，通过后发布一个补丁版本。操作步骤见 [维护指南](ARCHITECTURE.md#maintaining-omp-and-dsh)。

## 许可

MIT。内置技能与视觉设计改编自 MIT 许可的 oh-my-pi；终端前端改编自 DeepSeek Harness 此前的 MIT 许可官方终端应用。详见 [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md)。
