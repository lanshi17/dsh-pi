# oh-my-pi parity ledger

> **Frozen as of 0.15.0.** This ledger tracked parity with oh-my-pi while
> the terminal was being built. That phase is complete: the product direction
> now lives in [`DEOMP-ROADMAP.md`](DEOMP-ROADMAP.md), and new features are no
> longer measured against oh-my-pi. This file is kept for historical reference
> and will be removed when the bridge is removed (phase 3).
This ledger describes the shared DSH plugin and the in-tree terminal
(`dsh-pi legacy`). The default `dsh-pi` launcher now runs the original OMP
frontend against DSH; see [the architecture](ARCHITECTURE.md) for that path.

A one-page snapshot of this ledger is [`PARITY-STATUS.md`](PARITY-STATUS.md).
The completion plan — every remaining oh-my-pi surface with a build decision
and a phase — is [`OMP-PARITY-PLAN.md`](OMP-PARITY-PLAN.md). "Host-owned"
below means genuinely host-bound, not "no first-party seam yet".

Status keys:

- **Shipped** — implemented in this repository and covered by tests.
- **Terminal-owned** — rendered by `src/terminal/` rather than by this bundle's
  host row.
- **Host-bound** — needs the DSH runtime itself (native tool performance,
  provider adapters, approval gate, computer-use drivers). Documented, not
  faked.
- **Scheduled** — buildable in this package; tracked in
  [`OMP-PARITY-PLAN.md`](OMP-PARITY-PLAN.md).
- **Not applicable** — the feature *is* the host product; bundling it would
  fork the runtime.

The tables below separate shipped commands from features that depend on host capabilities.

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
| Advisor | advisor reviewer | `/pi advisor on\|off\|status`: after each finished turn, one tool-free `ctx.llm.stream()` review on the session route; the review is injected once at the next turn's first step, `No issues.` dropped, failures surfaced as status |
| TypeSafe judge | System One judge models | `approval/request` and `user-questions/request` answerers over `POST /v1/systemone` (`jev-latest`): a typed choice settles an approval, one choice per single-select question and one yes/no per multi-select option settle a batch; the confidence threshold decides, and a low score, free-text question, missing `TYPESAFE_API_KEY` or failed call falls through to the human. `/pi judge on\|off\|status` reports provider, endpoint, model and counters |
| Plan mode | `plan-mode/`, `/plan` | Host `dsh-plan-mode` owns the mode (`plan/mode` events, guidance section, `exit_plan_mode` review); the terminal renders a strip above the prompt and reports the mode in `/status`, Pi Hub and Pi stats |

## Terminal-owned

