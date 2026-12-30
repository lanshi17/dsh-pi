# Architecture

dsh-pi connects OMP terminal components to one DSH agent loop. The host row
(`lib/types/app/index.js`) contributes the persona, rules, memory, skills, `/dsh`
commands and `dsh_rule`, `dsh_memory` tools. The same profile serves the
interactive terminal and native headless runs. Optional features are built-in
plugins listed in `src/app/builtin-plugins.ts`; they are installed and enabled by
default, and disabled only by profile config or the launcher-wide
`~/.dsh-pi/builtin-plugins.json` override file.

![dsh-pi 分层架构：单向静态依赖与运行时桥接](assets/architecture.svg)

## System map

Arrows point from dependant to dependency (configuration/import). The static
graph is acyclic; runtime mounting, service injection and event delivery do not
reverse it. Upstream DSH and OMP packages are omitted as external ports.

```mermaid
flowchart TB
  subgraph Entry["Composition root"]
    CLI["bin/dsh-pi launcher<br/>surfaces · setup · doctor · update"]
    COMPOSE["profile + mode patches<br/>cordis.patch.yml<br/>headless · acp · sdk · workspace · skill-roots"]
  end

  subgraph Presentation["Presentation · interactive TTY only"]
    TERMROW["terminal row<br/>src/terminal"]
    TERMUI["UI components<br/>transcript · previews · panels<br/>settings · marketplace"]
  end

  subgraph HostExt["Host extension · mounted on every surface"]
    HOSTROW["dsh-pi host row<br/>src/app/index.ts"]
    HOSTBRIDGE["terminal bridge implementations<br/>src/app/terminal-bridges.ts"]
    PLUGINS["built-in plugins<br/>orchestration · providers · tools · evolution"]
    SQLITE["SQLite services<br/>sessions · credentials · catalog"]
  end

  subgraph Shared["Shared kernel · src/shared/*"]
    BRIDGE["terminal bridge contracts<br/>src/shared/contracts/events.ts<br/>src/shared/contracts/bridges.ts"]
    LIB["pure helpers and shared metadata<br/>config · text · runtime · providers"]
  end

  subgraph State["Persistent state and assets"]
    DATA["~/.dsh-pi/data<br/>SQLite: sessions · credentials · catalog"]
    ASSETS["prompts/ · skills/<br/>~/.dsh-pi/builtin-plugins.json"]
  end

  CLI --> COMPOSE
  COMPOSE --> TERMROW
  COMPOSE --> HOSTROW
  COMPOSE --> SQLITE
  TERMROW --> TERMUI
  TERMROW --> BRIDGE
  TERMROW --> LIB
  HOSTROW --> HOSTBRIDGE
  HOSTROW --> PLUGINS
  HOSTROW --> LIB
  HOSTBRIDGE --> BRIDGE
  HOSTBRIDGE --> LIB
  PLUGINS --> BRIDGE
  PLUGINS --> LIB
  SQLITE --> LIB
  SQLITE --> DATA
  HOSTROW --> ASSETS
  PLUGINS --> ASSETS
```

Runtime control flow is bidirectional without creating a dependency cycle: the
Cordis composition injects DSH services into the terminal row, the terminal
registers commands, tools and event listeners through those public services,
and the host loop invokes the callbacks and emits events back. Host feature
access goes through the bridge contracts in `src/shared/contracts/events.ts` and
`src/shared/contracts/bridges.ts`; `src/app/terminal-bridges.ts` owns their
host-side implementations. `src/app/index.ts`, plugins and shared modules never
import `src/terminal/`; `src/terminal/` may import only `src/terminal/**` and
`src/shared/**`. `bun run check:arch` rejects core-to-terminal and
terminal-to-host feature imports.

## Source layout

`src/` is split into responsibility domains. Dependencies flow from outer
layers (`app`, `terminal`) toward the shared kernel and domain modules; no
domain imports `src/terminal/`, and the terminal imports only `src/shared/`.

