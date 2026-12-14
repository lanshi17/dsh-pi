# dsh-TUI parity ledger

> **Frozen as of 0.15.0.** This ledger tracked parity with oh-my-pi while
> the terminal was being built. That phase is complete: the product direction
> now lives in [`DEOMP-ROADMAP.md`](DEOMP-ROADMAP.md), and new features are no
> longer measured against oh-my-pi. This file is kept for historical reference
> and will be removed when the bridge is removed (phase 3).
dsh-TUI (`@deepseek-harness-tui/dsh-tui`) is a multi-kernel terminal (DSH,
Claude, Codex) with its own onboarding, panels and renderer extensions. dsh-pi
is a DSH-only front door: it composes the DSH host and its own terminal
(`src/terminal/`), and it does not load other agent runtimes.

This ledger is the honest gap list: every dsh-TUI local command and every
user-facing surface, with what dsh-pi ships today, what is planned, what the
host owns, and what the positioning makes **not applicable**. Status is
evidence-first: a row is only `Shipped` when this repository implements it and
a test covers the seam.

Status keys:

- **Shipped** — implemented here, covered by tests.
- **Shipped as** — same capability under a dsh-pi name.
- **Planned Pn** — scoped for phase n below; not implemented yet.
- **Host-owned** — DSH provides it and dsh-pi surfaces or defers to it; parity
  is the host's, not this bundle's.
- **Not applicable** — the feature *is* another product (a non-DSH kernel, the
  Windows installer) and bundling it would fork dsh-pi's positioning.

## Phase 1 (shipped in 0.11.x)

Command-surface parity that fits the existing host seams (§ Phase 2 covers the
session family):

| dsh-TUI | dsh-pi | Evidence |
| --- | --- | --- |
| `/rename` | `/rename` | `src/terminal/index.ts`, alias of `/title` |
| `/export` | `/export` | alias of `/save` (default Markdown export) |
| `/tokens` | `/tokens` | `src/terminal/chat/session-views.ts` (`tokenSummary`) |
| `/trace` | `/trace` | `traceEntries` / `traceRows`, scrollable panel |
| `/tips` | `/tips` | welcome tip rotation as transcript bullets |
| `/recap` | `/recap` | queues a bounded recap turn (`RECAP_PROMPT`) |
| `/init` | `/init` | queues an AGENTS.md turn (`INIT_PROMPT`) |
| `/agents` | `/agents` | opens the Pi Hub roster (live agents, jobs, goal, plan) |
| `/q` | `/q` | alias of `/exit` |

## Command matrix

### Conversation

| dsh-TUI | Status | Notes |
| --- | --- | --- |
| `/new` | Shipped | in-process agent/session swap (no restart); the OMP frontend asks the launcher for a fresh session instead |
| `/clear` | Shipped | view-only; durable clear marker survives rebuilds |
| `/compact` | Host-owned | `dsh-command-compact`; dsh-pi renders the checkpoint marker |
| `/resume` | Shipped | picker + preview; live sessions adopted in place, persisted ones relaunch |
| `/rename` | Shipped | P1 |
| `/recap` | Shipped | P1; runs as a turn instead of a side LLM call |
| `/rewind` | Shipped | forks the log up to just before a turn and switches in place; the source session stays intact |
| `/tree` | Shipped | lineage panel over `parentSession` (ancestors, current, descendants) |
| `/fork` | Shipped | seeded `agents.create` (`parentSession`, `isSeeded`) + in-process swap |
| `/export` | Shipped | P1 |
| `/btw` | Shipped | tool-free side question over `ctx.llm.stream()`, answered in a panel |
| `/trace` | Shipped | P1 |
| `/agentview` | Shipped | opens the session picker in the all-workspaces scope (`Tab` narrows to this one) |
| `/bg` | Shipped | detached shell commands with logs under `~/.dsh-pi/bg/`, list/tail/restart/stop and an exit notice; host `jobs` still appear in `/jobs` |
| `/q` | Shipped | P1 |

### Session / environment

