# oh-my-pi parity completion plan

> **Frozen as of 0.15.0.** This ledger tracked parity with oh-my-pi while
> the terminal was being built. That phase is complete: the product direction
> now lives in [`DEOMP-ROADMAP.md`](DEOMP-ROADMAP.md), and new features are no
> longer measured against oh-my-pi. This file is kept for historical reference
> and will be removed when the bridge is removed (phase 3).
This plan tracks the in-tree terminal (`dsh-pi legacy`) and shared DSH plugin.
The default `dsh-pi` entry now runs the original OMP frontend against DSH;
see [the architecture](ARCHITECTURE.md) for that integration. The build
decisions below apply to the in-tree terminal.

The rule from here on:

- **Shipped** — implemented here and covered by tests.
- **Buildable plugin-side** — no DSH change required, only work in this
  package: services, tools, commands, stream wrappers, panels.
- **Host-bound** — needs the DSH runtime itself (provider adapters, native
  performance, computer-use drivers). Documented, not faked.

"Complete" means every user-facing oh-my-pi surface has an equivalent here.
It does not mean re-implementing oh-my-pi's ~80k-line Rust core or its 60+
provider adapters; those are host capabilities, and DSH already owns them.

## Inventory

| oh-my-pi surface | dsh-pi today | Decision |
| --- | --- | --- |
| Terminal shell, transcript, editor, footer, panels | Shipped (`src/terminal/`) | — |
| Slash control surface (`/pi`, ~60 commands) | Shipped | Keep closing individual gaps |
| Context panel, git panel, pins, local files, dump, dirs, open, btw, retry | Shipped (this ledger) | — |
| Commit flow (`/commit`) | **Shipped (subset)**: stage-all + confirmed commit with a drafted subject; no push/changelog | — |
| Todo list (`/todo`) | **Shipped**: read-only panel over the host's `todo/write` snapshot | — |
| Changelog (`/changelog`) | **Shipped**: package `CHANGELOG.md` reader with last/full views | — |
| Hotkeys (`/hotkeys`) | **Shipped**: grouped shortcut panel from the i18n catalog | — |
| Queued follow-up (`/queue`) | **Shipped**: `agent.followup` turn queue beside steering | — |
| Session stats (`/stats`) | **Shipped**: log-derived panel plus a tokenized loopback dashboard (`/stats view`) | — |
| Screen recording (`/record`) | **Shipped**: asciinema v2 cast toggle; replay uses `asciinema play` | — |
| Background shell commands (`/bg`) | **Shipped**: detached process group, log file, list/stop, exit notice | — |
| Cost estimate (`/cost`) | **Shipped**: logged usage × `~/.dsh-pi/pricing.json`, missing-key report | — |
| Team board (`/team`) | **Shipped**: read-only mode + durable task board over `dsh-agent-team` | — |
| Account balance (`/balance`) | **Shipped**: account state + wallets over `dsh-deepseek-account`, 5 s bound | — |
| Advisor (second-model reviewer) | **Shipped**: `/pi advisor on\|off\|status`, turn-stopping review, pre-step injection | — |
| Plan mode (`/plan`, approval, guidance) | **Shipped (host-backed)**: `dsh-plan-mode` owns the mode; the terminal renders a strip and reports it in `/status`, Pi Hub and Pi stats | — |
| Worktrees (`/wt`) | **Shipped**: add/list/switch/remove, launcher handoff, dirty removal refused | — |
| Hooks (`hooks.json` lifecycle) | **Shipped**: shell hooks over `agent/created`, `tools/pre-execute`, `tools/result`, `agent/turn-stopping`; hash-bound trust | — |
| Custom tools (`.dsh-pi/tools/*.js`) | **Shipped**: plain tool modules over `ctx.tools`, hash-bound trust, reload | — |
| TTSR (time-traveling stream rules) | Missing | **Host-bound**: the loop's `llm/stream` request is deep-frozen and rebuilt from the log, so a listener cannot append a correction; abort-and-retry needs loop ownership |
| LSP operations | **Shipped**: `lsp` tool (hover/definition/references/diagnostics) | — |
| DAP operations | **Shipped**: `dap` tool (launch, breakpoints, stepping, inspection) | — |
| Security scan (`/security`) | **Shipped**: plan/scan/list/show over semgrep/trivy, stored normalized findings | — |
| Browser relay / computer use | **Browser shipped**: `browser` tool over CDP. Computer use: **host-bound** (driver) | — |
| Collab (`/collab`, `/join`) | **Shipped (read-only)**: loopback HTTP/SSE viewer with a token; `/join` validates and opens a shared link; guest prompts are not ported | — |
| Marketplace / plugins | Partial (`/plugin` inventory, `/marketplace list\|install\|remove`) | **Shipped (subset)**: profile npm packages through the host CLI; no catalog/discovery/upgrade |
| Provider setup / model discovery | `/provider add` writes a route into the `llm-pi-ai` user settings; `/model` and `/setup` cover selection and readiness | **Shipped (writer)**: `--default` saves the new-session route; discovery and the adapters stay host-bound |
| Session move (`/move`) | **Shipped**: validated relocation through the launcher handoff | — |
| i18n (`/lang`), theme catalog (`/color`) | `/lang` shipped for the `/help` surface; `/theme` has five flavors and `/color` an accent override | **Buildable** (i18n incremental) |
| Native Rust core (search, edit, diff, AST) | DSH tools | **Host-bound**: DSH owns tools; a JS clone would be slower and worse |
| 60+ provider adapters | DSH `ctx.llm` | **Host-bound**: adapters are host packages |
| Voice / STT / TTS | Missing | **Buildable** over cloud APIs; not core |

