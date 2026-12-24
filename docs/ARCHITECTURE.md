# Architecture

dsh-pi connects OMP terminal components to one DSH agent loop. The host row
(`lib/types/index.js`) contributes the persona, rules, memory, skills, `/dsh`
commands and `dsh_rule`, `dsh_memory` tools. The same profile serves the
interactive terminal and native headless runs. Optional features are built-in
plugins listed in `src/builtin-plugins.ts`; they are installed and enabled by
default, and disabled only by profile config or the launcher-wide
`~/.dsh-pi/builtin-plugins.json` override file.

## Profile

`dsh-pi` boots `$DSH_HOME/profiles/dsh-pi`, a base-backed profile:

```
package.json   dependencies: { "@deepseek-harness-pi/dsh-pi": "link:…" }
               dsh.profile.bundles: ["@deepseek-ai/dsh-base", "@deepseek-harness-pi/dsh-pi"]
```

When the TypeSafe judge built-in plugin is enabled, the host row owns the judge
(`src/typesafe.ts` for the System One transport, `src/judge.ts` for the two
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

The launcher (`bin/dsh-pi`) creates the profile on first use with
`dsh plugin --profile dsh-pi add <package>` and builds the checkout when
needed. The launch starts the in-tree terminal directly.

Self-update lives in `src/self-update.ts`: it compares SemVer versions, resolves
the owning bun/npm global installation, queries the published package with
`bun pm view`, installs an exact version and verifies the installed manifest.
`bin/dsh-pi` exposes `update [--check] [--force] [--tag]`, checks at most once
per six-hour interval before an interactive launch, and handles the `update`
handoff written by `/update` under the exclusive installation lock. Source
checkouts are refused because git owns them. Automatic self-update failures
never prevent the existing installation from starting.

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

The package export `@deepseek-harness-pi/dsh-pi/sdk` (`src/sdk.ts`) is the
bundled client. `DshPiHarness`/`DshPiSession` mirror DSH's high-level run API,
while `DshPiClient` speaks the wire protocol directly. The client spawns the
launcher in SDK mode, resolves the saved provider/model selection from
`dsh-pi data models` when omitted, owns notification subscriptions and user
question/approval callbacks, and reaps the runtime subprocess with a bounded
shutdown ladder. The SDK runtime shares the same private data home as the
interactive terminal; the launcher ignores an inherited `DSH_HOME` by design.

## Maintaining OMP and DSH

The [integration design](UPSTREAM-DESIGN.zh-CN.md) assigns terminal behavior to OMP and agent behavior to DSH. The [release planner](../scripts/upstream/releases.mjs) selects stable OMP packages together within `upstreamLimits.ompRange`. DSH follows the CLI's release channel within `engines.dsh`. All pinned DSH packages must exist at the selected version. A newer incompatible release is reported even when the current line is up to date.

1. Run `bun install --frozen-lockfile` and `bun run upstream:check`. Use `bun run omp:diff --latest` or `bun run dsh:diff <version>` for declaration and manifest changes.
2. Preview with `bun run upstream:sync --dry-run`. Run `bun run upstream:sync` to resolve both channels once in a temporary directory and update the checkout. For an individual channel use `omp:sync` or `dsh:sync`. The joint command accepts `--release` to increment the package and plugin patch versions once when pins change.
3. Reinstall from the frozen lockfile and put the matching DSH CLI on PATH. Run `bun run upstream:verify` and `DSH_PI_REQUIRE_APP_BOOT=1 bun run check`. These check the installed versions, JavaScript size, direct dependency count, Node and Bun native behavior, plugin tests and real host entry points.

The [upstream workflow](../.github/workflows/upstream.yml) runs at minute 47 every six hours UTC and on manual dispatch. Separate jobs resolve the update, test it without write access, then apply only the verified changes to `package.json`, `dsh-plugin.json` and `bun.lock`. The last job runs only on the default branch (`master` or `main`). It needs permission to fast-forward that branch and dispatch [Publish](../.github/workflows/publish.yml) for the same commit. Publish checks the platform matrix before publishing to npm. If a publish fails after the push, check the branch SHA and rerun Publish for that revision.

Set the repository variable `DSH_PI_AUTO_UPSTREAM=0` to keep discovery and validation while suspending delivery. To roll back, restore the last working pins and lockfile and publish a higher patch. The launcher's managed DSH installation follows its own compatible release check. `DSH_PI_AUTO_UPDATE=0` disables both local startup updates.

## Default interactive terminal (`dsh-pi`)

`src/terminal/` is a port of DeepSeek Harness's former official terminal
application (`@deepseek-ai/dsh-tui`), removed upstream and maintained here.
The build bundles `src/terminal/omp/` over OMP 19's module APIs together with the public entry of `@oh-my-pi/pi-natives` for DSH's Node context. The loader resolves the installed OMP platform package at runtime. The macOS Command key probe is the sole local Rust module. OMP 19 handles field painting/editing, Vim motion state, math/Mermaid Markdown, ANSI width, key/mouse parsing, file matching, frame/history writing, inline image protocols and SIXEL; the compatibility entry only exposes the OMP 18 component shape dsh-pi and its extensions still import. `@oh-my-pi/pi-coding-agent` is a same-version devDependency for its pure Vim state machine and combined slash/file autocomplete, which are bundled at build time and pinned by upstream sync. The local components compose previews, attachments, prediction and commands. Inline mode hands scrollback rows to OMP's FrameWriter in acknowledged batches.

The terminal injects `agents`, `sessions`, `commands`, `userInteraction`,
`tools`, `llm`, `systemPrompt`, `tokenMeter` and `tuiPrompt`, and mounts only
when `agent-loop` publishes the configured agent. Agent lifecycle, session
persistence and the model-facing `ask_user_question` tool stay in the host.

`src/terminal/screen.ts` uses the alternate buffer (DEC 1049) in fullscreen.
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

`src/terminal/prompt.ts` provides the `tuiPrompt` service: the prompt templates
and their live values (cwd, git branch, model, tokens, context). The status bar
is a template, not hard-coded rows.

Blocking questions may carry a DSH 0.3.0-rc.4 Host deadline (`timeout`).
`src/terminal/chat/question-timeout.ts` observes the remaining time through
`ctx.userQuestions.watchTimeout`, shows it in the question dialog, and holds
the deadline on the first key press through `holdTimeout`; expiry and
cancellation still belong to DSH. Bash cards also accept the optional runtime
description DSH 0.3.0-rc.4 permits.

`src/terminal/compat.ts` holds the few seams DSH does not publish as standalone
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