| dsh-TUI | Status | Notes |
| --- | --- | --- |
| `/context` | Shipped | panel over `ctx.tokenMeter`: window occupancy, provider/estimate anchor, system-vs-conversation composition, cache and session totals, and the heaviest surface messages with previews; `/pi context` still prints the injected prompt sections |
| `/status` | Shipped | scrollable panel, `print` variant |
| `/cost` | Shipped | sums logged usage and applies the user's `~/.dsh-pi/pricing.json`; reports the missing key when a route has no price |
| `/config` | Shipped as `/pi config` | effective dsh-pi configuration |
| `/reload` | Shipped | dev reload of loader config |
| `/settings` | Shipped | interactive toggle panel persisted to `~/.dsh-pi/settings.json`, layered over the profile row at mount; palette and reasoning apply live, fullscreen/exit replay/cursor next launch |
| `/setup` | Shipped (checklist) | read-only readiness panel; the interactive wizard is not ported |
| `/star` | Not applicable | product-owned promotion action |
| `/doctor` | Shipped as `/pi doctor` | host row, profile, package |
| `/migrate` | Shipped (guidance) | explains that import is host-side and not bundled |
| `/init` | Shipped | P1 |
| `/agents` | Shipped | P1, Pi Hub roster |
| `/team` | Shipped | Team mode (`on`/`off`) and the durable task board from `dsh-agent-team`; not-mounted services say so |
| `/jobs` | Shipped | `ctx.jobs.list` panel: status, label, kind, start time, progress/detail |
| `/panel` | Shipped | right-hand session column (`Ctrl+B`): model, cwd, tokens, cache, context, goal, jobs |

### Model / display

| dsh-TUI | Status | Notes |
| --- | --- | --- |
| `/activity` | Shipped | ohm / dots / braille working-indicator presets, persisted in settings |
| `/preset` | Shipped (read-only) | lists declared presets and broken declarations; switching composes at session creation, which this profile fixes |
| `/theme` | Shipped | omp / ansi / nord / solarized / gruvbox palettes |
| `/color` | Shipped | per-session accent override (`#rrggbb` / `reset`), read at paint time |
| `/lang` | Shipped (help surface) | en/zh catalog drives `/help` (heading, hint, section names); `/lang` persists in settings; remaining strings join the catalog incrementally |
| `/model` | Shipped | catalog picker, filter, effort cycling; declared profile models fill in when an adapter advertises none; the context meter follows the active route's resolved window (1M included) |
| `/effort` | Shipped | lists or sets the catalog-advertised reasoning levels; the choice is persisted as the default |
| `/thinking` | Shipped as `/details reasoning on\|off` | |
| `/tokens` | Shipped | P1 |

### Account / policy

| dsh-TUI | Status | Notes |
| --- | --- | --- |
| `/balance` | Shipped | account state and recharge/bonus wallets from `dsh-deepseek-account`, 5 s query bound |
| `/provider` | Shipped | read-only panel of registered adapters and the active route; `/provider add` writes a validated route into the `llm-pi-ai` user settings |
| `/login` | Shipped | stored credential records by address and kind only; `/logout` remains unported (destructive) |
| `/add-dir` | Shipped (read-only) | resolves and displays the sandbox mode, workspace root and extra writable roots |
| `/hooks` | Shipped | `.dsh-pi/hooks.json` status, trust and revocation; execution rides the host tool/agent seams |
| `/mcp` | Shipped | server status panel when the host mounts `mcpManager`, explicit notice when it does not |
| `/skills` | Shipped as `/skill:<name>` + `/skills` | every user-invocable skill is a `skill:` slash command in completion (`/help` lists them); `/skills`, `/skills search <query>`, `/skills installed` and `/skills <name>` cover the catalog |
| `/plugin` | Shipped | read-only Loader inventory (enablement, phase, diagnostics) when mounted |
| `/update` | Shipped (guidance) | prints the npm upgrade + `dsh-pi setup` steps; no self-updater |

### Misc / help / exit

| dsh-TUI | Status | Notes |
| --- | --- | --- |
| `/vim` | Shipped | normal/insert layer over the pi-tui editor: h j k l w b 0 $ G g g, i a I A o O, x X d d D C s, u, counts; `/` or `!` on an empty prompt opens insert; persisted in `~/.dsh-pi/settings.json` |
| `/terminal-setup` | Shipped | lists the capabilities this front door expects (truecolor, alternate buffer for full screen, button-drag mouse reporting with in-app copy-on-select (Shift+drag still native), OSC 52 as an optional route, cursor) |
| `/connect` | Not applicable | remote-machine kernel; out of this bundle's scope |
| `/workspace` | Shipped (read-only) | workspace list with session counts; switching happens by resuming a session there |
| `/home` | Shipped (read-only) | the same workspace list; resume opens the target session's workspace |
| `/help` | Shipped | grouped help, one-command help, text search |
| `/tips` | Shipped | P1 |
| `/kernel`, `/dsh`, `/codex`, `/claude` | Not applicable | non-DSH kernels; dsh-pi is DSH-only by positioning |
| `/restart` | Not applicable | process lifetime is the launcher's |
| `/exit`, `/quit`, `/q` | Shipped | |