```text
src/
  app/            composition root: host row, profile, SDK, JSON-RPC, package
                  files, self-update, built-in plugin registry, terminal bridge
                  implementations
  commands/       host slash command implementations
  orchestration/  delegation policy, recovery, timeline, views, swarm
  evolution/      self-evolution proposals, ledger, skill registry
  capability/     multi-root configuration discovery registry
  providers/      LLM transports and model routing
    anthropic/    Anthropic messages transport
    responses/    Responses transport
    keys/         provider key slots and rotation
    models/       model catalog, failover, OCR engine, auxiliary preferences
  tools/          model tools and integrations
    browser/ dap/ devlex/ lsp/ memory/
    ocr.ts web-search.ts skills.ts custom-tools.ts custom-commands.ts
    magic-keywords.ts advisor.ts tool.ts tool-helpers.ts
  security/       scanners, judge/typesafe, hooks, rules, trust store, persona
  storage/        persistence and data services
    sqlite/       sessions, credentials, catalog
    data/         backups, history, data center, maintenance
    credentials/  shell secret storage
    memory/       memory JSONL reader and prompt-section formatter (leaf)
  session/        session workspace preparation
  shared/         contracts and helpers used by both host and terminal
    contracts/    events, bridges, capability metadata, guards
    config/       resolved config, paths, provider config file, namespaces,
                  registry state, version
    providers/    provider metadata, profile reader, key-attempt context, usage
    runtime/      database facade, secrets, cost, collaboration, agent start
    text/         utilities, prompts, suggestions, sanitization, rule text, grammar
  terminal/       interactive TUI row
    app/          composition root: facade/index, entry/process wiring,
                  mount/session swap state machine, chat channel closure,
                  identity and contract types
    core/         leaf UI primitives: i18n, text, theme, prompt registry,
                  config defaults, settings file, screen, mouse, clipboard,
                  hotkey registry, render-time format and motion helpers
    chat/         feature controllers by surface
      commands/   slash command controllers and argument parsing
      settings/   settings panels, data center, provider views
      providers/  provider add/options flows
      marketplace/ plugin market search, install and reload
      session/    sessions, resume, queue, questions, context, exports
      composer/   input, autocomplete, attachments, clipboard, shell lines
      git/        git panels, commits, worktrees
      workspace/  files, previews, links, search, skills
      automation/ background jobs, recording, stats
      host/       host readiness, team/account, collab join
      shared/     channel contract
    components/   presentational building blocks: panels, dialogs, layout,
                  transcript (imports only components, core, extension types)
    extension/    overlay manager and extension types
    omp/          bundled OMP 19 runtime adapter
```

`bun scripts/check-architecture.mjs` enforces the terminal/shared boundary,
the no-host-feature-import rule, the leaf `shared/` kernel, the
`terminal/core` / `terminal/components` layering rule, and that `terminal/app`
is imported only by itself.

## Profile

`dsh-pi` boots `$DSH_HOME/profiles/dsh-pi`, a base-backed profile:

```
package.json   dependencies: { "@deepseek-harness-pi/dsh-pi": "link:…" }
               dsh.profile.bundles: ["@deepseek-ai/dsh-base", "@deepseek-harness-pi/dsh-pi"]
```

When the TypeSafe judge built-in plugin is enabled, the host row owns the judge
(`src/security/typesafe.ts` for the System One transport, `src/security/judge.ts` for the two
answerers). It registers on the `approval/request` and
`user-questions/request` waterfalls before either frontend does, claims a
request only when the judge's confidence clears the configured threshold, and
otherwise calls `next()`; a missing key, an outage or a malformed answer never
fails a request closed.

`cordis.patch.yml` is the bundle patch applied after `dsh-base`:

- replaces JSONL sessions and credentials with SQLite services rooted in the launcher's private data directory. The terminal creates or resumes its Main Agent through `agent-loop`;
- inserts `session-reference`, the terminal prompt provider, the terminal row,
  `tool-ask-user`, and the `dsh-pi` host row;
- unions the current directory's `.agents/skills` with the launcher-resolved
  shared skill library (`DSH_PI_GENERAL_SKILLS_DIR`, the invoking user's
  `~/.agents/skills`) on `skill-filesystem`.

