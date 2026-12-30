# dsh-pi 0.18.0 预览版设计方案

2026-12-30 · 版本 `0.18.0-rc.4`（`next` 与 `latest` 通道） · 预览与正式通道统一使用 DSH `0.4` 内核（固定 `0.4.1-alpha.1`，兼容范围为 `>=0.4.0-0 <0.5.0-0`）

## 产品边界

dsh-pi 负责把 OMP 的终端能力和 DSH 的执行能力组合起来。新需求先找上游公共接口，再考虑插件。允许删除旧实现、改变依赖和构建方式。保留用户正在用的功能、配置、会话和凭据。旧的 [De-OMP 路线图](DEOMP-ROADMAP.md) 仅作历史记录。

| 归属 | 职责 | dsh-pi 如何接入 |
| --- | --- | --- |
| DSH | Agent 循环、队列、取消、工具执行、权限、会话事件和协议 | 共用一个 host 插件，通过 profile patch 装配交互、print/JSON、RPC、SDK 和 ACP |
| OMP | 终端绘制、编辑器、Markdown、数学公式、Mermaid、按键、文本宽度、文件匹配和 SIXEL | 通过公共入口和模块子路径使用 OMP 19 的字段控件、FrameWriter、TerminalImages、输入分词器、Markdown/Mermaid、VimState 和补全器；平台二进制由上游发布 |
| dsh-pi | 用户工作流、持久化和界面组合 | 保留插件目录、配置中心、市场、预览、提示预测、SQLite、加密凭据和自定义快捷键 |

DSH 是唯一执行宿主。交互终端只消费宿主事件。插件继续通过现有工具、命令、事件和配置入口接入，所有非交互入口复用同一套宿主配置。保留 OCR、联网搜索、DevLex、LSP、DAP、浏览器、Hooks、编排、模型切换和自进化等内置插件，开关与默认值沿用现有插件目录。

## 删除重复实现

1. 删除仓库中的 OMP Rust 副本、上游源码提交快照、三方合并脚本和对应的打包步骤。平台包由包管理器随 `pi-natives` 安装。macOS 本地 Command 键探测是独有功能，已迁移到 TypeScript/Bun FFI，不再保留本地 Rust 模块。
2. 保留 DSH 的 Node 环境所需的加载适配，隔离 OMP 独立程序的退出处理。构建只读取已安装的上游包。源码参考目录、全局 OMP 可执行文件和运行中会话均不参与构建。
3. 编辑器已有的模式处理交给 OMP。保留命令前缀、粘贴、附件、补全和预测的交互约定。删除重复的 Vim 命令解释器。实时输出与历史重放共用 OMP Markdown 渲染，保留本地图片和文件预览。
4. 依赖版本以 `package.json` 和 `bun.lock` 为准。删除按当前发行版本硬编码的自更新测试。运行中的会话保持原版本，更新在重启后生效。

## 自动更新

当前兼容目标为 OMP `19.8.16` 和 DSH `0.4` 系列（固定 `0.4.1-alpha.1`，`engines.dsh >=0.4.0-0 <0.5.0-0`，接受全部 0.4.x 预发布版本与正式版），配套 Cordis `4.3.1-alpha.1` 与 Schemastery `3.21.1-alpha.1`；预览通道 `preview`（`next`）与正式通道 `master`（`latest`）使用同一版本和依赖范围。OMP 19 换用 Surface API 后，包根不再导出 `Editor`、`TUI` 等 OMP 18 组件。`src/terminal/omp/` 保留 dsh-pi 和扩展依赖的旧组件形状，但绘制、编辑、帧输出、历史滚动、图片协议、按键、Markdown/Mermaid、Vim 状态机和补全均由 OMP 19 的实现承担；不复制旧组件源码。DSH 通道选择兼容的已发布版本（允许预发布线，不依赖仍是稳定线的 `latest` 标签），子包的独立标签不决定宿主版本。

