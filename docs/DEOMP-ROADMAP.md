# De-OMP roadmap

> Historical record. The [0.20.0 integration design](UPSTREAM-DESIGN.zh-CN.md) supersedes this roadmap.

How dsh-pi stops being "oh-my-pi's face on DeepSeek Harness" and becomes a
DSH-native plugin with its own terminal, its own abstractions and its own
brand. Decision recorded 2026-12-09: **path A — flip the in-tree terminal to
the default frontend**, learn oh-my-pi's abstraction layers along the way, and
retire the upstream OMP binary to an opt-in extra.

This file is the contract. Each phase names what ships, what proves it, and
what must not regress.

## Why

- The interactive surface is the user-facing identity of the package. Today
  that surface is another product's binary, another product's artwork, and a
  parity ledger that measures us against someone else's roadmap.
- The in-tree terminal (`src/terminal/`, pi-tui) already ships 67 surfaces and
  88 commands. Keeping it as `dsh-pi legacy` pays the full maintenance cost of
  a frontend while donating the user experience to a dependency we do not
  control.
- oh-my-pi's real moat is not its renderer; it is its **abstraction layers**:
  the capability registry (provider-prioritized config discovery), session /
  stream / modes separation, and the extension host API. Those are patterns we
  can adopt without shipping omp.

## Non-goals

- Forking or vendoring oh-my-pi. The `oh-my-pi/` checkout in this repo is a
  read-only reference for abstractions and behavior, never a build input.
- Re-implementing omp's Rust/native core or its provider adapters; DSH owns
  those host-side, as before.
- Keeping the bridge. The user-facing target is `terminal → DSH` directly,
  never `terminal → omp → DSH`. The OMP bridge is transitional scaffolding:
  it survives the flip only as a deprecated escape hatch and is **removed**
  in phase 3, escape hatch included. There is no long-term `dsh-pi omp`.

## Phase 1 — abstraction foundation (0.15.0)

**Theme:** adopt omp's capability-layer idea inside the bundle; flip the
launcher default; first brand pass.

### 1a. Capability layer (`src/capability/`)

oh-my-pi inverts config discovery: callers ask `load("mcps")` and get
provider-merged, deduplicated items with source metadata, instead of knowing
paths like `.claude/`. We adopt the pattern at bundle scale:

```ts
interface Provider<T> {
  id: string            // 'project' | 'user' | 'bundled' | host-extension ids
  priority: number      // project 100, user 50, bundled 10 (higher wins)
  load(ctx: LoadContext): LoadResult<T>   // items + warnings
}
interface Capability<T> {
  id: string            // 'rules' | 'memory' | 'skills' | 'prompt-commands'
  key(item: T): string | undefined        // dedupe key; first wins
  validate?(item: T): string | undefined  // error message or undefined
}
loadCapability<T>(id, opts?): { items, all, warnings, providers }
```

Every loaded item carries `_source: { provider, path, level }` — the
diagnostics surface (`/pi doctor`, `/pi status`) can finally say *where* a
rule or skill came from, which today requires reading the loader source.

**Migration targets (0.15.0), final after implementation:** the registry
migrates exactly one loader — `custom-commands.ts`, the only one with actual
key-collision semantics (a project command shadows a same-named user
command). Behavior (file formats, caps, template expansion) is unchanged;
proof is existing tests passing unmodified plus the capability unit tests,
and the new `loadPromptCommandsDetailed` surface exposes provenance and
shadowed rows for diagnostics.
`rules.ts`, `memory.ts` and `skills.ts` are deliberately **not** migrated.
Rules and memory have no shadowing — adjacent duplicates across scopes are
both meaningful — and their entries already carry `file`/`scope` provenance.
Bundled skills have exactly one provider, so a registry merge would be a
one-element sort. When user- or project-level skill directories arrive, they
become providers in one line each; the architecture being in place is what
matters, not feeding it non-consumers. Boring beats clever.

**Not in 0.15.0:** user-defined third-party providers (the extension point is
internal until the shape stabilizes), MCP/settings capabilities (host-owned).

### 1b. Launcher flip

New dispatch contract:

| invocation | result |
| --- | --- |
| `dsh-pi` | in-tree terminal (`runApp` path) |
| `dsh-pi omp` | **deprecated** escape hatch: upstream OMP frontend, prints a removal notice at startup; removed in phase 3 |
| `dsh-pi legacy` | alias of bare `dsh-pi`, prints a deprecation notice to stderr |
| `dsh-pi -p` / non-TTY / `--mode json` | unchanged: DSH headless |

The default terminal and the compatibility frontend both resolve an explicit
`--resume` through DSH session persistence, then start in the recorded
workspace. The default terminal does not load or spawn OMP for this lookup.

### 1c. Resume picker parity — verified already present

Written as a build item on the assumption that OMP's picker was strictly
ahead; the 0.15.0 audit found the in-tree `ResumePicker` already ships every
one of those surfaces: live search narrowing (title, session id, workspace
label), workspace/all scopes, pins ordered first with `Alt+P` toggles, and a
highlight-following preview pane with a bounded wait. Nothing to build.
Remaining proof burden is test coverage, not code: the PTY resume case
exercises the picker end to end.

### 1d. Brand pass 1