| Surface | oh-my-pi source | terminal implementation |
| --- | --- | --- |
| Transcript | markdown chat | markdown responses, reasoning blocks, padded user turns, compaction markers, per-tool cards from `presentCall` / `presentResult`; while a turn runs it shows one compact action row per tool call (`Explored`, `Edited`, `Ran`, `Failed`) and publishes the turn's report with its `Completed` timestamp only at `turn/end` |
| Editor | prompt editor | multiline editor, history, bracketed paste, `@file` completion, hint-driven slash-argument completion (including nested `/pi memory`/`/pi rule` arguments, `/permission` presets, `/find --role` values and `/save` flags), `/help [command]` sections plus text search, steering while the agent runs, `Esc`/`Ctrl+C` cancel |
| Footer | status line | prompt-template footer: model · effort, cwd, git branch, tokens, cache-hit rate, context occupancy |
| Model picker | `/model` | advisory `ctx.llm` catalog with filter box and advertised reasoning efforts; the host default seeds a new session and a selection is written back to it |
| Sessions | `/resume`, `/new` | session scan with workspace scope, projection-cache titles, a timestamped, paged, 15 s-cached `Ctrl+P` tail preview (`Ctrl+R` refreshes, an 8 s wait bound reports when the store does not answer) (with `Ctrl+E` back to latest) and `/title` pinning; Enter returns the identity to the launcher, which restarts the app in that workspace. `/new` creates a fresh DSH agent/session in-process, checkpoints the session it leaves and swaps the mounted channel to the new one, keeping the old conversation resumable |
| Questions | `ask_user_question` | inline question panel with options, descriptions and paging |
| History | prompt history | `/history [query]` / `Ctrl+P` lists submitted prompts from the log and redacted SQLite history, then inserts one into the editor or runs it with `r`; `d`/Delete removes the selected row in the panel; `--delete <n>` removes one record and `--clear` confirms before deleting workspace prompts | `/find [text]` and `Ctrl+F` over prompts, replies, tool calls and results, rendered in a wrapped selectable panel with occurrence counts; `Enter` opens the turn via `/view`, scrolls to the hit and underlines the matched text |
| Diagnostics | status card | `/status` uses the same scrollable panel (aligned fields, system prompt, registered tools); `print` appends the text instead |
| Visibility | tool/reasoning toggles | `/details`, `Ctrl+R`, `Ctrl+O` for global modes; `/tool [all|running|ok|failed|hidden] [query]`/`Ctrl+T` lists turn-grouped titles/status/failure causes and hidden counts, searches titles/names/causes/turns (with field prefixes) and toggles/hides cards in place while the panel stays open; rebuilds reuse a durable `/clear` marker and replay the log |
| Screen | `tui.screen`, `tui.exitTranscript` | Fullscreen by default takes the alternate buffer (DEC 1049), restores the shell's screen and scrollback on exit and writes the conversation into that scrollback. `fullscreen: false` draws inline |
| Scrolling | transcript pager | the app requests no mouse reporting (no DEC 1000/1002/1003/1007 writes), so native selection, copy/paste and wheel behavior stay with the terminal, tmux, screen or shpool; `PgUp`/`PgDn` on a single-line input or once the view is scrolled, `Ctrl+Home`/`Ctrl+End`, `/scroll`, a pinned editor/footer and a remaining-rows indicator move the viewport |
| Turn view | transcript filter | `/view <turn>` isolates one past turn (banner + `/view all`), freezing live events; inspection commands keep it, prompts/workflows return live |
| Clipboard | terminal clipboard | `/copy [n\|code [n\|lang]\|test]` uses OSC 52 and, only for local sessions, a desktop clipboard writer. Short pastes stay editable, longer pastes show draft previews, and OSC 5522 paste events carry screenshots over SSH. |
| Export | transcript Markdown | `/save [--turn <n> \| --view] [--json \| --json-doc] [--code[:<n>\|<lang>]] [--force] [path]` renders the durable log (or one turn/current view) as Markdown, JSONL or one JSON document, or writes a code block with `--code[:<n>|<lang>]`, independent of clear state; the path argument completes from disk and expands `~/`; explicit overwrites confirm unless `--force` |
| Palette | omp dark/light | `omp` flavor pins oh-my-pi's accent/status hues (dark and light); `ansi` follows the terminal's 16 colors; `/theme` opens a picker (direct `omp`/`ansi` also works) for the session, `/palette` prints every role |
| Welcome card | gradient mark + wordmark | 12×5 gradient block mark, two-line wordmark, version, one rotating tip |
| Pi Hub | Agent Hub | overlay roster of live agents, background jobs, durable goal and current plan |
| Pi stats | status line / Agent Hub | overlay with model/effort, workspace/branch, token buckets, cache-hit rate, context occupancy, event counters, goal and plan |
| Context panel | `/context` (context usage and detail) | overlay over `ctx.tokenMeter`: window occupancy, provider/estimate anchor, system-vs-conversation split, cache/session totals and the heaviest surface messages with previews |
| Git panel | `omp git` app (diff viewer, staging, commit composer) | read-only `/git status \| diff \| log`: branch/divergence, grouped porcelain entries, stat + tone-colored patch, recent log. `/commit` stages everything and creates one commit after confirmation; interactive staging/discarding stay with the shell or the agent's tools |
| Session pins | `/pin`, `/unpin` | `~/.dsh-pi/pins.json`; `/pin`/`/unpin` default to the current session, the resume scan marks pinned rows `★` and orders them first in both scopes, newest pin first, capped at 200, `Alt+P` toggles the highlighted picker row |
| Worktrees | `/wt` | `/wt list\|add\|switch\|remove` over `git worktree`; new worktrees live under `~/.dsh-pi/worktrees/`, switching uses the launcher handoff, removal confirms and refuses a dirty tree; uncommitted changes are not carried over |
| Commit | `/commit` | Confirm a scoped commit from this chat's recorded edit, write and patch results, preserving unrelated staged and working-tree edits. |
| Run controls | `/pause`, `/restart`, `/schedule`, `/loop` | Cooperative pause across the runtime, idle restart through the launcher, and chat-local scheduled and repeating prompts. |
| Model controls | `/modelpreset`, `/sampling`, `/prewalk` | Saved models and sampling controls, with a one-turn model handoff. |
| Goal workflows | `/guided-goal`, `/autoresearch` | Interview with explicit goal creation and bounded experiment rounds with a measurement ledger. |
| Conversation | `/shake`, `/export` | Trim old large model inputs and save a standalone HTML transcript. |
| Todo list | `/todo` | read-only panel over the latest `todo/write` snapshot: counts and pending/in-progress/completed glyphs |
| Changelog | `/changelog` | reads this package's `CHANGELOG.md` (walk-up search), shows the last release, the last N, or everything in a panel |
| Hotkeys | `/hotkeys` | grouped, localized list of every bound shortcut; `/keys` alias |
| Queued follow-up | `/queue` | queues a follow-up turn through `agent.followup` instead of steering; runs when the current turn ends |
| Session stats | `/stats` | counts, elapsed time and token buckets from the durable log; `/stats view` serves a tokenized loopback dashboard refreshed every 2 s |
| Screen recording | `/record` | `start`/`stop`/`status` over an asciinema v2 cast teed from the terminal writes; replay with `asciinema play` (omp's own player is not ported) |
| Setup checklist | `/setup` | read-only readiness panel: routes/model, workspace/branch/sandbox, editor, terminal capabilities, command/skill counts, session store, plan mode, each gap with its fix; no interactive provider wizard |
| Shell hooks | `hooks.json` | `.dsh-pi/hooks.json` + `~/.dsh-pi/hooks.json` over `agent/created`, `tools/pre-execute` (exit code configurable, default 2 denies), `tools/result` and `agent/turn-stopping`; JSON payload on stdin, `DSH_HOOK_*` env, configurable timeouts/output, hash-bound trust (`/hooks trust`), config-gated; JS hook factories are not bridged |
| Custom tools | `.dsh-pi/tools/*.js` | plain tool modules registered through `ctx.tools`; config `customTools`, hash-bound trust (`/tools trust`), `/tools reload` with cache busting; also discovers `.omp/extensions` and `~/.omp/agent/extensions` (direct files, `index.js`, or `package.json` `omp`/`pi` extensions) and adapts legacy tool definitions and factories; extension lifecycle events/commands stay inert |
| Marketplace | `/marketplace` | profile npm packages via the host CLI (`list`/`install`/`remove`), plus index management/search (`indexes`, `add`/`remove <url>`, `search`) through the experimental `pluginMarket` service when that bundle is mounted |
| LSP | `lsp` tool | hover, definition, references and published diagnostics over a lazily started server per workspace/language; `~/.dsh-pi/lsp.json` over built-in TS/Python/Rust/Go defaults; no rename/completion/code-action surface |
| DAP | `dap` tool | launch/attach, setBreakpoints, continue/next/stepIn/stepOut/pause, threads/stack/scopes/variables/evaluate, disconnect; `~/.dsh-pi/dap.json` adapters, one session per workspace/adapter; no variable mutation/watch expressions |
| Security scan | `/security` | plan/scan/list/show over local `semgrep`/`trivy` (configurable in `~/.dsh-pi/security.json`); normalized findings stored in `.dsh-pi/security/`; no SARIF import/export or native engine |
| i18n | `/lang` | en/zh string catalog (`src/terminal/i18n.ts`); `/help`, `/setup`, `/settings`, overlay panel names, the resume/model pickers, the find prompt, the question dialog, the `/collab`/`/security`/`/local`/`/open`/`/save`/`/copy`/`/theme`/`/dump` notices (plus `/provider add`, `/team`, `/balance`), the lifecycle/guard notices, `/setup`'s values and hints and the on/off/shown/hidden values localized; `/lang` persists in `~/.dsh-pi/settings.json`, Chinese `LANG` selects it on first launch; command descriptions stay English |
| Session move | `/move <directory>` | validates the target (exists, directory, not current, `~` expansion), checkpoints and reopens through the launcher handoff |
| Theme catalog | `/theme`, `/color` | `omp`, `ansi`, `nord`, `solarized`, `gruvbox` with dark/light role sets; `/color #rrggbb` overrides the accent for the session and `reset` clears it |
| Collab | `/collab`, `/join` | loopback HTTP/SSE server with a random token, streaming the rendered transcript read-only; `/join` validates a shared link (scheme + viewer markup) before opening it; no guest prompt/steer/approval path, no WebSocket transport |
| Background shell commands | `/bg` | detached commands in their own process group, stdout/stderr appended to `~/.dsh-pi/bg/<id>.log`, `list`/`tail <id>`/`restart <id>`/`stop <id>`, one exit notice, 8-task cap |
| Cost estimate | `/cost` | sums the logged usage buckets, applies `~/.dsh-pi/pricing.json` (`provider/model` → USD per million tokens, optional cache rates), adds a per-turn breakdown, reports the missing key otherwise |
| Provider routes | `/provider add`, `/provider remove` | validates a pi-ai route from flags, confirms, then writes or unsets `providers.<name>` in the `llm-pi-ai` user settings (merged per request, no restart); `--default` also saves it as the new-session default, and removing that route warns |
| Team board | `/team` | Team mode + durable task board from `dsh-agent-team`; `/team on|off` switches the mode, the bare command shows the board |
| Account balance | `/balance` | account state and wallet balances from `dsh-deepseek-account`, 5 s bound, explicit timeout/failure states |
| Browser relay | `browser` tool | CDP over the local DevTools WebSocket: open (http(s)), snapshot, click, type, eval, screenshot, close; endpoint from `~/.dsh-pi/browser.json`; computer-use drivers remain host-bound |
| Open link | `/open` | `/open [link\|url]` scans the durable log newest-first for the last `http(s)` URL (text parts only) and hands it to `open`/`cmd start`/`xdg-open`; other schemes are refused |
| Local files | `/local` (`local://` router) | `/local [name]` opens Markdown under `.dsh-pi/` in `$VISUAL`/`$EDITOR` through a suspend/restore of the alternate screen; the `local://` internal URL router and plan artifacts are not ported, and names stay inside the `.dsh-pi` root |
| Transcript dump | `/dump` (clipboard + request JSON) | `/dump` renders the durable log as Markdown and writes it through OSC 52 with a size report; omp's `all`/`anon` zip bundles and LLM request JSON are not ported |
| Side question | `/btw` | `/btw <question>` runs a tool-free call on the current route with a bounded conversation tail and a 120 s timeout. Bare `/btw` browses the last 30 answers in the open chat. |
| Plugin reload | `/reload-plugins` | Reconciles the DSH profile via HMR when mounted, reloads prompt commands and skills, refreshes preset inventory and restarts enabled managed MCP servers. Existing agents keep their preset revision. |
| Retry failed turn | `/retry` | `/retry` re-queues the opening prompt of the last `error`/`interrupted` turn as a fresh turn; omp's `session.retry()` continues the failed turn in place, a seam DSH does not expose, so the log-based retry refuses every other turn end with its reason |
| Directory listing | `/dirs` | `/dirs` prints the session workspace and the mounted sandbox's mode, root and extra writable roots; grants remain host-owned |

## Status

The host row is shipped and covered by tests. The terminal front door is a
port of DeepSeek Harness's former official terminal: transcript, editor, tool
cards, questions, model picker, sessions, footer, Pi Hub and Pi stats are all
owned by `src/terminal/`.

## Host-bound (documented, not forked)

| oh-my-pi feature | Why dsh-pi does not implement it |
| --- | --- |
| Native search/edit/diff kernels | DSH owns tools; a JS clone would be slower and worse than the host's native path |
| Provider catalog, model roles, fallback chains | `ctx.llm` adapters and profile config own routing |
| Approval modes, sandbox, restricted folders | DSH policy packages own the execution gate |
| Computer-use drivers | Host/OS-level drivers, not a terminal surface |
| Compaction, checkpoint/rewind, durable session log | DSH core/session packages own the log |
| ACP/RPC transports | Host app protocols |
| TTSR (time-traveling stream rules) | The loop's `llm/stream` request is deep-frozen and rebuilt from the log, so a listener cannot append a correction; abort-and-retry needs loop ownership |
| Compaction handoff (`/handoff`) | The host `/compact` takes no focus instruction; the compaction backend owns the summary shape |
| SSH host manager (`/ssh`) | oh-my-pi's remote-host registry; DSH has no SSH transport in this composition |
| Memory backend (`/memory stats\|sync\|mm`) | DSH memory is the rules/memory files (`/pi memory`); there is no mental-model bank to manage |
| Extension manager (`/extensions`, `/plugins`) | The Loader inventory is read-only here; install/remove go through the host CLI |

## Scheduled (buildable plugin-side)

None. The surfaces that once sat here (TTSR, provider setup, cost, team,
account balance, `/bg`, i18n, theme catalog, session move, collab) are either
shipped or reclassified as host-bound with the reason recorded above. See
[`OMP-PARITY-PLAN.md`](OMP-PARITY-PLAN.md) for phases and acceptance checks.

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
| 2026-11-30 | Fullscreen by default: transcript replay into scrollback on exit, `fullscreen`/`fullscreenExitTranscript` toggles |
| 2026-12-12 | Full-screen returns to the alternate buffer (restored untouched on exit) with wheel-only reporting (DEC 1000/1006, never 1002/1003) so the wheel scrolls the transcript and native selection stays the terminal's; in-app drag selection and the `mouseSelection` key are gone, `mouseWheel` (default on) replaces them |
| 2026-12-14 | In-app drag selection returns as copy-on-select: button-drag reporting (DEC 1002/1006) feeds an owned selection — drag paints reverse video, release copies through the `/copy` clipboard route, double/triple-click select word/row, edge drags auto-scroll; Shift+drag stays the terminal's native escape hatch, `mouseWheel: false` still reports nothing |
| 2026-12-15 | Custom drag selection/copy-on-select removed and mouse reporting stopped entirely (no DEC 1000/1002/1003/1006 or alternate-scroll 1007 writes); the app only takes the alternate screen, leaving selection, copy/paste and wheel to the terminal and persistent multiplexers (tmux, screen, shpool) |
| 2026-11-30 | `/context` panel: window occupancy, surface composition and the heaviest messages from the token meter |
| 2026-11-30 | Read-only `/git` panel: porcelain status groups, stat + tone-colored diff, recent log; mutation stays outside the terminal |
| 2026-11-30 | Session pins: `/pin`/`/unpin`, `~/.dsh-pi/pins.json`, pinned-first `/resume` ordering with a `★` marker |
| 2026-11-30 | `/open`: newest transcript link to the platform browser, http(s)-only |
| 2026-11-30 | `/local`: `.dsh-pi` Markdown in `$VISUAL`/`$EDITOR` with a tested suspend/restore seam |
| 2026-11-30 | `/dump` transcript-to-clipboard with a size report, and `/dirs` workspace/sandbox listing |
| 2026-11-30 | `/btw` tool-free side question over `ctx.llm.stream()`; reasoning parts excluded from `/open` and `/context` previews |
| 2026-11-30 | `/retry`: log-based re-queue of the last failed turn's opening prompt |
| 2026-11-30 | `Alt+P` toggles a resume-picker pin; completion plan published (`OMP-PARITY-PLAN.md`) reclassifying every remaining omp surface as buildable or host-bound |
| 2026-11-30 | Advisor shipped: turn-stopping review over `ctx.llm.stream()` injected at the next pre-step, `/pi advisor on\|off\|status` |
| 2026-11-30 | Plan mode surfaced: prompt strip, `/status` mode field, Pi Hub/Pi stats rows over the host's `plan/mode` log events |
| 2026-11-30 | `/wt` worktrees: add/list/switch/remove with launcher handoff, confirmation on removal and a real-git round trip |
| 2026-11-30 | `/setup` readiness checklist with per-gap fixes |
| 2026-11-30 | Shell hooks: `.dsh-pi/hooks.json` over the tool/agent seams with hash-bound trust and pre-tool denial |
| 2026-11-30 | Custom tools: `.dsh-pi/tools/*.js` modules over `ctx.tools` with hash trust, reload and disposal |
| 2026-11-30 | `/marketplace`: profile package listing plus confirmed install/remove through the host CLI |
| 2026-11-30 | `lsp` tool: JSON-RPC client, manager, config and a fake-server end-to-end test |
| 2026-11-30 | `dap` tool: adapter client, manager, config, shared framing and a fake-adapter end-to-end test |
| 2026-11-30 | `/security`: scanner planning, normalized findings, stored runs and severity-ordered panels |
| 2026-11-30 | `browser` tool: CDP client, manager, config and a fake-transport test |
| 2026-11-30 | `/lang` + en/zh catalog driving the `/help` dialog, persisted in settings |
| 2026-11-30 | `/move <directory>`: validated workspace relocation through the launcher handoff |
| 2026-11-30 | Named palettes (nord/solarized/gruvbox) and a paint-time `/color` accent override |
| 2026-11-30 | `/collab`: loopback tokenized SSE viewer, read-only by construction |
| 2026-11-30 | PTY harness driving the real suspend/restore and repaint path under `script` |
| 2026-11-30 | Full-app PTY boot: temp profile + fake provider, real prompt/stream, `/lang`/`/help`/`/collab` commands, a `read` tool-call round trip, the plan-review dialog, the launcher `/move` and `/resume` handoffs, and `/local`'s editor suspend/restore |
| 2026-11-30 | Panel names localized; ledgers corrected (`/btw`, `/panel` shipped, `/reload` documented) |
| 2026-12-01 | `/bg` detached shell commands with logs, list/stop and an exit notice |
| 2026-12-01 | `/cost` usage-based spend estimate over the user's price table |
| 2026-12-01 | `/provider add` writes a validated route into the llm-pi-ai user settings; PTY case asserts the patch contents and `/cost` matches a usage-bearing stream |
| 2026-12-01 | `/team` task board and `/balance` wallet panels over the host services |
| 2026-12-01 | PTY covers `/provider remove`, `/bg` start/list/tail, `/join` validation, `/team`/`/balance` and `/marketplace search`; thirteen real-app cases |
| 2026-12-01 | `/commit`: confirmed stage-all commit with a model-drafted subject |
| 2026-12-01 | `/todo`: read-only todo panel over the host's durable snapshot |
| 2026-12-01 | `/changelog`: package release reader |
| 2026-12-01 | `/hotkeys`: grouped shortcut panel, localized |
| 2026-12-01 | `/queue`: follow-up turn instead of steering |
| 2026-12-01 | `/stats`: session summary panel |
| 2026-12-01 | `/record`: asciinema cast toggle; PTY asserts the cast contents |