## Phases

### Phase A — agent intelligence and flow

1. **Advisor.** ✅ Shipped (`src/advisor.ts`):
   - config `advisor` (off by default), `/pi advisor on|off|status`;
   - on `agent/turn-stopping`, start one background review of the turn's
     assistant text and tool results (route from `agent.model.current()`);
   - on the next `agent/pre-step`, inject the cached review as a hidden
     notice, then clear it; "No issues." is dropped;
   - bounded review text, per-session cache, no transcript entries.
   - Tests: prompt builder, review parsing, cache/injection state machine,
     failure paths (no LLM, no route, empty review).
2. **Plan mode.** ✅ Shipped as a surface over the host's `dsh-plan-mode`:
   the mode, guidance section, `exit_plan_mode` approval and `/plan` command
   already exist in `dsh-base`; the terminal adds the strip and the status
   rows. Enforcement stays where DSH puts it (guidance + sandbox policy).
3. **Worktrees.** ✅ Shipped: `/wt list|add [branch]|switch <target>|remove
   <target>` over `git worktree`; switching reuses the launcher handoff, and
   removal confirms then lets git refuse a dirty worktree. Uncommitted changes
   are not transplanted (oh-my-pi's `keepChanges` is not ported).
4. **`/setup` checklist.** ✅ Shipped: read-only readiness panel (routes,
   model, workspace/branch/sandbox, editor, terminal capabilities, counts,
   session store, plan mode) with the fix for each gap. The interactive
   provider wizard stays unported; routes live in the profile patch.

### Phase B — extensibility

5. **Hooks runtime.** ✅ Shipped: `.dsh-pi/hooks.json` with `session-start`,
   `pre-tool`, `post-tool`, `turn-end`; shell commands with timeouts, JSON
   payload on stdin and hash-bound trust (`/hooks trust`). oh-my-pi's JS hook
   factories are covered by the custom-tools item instead.
6. **Custom tools.** ✅ Shipped: `.dsh-pi/tools/*.js` modules default-export a
   plain tool definition (or an array), registered through `ctx.tools` behind
   hash-bound trust (`/tools trust`) and `customTools`; `/tools reload`
   re-imports and disposes old registrations.
7. **Marketplace.** ✅ Shipped as the profile package manager: `/marketplace
   list|install|remove` with confirmation, validation and restart guidance.
   Catalog sources, discovery and upgrades are not ported (dsh-pi installs
   exact npm specs through `dsh plugin`).

### Phase C — developer tooling

8. **LSP tool** (`lsp`). ✅ Shipped: hover, definition, references and
   published diagnostics over a lazily started server per workspace/language;
   `~/.dsh-pi/lsp.json` over built-in defaults. Rename, completion and code
   actions are not exposed yet.
9. **DAP tool** (`dap`). ✅ Shipped: launch, breakpoints, stepping, threads,
   stack, scopes, variables, evaluate and disconnect over `~/.dsh-pi/dap.json`
   adapters. Attach is supported by the adapter's `request` setting; variable
   mutation and watch expressions are not exposed.
10. **Security scan** (`/security plan|scan|list|show`). ✅ Shipped: runs the
    configured scanners, normalizes their JSON into one finding shape, stores
    each run under `.dsh-pi/security/`. SARIF import/export and the native
    engine are not ported.
11. **Browser relay.** ✅ Shipped: a CDP client tool for local Chrome (open,
    snapshot, click, type, eval, screenshot, close), gated by `browser` and
    configured through `~/.dsh-pi/browser.json`.

### Phase D — experience

12. **i18n.** ◐ Started: the en/zh catalog, `/lang`, persistence, `/help`,
    `/setup`, `/settings`, every overlay panel name, the resume/model pickers,
    the find prompt, the question dialog, the main command notices (including
    save/copy/theme/dump), the lifecycle/guard notices, `/setup`'s values and
    hints and the short values are shipped; command descriptions are the main
    remaining surface.
13. **Theme catalog.** ✅ Shipped: `nord`, `solarized` and `gruvbox` join
    `omp`/`ansi` with dark/light role sets; `/color #rrggbb|reset` overrides the
    accent at paint time.
14. **Session move.** ✅ Shipped: `/move <directory>` validates the target,
    checkpoints the session and reopens it in the new workspace through the
    launcher handoff.
15. **Collab.** ✅ Shipped read-only: `/collab view|status|stop` starts a
    loopback HTTP/SSE server with a tokenized link. `/join`, guest prompts and
    the WebSocket transport are not ported.

## Verification gate (every phase)

```
pnpm typecheck && pnpm typecheck:test && pnpm build
TMPDIR=<writable> pnpm test
node scripts/check-manifest.mjs
npm_config_cache=<writable> node scripts/check-package.mjs
```

Plus, for each item: pure-function tests for parsing/state, a fake seam for
the service it calls, and one real-path smoke where the environment allows
(no network in CI).

### Phase E — hardening and closing gaps

- **PTY harness.** ✅ Thirty-four cases boot the real terminal row (temp profile +
  fake provider) and cover: prompt/stream, `/lang`/`/help`/`/collab` (the
  `/help` case also asserts the new commands appear and `/help bg` resolves
  one), a `read` tool round trip, the plan-review dialog, the launcher `/move`
  handoff, the `/resume` picker handoff, `/local`'s external editor,
  `/provider add` + `/provider remove` against the profile patch, `/cost`
  against a usage-bearing stream, `/bg` start/list/tail, `/join`'s validation
  paths (no local collab, non-http scheme, unreachable host), `/team on|off`
  plus the account state from `/balance`, `/marketplace search`'s
  not-mounted/upgrade refusals, `/queue`'s follow-up turn, `/record`'s cast
  file, `/stats view`'s dashboard URL and JSON, a `todo_write` round trip that
  renders the todo panel, an `ask_user_question` dialog answered with Enter,
  the host `/goal` surfaced in the Pi Hub, `/tokens`/`/context` beside
  `/cost`, `/fork` into a new session that runs a turn, `/rewind 1` continuing
  in the rewound session, `/save` writing the transcript, `/tree` showing the
  fork's lineage, `/local`'s bare picker editing the selected file, and `/pin`
  marking the row in the resume picker, and the `/git` panel over a real
  repository, `/find` listing transcript matches, and `/color`'s truecolor
  repaint, a `/settings` toggle persisted to `~/.dsh-pi/settings.json`, and a
  `/model` picker selection (and the `/provider` list), and `/timeline` plus
  `/view <turn>`/`/view all`, `/details` cycling a mode, and `/panel`'s
  session column, the `/status` panel, `/tips` plus `/trace`, and `/dirs` with
  `/jobs`, plus `/login`/`/plugin`/`/workspace`/`/mcp`/`/preset` host panels
  (including their not-mounted messages).

  Two lessons the suite encodes: the terminal row's config lives on the
  `tui` row (the bundle config is the `dsh-pi` row), and a panel must be
  closed with `Esc` before `/q` or the quit is swallowed.
- **`/bg`.** ✅ Detached shell commands in their own process group, logs under
  `~/.dsh-pi/bg/`, `list`/`stop`, one exit notice, 8-task cap.
- **`/cost`.** ✅ Sums logged usage and applies the user's
  `~/.dsh-pi/pricing.json`; missing prices are named, never guessed.
- **`/provider add`.** ✅ Validates a route and writes it into the
  `llm-pi-ai` user settings, which merge per request (no restart).
- **i18n boundary.** Command descriptions stay English: they are registry
  strings shared with the model-facing command surface, so `/help` localizes
  its frame (title, hint, sections) and every other terminal string, but not
  the descriptions themselves. Changing that needs a separate localized
  description field on the registry, which is a host change.

## PTY harness

`test/pty.test.ts` boots a real pi-tui app under `script` (Linux/macOS) and
drives it with keystrokes through `test/fixtures/tui-probe.mjs`. It exercises
the actual alternate-screen suspend/restore sequence (`withSuspendedUi`), a
paint-time accent override and a clean shutdown. It skips on Windows or where
`script` is missing.

`test/app-boot.test.ts` goes further: it creates a temporary `DSH_HOME`
profile (this checkout linked, `dsh-base` + dsh-pi bundles), starts a local
OpenAI-compatible SSE server as the provider, boots the real terminal row
through `dsh --profile`, types a prompt and asserts the streamed reply, then
exits through `/q`. It skips unless `script`, `dsh` and a built `lib/types`
are present.

A second case drives slash commands through the same PTY: `/lang zh`,
`/help`, `/collab view` and `/collab stop` are submitted with a
settle helper (type, dismiss the command menu with `Esc`, then `Enter`), and
the app runs with `HOME` pointed at the temp directory so settings writes
succeed. Together they cover the real boot, prompt/stream path, i18n switch,
help rendering and the collaboration server end to end.

A third case gives the fake provider a `read` tool call: the app executes it,
the transcript renders the file's content in a tool card, the follow-up request
returns the final text, and the test asserts both. So the model → tool →
result → answer loop is covered end to end.

A fourth case drives the plan-review dialog: `/plan` enters plan mode, the fake
provider calls `exit_plan_mode`, the terminal renders the Approve / Keep
planning question, the test presses Enter and asserts the follow-up answer.
That covers the interactive question panel end to end.

A fifth case runs the app through the real launcher (`bin/dsh-pi`) and sends
`/move <dir>`: the app checkpoints, writes the handoff file and exits; the
launcher re-execs in the new workspace, the test waits for the restarted
prompt (slicing the PTY buffer at the pre-move offset so the old prompt cannot
match), sends a prompt and asserts the reply. That covers the handoff restart
path end to end.

A sixth case covers resume: one launcher session runs a prompt and quits, a
second launcher boot opens `/resume`, selects the persisted session, and the
launcher re-execs with `--resume`; the restored transcript shows the earlier
reply. Together with `/move`, both handoff shapes (fresh workspace, existing
session) are exercised end to end.

A seventh case covers `/local`'s external editor: `EDITOR` is a scriptable
`sh -c` command, `/local notes` suspends the UI, the child appends to
`.dsh-pi/notes.md`, the UI is restored, and a follow-up prompt still streams a
reply. The suspend/restore path is now exercised through real input, not only
the state-machine tests.

An eighth case drives `/provider add`: the confirmation panel, the settings
write, and an assertion on the profile patch, which now contains the new
route. The real write path is covered end to end. A ninth case has the fake
provider return an OpenAI `usage` chunk, waits for the footer to show it, then
runs `/cost` against a temporary `pricing.json` and asserts the estimate.

These cases boot the **built** `lib/`, so a source change needs `pnpm build`
before they see it; the verification gate builds first for that reason.

Still uncovered: the `user-approval` service's own prompts (in this
composition sandbox denials are hard errors and `write`/`bash` never ask).
