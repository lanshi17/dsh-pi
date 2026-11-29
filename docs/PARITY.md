# oh-my-pi parity ledger

dsh-pi is a DeepSeek Harness bundle, not a fork of oh-my-pi. It composes the
DSH host (agent loop, sessions, tools, skills, commands) and dsh-TUI (rendering,
panels, settings, themes), and ports the oh-my-pi conventions that fit those
seams. This ledger keeps that work itemized: what is shipped, and what belongs
to the host rather than this bundle.

Status keys:

- **Shipped** — implemented in this repository and covered by tests.
- **Host-owned** — needs a seam the DSH bundle cannot install (native runtime,
  provider routing, approval gate, ACP/collab transport, pre-stream abort).
  dsh-pi documents the gap instead of faking parity.
- **Not applicable** — the feature *is* the host product; bundling it would
  fork the runtime.

## Shipped

| Surface | oh-my-pi source | dsh-pi implementation |
| --- | --- | --- |
| Working-style prompt | house style | `prompts/persona.md`, host prompt section |
| Durable rules | `rules`, context files | `.dsh-pi/rules.md` + `~/.dsh-pi/rules.md`, prompt section, `/pi rule`, `pi_rule` tool |
| Conditional rules | rulebook matching | `- [when: a|b]` rules are injected as per-step hidden notices when the prompt contains a term; no regex/globs/TTSR |
| Curated memory | `memory`, `learn`, `retain` | `.dsh-pi/memory.jsonl` + `~/.dsh-pi/memory.jsonl`, `<dsh-pi-memory>` section, `/pi memory`, `pi_memory` tool; secret redaction, newest-first caps, 500-entry prune |
| Magic keywords | five prose keywords | `ultrathink`, `chillax`, `orchestrate`, `workflowz`, `jevify` on `agent/pre-step`; tool-gated; `chillax` cancels `ultrathink` |
| Keyword matching | markdown-prose mask | fences, inline spans, HTML/XML elements masked; identifier/path/extension/`::`/call boundaries; length-preserving mask |
| Skills | built-in packs, `/skills` | `pi-workflow` plus `system-prompts`, `semantic-compression`, `tool-prompt-optimization`; `/pi skills` merged with the host's discovered catalog (provider/source labels, refreshed on `skills/change`) and `/pi skills <name>` details |
| Slash control surface | `/settings`, `/skills`, `/status` | `/pi` status/config/rules/rule/clear/memory/review/commit/handoff/hub/skills/persona/keywords/doctor/help |
| Bundled workflows | `/review`, `/commit`, handoff | `/pi review`, `/pi commit`, `/pi handoff` queue one structured user turn on the calling agent |
| Prompt commands | `commands/*.md` | `.dsh-pi/commands/*.md` and `~/.dsh-pi/commands/*.md` become `/pi-<name>` commands; `$ARGUMENTS`/`$1`…`$9` expansion, project precedence, caps |
| Slash completion | command descriptions | `/pi` command-tree provider with Chinese descriptions |
| Settings | `/settings` panes | two `dsh-pi` sections, all exposed fields volatile (live) |
| Theme | omp `dark.json` / `light.json` | `omp` (default) and `omp-paper`, mapped key-for-key onto dsh-TUI's semantic palette (amber accent, blue borders, omp tool/user surfaces, syntax); violet `pi`/`pi-paper` and high-contrast pairs kept; WCAG-checked |
| Brand/welcome/footer | omp shell | installed-dsh-TUI brand patch: gradient block mark + two-line `DeepSeek Harness` wordmark + version + rotating tip welcome card, straight composer rules, one-row model/path/branch/tokens/cost/context status bar, native dsh-TUI tool cards on the omp surfaces, padded full-width user bands |
| Agent/job roster | Agent Hub | Pi Hub panel: live activity line, live-first ordering, folding, goal/todo blocks, rule/memory counts, keyboard/wheel scroll |
| Agent Hub controls | Agent Hub | `/pi-agents list|show|send|interrupt` (plus `list --live` and `interrupt --all`) over `ctx.subagents`; dsh-TUI owns the full dashboard/transcript |
| Session dashboard | status line / Agent Hub | `/pi stats` full-screen scene over `TuiSceneProps.channel`: mode, model/effort, workspace/branch, tokens, context occupancy/composition, cost report, last-turn outcome/usage/retries/duration, compaction, agents/jobs, goal/budget and todos |
| Diagnostics | `omp doctor` | `/pi doctor`, `dsh-pi doctor [--json]`, `--check` patch probe |

## Status

**No dsh-pi-owned parity item remains.** Everything the terminal bundle can own
is shipped and covered by tests; the gaps below belong to DSH or dsh-TUI and are
deliberately not forked. New oh-my-pi surfaces should be triaged against this
table before adding lines here.

## Host-owned (documented, not forked)

