# dsh-pi

The original [oh-my-pi](https://omp.sh) terminal and command-line interface
for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).
`dsh-pi` runs `omp` for the editor, display and CLI. DSH still runs the agent,
selects the model, executes tools under its own policies, and saves sessions.

The DSH plugin also provides durable rules, curated memory, bundled skills,
magic keywords, prompt commands and the `/pi` control surface. The previous
in-tree interface remains available as `dsh-pi legacy`.

## Install

Requirements: Node `^22.19 || >=24`, DSH `>=0.2.2-rc.5 <0.3.0`, `pnpm` for
profile installation, and [OMP](https://omp.sh) on `PATH` (verified with
OMP 19.4.0). See [npm](https://www.npmjs.com/package/@deepseek-harness-pi/dsh-pi)
for the latest release. `DSH_PI_OMP` and `DSH_PI_DSH` can point to other
executables.

```sh
npm install -g pnpm@11 @deepseek-ai/dsh @deepseek-harness-pi/dsh-pi
dsh-pi
```

The first launch creates `$DSH_HOME/profiles/dsh-pi` (`~/.dsh/profiles/dsh-pi`
by default) from `@deepseek-ai/dsh-base` and this bundle. `dsh-pi setup` does
this explicitly; `dsh-pi doctor` checks both runtimes and the profile.

Already installed? Upgrade the launcher and confirm the installed version:

```sh
npm install -g @deepseek-harness-pi/dsh-pi@latest
dsh-pi --version
```

### Credentials

Starting with `0.12.1`, if the selected DeepSeek API route has no key, the OMP
terminal shows setup instructions before you send a prompt. Enter `/login`
to view the DSH instructions instead of opening OMP's account picker. For the
default route, set `DEEPSEEK_API_KEY` in the launch environment, or run `dsh web`
and save the key on the **Models** page. If you configured a different
credential reference for the route, use the variable named in the terminal.
Restart `dsh-pi` after setup. Never paste credentials into the chat.

## Use the OMP frontend

```sh
dsh-pi                                 # original OMP interactive terminal
dsh-pi -p 'Summarize this repository'    # one-shot answer on stdout
git diff | dsh-pi -p                    # prompt from stdin
dsh-pi --mode json 'Explain this module' # OMP newline-delimited events
dsh-pi --resume <dsh-session-id>         # continue a DSH session
dsh-pi legacy                           # previous in-tree interface
```

In the terminal, type `/` to browse both terminal commands and commands from
the active DSH profile. Enter runs the selected command; Tab inserts it so
you can add arguments. `/help` shows the common actions. `/model` opens the
DSH route picker (arrow keys move the highlight, Enter commits it) and
`/model [provider/]model` selects a route directly; both switch the route the
next model request uses. `/providers` checks the active route, registered
providers and whether the DeepSeek API key was configured at launch. None of
them calls a model. `/models` keeps working for scripts and habit, but it is a
hidden compatibility alias of `/model` and is never offered by completion.
Use `/login` for credential setup. If the launcher reports an incompatible DSH version,
install `@deepseek-ai/dsh@0.2.2-rc.5` and confirm that `dsh --version` uses it.

In the OMP terminal, `/dsh-session` shows the DSH session ID and
`/pi status` or `/plan` runs the DSH command directly. `/dsh /` still browses
only DSH commands, and `/dsh /pi status` still works in the terminal and CLI. `/dsh /login`
is equivalent to `/login` for the DSH credential instructions. Use DSH profile
configuration for providers, credentials and permissions; `/model` can only
switch between the routes that profile advertises. OMP does not save a second
conversation.
Start `dsh-pi` again for a fresh session, or pass `--resume` with the DSH
ID to reopen it in its saved workspace; `/dsh-session` shows recent history
on a resumed session. Running `dsh --profile dsh-pi` still uses the legacy row.
Tool status, approval prompts and questions come from DSH. Text and reasoning are
shown when DSH commits a model step, so discarded attempts never appear as
part of the answer. Print and JSON mode cannot answer interactive prompts.

## In-tree terminal (`dsh-pi legacy`)

| Surface | What you get |
| --- | --- |
| Transcript | Markdown responses, reasoning blocks, padded user turns, and tool cards following each tool's `presentCall` / `presentResult` intent (terminal, diff and generic cards). A landed compaction checkpoint adds one dim marker where the model stopped seeing the history instead of erasing it. |
| Screen | Fullscreen by default: the terminal owns the alternate screen for the session (oh-my-pi's `fullscreen` screen mode), so the transcript viewport takes the whole window and the shell's scrollback stays untouched; on exit the conversation is written back into scrollback. `fullscreen: false` in the `tui` row keeps the inline mode, where frames stay in the terminal's own history. |
| Editor | Multiline editing with history, `@file` completion over the session workspace, slash-command and `/skill:` completion, hint-driven argument completion (`/pi ` including nested `/pi memory`/`/pi rule` arguments, `/details `, `/goal `, `/plan `, `/permission` presets, `/find --role` values, `/save` flags), and bracketed paste. Submitting while the agent runs steers the turn; `Ctrl+C` or `Esc` cancels it, and `Ctrl+C` on an idle prompt clears the buffer together with any open completion list. |
| Scrolling | The wheel (three lines per notch), `PgUp`/`PgDn` (single-line input, or whenever the view is already scrolled), `Ctrl+Home`/`Ctrl+End` (top/bottom) or `/scroll up|down|top|bottom` review older transcript rows in a pinned window; the editor and footer stay put, an indicator shows how many rows remain below, and submitting a prompt returns to the live bottom. Fullscreen owns the alternate screen, which has no scrollback of its own, so the app enables mouse reporting and routes the wheel itself; most terminals keep text selection on `Shift`+drag. Arrow keys stay with prompt history. |
| Status line | Turn phase, elapsed time, running step total and the steering queue above the editor; the footer packs model · effort, cwd, git branch, tokens, cache-hit rate and context occupancy. |
| Model picker | `/model` lists the advisory `ctx.llm` catalog with a filter box; `Tab` completes a known `provider/model` route from the same cached catalog; `Shift+Tab` cycles the focused model's advertised reasoning efforts. A new session starts on the host's stored default (`agent-default-model`), and selecting a route persists it as that default, so a restart keeps it. |
| Sessions | `/resume` scans persisted sessions in the current workspace or across workspaces, using the projection cache when the profile mounts it. `Ctrl+P` opens a preview of the highlighted session's last messages (each row stamped with its local `MM-DD HH:MM` time); `PgUp`/`PgDn` page further back, `Ctrl+E` returns to the newest messages, `Ctrl+R` forces a fresh read, the heading shows the visible range (and the workspace in all-workspaces scope), and previews are cached (15 s TTL, 10 sessions) while the picker is open. `/new` starts a fresh conversation in the same workspace in-process: the app creates the agent/session through the same factory the loop uses at boot, checkpoints the conversation it is leaving, swaps the mounted transcript to the new one, and the previous conversation stays in `/resume`. A session that is still live in this process (the boot conversation, or one a previous `/new` left behind) is adopted in place instead of restarting. Hidden aliases are listed at the bottom of `/help`: `/search`, `/hist`, `/cls`, `/keys`. `/title <text>` pins a session title. |
| Questions | `ask_user_question` renders inline between the transcript and the editor with numbered options, descriptions and paging. |
| History | `/history [query]` or `Ctrl+P` opens a searchable list of submitted prompts, seeded from the session log and `.dsh-pi/history.jsonl` (redacted, capped at 100); `Enter` inserts the full prompt into the editor (including original line breaks), and `r` runs the selected prompt immediately. New prompts append asynchronously, so a read-only workspace never blocks a submission. `/history --clear` asks for confirmation and removes the persisted file; Row numbers are positions in the full history, so a filtered view still agrees with `/history --delete <n>`; `--delete` removes that entry from both the picker and disk, and `d`/Delete removes the selected row inside the panel. |
| Search | `/find [--role you\|assistant\|tool\|result] [text]` (or `Ctrl+F`) scans prompts, assistant replies, tool calls and tool results, then opens a scrollable match list with turn numbers, occurrence counts (`×N`), one-line snippets and underlined hits (`↑`/`↓`, `PgUp`/`PgDn`, `Home`/`End`, `Esc`). With no argument it opens a search box; the editor draft is preserved. Matches are selectable: `Enter` opens that turn through `/view`, scrolls to the hit and underlines the matched text (whole-line fallback when the phrase wraps). |
| Turn view | `/view <turn>` rebuilds the transcript around one past turn (with a `viewing turn N` banner and `/view all` to return live); live output stays out of the frozen view until it is closed. Inspection commands (`/scroll`, `/theme`, `/details`, `/find`, `/save`, `/status`, `/title`, `/help`, `/model`) keep the view; prompts and workflow commands return live. |
| Diagnostics | `/status` opens a scrollable point-in-time panel (summary fields, system prompt, registered tools); `/status print` appends the same text to the transcript; `/details` cycles tool-card and reasoning visibility. |
| Tool cards | `/tool [all\|running\|ok\|failed\|hidden] [query]` (or `Ctrl+T` for all) opens a selectable card list grouped under `— turn N —` headers, showing each card's title, running/ok/failed status and (for failures) a one-line cause; the panel title summarizes total/running/failed/hidden counts; a query filters titles, tool names and failure causes (prefix `title:`, `name:`, `error:` or `turn:` narrows the field; `turn:` matches exactly and rejects non-numeric values), and a bare word searches all three. `Enter` expands/collapses the selected card in place (a hidden card reopens expanded), `h` hides/restores it, and the panel stays open for more actions; a title that differs from the tool name is shown as `title [name]`; `Esc` closes. It does not change the global `/details` mode. |
| Clipboard | `/copy [n\|code [n\|lang]]` sends the nth newest settled assistant reply, the nth newest fenced code block, or the newest block of a language through OSC 52, so copying works over SSH when the client terminal supports clipboard writes. |
| Save | `/save [--turn <n> \| --view] [--json \| --json-doc] [--code[:<n>\|<lang>]] [--force] [path]` writes the complete session, one turn, or the turn currently open through `/view` as Markdown, raw JSONL (`--json`) or one JSON document (`--json-doc`), independent of `/clear`; the default goes to a new `.dsh-pi/exports/<session>-<time>.*` file; explicit paths support `~/`, directories are rejected and an existing file asks for confirmation (`--force` skips the prompt). Tab completes the path argument. |
| Pi Hub | `/pi hub` overlays the roster of live agents, background jobs, the durable goal and the current plan. |
| Pi stats | `/pi stats` overlays the session dashboard: model and effort, workspace and branch, token buckets and cache-hit rate, context occupancy, event/turn/step/tool counters, created/last times, goal and plan. |
| Welcome | The oh-my-pi welcome card: a 12×5 gradient block mark beside the two-line DeepSeek Harness wordmark, the version and one rotating tip (a configured `welcome` line stands in until a session title exists). |
| Colors | The default `omp` palette pins oh-my-pi's accent and status hues (dark and light); `palette: ansi` follows the terminal's own 16 colors. Body text stays the terminal's foreground. `/theme` opens a picker with the current flavor preselected (`/theme omp`/`/theme ansi` select directly) and switches the flavor for this session; the profile's `theme.palette` keeps a choice across launches. |

Feature-by-feature parity with the community `dsh-TUI` terminal is tracked in
[`docs/PARITY-DSH-TUI.md`](docs/PARITY-DSH-TUI.md) with phases and host-owned gaps.

The front door is a port of DeepSeek Harness's former official terminal
application; see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

## In-tree terminal commands

| Command | Meaning |
| --- | --- |
| `/help [command\|text]` | List every registered command, grouped by Terminal, dsh-pi, Skills and Host; `/help <command>` describes one command, and `/help <text>` searches names, descriptions and argument hints. |
| `/model [model\|provider/model]` | Open the model picker, or select directly; Tab completes advertised routes. |
| `/new` | Start a new conversation in this workspace without leaving the terminal: a fresh agent/session is created in-process, the current one is checkpointed and stays resumable, and the transcript swaps to the new conversation. |
| `/fork` | Copy this conversation into a new session (seeded from the turn-closed log, `parentSession` recorded) and switch to it in-process; the source stays resumable. |
| `/rewind [turn]` | Fork the log up to just before a chosen turn and switch to it; with no argument, lists the rewindable turns. The current session is untouched. |
| `/tree` | Show this session's lineage — ancestors, the current session, and its forks — in a scrollable panel. |
| `/resume` | Pick a persisted session to resume; `Ctrl+P` previews its last messages. Enter reopens the chosen session in its own workspace: the launcher restarts the app there and the transcript comes back with its model route. |
| `/title [text]` | Show the session title, or pin a new one for this session. |
| `/rename <text>` | Alias of `/title` for the dsh-TUI habit; empty prints the current title. |
| `/save [--turn <n> \| --view] [--json \| --json-doc] [--code[:<n>\|<lang>]] [--force] [path]` | Write the full session, one turn, the current `/view` turn as Markdown, JSONL or JSON, or a code block with `--code[:<n>|<lang>]` (default under `.dsh-pi/exports/`, code files include the language in the name; existing explicit paths prompt for confirmation; `--force` skips it); Tab completes paths. |
| `/export [path]` | Save this session as Markdown (alias of `/save`). |
| `/copy [n\|code [n\|lang]]` | Copy an assistant reply or code block (by position or language) via OSC 52. |
| `/status [panel\|print]` | Open a scrollable diagnostics panel, or append the same fields/prompt/tools to the transcript with `print`. |
| `/details [collapsed\|expanded\|hidden] [reasoning on\|off]` | Cycle global tool-card and reasoning visibility. |
| `/tool [all\|running\|ok\|failed\|hidden] [query]` | Filter/query tool cards (`name:`, `title:`, `error:`, `turn:` prefixes) and pick one to expand/collapse (`Ctrl+T` opens all). |
| `/history [--clear\|--delete <n>\|<query>]` | Search/insert a previous prompt (`Ctrl+P`); `--delete <n>` removes one record, `--clear` removes the persisted file after confirmation. |
| `/find [--role <role>] [text]` | Search this session's transcript, optionally only one speaker bucket; no argument opens a search box prefilled with the last query. `Ctrl+F` does the same, and `Enter` on a match opens its turn. |
| `/theme [omp\|ansi]` | Open a palette picker, or switch directly for this session. |
| `/tokens` | Show this session's token usage (input/output, cache read/write and hit rate) and context occupancy. |
| `/trace` | Open the tail of this session's event log — seq, local time, event type — in a scrollable panel. |
| `/tips` | Print the rotating keyboard and workflow tips. |
| `/recap` | Queue a bounded recap turn over the conversation so far (decisions, files, checks, next step). |
| `/init` | Queue a turn that reads the workspace and writes or merges `AGENTS.md`. |
| `/agents` | Open the Pi Hub: live agent roster, background jobs, goal and plan. |
| `/jobs` | List this session's background jobs with status, progress and failure detail. |
| `/timeline [turn]` | Open the turn index (number, time, prompt); `Enter` opens that turn via `/view`, or pass a turn number to jump directly. |
| `/panel [on\|off]` | Toggle the right-hand session panel (`Ctrl+B`): model, cwd, tokens, cache, context, goal and jobs beside the transcript. |
| `/agentview` | Open the session picker across all workspaces (`Tab` narrows to this one). |
| `/activity [ohm\|dots\|braille]` | Switch the working-indicator glyph preset; persisted in `~/.dsh-pi/settings.json`. |
| `/home`, `/workspace` | List workspaces with session counts; resuming a session switches there. |
| `/add-dir` | Show the resolved sandbox scope (mode, workspace root, extra writable roots). |
| `/settings` | Toggle fullscreen, exit replay, reasoning, palette, cursor, Vim keybindings and completion notifications; saved to `~/.dsh-pi/settings.json` and re-applied on launch. |
| `/vim [on\|off]` | Toggle Vim normal/insert handling in the editor (motions, inserts, `dd`/`x`/`D`, counts, `u`); persisted in `~/.dsh-pi/settings.json`. |
| Markdown | Responses render Mermaid `flowchart`/`graph` blocks as Unicode text diagrams (boxed chains, node/edge lists for branches), `$…$` math as Unicode, and standalone `![alt](path)` images through Kitty/Sixel with a text fallback. |
| `/provider`, `/mcp`, `/plugin`, `/preset`, `/login` | Read-only host status panels: LLM adapters, MCP servers, Loader entries, agent presets, stored credential records (addresses/kinds only). Unmounted services say so. |
| `/hooks`, `/update`, `/migrate`, `/terminal-setup` | Guidance: where hooks run, how to update, import status, and the terminal capabilities this front door expects. |
| `/effort [id]` | List the current model's reasoning levels, or set one; the choice persists as the default. |
| `/palette` | Print every color and attribute role with its SGR pair. |
| `/view [all\|<turn>]` | Show only one past turn; `all` restores the live transcript. |
| `/scroll [top\|bottom\|up [n]\|down [n]]` | Scroll the transcript; no argument returns to the live bottom. `PgUp`/`PgDn` do the same on a single-line input. |
| `/clear` | Clear the transcript view. Session history is unchanged, the clear survives later theme/reasoning rebuilds, and `/find` still searches everything. |
| `/exit` | Leave the terminal. |
| `/q` | Alias of `/exit`. |
| `/pi …` | dsh-pi's own control surface (below). |
| `/pi-<name>` | A Markdown prompt command (below). |
| `/search`, `/hist`, `/cls`, `/keys` | Hidden aliases for `/find`, `/history`, `/clear`, `/help`. |

### `/pi`

`/pi` reports status and manages dsh-pi's durable state:

| Subcommand | Meaning |
| --- | --- |
| `/pi` or `/pi status` | Working style, rules, memory, skills, keywords, tools and terminal status. |
| `/pi config` | Effective configuration. |
| `/pi context` | The prompt sections dsh-pi injects, with sizes. |
| `/pi rules` | List project and user rules, and their budget. |
| `/pi rule <text>` | Add a rule. |
| `/pi rule --remove <id>` | Remove a rule. |
| `/pi clear` | Clear the project rule file. |
| `/pi memory` | List curated memory entries. |
| `/pi skills` | Bundled skills plus the host's discovered catalog. |
| `/pi hub` | Open the Pi Hub overlay. |
| `/pi stats` | Open the Pi stats overlay. |
| `/pi persona` | The working-style prompt actually in use. |
| `/pi keywords` | Magic keyword state and tool-gated availability. |
| `/pi doctor` | Diagnostics for the host row, profile and package. |
| `/pi review`, `/pi commit`, `/pi handoff` | Queue one structured user turn for that workflow. |
| `/pi help` | Full usage. |

`/pi-agents list|send|interrupt` exposes the Agent Hub actions a terminal alone
cannot: roster, steer and cancel subagents. Tab completes `/pi` subcommands and
their own arguments (memory verbs and scopes, rule flags, workflow targets,
`skills <name>` from the invocable catalog), and completes live subagent names
after `send`, `show` and `interrupt` (plus `--live` after `list`).

## Working style, rules, memory

- **Working style** — a terse, evidence-first persona section derived from
  oh-my-pi's house style (`prompts/persona.md`, or `personaText`).
- **Durable rules** — project `.dsh-pi/rules.md` and user `~/.dsh-pi/rules.md`
  injected as a dynamic system-prompt section, edited by `/pi rule` or the
  model's `pi_rule` tool. A bullet starting with `[when: a|b]` is injected as a
  per-step hidden notice only when the prompt contains one of the terms.
- **Curated memory** — project and user `memory.jsonl` stores injected as a
  `<dsh-pi-memory>` section, edited by `/pi memory` and the `pi_memory` tool.
  Newest-first caps, 500-entry pruning, and secret redaction on write.

## Skills and magic keywords

Bundled skills: `pi-workflow`, `system-prompts`, `semantic-compression` and
`tool-prompt-optimization`. They merge with the host's discovered catalog, and
`/pi skills <name>` prints details.

Magic keywords inject a hidden per-turn notice on `agent/pre-step`:
`ultrathink`, `chillax`, `orchestrate`, `workflowz`, `jevify`. The ones that
need a capability (`orchestrate`, `workflowz`, `jevify`) are tool-gated;
`chillax` cancels `ultrathink`. Matching masks code fences, inline code and
HTML/XML elements, and respects identifier and path boundaries, so a keyword in
code never triggers a notice.

## Prompt commands

Markdown files in `.dsh-pi/commands/*.md` and `~/.dsh-pi/commands/*.md` become
`/pi-<name>` commands. `$ARGUMENTS` and `$1`…`$9` expand from the typed
arguments; project commands shadow user commands with the same name. The
command queues its expanded template as the next user turn.

## Configuration

The `dsh-pi` row in `cordis.patch.yml` accepts:

| Key | Default | Meaning |
| --- | --- | --- |
| `persona` | `true` | Inject the working-style prompt section. |
| `personaText` | packaged | Override the persona text; empty uses `prompts/persona.md`. |
| `rules` | `true` | Inject project and user rules. |
| `memory` | `true` | Inject curated memory and register `pi_memory`. |
| `skills` | `true` | Register the bundled skills. |
| `magicKeywords` | `true` | Install the `agent/pre-step` keyword listener. |
| `magicKeywordsUltrathink` … `magicKeywordsJevify` | `true` | Per-keyword toggles. |
| `projectRulesPath` / `userRulesPath` | `.dsh-pi/rules.md` / `~/.dsh-pi/rules.md` | Rule files. |
| `projectMemoryPath` / `userMemoryPath` | `.dsh-pi/memory.jsonl` / `~/.dsh-pi/memory.jsonl` | Memory stores. |
| `projectCommandsDir` / `userCommandsDir` | `.dsh-pi/commands` / `~/.dsh-pi/commands` | Prompt-command directories. |
| `commands` | `true` | Load prompt commands. |

The legacy `tui` row accepts the terminal settings from
[`src/terminal/config.ts`](src/terminal/config.ts): `sessionId`, `welcome`,
`showReasoning`, `maxToolOutputLines`, dialog sizes, `color`, `title` and the
`theme` prompt templates.

`fullscreen` (default `true`) owns the terminal's alternate screen, so the
session fills the window and the shell's scrollback is untouched until exit;
`fullscreen: false` draws inline into that scrollback instead.
`fullscreenExitTranscript` (default `true`) replays the conversation into the
normal screen when a fullscreen session exits, so it stays visible after the
process ends.

`theme.palette` selects `omp` (default) or `ansi`; `/theme` changes it for the
running session only. Edit either row in the profile's `cordis.patch.yml`, or
through the DSH settings surface where one is mounted.

## Architecture

The `dsh-pi` profile is `dsh-base` plus this bundle. By default `dsh-pi` runs
OMP with a bundled extension; the extension runs the DSH profile with an
overlay that replaces the in-tree terminal with a stdio bridge. The DSH
agent, model, tools, policies, and durable session store are unchanged.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the row map and the
package invariants.

## Development

```sh
pnpm install
pnpm run check          # build + test type-check + manifest + package + tests
node scripts/doctor.mjs
```

Compose the profile against a throwaway DSH home without touching your own:

```sh
DSH_HOME=/tmp/dshpi dsh plugin --profile dsh-pi add "$PWD"
DSH_HOME=/tmp/dshpi dsh --profile dsh-pi --dump-config
```

## Layout

```
bin/dsh-pi             launcher and profile bootstrap
cordis.patch.yml       bundle patch (agent, terminal, host row)
omp/                   original OMP extension and host overlay
src/                   host extension (persona, rules, memory, skills, /pi)
src/terminal/          in-tree terminal front door
prompts/               packaged persona
skills/                bundled skills
scripts/               manifest, package and doctor checks
test/                  node:test suites
```

## 中文速览

`dsh-pi` 默认以原版 OMP 作为 DSH 的终端和命令行界面。模型、工具、权限和会话仍由
DSH 管理。`dsh-pi -p '问题'` 单次输出，`dsh-pi --mode json '问题'` 输出原版 OMP 的
JSON 事件。界面中 `/dsh-session` 查看 DSH 会话 ID，`/dsh /pi status` 调用 DSH 命令；
`dsh-pi --resume <id>` 继续该会话。以下界面和命令适用于 `dsh-pi legacy`。

编辑器里 Tab 会补全命令名、`/pi`/`/details`/`/goal`/`/plan` 等命令的参数、
`@file` 和 `/skill:` 名称；`/help` 按来源分组列出命令，`/help <command>`
查看单条命令，输错命令、`/pi` 子命令或技能名时会给出最接近的建议。
`PgUp`/`PgDn`（单行输入时）或 `/scroll up|down|top|bottom` 可在应用内翻看历史，
编辑器与状态栏保持固定；`/tool [all|running|ok|failed|hidden] [query]`（或 `Ctrl+T`）可筛选并单独展开/折叠某张工具卡片，支持 `name:`/`title:`/`error:`/`turn:` 前缀；
`/copy [n|code [n|lang]]` 通过 OSC 52 复制第 n 条最新助手回复、第 n 个最新代码块或指定语言的最新代码块（SSH 下也可用，需终端支持剪贴板写入）；
`/save [--turn <n> | --view] [--json | --json-doc] [--code[:<n>|<lang>]] [--force] [path]`（`--code` 将指定代码块写入文件） 可把完整会话、指定轮或当前 `/view` 轮导出为 Markdown、JSONL 或单 JSON 文档（覆盖已有文件会先确认），`/title <text>` 可给当前会话命名，`/new` 在当前工作区直接开新会话（进程内创建新 agent/session 并切换，不重启；旧会话先落盘，之后仍可在 `/resume` 里找回），`/resume` 里按 `Ctrl+P` 可预览选中会话的最后几条消息，预览内用 `PgUp`/`PgDn` 翻页、`Ctrl+E` 回到最新；
`/fork` 复制当前会话为新分支并原地切换，`/rewind [turn]` 回退到某轮之前（当前会话保留），`/tree` 查看会话谱系；`/tokens` 查看本会话 token 与上下文占用，`/trace` 查看事件轨迹，`/tips` 看快捷提示，`/recap` 生成阶段小结，`/init` 生成 AGENTS.md，`/rename`、`/export`、`/q` 分别是 `/title`、`/save`、`/exit` 的别名；
`/theme` 打开配色选择器（或 `/theme omp|ansi` 直接切换），`/palette` 查看每个颜色角色；
`/model` 后按 Tab 可补全已注册的 `provider/model` 路由；`/find <text>`（或 `Ctrl+F`）
搜索本次会话的提问、回复、工具调用和结果（可用 `--role` 限定角色），并在可滚动面板中查看命中片段；选中后进入该轮并高亮命中行。

先安装 [oh-my-pi](https://omp.sh)，确保 `omp` 在 `PATH` 中，再安装 DSH 和插件：

```sh
npm install -g pnpm@11 @deepseek-ai/dsh @deepseek-harness-pi/dsh-pi
dsh-pi
```

首次启动会创建 `~/.dsh/profiles/dsh-pi`（`dsh-base` + 本包）并进入原版 OMP。
`dsh-pi setup` 显式创建配置，`dsh-pi doctor` 检查安装状态。

已安装的用户可运行 `npm install -g @deepseek-harness-pi/dsh-pi@latest` 升级，并用
`dsh-pi --version` 确认版本。自 `0.12.1` 起，当前 DeepSeek API 路由缺少密钥时，
会在第一次提问前显示配置指引。`/login`（或 `/dsh /login`）可重新查看指引，
不会打开 OMP 的账户选择器。默认路由可在启动环境中设置 `DEEPSEEK_API_KEY`，
或运行 `dsh web` 后在 **Models** 页面保存密钥。配置后重启 `dsh-pi`，不要把密钥粘贴到聊天里。

## License

MIT. Bundled skills and visual ideas are adapted from MIT-licensed oh-my-pi;
the terminal front door is adapted from DeepSeek Harness's MIT-licensed former
terminal application. See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