## User-facing surfaces

| Surface | dsh-TUI | dsh-pi today | Next |
| --- | --- | --- | --- |
| Launchpad / onboarding | landing page, 4-step wizard, `/setup` | welcome card + tips | P3 |
| Pixel whale / mascot | animated whale, click to wake | static gradient mark | P3 (optional) |
| Native cursor | terminal cursor shape/blink inheritance | hardware cursor marker only | P3 |
| Images | Kitty/Sixel thumbnails, paste-time fitting | standalone `![alt](path)` lines load local files through pi-tui's Kitty/Sixel renderer; clipboard and image-path pastes collapse to numbered `[image #N]` attachments whose bytes reach the model as vision inputs through the host attachment store | Shipped |
| Mermaid | Unicode diagram rendering | ` ```mermaid ` blocks parse into nodes/edges: linear flows draw as boxed Unicode with arrows, branches as a structured node/edge list; unknown directives stay as notes | Shipped (text diagrams) |
| LaTeX | Unicode math, optional image rendering | `$…$` and `$$…$$` rewritten to Unicode before Markdown (symbols, scripts, fractions, roots); code spans and prose dollars stay literal. Image math is not implemented | Shipped (text form) |
| Notifications | completion / approval / question / plan-review | turn-complete notification via OSC 9 or BEL, configured by `notify` in `/settings` | Shipped (completion) |
| Timeline | clickable turn timeline / scrollbar | `/timeline [turn]` opens the turn index with time and prompt, Enter opens `/view` on that turn; `/scroll` and `/view all` complete the flow | Shipped (picker form) |
| Side panels | `Ctrl+B` column, 9 built-in panels | `Ctrl+B` / `/panel` toggles a persistent right column with live session facts (model, cwd, tokens, cache, context, goal, jobs); panels beyond this summary remain | Shipped (summary column) |
| Live status | spinner, context bar, TPS, cache, cost, git | phase, elapsed, tokens, cache, context, git | partial; TPS/cost P3 |
| Session manager | `/resume` `/home` `/agentview` `/bg` `/tree` | `/resume` picker with preview | P2 |
| Session workflows | new/compact/export/btw/fork/rewind/vim | new/compact/export (+ titles) | P2/P3 |
| IDE selection channel | VS Code selection into prompt | `@file` completion + references; no host IDE bridge exists | Not applicable |
| DSH integrations | presets, skills, MCP, goal, todos, subagents, questions | skills, goal, plan, subagents, questions, todos (`/todo` panel) | gaps are P2/P4 |
| Account login | OAuth kernels + DeepSeek account route | profile credentials only | P4 |
| Extensions | browser, computer use | host tools surface directly | host-owned |
| Long sessions | event-fold projections, virtualization, bounded caches | fold-based transcript, windowed viewport | shipped |
| i18n | en / zh UI | English only | P3 |

## Phases

1. **P1 — command surface** (shipped): `/rename`, `/export`, `/q`,
   `/tokens`, `/trace`, `/tips`, `/recap`, `/init`, `/agents`.
2. **P2 — session family** (shipped): `/tree`, `/fork`, `/rewind`, `/jobs`,
   `/effort`, `/agentview`, `/home`, `/workspace`, `/add-dir`, `/preset`;
   `/bg`, `/team` and `/cost` (needs a pricing source) remain.
3. **P3 — workspace UX**: the `Ctrl+B` summary column, timeline, `/settings`,
   `/vim` and `/activity` are shipped; the full nine-panel roster,
   launchpad/setup, theme catalog + `/color`, `/lang`, TPS/cost footer and
   native cursor remain.
4. **P4 — rendering and integrations**: LaTeX text form, Mermaid text
   diagrams, local markdown images, completion notifications and the host
   status commands are shipped. IDE selection has no host channel (N/A),
   `/logout` is destructive and unported, `/balance` needs a signed-in
   account service.

## Invariants this ledger keeps

- No dependency on `@deepseek-harness-tui/*`; the port is source-level only.
- Host capabilities are consumed, never reimplemented behind the host's back.
- A row moves to `Shipped` only with an implementing test.
- Features tied to other kernels or to distribution mechanics stay
  `Not applicable`; dsh-pi does not grow a second runtime to chase parity.