| oh-my-pi feature | Why dsh-pi does not implement it |
| --- | --- |
| `bash`/`eval` kernels, native search, LSP, DAP | DSH owns tools and providers; a bundle adds tools through `ctx.tools`, it does not replace the runtime |
| Provider catalog, model roles, fallback chains | `ctx.llm` adapters and profile config own routing |
| Approval modes, sandbox, restricted folders | DSH policy packages own the execution gate |
| Browser, computer-use, collab, ACP, RPC | Host apps/transports; not terminal-bundle surfaces |
| Shell hooks (`hooks.json`) | DSH ships `dsh-hooks-claude-code` / `dsh-hooks-codex` bridges for prompt/tool/stop hooks; dsh-pi does not add a second hook runtime |
| Hub panel buttons / child transcripts | dsh-TUI owns `/agents` dashboard, detail/transcript scenes, steer and interrupt; dsh-pi adds the `/pi-agents` command surface and the Pi Hub roster |
| Bottom status line (context %, cost, branch, effort) | dsh-TUI owns footer fields; dsh-pi ships the `/pi stats` scene and the optional `π` counter |
| Custom tools (`.dsh-pi/tools/*.js`) | DSH's extension unit is a Cordis plugin with install-time trust and the host tool policy; auto-loading repo-local code would bypass both |
| Time-traveling stream rules (TTSR) | Needs pre-stream abort/retry on `agent/assistant-stream`; DSH exposes no listener-owned abort there. dsh-pi can only inject pre-step reminders |
| Advisor second-model reviewer | Needs a second routed model per turn; the pre-step decision cannot change `modelSelection` |
| Compaction, checkpoint/rewind, sessions, worktrees | DSH core/session packages own the durable log |

## History

| date | change |
| --- | --- |
| 2026-11-29 | Five-keyword parity (`jevify` added), oh-my-pi non-prose masking, tool gating per keyword, Pi Hub live activity line, settings/`/pi` surfaces, tests |
| 2026-11-29 | Curated memory (`pi_memory`, `<dsh-pi-memory>`, `/pi memory`), secret redaction, newest-first caps, 500-entry prune, memory prompt section, tests |
| 2026-11-29 | `/pi review`, `/pi commit`, `/pi handoff` workflow prompts queued through `agent.followup`, command-tree rows, tests |
| 2026-11-29 | Pi Hub and `π` footer report memory counts; real-TUI PTY smoke of `/pi help`, `/pi memory`, `/pi keywords` |
| 2026-11-29 | `/pi-agents list|send|interrupt` human controls over `ctx.subagents`, plus roster formatting and failure paths |
| 2026-11-29 | Markdown prompt commands (`/pi-<name>`) with frontmatter, argument expansion, project precedence and registration caps |
| 2026-11-29 | `/pi skills` lists the discovered host catalog beside the bundled skills and refreshes on `skills/change`; `/pi skills <name>` and `/pi-agents show` add detail views |
| 2026-11-29 | Hub/footer counts share a TTL cache with event invalidation; memory search requires all terms |
| 2026-11-29 | Keyword masking bounds pathological unclosed markup/backtick scans (60 KB of `<a>`: 5.7 s → 10 ms) |
| 2026-11-29 | Grouped `/pi help`, prompt-command count in `/pi status`, and a full-surface skill description |
| 2026-11-29 | `/pi review` and `/pi commit` refuse a clean working tree before spending a turn; Hub footer hints `/agents` |
| 2026-11-29 | Non-repository preflight (`not-repo` via `rev-parse`), tool error-path coverage |
| 2026-11-29 | Package-integrity gate in `pnpm check` and a Node 22.19/24 CI workflow |
| 2026-11-29 | `/pi context` reports injected persona/rule/memory/skill budgets and live keyword gating |
| 2026-11-29 | `/pi reload` re-reads prompt commands and the skill catalog without a restart |
| 2026-11-29 | `/pi-agents list --live` and `interrupt --all` bulk roster controls |
| 2026-11-29 | `/pi stats` scene: live Pi session dashboard over the host channel |
| 2026-11-29 | Expanded memory secret redaction families and negative-case tests |
| 2026-11-29 | Memory export/import: Markdown snapshot with scope sections and timestamps; native JSONL import |
| 2026-11-29 | Conditional rules (`[when: …]`) with per-step hidden notices |
| 2026-11-29 | Parity ledger closed: remaining oh-my-pi surfaces are host-owned; Node 22.19 and 24 both pass `pnpm check` |
| 2026-11-29 | omp visual pass: `omp`/`omp-paper` default themes, gradient welcome card, one-row status bar, native rich tool cards on the omp surfaces, padded user bands, idempotent brand-patch migrations |
| 2026-11-29 | On-screen brand is the full DSH name, `DeepSeek Harness`: welcome wordmark, terminal title, brand option, splash label and footer detail; package/profile/`/pi` stay `dsh-pi`, theme ids stay `omp` |
