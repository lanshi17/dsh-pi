# oh-my-pi parity ledger

dsh-pi is a DeepSeek Harness bundle with its own terminal front door, not a
fork of oh-my-pi. It composes the DSH host (agent loop, sessions, tools,
skills, commands) and the in-tree terminal (`src/terminal/`), and ports the
oh-my-pi conventions that fit those seams. This ledger keeps that work
itemized: what is shipped, and what belongs to the host rather than this
bundle.

Status keys:

- **Shipped** — implemented in this repository and covered by tests.
- **Terminal-owned** — rendered by `src/terminal/` rather than by this bundle's
  host row.
- **Host-owned** — needs a seam the DSH bundle cannot install (native runtime,
  provider routing, approval gate, ACP/collab transport, pre-stream abort).
  dsh-pi documents the gap instead of faking parity.
- **Not applicable** — the feature *is* the host product; bundling it would
  fork the runtime.

## Shipped (host row)

| Surface | oh-my-pi source | dsh-pi implementation |
| --- | --- | --- |
| Working-style prompt | house style | `prompts/persona.md`, host prompt section |
| Durable rules | `rules`, context files | `.dsh-pi/rules.md` + `~/.dsh-pi/rules.md`, prompt section, `/pi rule`, `pi_rule` tool |
| Conditional rules | rulebook matching | `- [when: a|b]` rules are injected as per-step hidden notices when the prompt contains a term; no regex/globs/TTSR |
| Curated memory | `memory`, `learn`, `retain` | `.dsh-pi/memory.jsonl` + `~/.dsh-pi/memory.jsonl`, `<dsh-pi-memory>` section, `/pi memory`, `pi_memory` tool; secret redaction, newest-first caps, 500-entry prune |
| Magic keywords | five prose keywords | `ultrathink`, `chillax`, `orchestrate`, `workflowz`, `jevify` on `agent/pre-step`; tool-gated; `chillax` cancels `ultrathink` |
| Keyword matching | markdown-prose mask | fences, inline spans, HTML/XML elements masked; identifier/path/extension/`::`/call boundaries; length-preserving mask |
| Skills | built-in packs, `/skills` | `pi-workflow` plus `system-prompts`, `semantic-compression`, `tool-prompt-optimization`; `/pi skills` merged with the host's discovered catalog and refreshed on `skills/change` |
| Slash control surface | `/settings`, `/skills`, `/status` | `/pi` status/config/rules/rule/clear/memory/review/commit/handoff/skills/persona/keywords/doctor/help |
| Bundled workflows | `/review`, `/commit`, handoff | `/pi review`, `/pi commit`, `/pi handoff` queue one structured user turn on the calling agent |
| Prompt commands | `commands/*.md` | `.dsh-pi/commands/*.md` and `~/.dsh-pi/commands/*.md` become `/pi-<name>` commands; `$ARGUMENTS`/`$1`…`$9` expansion, project precedence, caps |
| Agent Hub controls | Agent Hub | `/pi-agents list|show|send|interrupt` (plus `list --live` and `interrupt --all`) over `ctx.subagents`; live agent names complete after the verb |
| Diagnostics | `omp doctor` | `/pi doctor`, `dsh-pi doctor [--json]` |

## Terminal-owned

