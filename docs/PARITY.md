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
| Agent Hub controls | Agent Hub | `/pi-agents list|show|send|interrupt` (plus `list --live` and `interrupt --all`) over `ctx.subagents` |
| Diagnostics | `omp doctor` | `/pi doctor`, `dsh-pi doctor [--json]` |

## Terminal-owned

| Surface | oh-my-pi source | terminal implementation |
| --- | --- | --- |
| Transcript | markdown chat | markdown responses, reasoning blocks, padded user turns, compaction markers, per-tool cards from `presentCall` / `presentResult` |
| Editor | prompt editor | multiline editor, history, bracketed paste, `@file` completion, steering while the agent runs, `Esc`/`Ctrl+C` cancel |
| Footer | status line | prompt-template footer: model · effort, cwd, git branch, tokens, cache-hit rate, context occupancy |
| Model picker | `/model` | advisory `ctx.llm` catalog with filter box and advertised reasoning efforts |
| Sessions | `/resume` | session scan with workspace scope and projection-cache titles |
| Questions | `ask_user_question` | inline question panel with options, descriptions and paging |
| Visibility | tool/reasoning toggles | `/details`, `Ctrl+R`, `Ctrl+O` |
| Palette | omp dark/light | `omp` flavor pins oh-my-pi's accent/status hues (dark and light); `ansi` follows the terminal's 16 colors |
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