本次 0.4 预览内核纳入：`ctx.agents.create()`/`resume()`/`createFromData()` 与 `AgentHandle` 生命周期、`agent.ctx` 作用域、`ctx.subagents` 命名提供方与 Agent Teams（`ctx.agentTeams`）、`ctx.goals`、Session Event + Inbox 状态，以及带稳定 `persistenceId` 和合并 `session-persistence/flush` 通知的 `SessionData` / `SessionPersistence`；消息来源扩展与仅类型 LLM 导入统一使用 `@deepseek-ai/dsh-llm/types`。同时保留任务级辅助模型配置（`/config models` 编辑共享默认值与会话标题/时间线/翻译/自动审查覆盖）、`agent/request-finish` 恢复事件、PTC `run_code` 工具注册（`workflowz` 改为驱动 `run_code`，移除不再存在的 `workflow`/`ralph` 工具引用）、引用近期对话、按路由匹配摘要推理强度并支持超限重试的上下文压缩，以及 SQLite 会话持久化的 `capabilities()`/`reserveDeletion()` 契约。多目录工作区由 DSH Workspace v3 与 `session-environment` 提供，dsh-pi 终端仍保持单会话工作区启动方式，profile 挂载 workspace registry 时继承其多目录环境。

1. **发现**。每六小时一次的定时任务和手动触发共用 `bun run upstream:check` 的选择逻辑。OMP 在声明的兼容范围内选择稳定版本，TUI 和原生包同版。DSH 在声明的预览兼容范围内选择最高的已发布兼容版本（遍历 `dist-tags` 与版本列表，允许 `alpha`/`rc` 预览线），校验全部核心包、peer 和实际 Node 版本。报告超出范围的版本，禁止自动降级。
2. **组装**。`bun run upstream:sync --dry-run` 预览。实际同步在临时目录一次解析锁文件。无更新时不产生提交。有更新时自动发行流程通过 `bun run upstream:sync --release` 只递增一次补丁号，并同步插件清单。自动变更不得修改插件源码、用户配置或数据。
3. **验证**。使用冻结锁文件安装，检查类型、打包内容、原生接口、全部插件测试和真实 DSH 宿主。非交互输出需保持协议纯净。未通过时保留原版本及失败日志。
4. **交付**。默认分支的定时任务仅提交通过验证且基线未变的候选，随后调用现有 npm 发布流程。工作流需要默认分支写入、触发发布和 npm 发布权限。仓库变量 `DSH_PI_AUTO_UPSTREAM=0` 可关闭自动交付，继续检查和验证。分支保护继续生效。普通用户通过显式 `dsh-pi update` / `dsh-pi update-dsh` 获取已验证的版本，启动阶段保留兼容范围内的现有版本；`DSH_PI_AUTO_UPDATE=0` 关闭无兼容 DSH 宿主时的自动安装。源码用户通过 Git 获取已验证的版本。

## 代价与回退

上游平台包会增加本地安装体积。构建和安装必须保留匹配平台的可选依赖。发布前分别检查 Node 与 Bun 的实际加载结果。禁止把上游平台二进制再次打入 dsh-pi 压缩包。

回退时先暂停自动交付，恢复上一个已验证的依赖组合并以更高的补丁版本重新发布。该次重构不迁移数据库，不重写 profile，不热替换运行中的插件。旧版 Git 标签保留。

## 验收

- 在全新目录从锁文件构建，无需本地 OMP、DSH 源码或上游 Rust 仓库。
- 同步覆盖双上游同时变化、仅一方变化、无更新、缺包、解析失败、并发编辑与预览。失败时原文件保持一致。
- 验证 Vim、粘贴、中文宽度、按键、补全、图片、预览和插件开关，检查 TUI、headless、SDK 与 ACP 上的共享行为。
- 用匹配版本的 DSH 运行 `bun run upstream:verify`，运行 `bun run check`，核对清单、包版本与 Git 标签。