On the DSH 0.4 preview kernel the base profile also contributes the auxiliary
model rows (`auxiliary-model` plus `auxiliary-model-<task>` slots),
`session-environment`, the native and PTC tool-registry roots, and the
`compaction-basic` defaults that quote recent dialogue. dsh-pi reads and writes
the auxiliary rows through `src/providers/models/auxiliary-model.ts` (the `/config models`
editor), leaves the tool-registry rows opt-in so presets can select PTC or
native directly, and keeps the shipped single-workspace launcher behavior.

The launcher (`bin/dsh-pi`) creates the profile on first use with
`dsh plugin --profile dsh-pi add <package>` and builds the checkout when
needed. The launch starts the in-tree terminal directly.

Self-update lives in `src/app/self-update.ts`: it compares SemVer versions, resolves
the owning bun/npm global installation, queries the published package with
`bun pm view`, installs an exact version and verifies the installed manifest.
`bin/dsh-pi` exposes `update [--check] [--force] [--tag]` and handles the `update`
handoff written by `/update` under the exclusive installation lock. Source
checkouts are refused because git owns them. Interactive startup never forces
a published self-update; an installed compatible version keeps starting unless
the user runs `dsh-pi update` or `/update`.

## Self-evolution service

When `evolution: true`, the host row mounts `src/evolution/`: `/dsh evolve`, the `dsh_evolve` model tool, and an opt-in background timer. The service calls the external `06_skill-registry` CLI to stage `optimization` proposals (`evolution stage`), validate prompt/skill bundles, approve or reject them (`evolution decide`), materialize released skills and roll releases back; shared skills live in the SkillRegistry checkout state, while prompt and prompt-command assets live in a workspace-scoped prompt registry under the evolution data directory. dsh-pi still resolves prompt overrides (`projectPromptsDir`, `userPromptsDir`) ahead of packaged `prompts/*.md`, evaluates candidates with an optional external evaluator command, and keeps the local candidate mapping, apply record and rollback drift guard in the workspace ledger.

## Autonomous delegation

The [capability audit](ORCHESTRATION.md) describes the audited DSH profile and limits. The shared host contributes structured tool decisions, scoped guards and a replayable view of native session events. The model selects a strategy; DSH still owns every tool call, permission check, child and notification. The terminal displays the assignment, child progress, settlement and the Main Agent's assessment separately. `/supervisor` remains the explicit command with caller delivery.

The [Agent Swarm design and implementation notes (Chinese)](planned/agent-swarm/README.md) describe opt-in resource limits, backpressure and recovery for larger task graphs. The host admits dispatch waves through the same native tools only when `swarm.enabled` is true; the default remains the existing orchestration limits.

## Native DSH headless

Print mode, JSON mode, non-TTY stdin/stdout and `dsh-pi headless` delegate
to `dsh --profile headless`. DSH owns the headless profile, CLI parsing,
permissions, output format and exit status. The launcher mounts the same
`dsh-pi` host row through `bin/headless.patch.yml` (persona, rules, memory,
skills, `/dsh` commands and `dsh_rule`/`dsh_memory`) so non-interactive surfaces
behave like the interactive one; only the terminal rows are absent, and the
launcher-wide built-in plugin state is shared with the interactive profile.

## Native DSH ACP

`dsh-pi acp` delegates to `dsh --profile acp`, DSH's automation-only Agent
Client Protocol server over JSON-RPC stdio. DSH owns the protocol surface,
session lifecycle, MCP mounts, permissions and cancellation. The launcher
mounts the shared `dsh-pi` host row, SQLite sessions/credentials, built-in
plugin state and skill roots through `bin/acp.patch.yml`, then overlays the saved
`dsh-pi` provider/model selection onto the `acp` row so an editor or
automation client reaches the same configured route. Stdout carries only
protocol traffic; build and catalog diagnostics stay on stderr.

## Native DSH SDK

`dsh-pi sdk` delegates to `dsh --profile sdk`, DSH's stdio JSON-RPC SDK
application, and mounts the shared `dsh-pi` host row, SQLite
sessions/credentials, web-search fallback, tool-todo reminder and skill roots
through `bin/sdk.patch.yml`. `runSdk` also passes the SQLite catalog projection
generated for the active `dsh-pi` profile as a launch patch, so providers saved
in the terminal are available to SDK initialization. Stdout carries only
JSON-RPC frames. The launcher also accepts `--profile sdk`, the argv grammar
used by DSH's official TypeScript and Python SDK clients through their
`dshBin`/`dsh_bin` option, so either client can launch dsh-pi as its runtime.