- Startup banner: the welcome lockup stops imitating oh-my-pi's pink→violet→cyan
  mark. New dsh lockup: DeepSeek blue gradient, `dsh` block mark,
  `DeepSeek Harness` wordmark, dsh-pi version. Applies to the in-tree
  terminal welcome; the bridge welcome is deliberately **not** repainted —
  the whole bridge is deprecated scaffolding on its way out, and repainting
  it is wasted work. Its omp-artwork problem dies with the bridge in phase 3.
- `bin/dsh-pi` usage text: product description rewritten dsh-first.
- README lead rewritten: "the DSH-native terminal" instead of "the original
  oh-my-pi interface". OMP mentioned once, in the `dsh-pi omp` section.
- Docs: PARITY*.md files are frozen with a header pointing here; new features
  are no longer tracked as omp parity gaps. (Full retirement is phase 3.)

### 1e. Startup performance baseline

`scripts/measure-startup.mjs` already measures the OMP path. 0.15.0 adds the
in-tree terminal path to the same harness (`--target terminal`) and records
both numbers in `docs/perf/`. Optimizations only where the terminal path is
measurably worse than the OMP path at the same marker; no speculative work.

## Phase 2 — dsh-native depth (0.16.x)

**Theme:** features oh-my-pi does not have, because they come from DSH's
architecture. Not parity — differentiation. Candidates, in priority order:

1. **Profile/bundle introspection panel** — `/bundles`: which bundles are
   mounted in the live profile, which rows each contributes, per-row boot
   cost. DSH's composition model is something omp structurally cannot show.
2. **Supervisor depth** — worker transcripts inspectable live (`/supervisor
   attach <n>`), A2A fanout beyond local, worker cost rollup into `/cost`.
3. **TypeSafe judge widening** — judge verdicts on plan-mode exits and
   hook-denied tools, with a `/pi judge log` audit surface.
4. **Session-native primitives** — `/tree` and `/fork` exist; phase 2 adds
   branch comparison (two sessions side by side from one fork point) and
   rewind-with-rebase (rewind, then replay a steered variant).

Exact scope picked at 0.15.0 ship time; the list above is the menu, not the
commitment.

## Phase 3 — bridge removal (0.17.0)

**Theme:** delete the middleman. After this phase the data path is exactly
`in-tree terminal ↔ DSH` with no omp binary, no stdio bridge, no extension
shim anywhere in the package.

- `omp/` directory **deleted**, not renamed: `dsh-extension.mjs`,
  `dsh-transport.mjs`, `dsh-resume-picker.mjs`, `dsh-sessions.mjs`,
  `dsh-welcome.mjs`, `dsh-usage.mjs`, `frontend.yml` and `host.patch.yml`.
  The launcher and session lookup under `bin/` are independent of the bridge.
  Any remaining bridge-only behavior should be ported first or explicitly
  dropped in the release notes.
- `src/omp-bridge.ts` + `src/omp-bridge/` deleted (the DSH-side mount that
  only the bridge patch ever loads), including the `./omp-bridge` export in
  `package.json`. No compatibility shim: a clean cutover.
- `dsh-pi omp` and `dsh-pi legacy` subcommands removed; the
  unknown-command error suggests plain `dsh-pi`.
- Tests: `omp-integration.test.ts`, `omp-resume-picker.test.ts`,
  `omp-sessions.test.ts`, `omp-bridge-sessions.test.ts`,
  `omp-transport.test.ts` deleted with their implementation. Anything in them
  that actually tested *DSH behavior* (not bridge plumbing) is first
  re-expressed against the in-tree terminal path.
- Docs: `PARITY.md`, `PARITY-STATUS.md`, `PARITY-DSH-TUI.md`,
  `OMP-PARITY-PLAN.md` are deleted in favor of a single `docs/FEATURES.md`
  generated from the terminal's command registry and the host row ledger.
- Code identifiers: `OMP_TIPS`, `dsh-pi/omp-bridge` row id and similar get
  dsh names. The `omp` palette flavor is renamed `violet` with `omp` accepted
  silently, since a color scheme is not branding.
- Dependencies: `@oh-my-pi/pi-ai` disappears from every import (it is only
  used by the bridge extension); the README install instructions lose the
  `omp on PATH` requirement.

Removal gate: the in-tree terminal must have shipped as the default for one
full minor (0.16.x) without a severity-1 regression traceable to the flip.

## Invariants (every phase)

- `bun run check` green at every commit: build, typecheck, manifest, package,
  586+ tests.
- PTY cases boot the **default** path, not only `legacy`; a flip that tests
  only the old entry is not a flip.
- The OMP bridge keeps passing `omp-integration.test.ts` as long as the
  `dsh-pi omp` subcommand exists.
- No feature is ever implemented "because omp has it" after phase 1. The
  question becomes "does a DSH user need it".

## Risks

| risk | mitigation |
| --- | --- |
| Users muscle-memory omp keybinds the in-tree terminal lacks | gap list from `docs/PARITY-DSH-TUI.md` reviewed before the flip; release notes name the differences explicitly |
| pi-tui rendering gaps vs omp's native renderer on exotic terminals | `/setup` already reports terminal capabilities; ANSI fallback palette exists |
| Capability registry over-generalizes four simple loaders | the registry is ~150 lines and internal; if a fifth consumer does not appear by phase 3, inline it back — boring beats clever |
| Upstream omp ships a breaking extension API | bridge is version-checked (`frontend.yml` + tested against 19.4.x); the pin is documented and `dsh-pi omp` reports the supported range |