| Surface | oh-my-pi source | terminal implementation |
| --- | --- | --- |
| Transcript | markdown chat | markdown responses, reasoning blocks, padded user turns, compaction markers, per-tool cards from `presentCall` / `presentResult` |
| Editor | prompt editor | multiline editor, history, bracketed paste, `@file` completion, hint-driven slash-argument completion (including nested `/pi memory`/`/pi rule` arguments, `/permission` presets, `/find --role` values and `/save` flags), `/help [command]` sections plus text search, steering while the agent runs, `Esc`/`Ctrl+C` cancel |
| Footer | status line | prompt-template footer: model · effort, cwd, git branch, tokens, cache-hit rate, context occupancy |
| Model picker | `/model` | advisory `ctx.llm` catalog with filter box and advertised reasoning efforts; the host default seeds a new session and a selection is written back to it |
| Sessions | `/resume`, `/new` | session scan with workspace scope, projection-cache titles, a timestamped, paged, 15 s-cached `Ctrl+P` tail preview (`Ctrl+R` refreshes, an 8 s wait bound reports when the store does not answer) (with `Ctrl+E` back to latest) and `/title` pinning; Enter returns the identity to the launcher, which restarts the app in that workspace. `/new` creates a fresh DSH agent/session in-process, checkpoints the session it leaves and swaps the mounted channel to the new one, keeping the old conversation resumable |
| Questions | `ask_user_question` | inline question panel with options, descriptions and paging |
| History | prompt history | `/history [query]` / `Ctrl+P` lists submitted prompts from the log and redacted `.dsh-pi/history.jsonl`, then inserts one into the editor or runs it with `r`; `d`/Delete removes the selected row in the panel; `--delete <n>` removes one record and `--clear` confirms before deleting the file | `/find [text]` and `Ctrl+F` over prompts, replies, tool calls and results, rendered in a wrapped selectable panel with occurrence counts; `Enter` opens the turn via `/view`, scrolls to the hit and underlines the matched text |
| Diagnostics | status card | `/status` uses the same scrollable panel (aligned fields, system prompt, registered tools); `print` appends the text instead |
| Visibility | tool/reasoning toggles | `/details`, `Ctrl+R`, `Ctrl+O` for global modes; `/tool [all|running|ok|failed|hidden] [query]`/`Ctrl+T` lists turn-grouped titles/status/failure causes and hidden counts, searches titles/names/causes/turns (with field prefixes) and toggles/hides cards in place while the panel stays open; rebuilds reuse a durable `/clear` marker and preserve the in-flight stream |
| Screen | `tui.screen`, `tui.exitTranscript` | Fullscreen by default: the alternate screen is owned for the session, the transcript viewport takes the whole window, and the conversation is replayed into scrollback on exit; `fullscreen: false` draws inline in the terminal's own history |
| Scrolling | transcript pager | mouse wheel (SGR/X10 reports routed by the app, since the alternate screen has no scrollback), `PgUp`/`PgDn` on a single-line input or once the view is scrolled, `Ctrl+Home`/`Ctrl+End`, `/scroll` command, pinned editor/footer, an anchor-preserving window and a remaining-rows indicator |
| Turn view | transcript filter | `/view <turn>` isolates one past turn (banner + `/view all`), freezing live events; inspection commands keep it, prompts/workflows return live |
| Clipboard | terminal clipboard | `/copy [n\|code [n\|lang]]` sends an assistant answer or code block via OSC 52 |
| Export | transcript Markdown | `/save [--turn <n> \| --view] [--json \| --json-doc] [--code[:<n>\|<lang>]] [--force] [path]` renders the durable log (or one turn/current view) as Markdown, JSONL or one JSON document, or writes a code block with `--code[:<n>|<lang>]`, independent of clear state; the path argument completes from disk and expands `~/`; explicit overwrites confirm unless `--force` |
| Palette | omp dark/light | `omp` flavor pins oh-my-pi's accent/status hues (dark and light); `ansi` follows the terminal's 16 colors; `/theme` opens a picker (direct `omp`/`ansi` also works) for the session, `/palette` prints every role |
| Welcome card | gradient mark + wordmark | 12×5 gradient block mark, two-line wordmark, version, one rotating tip |
| Pi Hub | Agent Hub | overlay roster of live agents, background jobs, durable goal and current plan |
| Pi stats | status line / Agent Hub | overlay with model/effort, workspace/branch, token buckets, cache-hit rate, context occupancy, event counters, goal and plan |

## Status

The host row is shipped and covered by tests. The terminal front door is a
port of DeepSeek Harness's former official terminal: transcript, editor, tool
cards, questions, model picker, sessions, footer, Pi Hub and Pi stats are all
owned by `src/terminal/`.

## Host-owned (documented, not forked)

