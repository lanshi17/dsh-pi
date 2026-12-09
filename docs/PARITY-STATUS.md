# oh-my-pi parity — stage report

> **Frozen as of 0.15.0.** This ledger tracked parity with oh-my-pi while
> the terminal was being built. That phase is complete: the product direction
> now lives in [`DEOMP-ROADMAP.md`](DEOMP-ROADMAP.md), and new features are no
> longer measured against oh-my-pi. This file is kept for historical reference
> and will be removed when the bridge is removed (phase 3).
A one-page snapshot of where the port stands. Details live in
[`PARITY.md`](PARITY.md) (the itemized ledger), [`OMP-PARITY-PLAN.md`](OMP-PARITY-PLAN.md)
(phases and build decisions) and [`PARITY-DSH-TUI.md`](PARITY-DSH-TUI.md) (the
terminal feature matrix).

## Scope

This snapshot tracks the shared DSH plugin and its in-tree terminal
(`dsh-pi legacy`). The default launcher uses the original OMP interface;
the DSH host still owns agent turns, models, tools and the durable log. OMP
contributes presentation only: wherever an OMP surface would disagree with
DSH, DSH is authoritative and the OMP surface either reads DSH's value (route,
window, usage, skills) or is replaced by the DSH command.

## Shipped

67 ledger surfaces, in three groups:

- **Host row** (15): working-style prompt, rules and memory, magic keywords,
  skills, commands, `/pi` control surface, goals, plan-mode policy, subagents,
  session references, compaction, tool registration, MCP, profile packaging,
  the TypeSafe judge (automatic approvals and choice answers).
- **Terminal** (52): transcript, editor, tool cards, question dialog, model
  and resume pickers, footer/prompt templates, Pi Hub and Pi stats panels,
  context/git/worktree/timeline/session-tree panels, `/local`, `/open`,
  `/dump`, `/dirs`, `/btw`, `/retry`, `/pin`, `/fork`, `/rewind`, `/tree`,
  `/move`, `/theme` + `/color`, `/lang`, `/setup`, `/settings`, `/bg`,
  `/cost`, `/team`, `/balance`, `/provider add|remove`, `/marketplace
  search|list|install|remove`, `/collab` + `/join`, `/commit`, `/todo`,
  `/changelog`, `/hotkeys`, `/queue`, `/stats` (panel + dashboard), `/record`, and the
  plugin-side intelligence: advisor, hooks, custom tools, LSP, DAP, security
  scans, browser.
- **Config-gated additions** (off by default, so existing compositions do not
  change): `advisor`, `hooks`, `customTools`, `lsp`, `dap`, `security`,
  `browser`, `collab`, `background`.

88 commands are registered by the terminal; `/help` groups every one of them
under Terminal (host-provided `/pi*` commands stay in their own section).

## Host-bound

Twelve items, each with a recorded reason rather than a fake:

| item | reason |
| --- | --- |
| native search/edit/diff kernels | DSH owns tools; a JS clone is slower and worse |
| provider catalog, roles, fallback chains | `ctx.llm` adapters own routing |
| approval modes, sandbox, restricted folders | DSH policy packages own the gate |
| computer-use drivers | OS-level drivers, not a terminal surface |
| compaction, checkpoint/rewind, durable log | DSH session packages own the log |
| ACP/RPC transports | host app protocols |
| TTSR | the loop's `llm/stream` request is deep-frozen and rebuilt from the log; a listener cannot append a correction |
| pausing all agents (`/pause`) | the runtime exposes no freeze/pause control; only goals pause |
| compaction handoff (`/handoff`) | the host `/compact` takes no focus instruction |
| SSH host manager (`/ssh`) | no SSH transport in this composition |
| memory backend (`/memory …`) | DSH memory is files; no mental-model bank |
| extension manager (`/extensions`) | the Loader inventory is read-only |

## Not ported

- Marketplace **upgrade** (install/remove/search are shipped).
- Voice / STT / TTS (cloud APIs; not core).
- Guest prompts in collab (the viewer is read-only by construction).
- oh-my-pi's native TUI internals: dsh-pi renders with pi-tui, not a port of
  the Rust renderer.

## Verification

```sh
pnpm typecheck && pnpm typecheck:test && pnpm build
TMPDIR=/dev/shm/dsh-pi-tmp pnpm test        # 586 tests, 0 failures
node scripts/check-manifest.mjs
npm_config_cache=… node scripts/check-package.mjs
```

`TMPDIR` and `npm_config_cache` point at writable directories because the
default temp/home locations are read-only in some sandboxes; the gate itself
is `pnpm check` when they are writable.

The PTY cases need `script` (util-linux/macOS), `dsh` on `PATH` and a built
`lib/types/index.js`; they skip otherwise. They boot the **built** `lib`, so
run `pnpm build` after a source change before expecting them to see it.

Thirty-four PTY cases boot the real terminal row against a temporary profile and
a local fake provider: prompt/stream, `/lang`/`/help`/`/collab`, a `read` tool
round trip, the plan-review dialog, the launcher `/move` and `/resume`
handoffs, `/local`'s editor, `/provider add`+`remove`, `/cost`, `/bg`
start/list/tail/restart, `/join` validation, `/team`+`/balance`, and
`/marketplace search` refusals, and `/queue`'s follow-up turn.

## Consistency audit

- **Commands:** 88 registered; the README command table carries 77 rows. The
  rest are aliases (`/cls`, `/hist`, `/keys`, `/quit`, `/unpin`, `/worktree`)
  or host panels documented in grouped rows (`/login`, `/mcp`, `/migrate`,
  `/plugin`, `/preset`, `/terminal-setup`, `/workspace`). No README row lacks
  an implementation (`/pi`, `/pi-*` are host-registered).
- **Config:** every bundle key in `src/config.ts` appears in the README config
  table; terminal presentation keys are documented collectively in the
  terminal-settings section.
- **Ledger:** every `src/`/`docs/` path referenced by the ledgers exists.

## Recent milestones

| round | addition |
| --- | --- |
| 21–40 | `/lang` + en/zh catalog (help, setup, settings, panels, pickers, notices, values); `/move`; five palettes + `/color`; read-only `/collab` |
| 41–50 | `/bg`, `/cost`, `/provider add`, `/team` + `/balance`, `/help` ownership grouping, PTY harness (first 13 cases) |
| 51–60 | `/provider remove`, `/team on|off`, `/bg tail`, `/bg restart`, `/join`, `/marketplace search` |
| 61–70 | stage report, `/commit`, `/todo`, `/changelog`, `/hotkeys`, `/queue`, `/stats` panel + dashboard, `/record` |
| 71–80 | `/record` subcommands, `/tools list`, `todo_write` round trip, `ask_user_question` round trip, host `/goal` in the Pi Hub, marketplace index management |
| 81–100 | `/provider add --default` + removal warning, `/fork [title]`, `/marketplace indexes\|add\|remove`, `/find`, `/git`, `/pin`, `/model`, `/settings`, `/color`, `/timeline`, `/view`, `/details`, `/panel`, `/status` PTY cases (31 total) |

## Known gaps in coverage

- The `user-approval` service's own prompts are unreachable in this
  composition: sandbox denials are hard errors and `write`/`bash` never ask.
- Real network paths (`/balance` wallets, marketplace index fetches, provider
  requests against a live endpoint) are exercised with fakes or not at all.
- Command descriptions stay English: they are registry strings shared with the
  model-facing surface, and localizing them needs a host-side field.