The package export `@deepseek-harness-pi/dsh-pi/sdk` (`src/app/sdk.ts`) is the
bundled client. `DshPiHarness`/`DshPiSession` mirror DSH's high-level run API,
while `DshPiClient` speaks the wire protocol directly. The client spawns the
launcher in SDK mode, resolves the saved provider/model selection from
`dsh-pi data models` when omitted, owns notification subscriptions and user
question/approval callbacks, and reaps the runtime subprocess with a bounded
shutdown ladder. The SDK runtime shares the same private data home as the
interactive terminal; the launcher ignores an inherited `DSH_HOME` by design.

## Maintaining OMP and DSH

The [integration design](UPSTREAM-DESIGN.zh-CN.md) assigns terminal behavior to OMP and agent behavior to DSH. This release pins DSH `0.4.1-alpha.1` with `engines.dsh` `>=0.4.0-0 <0.5.0-0` on both the preview and stable channels, accepting every 0.4 prerelease and later 0.4.x release. The [release planner](../scripts/upstream/releases.mjs) selects stable OMP packages together within `upstreamLimits.ompRange`. DSH selects the highest compatible published release from the registry's `dist-tags`/versions rather than relying on a stable-only `latest` tag, because preview builds can be ahead of it; all pinned DSH packages must exist at the selected version. A newer incompatible release is reported even when the current line is up to date. The launcher's managed DSH updater follows the same rule and walks registry `dist-tags` instead of a single tag.

1. Run `bun install --frozen-lockfile` and `bun run upstream:check`. Use `bun run omp:diff --latest` or `bun run dsh:diff <version>` for declaration and manifest changes.
2. Preview with `bun run upstream:sync --dry-run`. Run `bun run upstream:sync` to resolve both channels once in a temporary directory and update the checkout. For an individual channel use `omp:sync` or `dsh:sync`. The joint command accepts `--release` to increment the package and plugin versions once when pins change (a stable version advances its patch; a preview prerelease advances its prerelease number such as `rc.1` to `rc.2`).
3. Reinstall from the frozen lockfile and put the matching DSH CLI on PATH. Run `bun run upstream:verify` and `DSH_PI_REQUIRE_APP_BOOT=1 bun run check`. These check the installed versions, JavaScript size, direct dependency count, Node and Bun native behavior, plugin tests and real host entry points.

The [upstream workflow](../.github/workflows/upstream.yml) runs at minute 47 every six hours UTC and on manual dispatch. Separate jobs resolve the update, test it without write access, then apply only the verified changes to `package.json`, `dsh-plugin.json` and `bun.lock`. The last job runs only on the default branch (`master` or `main`). It needs permission to fast-forward that branch and dispatch [Publish](../.github/workflows/publish.yml) for the same commit. Publish checks the platform matrix before publishing to npm. If a publish fails after the push, check the branch SHA and rerun Publish for that revision.

Set the repository variable `DSH_PI_AUTO_UPSTREAM=0` to keep discovery and validation while suspending delivery. To roll back, restore the last working pins and lockfile and publish a higher patch. The launcher's managed DSH installation follows its own compatible release check and only installs when no compatible host is available. `DSH_PI_AUTO_UPDATE=0` disables that automatic local installation.

## Default interactive terminal (`dsh-pi`)

`src/terminal/` is a port of DeepSeek Harness's former official terminal
application (`@deepseek-ai/dsh-tui`), removed upstream and maintained here.
The build bundles `src/terminal/omp/` over OMP 19's module APIs together with the public entry of `@oh-my-pi/pi-natives` for DSH's Node context. The loader resolves the installed OMP platform package at runtime. The macOS Command key probe uses Bun FFI to sample CoreGraphics; there is no local Rust module. OMP 19 handles field painting/editing, Vim motion state, math/Mermaid Markdown, ANSI width, key/mouse parsing, file matching, frame/history writing, inline image protocols and SIXEL; the compatibility entry only exposes the OMP 18 component shape dsh-pi and its extensions still import. `@oh-my-pi/pi-coding-agent` is a same-version devDependency for its pure Vim state machine and combined slash/file autocomplete, which are bundled at build time and pinned by upstream sync. The local components compose previews, attachments, prediction and commands. Inline mode hands scrollback rows to OMP's FrameWriter in acknowledged batches.