| oh-my-pi feature | Why dsh-pi does not implement it |
| --- | --- |
| `bash`/`eval` kernels, native search, LSP, DAP | DSH owns tools and providers; a bundle adds tools through `ctx.tools`, it does not replace the runtime |
| Provider catalog, model roles, fallback chains | `ctx.llm` adapters and profile config own routing |
| Approval modes, sandbox, restricted folders | DSH policy packages own the execution gate |
| Browser, computer-use, collab, ACP, RPC | Host apps/transports; not terminal surfaces |
| Shell hooks (`hooks.json`) | DSH ships `dsh-hooks-claude-code` / `dsh-hooks-codex` bridges; dsh-pi does not add a second hook runtime |
| Custom tools (`.dsh-pi/tools/*.js`) | DSH's extension unit is a Cordis plugin with install-time trust and the host tool policy; auto-loading repo-local code would bypass both |
| Time-traveling stream rules (TTSR) | Needs pre-stream abort/retry on the assistant stream; DSH exposes no listener-owned abort there. dsh-pi can only inject pre-step reminders |
| Advisor second-model reviewer | Needs a second routed model per turn; the pre-step decision cannot change `modelSelection` |
| Compaction, checkpoint/rewind, sessions, worktrees | DSH core/session packages own the durable log |
| Money cost per turn (`$`) | `TokenUsage` carries token buckets, not prices, and this profile mounts no cost inventory; the footer reports tokens and cache-hit rate instead |

## History

| date | change |
| --- | --- |
| 2026-11-29 | Standalone terminal: `@deepseek-harness-pi/dsh-pi`, own profile, in-tree front door, dsh-TUI dependency removed |
| 2026-11-29 | omp welcome card and palette, Pi Hub and Pi stats overlays over the live session |
| 2026-11-29 | Five-keyword parity (`jevify` added), oh-my-pi non-prose masking, tool gating per keyword, tests |
| 2026-11-29 | Curated memory (`pi_memory`, `<dsh-pi-memory>`, `/pi memory`), secret redaction, newest-first caps, 500-entry prune, tests |
| 2026-11-29 | `/pi review`, `/pi commit`, `/pi handoff` workflow prompts queued through `agent.followup`, tests |
| 2026-11-29 | `/pi-agents list|send|interrupt` human controls over `ctx.subagents`, plus roster formatting and failure paths |
| 2026-11-29 | Markdown prompt commands (`/pi-<name>`) with frontmatter, argument expansion, project precedence and registration caps |
| 2026-11-29 | `/pi skills` lists the discovered host catalog beside the bundled skills and refreshes on `skills/change` |
| 2026-11-29 | Keyword masking bounds pathological unclosed markup/backtick scans (60 KB of `<a>`: 5.7 s → 10 ms) |
| 2026-11-29 | Conditional rules (`[when: …]`) with per-step hidden notices |
| 2026-11-29 | Package-integrity gate in `pnpm check` and a Node 22.19/24 CI workflow |
| 2026-11-30 | Hint-driven slash-argument completion, grouped `/help [command]`, and nearest-name suggestions for unknown commands, `/pi` verbs, `/pi memory` verbs and `/skill:` names |
| 2026-11-30 | Session-local `/theme omp\|ansi` repaint, and `/palette` now reports the real flavor's SGR pairs |
| 2026-11-30 | `/find <text>` transcript search, and scrollable panels now wrap long rows instead of truncating them |
| 2026-11-30 | Durable `/clear` marker across rebuilds, stream-preserving repaints, the `Ctrl+F` search box, `/help` text search, nested `/pi` argument completion and the `/resume` preview pane |
| 2026-11-30 | In-app transcript scrolling with a pinned footer, anchored window, remaining-rows indicator and `/scroll` command |
| 2026-11-30 | Single-turn transcript view (`/view`), `/pi skills` completion and searchable prompt history (`/history`) |
| 2026-11-30 | `/new` in-process fresh conversation (new agent via the loop's factory, channel swap, projection-cache checkpoint) and an exit-time cache checkpoint so `/resume` shows the title a session ended on |
| 2026-11-30 | Per-card tool expansion (`/tool`, `Ctrl+T`), Markdown export (`/save`), session rename (`/title`) |
| 2026-11-30 | Fullscreen by default: alternate-screen ownership, transcript replay into scrollback on exit, `fullscreen`/`fullscreenExitTranscript` toggles |
