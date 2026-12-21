# 设计原则（二创硬约束）

本仓库基于 omp 与 Pi / pi-agent-core 二创。以下原则是改动前必须核对的硬约束；与本文件冲突的实现视为缺陷。

## 基于 omp 二创不能违背的设计原则

1. **扩展面不封闭**：内置工具与扩展共用同一套 tool API、slash registry、hotkey table、TUI primitives；“Nothing is reserved”（[README.md](oh-my-pi/README.md)）。不要在核心加只有内部能用的能力而扩展无法触达。

2. **高级行为可配置而非隐藏**：新策略/新工作流必须有可见配置或 hook 入口，不能埋在代码黑盒里。

3. **单一事实源**：
   - 模型/供应商策略放 `packages/catalog/src/compat/rules/*.kdl`，改动后跑 `bun run gen:compat`，提交 `rules.json`；不在 TS 里按模型名/ID 打分支。
   - prompt 放静态 `.md` + Handlebars；shell 行为放 Rust builtin（`crates/builtins`），不用 TS 正则改写 bash 文本；共享能力走中央 utility，不另起第二套实现。
   - 不手改生成产物（`models.json`、`rules.json`、`viewer.generated.json`）。

4. **多入口一致**：核心行为必须同时覆盖交互 TUI、print、RPC、SDK、ACP；涉及 streaming preview 时 live 路径与 transcript 重建路径都要一致。

5. **消息与工具契约**：
   - `AgentMessage` 是内部模型，只在 LLM 边界通过 `transformContext()` → `convertToLlm()` 转成 LLM message；不要让 UI-only/自定义消息泄漏给模型。
   - 工具失败必须 `throw`，由 agent 转成 `isError: true` tool result，不要用正常 content 返回错误。
   - 保留事件顺序与队列语义（steering/follow-up、abort、`continue()` 前置条件、tool execution update/end 配对）。

6. **宿主接管表现层**：`pi-agent-core` 只发事件、不假设 transport/UI；`Agent` 直接通过 `streamFn` 调 loop，没有 transport abstraction。二创不要把渲染/宿主逻辑塞回内核。

7. **兼容入口用公共面**：扩展从 `@oh-my-pi/pi-coding-agent` / `@oh-my-pi/pi-tui` 根导入；深层路径是内部文件，随重构失效。旧 Pi 扩展通过 `"pi"` 字段包加载到 `.omp/extensions` 或 `~/.omp/agent/extensions`，不要恢复 `.pi/` 主目录自动发现。

## 基于 Pi / pi-agent-core 二创不能违背的设计原则

上游 `CONTRIBUTING.md` 的第一条就是硬约束：

> pi's core is minimal. If your feature does not belong in the core, it should be an extension. PRs that bloat the core will likely be rejected.

因此：

1. **核心最小、扩展优先**：subagent、plan mode、审阅流程等 opinionated 功能放扩展/package，不回填核心；新增 hook point 也要克制，只加可组合、不会产生复杂交互的扩展点。

2. **用户拥有 harness**：“Adapt Pi to your workflows, not the other way around.” 二创不能让用户为了改行为必须 patch 核心；配置/扩展/template/theme 应覆盖工作流差异。

3. **内核不知道 UI 与运输**：`AgentMessage` 与 LLM `Message` 分层、事件流（`agent_start` / `turn_*` / `message_*` / `tool_execution_*`）供宿主消费，宿主决定展示和通信。不要在内核引入 transport 或 renderer 依赖。

4. **宿主控制循环边界**：steering/follow-up 队列、`beforeToolCall`、`continue()`、abort、`getToolContext` 由宿主注入；telemetry/`onRunEnd` 是 best-effort，异常不能把成功 run 变成失败。

5. **工具错误语义**：throw → agent 捕获并标记 `isError: true`；不要返回错误文本冒充成功结果。

6. **安全模型透明**：Pi 不内建权限系统，默认继承启动用户权限；需要隔离就容器化/沙箱化（Gondolin、Docker、OpenShell）。二创若加审批/权限层，应作为显式扩展或独立产品边界，不能宣称原内核提供沙箱，也不能让默认行为静默改变。

7. **多表面同核**：interactive、print/JSON、RPC、SDK 共用同一 agent loop；不要为某个表面复制一份独立逻辑。

## 长任务与中断防护

长时间下载、训练、推理等关键任务必须提交到远端调度器（`sbatch`）或用远端 `tmux`/`nohup` 脱离会话运行；DSH 的 `run_in_background` bash job 只用于短命任务。若必须等待，轮询状态日志而不是把唯一进度留在 DSH 后台 job 中。

- 本机长任务用外部 supervisor（systemd user service / `systemd-run --user`）启动，或由用户使用 dsh-pi 已启用的 `/bg`；关键步骤落盘到状态文件/日志，保证进程被中断后能依据已有产物续跑。
- dsh-pi 打包的 profile 补丁默认禁用 DSH HMR：profile 配置、catalog 投影和链接包变更只对重启或新开的会话生效，不热替换运行中的 TUI；升级 dsh-pi 前仍建议关闭其他会话。不要依赖热重载；若显式启用 HMR，运行中的会话就不得修改 profile 配置或触发插件重载。终端尽量用 tmux/shpool/screen 托管，避免关闭窗口或发送 SIGTERM/SIGINT 导致进程销毁。
- 被中断的会话用 `dsh-pi --resume <session-id>`（或 `dsh-pi -c` 恢复当前工作区最近会话）恢复；恢复后先检查被中断的工具调用与后台任务的结果，再重跑被杀的作业。
