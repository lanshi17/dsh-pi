# dsh-pi

An oh-my-pi-styled terminal UI and host extension for
[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), built on
[dsh-TUI](https://github.com/ccch1mneyyy/dsh-TUI)'s rendering shell.

`dsh-pi` is a Pi-profile, oh-my-pi working style, and model toolset for DeepSeek
Harness. It does not modify your existing `dsh-tui` profile. It composes
dsh-TUI as the terminal renderer and adds the omp visual shell plus the dsh-pi
capabilities, including durable rules and agent-curated memory. On screen the
profile brands itself **DeepSeek Harness** (the full DSH name); the package,
profile id, and `/pi` commands stay `dsh-pi`.

| Surface | What you get |
| --- | --- |
| **omp theme** | `omp` (dark, default) and `omp-paper` (light), full-key runtime themes taken from oh-my-pi's palette; the violet `pi` / `pi-paper` pair and the high-contrast `pi-contrast` / `pi-paper-contrast` pair stay selectable. |
| **Brand (omp shell)** | The DeepSeek Harness welcome card: the pink→violet→cyan gradient block mark beside the two-line `DeepSeek Harness` wordmark, the version and a rotating tip, straight composer rules and the one-row omp status bar. |
| **omp welcome** | No dsh-TUI launchpad; `dsh --profile dsh-pi` opens directly on the omp welcome card and an empty transcript. |
| **omp transcript** | Full-width padded user bands, plain markdown assistant text, and dsh-TUI's native tool cards (header args, output, diffs, folds) on the omp tool surfaces. |
| **Pi Hub** | A side panel listing the live activity line, subagents, background jobs, pending attention, and the session goal/todo progress. |
| **Pi stats** | A full-screen dashboard with mode, model/effort, workspace/branch, tokens, context occupancy/breakdown, backend cost, last-turn outcome/usage/retries/duration, compaction progress, agents/jobs, goal/budget and todos. |
| **Pi settings** | A `dsh-pi` page in `/settings` with host and TUI sections. |
| **Working style** | A terse, evidence-first system-prompt section derived from omp's house style. |
| **Magic keywords** | `ultrathink`, `chillax`, `orchestrate`, `workflowz`, and `jevify` inject hidden per-turn notices, like oh-my-pi; the ones that need a capability are tool-gated. |
| **Durable rules** | Project and user rules in the system prompt; `/pi rule`, `/pi rule --remove`, and the `pi_rule` tool. |
| **Curated memory** | Project and user memory the agent saves across sessions; `<dsh-pi-memory>` prompt section, `/pi memory`, and the `pi_memory` tool. |
| **Skills** | `pi-workflow`, plus adapted `system-prompts`, `semantic-compression`, and `tool-prompt-optimization` skills; `/pi skills` lists the bundled set and the host's discovered catalog. |
| **`/pi` command** | Status, diagnostics, rule and memory management, Pi Hub access, persona display, skill inventory, and the review/commit/handoff workflows. |
| **`/pi` completion** | Structured subcommand rows in the slash menu, with Chinese descriptions. |
| **Pi stats scene** | A full-screen, read-only session dashboard (`/pi stats`): model, effort, workspace/branch, tokens, context, cost, last turn (outcome/usage/retries/duration), agents/jobs, goal and todos. |
| **Pi workflows** | `/pi review`, `/pi commit`, and `/pi handoff` queue one structured user turn each, so the normal tools and approval policy do the work. |
| **Subagent controls** | `/pi-agents list`, `send`, and `interrupt` give a human the Agent Hub actions the panel API cannot: roster, steer, cancel. |
| **Prompt commands** | Markdown files in `.dsh-pi/commands` and `~/.dsh-pi/commands` become `/pi-<name>` commands that queue their expanded template as the next user turn. |
| **`pi_rule` tool** | The model can add, list, remove, or clear rules without a human command. |
| **`dsh-pi doctor`** | Checks node, dsh, the profile bundles, the dsh-TUI version, the brand patch, package files, dependencies, the build, and the plugin link. |

The visual language follows oh-my-pi (omp): near-black page, amber accent,
blue borders, the gradient block mark and the two-line `DeepSeek Harness`
wordmark, a tip under the lockup, the native rich tool cards on the omp
surfaces, padded user bands, and a one-row status bar that
packs model · effort, folder, branch, tokens, cost and context occupancy. The
earendil-works/pi violet palette remains available as `pi` / `pi-paper`. The
terminal engine, transcript, editor, sessions and backend stay dsh-TUI's; the
omp shell is applied by `scripts/patch-dsh-tui.mjs` to the installed package.

## 中文速览

`dsh-pi` 是一个基于 dsh-TUI 渲染外壳、按 oh-my-pi（omp）视觉复刻的 TUI，
拥有独立的 `dsh-pi` profile，不会改你现有的 `dsh-tui` profile。默认使用 omp
的琥珀强调色、蓝边框、渐变方块标志 + 两行「DeepSeek Harness」字标、带轮换
提示的居中欢迎卡、尖角工具卡、全宽用户消息带，以及单行 model/effort、目录、
分支、tokens、cost、context 状态栏；另有 Pi Hub（含 goal/todo 进度）、可实时编辑的
`/settings` 页、`/pi` 子命令补全，以及 oh-my-pi 风格的人格、规则、技能、
`ultrathink`/`chillax`/`orchestrate`/`workflowz`/`jevify` 魔法关键词、`pi_rule`
与 `pi_memory` 工具，以及跨会话的规则和记忆。`dsh-pi doctor` 可一键
检查安装状态。

## Install

Requirements: Node `^22.19 || >=24`, DSH `>=0.2.0-rc.1 <0.3.0`, and a terminal.

```sh
cd /mnt/data/Projects/OpenSource/Admin/dsh-pi
pnpm install
pnpm build
```

Create the `dsh-pi` TUI profile and install both bundles:
`dsh-TUI` (the renderer/app) and this package (the omp visual shell plus
dsh-pi capabilities):

```sh
dsh-pi setup
```

`setup` installs dependencies and builds the package when either is missing,
then runs both `dsh plugin` commands:

```sh
pnpm install
pnpm build
dsh plugin --profile dsh-pi add @deepseek-harness-tui/dsh-tui
dsh plugin --profile dsh-pi add .
```

If `~/.dsh/profiles/dsh-pi` already exists from another app (for example a Web
profile), remove it first or use a new profile name; a profile should not
compose both a Web app and the TUI app.

Check the result before launching:

```sh
dsh-pi doctor
```

It prints one PASS/WARN/FAIL line per check — node, dsh, profile, dsh-TUI
version, brand patch, package files, dependencies, build, and plugin link —
plus INFO rows for the user rule and memory paths, and exits non-zero on a
failure. `dsh-pi doctor --json` emits the same checks as one
JSON object for CI. `dsh-pi --version` prints the package version; `dsh-pi
--help` lists the launcher commands.

Start with the launcher. It applies the omp brand patch, then sets
`DSH_TUI_BRAND=pi` for this process only. The brand maps to `omp`/`omp-paper`,
and a `/theme` choice still wins on the next launch:

```sh
dsh-pi
```

The launcher is `bin/dsh-pi`, a Node entry (not a shell script) so npm's
Windows shim and the POSIX bin behave the same. When the package is linked
globally it installs a `dsh-pi` bin, and this checkout also has it linked at
`~/.local/bin/dsh-pi`. Any argument the launcher does not own is passed through
to the profile app (`dsh-pi --resume <session>`).

`dsh --profile dsh-pi` also gets the omp brand: the package's `postinstall`
applies the patch once, and the patched dsh-TUI defaults the DSH backend to the
`pi` brand. If a dsh-TUI reinstall replaces the patch, run the launcher once or
`node scripts/patch-dsh-tui.mjs` again. `node scripts/patch-dsh-tui.mjs --check`
reports the patch state without writing.

First run:

```text
/pi rule Run the failing test before editing the implementation
/pi rule --remove 1
/pi doctor
/pi hub
ultrathink check the migration for failure modes before editing
```

The startup screen matches omp's empty TUI: the gradient mark and the two-line
`DeepSeek Harness` wordmark, the version and a rotating tip, a blank composer
between straight rules, and the one-row model/path/branch/tokens/cost/context
status bar. There is no `π` footer cell in omp parity mode.


## Startup screen

```text
                             ████████████
                                ██  ██
                                ██  ██       DeepSeek
                                ▒▒  ██       Harness
                                    ██       v0.10.0

        Tip: Press ctrl+o for the full startup help; / opens every command.

  ────────────────────────────────────────────────────────────────────────────────

  ────────────────────────────────────────────────────────────────────────────────
  ⬢ model · max > 📁 /path/to/project > ⑂ main      🪙 26k  2.6%/1.0M (auto)
```

## What follows oh-my-pi

- **Palette**: omp dark (amber accent, blue borders, near-black page) and omp
  light, both full-key runtime themes; the violet Pi pair and two high-contrast
  variants remain selectable.
- **Brand**: the pink→violet→cyan gradient block mark beside the two-line
  `DeepSeek Harness` wordmark, with the version and a rotating tip; the
  terminal title uses `✦ DeepSeek Harness`. No giant `DEEPSEEK` / `HARNESS`
  splash and no dsh-TUI launchpad.
- **Composer**: straight full-width rules instead of the rounded dsh-TUI input
  card; session/effort/expand glyphs are hidden in omp mode.
- **Footer**: one omp status bar — model and effort on the left; folder, branch,
  token total, cost and context occupancy on the right.
- **Transcript**: user turns are full-width warm bands with one row of padding;
  tool cards keep dsh-TUI's rich renderer (header args, output, diffs, folds)
  over the omp tool surfaces.
- **Pi Hub**: a plugin side panel over dsh-TUI's existing subagent/job snapshot,
  extended with the host's live activity line (`⏵ read src/index.ts · 4 tools`),
  the live goal, and todo progress. Live rows sort first; long
  rosters fold to eight rows each, todos to five, and section rules separate the
  goal, todo, agent and job blocks, and its footer names the live rule and
  memory counts plus the `/agents` dashboard hint (both counts share one
  short-TTL cache, invalidated by command and directory changes). The panel windows long content and scrolls with ↑/↓,
  PgUp/PgDn, Home/End, or the mouse wheel.
- **Settings**: a dedicated `dsh-pi` tab; host fields and TUI fields live in two
  namespaces so each row owns its config. Every field on the page is a live
  DSH volatile setting, with English labels and Chinese translations, grouped
  under inline Prompt / Magic keywords / Rule files headers.
- **Completion**: `/pi ` lists its subcommands in the slash menu with Chinese
  descriptions, driven by dsh-TUI's command-tree service.
- **Voice**: the working-style prompt section and `pi-workflow` skill carry the
  evidence-first, terse omp voice; `ultrathink` / `chillax` add per-turn depth
  control without polluting the transcript.

dsh-TUI's transcript, editor, model picker, sessions, and keybindings remain
the engine. The omp shell (welcome card, no launchpad, straight composer rules,
one-row status bar, tool cards, user band) is a version-guarded text patch over
the installed dsh-TUI 0.20.x package; it does not fork the renderer.

## Brand patch

`scripts/patch-dsh-tui.mjs` adds the omp shell to the **installed** dsh-TUI
package in the `dsh-pi` profile (`~/.dsh/profiles/dsh-pi/node_modules/...`):

- adds the `pi` value to the brand setting and pairs it with `omp` / `omp-paper`;
- defaults the DSH backend's auto brand to Pi (the internal brand id), so direct
  profile launches match the launcher;
- replaces the launchpad with the omp welcome card: the gradient mark, the
  two-line `DeepSeek Harness` wordmark, `v…` and a rotating tip;
- replaces the rounded composer with straight rules and hides dsh-TUI's
  session/effort/expand glyphs in omp mode;
- replaces the segmented status line with the one-row omp status bar, and pads
  the user band.

The script is idempotent, runs as `postinstall`, runs before every `dsh-pi`
launch, and refuses to patch a dsh-TUI version other than `0.20.x` (it then
leaves the TUI running with the stock launchpad). After a dsh-TUI update, run
it again:

```sh
node scripts/patch-dsh-tui.mjs
```

The patch only touches that profile's installed package; your existing
`dsh-tui` profile and its node_modules are not changed.

## Copy & paste

Pi-style clipboard behavior in the fullscreen TUI:

- drag-select text and release to copy it; the same path works while the
  transcript is scrolled (the selection keeps the rows that scrolled off the
  viewport), and the highlight stays until Esc/typing clears it;
- `Ctrl+C` copies the active mouse/input selection instead of clearing it;
- `Ctrl+X` copies the active selection, or the last assistant message when
  there is no selection;
- `Ctrl+V` / `Alt+V` pastes text, file paths, or images (the terminal-native
  bracketed paste remains available with `Ctrl+Shift+V`);
- writes go to OSC 52 and the platform clipboard (`wl-copy`, `xclip`, `xsel`,
  PowerShell, `pbcopy`/`osascript`), including tmux passthrough, so copy/paste
  works across terminal windows and SSH sessions without a GUI clipboard.

With `fullscreen: false`, mouse selection is left to the terminal emulator's
native scrollback and clipboard.

## Commands

| Command | Behavior |
| --- | --- |
| `/pi` | Status: files, counts, magic keywords, enabled surfaces. |
| `/pi config` | Show the effective host-row and TUI-row settings. |
| `/pi context` | Show injected persona/rule/memory/skill sizes, prompt-section count, prompt commands, and live keyword gating. |
| `/pi reload` | Re-read `.dsh-pi/commands` + user commands and refresh the discovered skill catalog. |
| `/pi rules` | List project and user rules with indices (max 50 per scope), plus prompt-budget and unreadable-file notes. |
| `/pi rule <text>` | Append a project rule. |
| `/pi rule --user <text>` | Append a user rule. |
| `/pi rule --remove <n>` | Delete rule n (`--user` for the user file). |
| `/pi rule --edit <n> <text>` | Replace rule n (`--user` for the user file). |
| `/pi clear [project\|user\|all]` | Remove rules from one scope, or both. |
| `/pi memory` | Memory status: counts, paths and prompt budget. |
| `/pi memory list [project\|user]` | List entries newest first with per-scope indices. |
| `/pi memory add [--user] <text>` | Append one memory entry (secrets redacted). |
| `/pi memory search [--user] <query>` | Case-insensitive search; every whitespace-separated term must match. |
| `/pi memory remove <n> [--user]` | Delete entry n (newest-first index). |
| `/pi memory edit <n> [--user] <text>` | Replace entry n, keeping its timestamp. |
| `/pi memory clear [project\|user\|all]` | Remove entries from one scope, or both. |
| `/pi memory export [project\|user\|all] [path]` | Write a portable Markdown snapshot (default `.dsh-pi/memory-export.md`). |
| `/pi memory import <path> [--user]` | Merge a snapshot (Markdown or native JSONL/JSON array), deduplicating and preserving timestamps. |
| `/pi review [target]` | Queue a prioritized P0–P3 code review of the working tree or a target; a clean tree with no target is refused. |
| `/pi commit [--execute] [note]` | Queue an atomic-commit plan; `--execute` applies it; a clean tree is refused. |
| `/pi handoff [note]` | Queue writing `.dsh-pi/handoff.md` for the next agent. |
| `/pi-agents` | List the recursive subagent roster with activity, mode and depth; `list --live` shows only running children. |
| `/pi-agents send <name\|id> <text>` | Steer a worker; starts an idle one. |
| `/pi-agents interrupt <name\|id>` | Cancel a worker's current run under ancestor authority. |
| `/pi-agents interrupt --all` | Cancel every running child and report the count. |
| `/pi-agents show <name\|id>` | Print one roster row in detail (id, path, label, mode, activity, depth, children). |
| `/pi hub` | Open the Pi Hub panel. |
| `/pi stats` | Open the full-screen Pi session dashboard. |
| `/pi skills` | List the four bundled skills, how many registered, and the discovered host catalog with provider/source labels. |
| `/pi skills <name>` | Show one skill's description, source, path, invocation policy, and bundled marker. |
| `/pi persona` | Print the effective working style and its source. |
| `/pi keywords` | List the magic keywords and whether their delegation tools are visible. |
| `/pi doctor` | Diagnose node, dsh, the running profile/bundles, the installed dsh-TUI and Pi patch, the TUI services and registered contributions, skill registration, and the rule and memory files. |
| `/pi help` | Usage. |

Model-callable `pi_rule`:

| Action | Arguments | Effect |
| --- | --- | --- |
| `add` | `text`, `scope: project\|user` | Append one rule; duplicates are a no-op. |
| `list` | — | Return the current rules with per-scope indices. |
| `remove` | `index`, `scope: project\|user` | Delete one rule by its 1-based index. |
| `edit` | `index`, `text`, `scope: project\|user` | Replace one rule by its 1-based index. |
| `clear` | `scope: project\|user\|all` | Remove rules from one or both files. |

Model-callable `pi_memory`:

| Action | Arguments | Effect |
| --- | --- | --- |
| `add` | `text`, `scope: project\|user` | Append one entry; identical text is a no-op. |
| `list` | `scope?: project\|user` | Return entries newest first with per-scope indices. |
| `search` | `query`, `scope?` | Case-insensitive text filter. |
| `remove` | `index`, `scope` | Delete one entry by its newest-first index. |
| `edit` | `index`, `text`, `scope` | Replace one entry, keeping its capture timestamp. |
| `clear` | `scope: project\|user\|all` | Remove entries from one or both files. |

Rules:

```markdown
# dsh-pi rules

- Run the failing test before editing the implementation.
- Never narrate token budgets or effort estimates.
```

| Scope | Default file | Applies to |
| --- | --- | --- |
| Project | `<session cwd>/.dsh-pi/rules.md` | The current workspace |
| User | `~/.dsh-pi/rules.md` | Every session |

A rule may carry a conditional gate:

```markdown
- [when: deploy|release] Run the release checklist before tagging.
```

Conditional rules stay out of the always-on prompt section. On each step,
dsh-pi injects a hidden user-attributed notice when the admitted prompt text
contains one of the `|`-separated terms (case-insensitive, plain substring, no
regex). This keeps large rulebooks cheap while still surfacing the rule when it
matters.

The prompt section keeps at most 200 unconditional rules / 24 KB and names the
number it omitted; `/pi rules` shows 50 per scope (markers included) and notes
the budget overflow (the file itself is untouched). Writes are atomic and
preserve comments and prose. AGENTS.md / CLAUDE.md files stay owned by DSH's own
workspace-instruction loader; dsh-pi rules are a separate, explicit store.

## Prompt commands

Drop `<name>.md` into `.dsh-pi/commands` (project) or `~/.dsh-pi/commands`
(user) and restart to get a `/pi-<name>` command. The file is prompt text, not
code, so normal tools and approval policy still apply:

```markdown
---
description: Review a pull request
---

Review $ARGUMENTS. Focus first on $1, then the rest of the diff.
```

```text
/pi-review-pr 1428
/pi-review-pr --staged
```

- `$ARGUMENTS`, `{{args}}`, and `{{arguments}}` expand to the whole argument
  string; `$1`…`$9` expand to whitespace-separated positions.
- Without a placeholder, non-empty arguments are appended as an
  `Arguments: …` line.
- The base name must be lowercase letters, digits, `-` or `_` (or set `name:`
  in frontmatter); the command is always prefixed `pi-`.
- A project file shadows a user file with the same name. Files are sorted,
  capped at 32 commands / 64 KB each / 32 KB of body text, and malformed files
  are skipped with a log line.
- Discovery runs when the first session starts, using that session's
  directory; `/pi reload` re-reads both directories after edits (no restart,
  and the skill catalog is refreshed too).

## Subagents

The Pi Hub can show the roster, but dsh-TUI's panel API is read-only. For the
Agent Hub actions, use the human command surface:

```text
/pi-agents
/pi-agents list --live
/pi-agents send reviewer narrow the scope to the auth module
/pi-agents interrupt reviewer
/pi-agents interrupt --all
```

`list` walks `ctx.subagents.listDescendants` for this session's tree and shows
each child's name/path, mode, activity and depth; `list --live` filters to
running children. `send` resolves a name such as `reviewer/checker` through
`resolveName` and delivers one text message via `sendMessage`; `interrupt`
cancels the exact target with ancestor authority, and `interrupt --all`
cancels every running child in one command.
A composition without `ctx.subagents` gets a clear error instead of a silent
no-op.

## Workflows

`/pi review`, `/pi commit`, and `/pi handoff` do not reimplement the work inside
the command. They queue one structured user turn on the calling agent, so the
normal tool surface and approval policy still apply and the expanded
instructions are visible in the transcript:

- `/pi review [target]` — review the working tree, a revision range, or a path;
  report only verified findings as P0–P3 with `file:line`, then a ship verdict.
  With no target and a clean tree, the command refuses before spending a turn.
- `/pi commit [--execute] [note]` — draft atomic commits in dependency order.
  The default is plan-only; `--execute` applies the plan (never amend, never
  push). A clean tree or a directory outside any repository is refused; a
  missing `git` is treated as unknown and queued.
- `/pi handoff [note]` — write `.dsh-pi/handoff.md` with the objective, state,
  decisions, verification, remaining work, and the next file or command.

The command result says what was queued; the prompt itself is a normal user
turn, so it survives resume and can be steered or interrupted like any other
message. `agent.followup` is required; a read-only headless client gets a clear
error instead of a silent no-op.

## Context budget

`/pi context` reports what dsh-pi actually contributes to a prompt: persona
bytes and source, rule/memory entry counts and bytes against their limits, the
registered bundled/discovered skill counts, the number of prompt sections and
`/pi-<name>` commands, and which tool-gated magic keywords are ready versus
gated in the current session.

## Memory

Memory is agent-curated context, separate from rules: rules are constraints a
human writes; memory is facts and lessons the agent saves across sessions. It
lives in one JSONL file per scope, so an entry is always one line with a
timestamp.

| Scope | Default file | Applies to |
| --- | --- | --- |
| Project | `<session cwd>/.dsh-pi/memory.jsonl` | The current workspace |
| User | `~/.dsh-pi/memory.jsonl` | Every session |

```text
/pi memory add The build uses pnpm workspaces
/pi memory add --user Prefer terse answers
/pi memory search pnpm repo
/pi memory list
```

`/pi memory export` writes a Markdown snapshot with per-scope sections and
timestamps; `/pi memory import` merges one back (deduplicating, redacting, and
keeping original capture times); it also accepts a native JSONL file or a JSON
array of `{at,text,scope?}` records for migration. A `--user` import targets
the user store. Markdown text that starts with a bracket keeps it unless the
bracket parses as a timestamp.
`/pi memory search` requires every whitespace-separated term (in any order,
case-insensitive). The prompt section injects the newest entries first, capped
at 100 entries / 12 KB, and names what it omitted. Entries longer than 1,000 characters are
rejected and each file keeps at most 500 entries (the oldest is pruned).
Common secret shapes — private keys, `sk-`/`rk-` and Stripe `sk_live_`/`sk_test_`
keys, GitHub/GitLab/npm/Hugging Face/PyPI/SendGrid/Slack/Twilio/DigitalOcean
tokens, Google `AIza`/`ya29.` credentials, webhook secrets, JWTs, AWS access
keys and Bearer tokens — are redacted before a write and again when a
hand-edited file is read. The section tells the model memory
is heuristic: current repository state, user instructions and verified evidence
win over it.

## Magic keywords

A standalone lowercase prose word opts the turn into a mode without changing
the visible prompt. dsh-pi reads the step's admitted user messages and appends
one hidden, user-attributed notice:

| Keyword | Effect |
| --- | --- |
| `ultrathink` | Restate the goal, enumerate failure modes, compare approaches, then act; verify before claiming. |
| `chillax` | Keep reasoning brief and the change minimal; do not widen scope or narrate effort. Cancels `ultrathink` for the turn. |
| `orchestrate` | Scope the whole task, delegate independent slices to subagent/workflow tools in parallel, verify each phase. Only fires when such a tool is visible. |
| `workflowz` | Script a deterministic multi-phase workflow with the workflow tool, not ad-hoc calls. Only fires when that tool is visible. |
| `jevify` | Freeze a question and rubric, judge homogeneous items in one batch, then read only the flagged items. Only fires when a batch or delegation tool is visible. |

`chillax` cancels `ultrathink` when both appear, but `orchestrate`,
`workflowz`, and `jevify` still apply. Fenced code, inline code spans, and
HTML/XML sections do not trigger (`ultrathink.ts`, `foo::ultrathink`,
`ultrathink()`, `<div>chillax</div>` stay ordinary prose). Each keyword can be
disabled globally or individually in `/settings → dsh-pi`; `/pi keywords`
shows the live gating.
The notice is a `notice`-form context message, not a normal user prompt, so it is not attributed to the user's
transcript row.

## Configuration

The `/settings` → **dsh-pi** page edits both namespaces. The profile rows also
accept config directly.

Host row (`dsh-pi`):

| Key | Default | Effect |
| --- | --- | --- |
| `persona` | `true` | Inject the working style into the system prompt. |
| `personaText` | `""` | Override the packaged `prompts/persona.md`. |
| `rules` | `true` | Inject project and user rules. |
| `skills` | `true` | Register the bundled skills. |
| `memory` | `true` | Inject project and user memory; also gates the `pi_memory` tool. |
| `commands` | `true` | Register `/pi-<name>` prompt commands from the command dirs. |
| `magicKeywords` | `true` | Inject magic-keyword notices. |
| `magicKeywordsUltrathink` | `true` | Recognize `ultrathink`. |
| `magicKeywordsChillax` | `true` | Recognize `chillax`. |
| `magicKeywordsOrchestrate` | `true` | Recognize `orchestrate` when a subagent/workflow tool is visible. |
| `magicKeywordsWorkflowz` | `true` | Recognize `workflowz` when the workflow tool is visible. |
| `magicKeywordsJevify` | `true` | Recognize `jevify` when `run_code`, `subagent`, or `workflow` is visible. |
| `projectRulesPath` | `.dsh-pi/rules.md` | Relative to the session directory. |
| `userRulesPath` | `~/.dsh-pi/rules.md` | A leading `~` expands to `$HOME`. |
| `projectMemoryPath` | `.dsh-pi/memory.jsonl` | Relative to the session directory. |
| `userMemoryPath` | `~/.dsh-pi/memory.jsonl` | A leading `~` expands to `$HOME`. |
| `projectCommandsDir` | `.dsh-pi/commands` | Relative to the session directory. |
| `userCommandsDir` | `~/.dsh-pi/commands` | A leading `~` expands to `$HOME`. |

TUI row (`dsh-pi-tui`):

| Key | Default | Effect |
| --- | --- | --- |
| `theme` | `true` | Register `omp`, `omp-paper`, `pi`, `pi-paper`, `pi-contrast`, and `pi-paper-contrast`. |
| `statusField` | `true` | Show the `π` footer cell; its detail names the rule and memory counts. |
| `hubPanel` | `true` | Register the Pi Hub panel. |
| `commandTree` | `true` | Add `/pi` subcommand completion. |
| `settingsSection` | `true` | Register the `dsh-pi` settings page. |
| `statsScene` | `true` | Register the `/pi stats` full-screen scene. |

The settings page deliberately does not expose `settingsSection` itself.
Every exposed field is a DSH volatile setting: prompt, rules, memory, keyword
and path edits apply on the next turn. Fields that own a registration
(`skills`, `memory`'s tool, `theme`, `statusField`, `hubPanel`, `commandTree`)
are saved immediately and take effect on the next start; the page says so in
the field hint.

## Architecture

```
dsh-pi row (host)                         dsh-pi-tui row (dsh-TUI)
├─ systemPrompt.section ─ persona          ├─ tuiThemes.register ───── omp, omp-paper
│                        rules             ├─ tuiStatus.setField ──── optional π field (off)
│                        memory
├─ agent/pre-step ────── magic keywords    ├─ tuiPanels.register ──── Pi Hub
├─ skills.register ───── 4 SKILL.md        ├─ tuiCommandTrees ─────── /pi subcommands
├─ commands.register ─── /pi, /pi-agents   └─ tuiSettingsSections ── 2 sections
│                        /pi-<name> prompts
├─ tools.register ────── pi_rule, pi_memory
└─ emits dsh-pi/* ────────────────────────▶ listens: refresh, open hub, track cwd
```

- The host row loads in every DSH profile; the TUI row declares `inject` for the
  four required dsh-TUI services, so it activates only after the TUI host is
  mounted. `tuiCommandTrees` is optional and soft-probed, so an older host
  still gets the themes, footer, Hub and settings.
- Service calls from the TUI row are made from its own live activation; this is
  what dsh-TUI's caller-bound registration checks require.
- Resolved config is a live view: volatile config references are unwrapped on
  every read, so `/settings` edits reach the next prompt assembly, rule read,
  or keyword match without a re-activation.
- Rules are read with `readFileSync` inside the prompt provider; missing files
  contribute nothing. Writes are atomic and preserve comments/prose. Memory is
  one JSONL record per entry, rewritten atomically and redacted on write and
  read.
- Magic-keyword listener: the dsh-pi listener calls `next()` first, then appends
  one `notice`-form user message per recognized keyword, so it composes with
  DSH's own pre-step providers instead of replacing them.
- `pi_rule` and `pi_memory` are plain DSH tool definitions; the plugin does not
  import the host tool runtime.
- `/pi review`, `/pi commit` and `/pi handoff` queue one structured user turn on
  the calling agent through `agent.followup`; the command itself never edits,
  commits or writes the handoff file.
- `/pi-agents` is a separate command backed by the optional `ctx.subagents`
  seam; a composition without it still registers the command and answers with
  an explicit unavailable error.
- Prompt commands are discovered once from the project and user command dirs at
  activation; each handler expands its Markdown template and queues one user
  turn through `agent.followup`.

## Verification

```sh
pnpm check
dsh-pi doctor
```

- `tsc` over `src/` and `test/`;
- `node scripts/check-manifest.mjs` (Community v0.15 field shapes);
- The magic-keyword path was also verified end-to-end in a real DSH turn: a
  prompt naming `ultrathink` produced a persisted `user/message` whose
  `source.kind` is `dsh-pi-magic-keyword`, and the model answered the turn.
- PTY smokes launched the real `dsh-pi` TUI: `/pi help`, `/pi memory`,
  `/pi keywords`, `/pi-agents list|help`, and `/pi skills` ran (the last showed
  `Discovered skills (4)` and `/pi doctor` reported `catalog 4 discovered`;
  `/pi skills pi-workflow` printed its path and bundled marker; `/pi-agents
  show reviewer` reported no match); a project memory entry went 0 → 1 → 0,
  with `search pnpm repo` matching and `search pnpm missing` reporting no
  match, then exported to `backup.md`, cleared, and imported back; and a temporary
  `.dsh-pi/commands/smoke.md` appeared in the slash menu as `/pi-smoke` with its
  description.
- 133 unit/integration tests: config volatility and the live view, rule
  add/remove/edit/clear plus prompt caps and budget warnings, memory
  add/dedupe/remove/edit/clear/redaction/budget/pruning, workflow-command
  prompts/queueing/refusals, subagent roster/steer/interrupt/live-filter/bulk-cancel, stats-scene
  formatting/registration, memory export/import round-trip (Markdown/JSONL), conditional-rule
  parsing/matching/injection,
  count-cache
  TTL/invalidation, bounded keyword masking, clean-tree/non-repo workflow preflight,
  tool error paths, launcher theme precedence and persisted-choice passthrough,
  discovered-skill catalog refresh
  and detail, prompt-command discovery/expansion/queueing, magic-keyword
  matching and tool gating, full semantic theme-key coverage, Hub activity/roster
  ordering/folding/windowing, WCAG contrast for every semantic palette color,
  the full `/pi` command surface, a real-Cordis magic-keyword waterfall, the
  profile/patch probe, contribution-state refusal handling for themes, hub,
  footer, settings and completion,
  prompt-section/skill/tool registration reporting, unreadable rule paths,
  package/manifest/file-list consistency, the real-Cordis
  host composition, and a fake dsh-TUI service set that registers the theme,
  footer, Pi Hub, settings, `/pi` completion tree, event-driven refreshes, and
  the Node launcher's `--version` / `--help`.

Build and package:

```sh
pnpm build
pnpm run check:package   # asserts the packed tarball's required/forbidden files
npm pack --dry-run
```

`pnpm check` builds first and then runs the type checks, the manifest check,
the package-integrity gate, and the test suite. CI
(`.github/workflows/ci.yml`) runs the same command on Node 22.19 and 24 with a
frozen lockfile.

## Layout

```
src/index.ts             host row: persona, rules, memory, skills, keywords, /pi, tools
src/tui-entry.ts         TUI row: omp themes, footer, Hub, settings, completion
src/config.ts            volatile schema + live resolved view
src/rules.ts             rule files, parsing, add/remove/edit, prompt caps
src/memory.ts            memory JSONL store, redaction, prompt caps
src/memory-tool.ts       pi_memory
src/persona.ts           system-prompt sections
src/magic-keywords.ts    keyword matching and pre-step notices
src/profile.ts           profile/dsh-TUI/patch probe for /pi doctor
src/registry-state.ts    what the TUI row actually registered
src/skills.ts            bundled skill loading
src/command.ts           /pi
src/tool.ts              pi_rule
src/workflow-commands.ts /pi review, /pi commit, /pi handoff prompts
src/agents-command.ts    /pi-agents roster, steer, interrupt
src/tui/counts.ts        TTL-cached rule/memory counts
src/custom-commands.ts   /pi-<name> Markdown prompt commands
src/events.ts            host↔TUI and agent pre-step contracts
src/services.ts          soft probe + deferred service read
src/tui/theme.ts         omp / omp-paper (+ violet pi pair)
src/tui/status.ts        optional π field (disabled in Pi profile)
src/tui/panel.ts         Pi Hub (agents, jobs, goal, todos)
src/tui/settings.ts      two /settings sections
src/tui/command-tree.ts  /pi subcommand completion
skills/                  four packaged SKILL.md bodies
prompts/persona.md       the working style
scripts/check-manifest.mjs
scripts/doctor.mjs       dsh-pi doctor
scripts/patch-dsh-tui.mjs  omp brand patch for installed dsh-TUI
bin/dsh-pi               launcher: help, version, setup, doctor, patch, boot
test/                    unit + real-Cordis + fake-dsh-TUI tests
```

## oh-my-pi parity

[`docs/PARITY.md`](docs/PARITY.md) records the port item by item: every dsh-pi-owned surface is
shipped, and the remaining oh-my-pi surfaces are host-owned — native tools,
provider routing, approval policy, shell hooks, browser/desktop transports,
Hub panel buttons, the bottom status line, custom tools, and pre-stream
course-correction. Node 22.19 and 24 both pass `pnpm check`.

## License

MIT. The adapted skills are derived from oh-my-pi (MIT); see
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