The terminal injects `agents`, `sessions`, `commands`, `userInteraction`,
`tools`, `llm`, `systemPrompt`, `tokenMeter` and `tuiPrompt`, and mounts only
when `agent-loop` publishes the configured agent. Agent lifecycle, session
persistence and the model-facing `ask_user_question` tool stay in the host.

`src/terminal/core/screen.ts` uses the alternate buffer (DEC 1049) in fullscreen.
Only `mouseTracking: true` enables button events and SGR mouse coordinates
(DEC 1002, 1006) there. The transcript viewport keeps
the prompt pinned and maps drag endpoints to absolute transcript rows. On exit,
fullscreen restores the primary buffer and replays the conversation unless
`fullscreenExitTranscript` is disabled. Inline mode uses native scrollback and
selection. Both modes protect saved rows from scrollback erasure on redraw.

Fullscreen overlays can implement `TuiComponent.handlePointer(event)`.
The host maps the last painted frame to zero-based overlay cells and guards
extension callbacks. Returning `true` consumes the report before text selection.
The changes browser uses this same hook. Local macOS sessions sample the
Command flag on a left press through CoreGraphics. Remote sessions rely on
forwarded terminal modifiers. File previews share the terminal Git reader
and completed tool cards, and stay outside the agent loop and session log.

`src/terminal/core/prompt.ts` provides the `tuiPrompt` service: the prompt templates
and their live values (cwd, git branch, model, tokens, context). The status bar
is a template, not hard-coded rows.

Blocking questions may carry a DSH 0.4 Host deadline (`timeout`; also present
on 0.3.0-rc.4).
`src/terminal/chat/session/question-timeout.ts` observes the remaining time through
`ctx.userQuestions.watchTimeout`, shows it in the question dialog, and holds
the deadline on the first key press through `holdTimeout`; expiry and
cancellation still belong to DSH. Bash cards also accept the optional runtime
description DSH 0.4 permits.

Timed questions arrive through `user-questions/request` with
`wait: { callId, timed: true }`. The terminal leaves the Host deadline running,
hides a dismissed dialog by parking its open request, and reads continued
calls from the `userQuestions` Session projection. `Shift+←` reopens the newest
answerable question: an open request resolves through its waterfall, while a
`continued` call submits its answer batch through `ctx.userQuestions.answer`
(skipping calls with a queued late reply). `src/terminal/chat/session/questions.ts`
owns the queue and recall state. The shipped `tool-ask-user` row opts into
DSH's `mode: timed` with a 120-second default wait; a profile patch can restore
`mode: legacy`.

On DSH 0.4, `/fork` and `/rewind` create child data through
`Session.readonlyView().fork()` and start it with `ctx.agents.createFromData()`
instead of seeding `ctx.agents.create()`. The SQLite session backend implements
the new persistence contract: fork creation copies the parent's stored prefix
plus `parentSource.continuation`, rejects missing or short parents and inherited
count mismatches, reports `capabilities().delete === false`, and refuses
deletion with `SESSION_DELETE_UNSUPPORTED`. Transport recovery and model quota
failover listen on the `agent/request-finish` waterfall (handling only `error`
and `aborted` finishes) so successful attempts are never resent.

`src/terminal/core/compat.ts` holds the few seams DSH does not publish as standalone
packages (the compaction-checkpoint predicate, the ask-user-question types, the
invariant installer). They mirror host shapes structurally; the runtime objects
always come from the host.

## Invariants

- No `@deepseek-harness-tui/*` dependency, script, environment variable or
  profile probe.
- No OMP/Pi compatibility frontend, bridge, legacy extension loader or
  palette alias ships in the package.
- The bundle must stay importable on a headless profile: the host row loads
  there, and only the terminal row requires a TTY.
- Host imports are limited to the `@deepseek-ai/dsh-*` packages declared in
  `peerDependencies`, resolved from the running DSH installation.
