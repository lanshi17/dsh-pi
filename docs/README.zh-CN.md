# dsh-pi 中文速览

[English](../README.md) · 中文

`dsh-pi` 是 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）的终端与插件。默认终端（`dsh-pi`）直接运行在 DSH 中；DSH 管理代理、模型、凭据、权限、工具与会话，也原生执行非交互命令。dsh-pi 提供终端前端，以及持久规则、精选记忆、内置技能、魔法关键词、Prompt 命令和 `/pi` 控制面。原版 OMP 前端保留为已弃用的 `dsh-pi omp`。

模型、凭据、权限和工具在 DSH 中配置，不在 OMP 中配置。共享设置写入 `$DSH_HOME/cordis.patch.yml`，交互 profile 的设置写入 `$DSH_HOME/profiles/dsh-pi/cordis.patch.yml`。

## 安装

要求：dsh-pi 需要 Node `^22.19 || >=24`（DSH 可能需要更新的 Node），以及 `0.2.x` 系列、从 `0.2.2-rc.5` 起的 DSH stable 或 RC 版本。交互 profile 安装需要 `pnpm`。只有已弃用的 `dsh-pi omp` 需要 [OMP](https://omp.sh) 位于 `PATH`（或通过 `DSH_PI_OMP` 指定）。

```sh
npm install -g pnpm@12 @deepseek-ai/dsh @deepseek-harness-pi/dsh-pi
dsh-pi
```

首次交互启动会从 `@deepseek-ai/dsh-base` 和本包创建 `$DSH_HOME/profiles/dsh-pi`（默认 `~/.dsh/profiles/dsh-pi`）。`dsh-pi setup` 显式创建 profile，`dsh-pi doctor` 检查 DSH 运行时与 profile。

已安装时升级：

```sh
npm install -g @deepseek-harness-pi/dsh-pi@latest
dsh-pi --version
dsh-pi setup
```

交互启动最多每六小时检查一次 `@deepseek-ai/dsh@latest`，只更新 dsh-pi 使用的 DSH，不修改全局 `dsh`。更新失败且现有宿主兼容时继续启动。headless 命令、`setup` 和 `doctor` 不检查更新。设置 `DSH_PI_AUTO_UPDATE=0` 可关闭自动检查，设置 `DSH_PI_DSH` 可指定 DSH 可执行文件；`dsh-pi update-dsh` 立即检查。

### 凭据

选中的 DeepSeek API 路由缺少密钥时，终端会在发送提示前显示配置指引。默认路由可在启动环境设置 `DEEPSEEK_API_KEY`，或运行 `dsh web` 在 **Models** 页面保存密钥；路由配置了其他凭据引用时，使用终端提示的变量名。配置后重启 `dsh-pi`。不要把凭据粘贴到聊天中。

可选的 TypeSafe judge 从启动环境读取 `TYPESAFE_API_KEY`（或 `typesafeApiKeyEnv` 指定的变量）。有密钥时，它自动回答有把握的权限审批与选择题；没有密钥时不介入。详见 [TypeSafe judge](FEATURES.md#typesafe-judge)。

## 用法

```sh
dsh-pi                                   # 交互终端，或附带一条初始提示
dsh-pi -p '总结这个仓库'                  # 原生 DSH 一次性回答
git diff | dsh-pi                        # 原生 DSH 从 stdin 读取任务
dsh-pi --mode json '解释这个模块'          # 原生 DSH 换行分隔事件
dsh-pi headless --help                   # 原生 DSH headless 选项
dsh-pi --resume <dsh-session-id>         # 恢复 DSH 会话
dsh-pi omp                               # 已弃用的原版 OMP 前端
```

`-p`、`--print`、`--json`、`--mode text|json`、管道 stdin 或重定向 stdout 都会选择原生 `headless` DSH profile，而不是交互式 `dsh-pi` profile。交互终端中，位置参数组成启动后提交的一条初始提示；以 `-` 开头的提示需在 `--` 之后传入。脚本可用 `dsh-pi headless` 直接向 DSH 传递选项。headless 恢复时需要从会话记录的工作区运行并传入 `--session-id`（或经启动器传入 `--resume`）。原生 headless 模式不使用交互终端的命令或 JSON 事件。

## 交互终端概览

| 方面 | 要点 |
| --- | --- |
| 转录 | 轮次执行期间显示紧凑的操作日志，完成后发布一条最终 Markdown 报告，失败以警告形式呈现。`/details`、`/view`、`/tool` 用于查看输出与历史轮次。 |
| 编辑器与 shell | 多行编辑、`@file` 与参数补全、括号粘贴；`!<command>` 在工作区执行 shell 命令，`/bg` 运行后台命令。 |
| 会话 | `/new` 在进程内新开会话，`/resume` 选择已持久化的会话；`/fork`、`/rewind`、`/tree`、`/pin`、`/title` 管理谱系与标题。 |
| 模型 | `/model` 选择路由，`/provider` 编辑路由，`/effort` 设置推理强度；选择会持久化为默认值。 |
| 搜索与历史 | `/find` 搜索提问、回复、工具调用与结果；`/history` 搜索已提交提示；`/status`、`/context` 显示诊断与上下文占用。 |
| 显示与导出 | `/theme`、`/color` 调整配色，`/scroll`、`PgUp`/`PgDn` 翻页，`/save` 导出 Markdown 或 JSON。 |
| 扩展 | `/pi` 管理规则、记忆、技能、关键词与工作流；可选的 `lsp`、`dap`、`browser`、`/security`、`/collab` 通过配置启用，`/marketplace` 管理 profile 的软件包。 |
| 全屏 | 使用备用屏幕，不接管鼠标上报，退出时还原 shell。详见 [终端功能](FEATURES.md#default-interactive-terminal-dsh-pi)。 |

SSH 粘贴附件、工作风格、规则与记忆、技能与魔法关键词、Prompt 命令、TypeSafe judge 以及已弃用的 OMP 前端见 [功能文档](FEATURES.md)。

## 常用命令

输入 `/` 触发补全；`/help` 查看命令分组，`/help <command>` 查看单条命令，`/help <text>` 搜索命令与技能。常用命令：

| 命令 | 用途 |
| --- | --- |
| `/model` | 选择模型路由。 |
| `/new`、`/resume`、`/fork`、`/rewind` | 新建、重开、分叉或回退会话。 |
| `/find`、`/history`、`/view` | 搜索转录或提示历史，或固定查看某一轮。 |
| `/status`、`/context`、`/tokens` | 诊断、上下文构成与 token 用量。 |
| `/save`、`/copy`、`/open` | 导出、复制或打开会话输出。 |
| `/pi` | 查看状态并管理规则、记忆、技能、关键词、advisor、judge 与工作流。 |
| `/exit` | 退出终端（`/q`、`/quit` 为别名）。 |

完整命令（含 `/pi` 子命令与隐藏别名）见 [命令文档](COMMANDS.md)。

## 配置

profile 的 `cordis.patch.yml` 中，`dsh-pi` 行配置宿主扩展，`tui` 行配置终端（`fullscreen`、`fullscreenExitTranscript`、配色与提示模板）。全部键、默认值与环境变量见 [配置文档](CONFIGURATION.md)，终端 schema 见 [`src/terminal/config.ts`](../src/terminal/config.ts)。

在不影响现有 DSH home 的情况下查看 profile 实际配置：

```sh
DSH_HOME=/tmp/dshpi dsh plugin --profile dsh-pi add "$PWD"
DSH_HOME=/tmp/dshpi dsh --profile dsh-pi --dump-config
```

## 文档

| 文档 | 内容 |
| --- | --- |
| [FEATURES.md](FEATURES.md) | 交互终端界面、SSH 粘贴附件、OMP 前端、规则/记忆/技能、Prompt 命令、TypeSafe judge。 |
| [COMMANDS.md](COMMANDS.md) | 全部终端命令与 `/pi` 子命令。 |
| [CONFIGURATION.md](CONFIGURATION.md) | `dsh-pi` 与 `tui` 配置键、默认值与环境变量。 |
| [ARCHITECTURE.md](ARCHITECTURE.md) | 行映射、profile 结构与包不变量。 |
| [CHANGELOG.md](../CHANGELOG.md) | 发布历史。 |
| [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) | 上游归属说明。 |

## 开发

```sh
pnpm install
pnpm run check          # build + test type-check + manifest + package + tests
node scripts/doctor.mjs
```

## 许可

MIT。内置技能与视觉设计改编自 MIT 许可的 oh-my-pi；终端前端改编自 DeepSeek Harness 此前的 MIT 许可官方终端应用。详见 [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md)。
