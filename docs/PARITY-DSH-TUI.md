# dsh-TUI parity ledger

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
| `/new` | Shipped | in-process agent/session swap (no restart) |
| `/clear` | Shipped | view-only; durable clear marker survives rebuilds |
| `/compact` | Host-owned | `dsh-command-compact`; dsh-pi renders the checkpoint marker |
| `/resume` | Shipped | picker + preview; live sessions adopted in place, persisted ones relaunch |
| `/rename` | Shipped | P1 |
| `/recap` | Shipped | P1; runs as a turn instead of a side LLM call |
| `/rewind` | Shipped | forks the log up to just before a turn and switches in place; the source session stays intact |
| `/tree` | Shipped | lineage panel over `parentSession` (ancestors, current, descendants) |
| `/fork` | Shipped | seeded `agents.create` (`parentSession`, `isSeeded`) + in-process swap |
| `/export` | Shipped | P1 |
| `/btw` | Planned P3 | side question; needs a second model call outside the transcript |
| `/trace` | Shipped | P1 |
| `/agentview` | Shipped | opens the session picker in the all-workspaces scope (`Tab` narrows to this one) |
| `/bg`, `/background` | Planned P2 | DSH `jobs` service; `/pi hub` already lists jobs |
| `/q` | Shipped | P1 |

### Session / environment

| dsh-TUI | Status | Notes |
| --- | --- | --- |
| `/context` | Planned P1.5 | `/pi context` prints prompt sections; a `/context` alias is cheap |
| `/status` | Shipped | scrollable panel, `print` variant |
| `/cost` | Planned P2 | needs a pricing source for the active route; `/tokens` reports usage today |
| `/config` | Shipped as `/pi config` | effective dsh-pi configuration |
| `/reload` | Shipped | dev reload of loader config |
| `/settings` | Shipped | interactive toggle panel persisted to `~/.dsh-pi/settings.json`, layered over the profile row at mount; palette and reasoning apply live, fullscreen/exit replay/cursor next launch |
| `/setup` | Planned P3 | first-run wizard; terminal launchpad + provider guidance |
| `/star` | Not applicable | product-owned promotion action |
| `/doctor` | Shipped as `/pi doctor` | host row, profile, package |
| `/migrate` | Shipped (guidance) | explains that import is host-side and not bundled |
| `/init` | Shipped | P1 |
| `/agents` | Shipped | P1, Pi Hub roster |
| `/team` | Planned P2 | `dsh-agent-team` service |
| `/jobs` | Shipped | `ctx.jobs.list` panel: status, label, kind, start time, progress/detail |
| `/panel` | Planned P3 | side-panel column (todo, goal, plan, jobs, agents, files) |

### Model / display

| dsh-TUI | Status | Notes |
| --- | --- | --- |
| `/activity` | Shipped | ohm / dots / braille working-indicator presets, persisted in settings |
| `/preset` | Shipped (read-only) | lists declared presets and broken declarations; switching composes at session creation, which this profile fixes |
| `/theme` | Shipped | omp / ansi palettes; the theme catalog is P3 |
| `/color` | Planned P3 | per-session accent |
| `/lang` | Planned P3 | en / zh; dsh-pi is English-only today |
| `/model` | Shipped | catalog picker, filter, effort cycling |
| `/effort` | Shipped | lists or sets the catalog-advertised reasoning levels; the choice is persisted as the default |
| `/thinking` | Shipped as `/details reasoning on\|off` | |
| `/tokens` | Shipped | P1 |

### Account / policy

| dsh-TUI | Status | Notes |
| --- | --- | --- |
| `/balance` | Planned P4 | `dsh-deepseek-account` service |
| `/provider` | Shipped | read-only panel of registered adapters and the active route, plus where providers are configured; editing stays in the profile patch |
| `/login` | Shipped | stored credential records by address and kind only; `/logout` remains unported (destructive) |
| `/add-dir` | Shipped (read-only) | resolves and displays the sandbox mode, workspace root and extra writable roots |
| `/hooks` | Shipped (guidance) | hooks run inside the host seams; the command explains where |
| `/mcp` | Shipped | server status panel when the host mounts `mcpManager`, explicit notice when it does not |
| `/skills` | Shipped as `/pi skills` | bundled + host catalog |
| `/plugin` | Shipped | read-only Loader inventory (enablement, phase, diagnostics) when mounted |
| `/update` | Shipped (guidance) | prints the npm upgrade + `dsh-pi setup` steps; no self-updater |

### Misc / help / exit

| dsh-TUI | Status | Notes |
| --- | --- | --- |
| `/vim` | Shipped | normal/insert layer over the pi-tui editor: h j k l w b 0 $ G g g, i a I A o O, x X d d D C s, u, counts; `/` or `!` on an empty prompt opens insert; persisted in `~/.dsh-pi/settings.json` |
| `/terminal-setup` | Shipped | lists the capabilities this front door expects (truecolor, alternate screen, mouse, OSC 52, cursor) |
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
| Images | Kitty/Sixel thumbnails, paste-time fitting | standalone `![alt](path)` lines load local files (png/jpeg/gif/webp, 8 MB cap) through pi-tui's Kitty/Sixel renderer and fall back to `[Image: …]` text; pasted attachments are not wired | Shipped (local files) |
| Mermaid | Unicode diagram rendering | ` ```mermaid ` blocks parse into nodes/edges: linear flows draw as boxed Unicode with arrows, branches as a structured node/edge list; unknown directives stay as notes | Shipped (text diagrams) |
| LaTeX | Unicode math, optional image rendering | `$…$` and `$$…$$` rewritten to Unicode before Markdown (symbols, scripts, fractions, roots); code spans and prose dollars stay literal. Image math is not implemented | Shipped (text form) |
| Notifications | completion / approval / question / plan-review | turn-complete notification via OSC 9 or BEL, configured by `notify` in `/settings` | Shipped (completion) |
| Timeline | clickable turn timeline / scrollbar | `/timeline [turn]` opens the turn index with time and prompt, Enter opens `/view` on that turn; `/scroll` and `/view all` complete the flow | Shipped (picker form) |
| Side panels | `Ctrl+B` column, 9 built-in panels | `Ctrl+B` / `/panel` toggles a persistent right column with live session facts (model, cwd, tokens, cache, context, goal, jobs); panels beyond this summary remain | Shipped (summary column) |
| Live status | spinner, context bar, TPS, cache, cost, git | phase, elapsed, tokens, cache, context, git | partial; TPS/cost P3 |
| Session manager | `/resume` `/home` `/agentview` `/bg` `/tree` | `/resume` picker with preview | P2 |
| Session workflows | new/compact/export/btw/fork/rewind/vim | new/compact/export (+ titles) | P2/P3 |
| IDE selection channel | VS Code selection into prompt | `@file` completion + references; no host IDE bridge exists | Not applicable |
| DSH integrations | presets, skills, MCP, goal, todos, subagents, questions | skills, goal, plan, subagents, questions, todos | gaps are P2/P4 |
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
