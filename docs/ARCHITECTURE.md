# Architecture

dsh-pi is a DSH bundle with an in-tree terminal. The host row
(`lib/types/index.js`) contributes the persona, rules, memory, skills,
keywords, `/dsh` commands and `dsh_rule`, `dsh_memory` and `dsh_ocr` tools. The same profile
serves the interactive terminal and native headless runs.

## Profile

`dsh-pi` boots `$DSH_HOME/profiles/dsh-pi`, a base-backed profile:

```
package.json   dependencies: { "@deepseek-harness-pi/dsh-pi": "link:…" }
               dsh.profile.bundles: ["@deepseek-ai/dsh-base", "@deepseek-harness-pi/dsh-pi"]
```

The host row also owns the TypeSafe judge (`src/typesafe.ts` for the System One
transport, `src/judge.ts` for the two answerers). It registers on the
`approval/request` and `user-questions/request` waterfalls before either
frontend does, claims a request only when the judge's confidence clears the
configured threshold, and otherwise calls `next()`; a missing key, an outage or
a malformed answer never fails a request closed.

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
skills, prompts, hooks, `dsh_rule`/`dsh_memory`/`dsh_ocr` and the judge) so non-interactive
surfaces behave like the interactive one; only the terminal rows are absent.

## Inbound event sources and shared task queue

Protocol adapters (`src/webhook.ts`, `src/feishu-events.ts`,
`src/feishu-long-connection.ts`, `src/notify-websocket.ts`) only authenticate,
parse, filter and normalize provider events. The host row owns
`src/inbound-service.ts`, which reads the resolved source settings, starts and
stops every enabled receiver during host activation (including headless/ACP
processes without a terminal), hands protocol-neutral `InboundTask` records
(`src/tasks.ts`) to one `TaskQueue`, and owns the `ReplyRouter`. Adapters never
call `ChatAutomation`, schedule their own retries or post UI notices. The queue owns cross-source idempotency (source id or a
shared `idempotencyKey`, such as notification `request_id`), late sink
attachment, bounded busy-chat admission retries and pending-task limits. A
terminal chat only attaches a sink (`automation.enqueue(prompt, task)`) and
subscribes to source-status/task-acceptance events for notices; headless,
RPC and ACP hosts leave tasks persisted for the next chat mount. Each task
carries an `InboundReplyTarget` (`webhook`, `feishu`, `notify`).
Protocol-level HTTP idempotency (for example webhook
`X-Notify-Action-Id` duplicate responses) remains in the receiver so external
senders can retry safely; the queue suppresses cross-adapter duplicates.

The queue persists tasks and dedupe entries in the shared DSH SQLite database
(`src/task-store.ts`, tables `inbound_tasks` and `inbound_task_dedupe`). A task
is stored as `queued`, marked `accepted` when the chat sink admits it, and
removed by `TaskQueue.complete` when its turn completes; accepted rows left by
a crash or restart are re-delivered (at-least-once) while their dedupe entry
suppresses duplicate source deliveries. Without `DSH_HOME` the queue falls back
to memory.

`ChatAutomation.enqueue(prompt, meta)` carries the `InboundTask` through its
flight and reports `{ outcome, answer, turn, meta }` to a best-effort
`onTurnEnd` host callback; the turn transcript's answer is captured even for
non-loop tasks. The host service's `completeTask` runs `src/reply-router.ts`,
which dispatches completions by `replyTo.kind`:
Feishu tasks reply to the originating message/chat through
`src/feishu-reply.ts` (tenant token cached per app credential pair;
`feishuAppId` plus the `feishuAppSecretEnv` credential), notify tasks send a
`task-reply` notification through the configured `notifyWebhookUrl`/token, and
unrouted or failed replies fall back to the existing configured task
notification transport. Router failures are logged and never fail the turn.

Before queueing, `InboundTaskService` evaluates `config.triggers` through
`src/triggers.ts`: ordered rules match normalized task fields, choose
`enqueue`/`ignore`, optionally render a static prompt asset from `prompts/`
(project/user overlays included) with task variables, and may override the
reply policy (`origin`/`none`/`notify`). `triggersDefaultAction` decides
unmatched events; a missing template logs a warning and falls back to the raw
prompt so an alert is never silently lost.

## Native DSH ACP

`dsh-pi acp` delegates to `dsh --profile acp`, DSH's automation-only Agent
Client Protocol server over JSON-RPC stdio. DSH owns the protocol surface,
session lifecycle, MCP mounts, permissions and cancellation. The launcher
mounts the shared `dsh-pi` host row, SQLite sessions/credentials, web-search
fallback and skill roots through `bin/acp.patch.yml`, then overlays the saved
`dsh-pi` provider/model selection onto the `acp` row so an editor or
automation client reaches the same configured route. Stdout carries only
protocol traffic; build and catalog diagnostics stay on stderr.

## Maintaining OMP and DSH

`bun run upstream:check` compares the pinned development packages against the registry. `bun run omp:diff` and `bun run dsh:diff` inspect upstream declarations without installing the candidate. `bun run omp:natives` compares the installed TUI's native calls with the built Node-API module. The implementation lives in [scripts/upstream](../scripts/upstream). These commands maintain the checkout. The launcher still manages its private DSH installation independently.

`bun run omp:sync` tracks stable patches within the current minor. Pass an exact same-major version to review a minor update. The Rust base is recorded in [native/upstream.json](../native/upstream.json). A three-way merge preserves local changes and stops on conflicts. `bun run dsh:sync` follows the DSH CLI's release, requires every pinned core package at that exact version and keeps the existing peer and launcher support window. Both commands stage lockfile resolution in a temporary directory and support `--dry-run`. After syncing, run `bun install --frozen-lockfile` and `bun run upstream:verify` with the matching DSH CLI on PATH.

The [upstream workflow](../.github/workflows/upstream.yml) checks both channels daily at 03:47 UTC and on manual dispatch. Each eligible update runs the build, size limits, native checks, TUI tests and a pinned DSH CLI smoke test before opening a separate pull request. GitHub Actions needs permission to create pull requests. Merging remains manual. Use `bun run omp:diff --latest` to inspect releases outside the patch line and `bun run dsh:diff <version>` to inspect a specific DSH release. `upstreamLimits` in [package.json](../package.json) controls the native and JavaScript byte limits and the maximum number of direct production dependencies.

## Default interactive terminal (`dsh-pi`)

`src/terminal/` is a port of DeepSeek Harness's former official terminal
application (`@deepseek-ai/dsh-tui`), removed upstream and maintained here.
It renders through `@oh-my-pi/pi-tui` 17. The source build uses Bun to bundle its public API for Node and Cargo to compile the TUI subset in `native/`. The Node-API module handles ANSI text, keyboard input, file completion and SIXEL images. DSH needs Node's V8 context to resolve plugins, so all published entry points run under Node.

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
