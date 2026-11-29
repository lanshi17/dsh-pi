# dsh-pi

An oh-my-pi flavoured terminal application and host extension for
[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).

`dsh-pi` ships its own terminal front door. The package renders the transcript,
editor, tool cards, dialogs and the `/model` / `/resume` pickers itself, on top
of [`@earendil-works/pi-tui`](https://www.npmjs.com/package/@earendil-works/pi-tui).
It does not install, patch, probe or depend on any other terminal renderer.

On top of the terminal it adds the pi working style and the pieces that make
the agent useful across sessions: durable rules, curated memory, bundled
skills, magic keywords, prompt commands, the `/pi` control surface, and the
`pi_rule` / `pi_memory` tools. On screen the profile brands itself
**DeepSeek Harness**; the package, profile id and commands stay `dsh-pi`.

## Install

Requirements: Node `^22.19 || >=24`, DSH `>=0.2.2-rc.5 <0.3.0`, and a
terminal.

```sh
npm install -g @deepseek-ai/dsh @deepseek-harness-pi/dsh-pi
dsh-pi
```

The first launch creates `~/.dsh/profiles/dsh-pi` from `@deepseek-ai/dsh-base`
and this bundle, builds the package when `lib/types` is missing or stale, and
boots the profile. `dsh-pi setup` does the same explicitly, and
`dsh-pi doctor` checks the runtime, the profile, the bundled terminal build
and the package files.

Arguments after `dsh-pi` are passed to the profile app:

```sh
dsh-pi --resume <session>
```

## Terminal

| Surface | What you get |
| --- | --- |
| Transcript | Markdown responses, reasoning blocks, padded user turns, and tool cards following each tool's `presentCall` / `presentResult` intent (terminal, diff and generic cards). A landed compaction checkpoint adds one dim marker where the model stopped seeing the history instead of erasing it. |
| Editor | Multiline editing with history, `@file` completion over the session workspace, slash-command and `/skill:` completion, and bracketed paste. Submitting while the agent runs steers the turn; `Ctrl+C` or `Esc` cancels it. |
| Status line | Turn phase, elapsed time, running step total and the steering queue above the editor; the footer packs model · effort, cwd, git branch, tokens, cache-hit rate and context occupancy. |
| Model picker | `/model` lists the advisory `ctx.llm` catalog with a filter box; `Shift+Tab` cycles the focused model's advertised reasoning efforts. Selection is local to this terminal session. |
| Sessions | `/resume` scans persisted sessions in the current workspace or across workspaces, using the projection cache when the profile mounts it. |
| Questions | `ask_user_question` renders inline between the transcript and the editor with numbered options, descriptions and paging. |
| Diagnostics | `/status` appends a point-in-time card; `/details` cycles tool-card and reasoning visibility. |
| Pi Hub | `/pi hub` overlays the roster of live agents, background jobs, the durable goal and the current plan. |
| Pi stats | `/pi stats` overlays the session dashboard: model and effort, workspace and branch, token buckets and cache-hit rate, context occupancy, event/turn/step/tool counters, created/last times, goal and plan. |
| Welcome | The oh-my-pi welcome card: a 12×5 gradient block mark beside the two-line DeepSeek Harness wordmark, the version and one rotating tip (a configured `welcome` line stands in until a session title exists). |
| Colors | The default `omp` palette pins oh-my-pi's accent and status hues (dark and light); `palette: ansi` follows the terminal's own 16 colors. Body text stays the terminal's foreground. |

The front door is a port of DeepSeek Harness's former official terminal
application; see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

## Commands

| Command | Meaning |
| --- | --- |
| `/help` | List every command currently registered, with descriptions. |
| `/model [model\|provider/model]` | Open the model picker, or select directly. |
| `/resume` | Pick a persisted session to resume. |
| `/status` | Append a session diagnostics card. |
| `/details [collapsed\|expanded\|hidden] [reasoning on\|off]` | Cycle tool-card and reasoning visibility. |
| `/clear` | Clear the transcript. |
| `/exit` | Leave the terminal. |
| `/pi …` | dsh-pi's own control surface (below). |
| `/pi-<name>` | A Markdown prompt command (below). |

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
cannot: roster, steer and cancel subagents.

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

The `tui` row accepts the terminal settings from
[`src/terminal/config.ts`](src/terminal/config.ts): `sessionId`, `welcome`,
`showReasoning`, `maxToolOutputLines`, dialog sizes, `color`, `title` and the
`theme` prompt templates.

`theme.palette` selects `omp` (default) or `ansi`. Edit either row in the
profile's `cordis.patch.yml`, or through the DSH settings surface where one is
mounted.

## Architecture

The `dsh-pi` profile is `dsh-base` plus this bundle. The bundle patch creates
the `main` agent, mounts the in-tree terminal and its prompt provider, adds
`tool-ask-user` and the `dsh-pi` host row. Agent lifecycle, sessions,
persistence, tools and the model-facing question tool stay in the host.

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
src/                   host extension (persona, rules, memory, skills, /pi)
src/terminal/          in-tree terminal front door
prompts/               packaged persona
skills/                bundled skills
scripts/               manifest, package and doctor checks
test/                  node:test suites
```

## 中文速览

`dsh-pi` 是一个独立的 oh-my-pi 风格终端应用：自带渲染前端（对话记录、
编辑器、工具卡片、`/model`、`/resume`、`ask_user_question` 面板），
不安装、不修改、也不依赖任何其他终端渲染器。除了终端，它还提供 pi 工作风格、
持久规则、跨会话记忆、内置技能、`ultrathink`/`chillax`/`orchestrate`/
`workflowz`/`jevify` 魔法关键词、`/pi` 命令族、`pi_rule` 与 `pi_memory` 工具。

安装：

```sh
npm install -g @deepseek-ai/dsh @deepseek-harness-pi/dsh-pi
dsh-pi
```

首次启动会创建 `~/.dsh/profiles/dsh-pi`（`dsh-base` + 本包）并进入终端。
`dsh-pi setup` 显式执行同样的步骤，`dsh-pi doctor` 检查安装状态。

## License

MIT. Bundled skills and visual ideas are adapted from MIT-licensed oh-my-pi;
the terminal front door is adapted from DeepSeek Harness's MIT-licensed former
terminal application. See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
