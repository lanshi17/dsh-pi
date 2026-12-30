# Changelog

All notable changes to dsh-pi. Keep a Changelog format; SemVer versions.

## [0.18.0-rc.4] — 2026-12-30

Release candidate on the DSH 0.4 line, pairing DSH `0.4.1-alpha.1` with OMP `19.8.16` and published to both the preview (`next`) and stable (`latest`) channels.

### Added

- Add the **Goal round compaction** built-in plugin (`goalRoundCompaction`, enabled by default): after each admitted `/goal` continuation round reaches idle, trigger idle context compaction through `ctx.compaction.compactNow` before the next automatic round starts, so long autonomous goals do not overflow the context window. Completed, paused or blocked goals and goals with no remaining rounds are skipped, and a missing compaction service degrades to a no-op.

### Changed

- Refresh the English and Chinese live demos and welcome capture for `dsh-pi v0.18.0-rc.4` (`deepseek-v4.1-flash-fast`): `/git diff` and inline `!bun shipping.test.mjs` review, `F4` Git changes with `/preview` Markdown and source jumps, prompt prediction with a real `Edit` plus inline `Bash` verification and automatic Task edits, a `/config` center and `/marketplace` tour, and provider onboarding.
- Interactive startup now keeps any installed DSH within the supported `0.4` range and never forces a newer compatible DSH or published dsh-pi self-update; an older compatible runtime such as DSH `0.4.0` with OMP `19.x` continues to start normally. Automatic managed DSH installation only runs when no compatible host is available, while updates remain explicit through `dsh-pi update` and `dsh-pi update-dsh`.
- Lower the DSH compatibility floor to the full 0.4 line (`>=0.4.0-0 <0.5.0-0`): accept every 0.4 prerelease (alpha/rc) and stable 0.4.x release while the launcher, doctor and docs report a `0.4.0` minimum.
- Adapt to DSH `0.4.1-alpha.1` with Cordis `4.3.1-alpha.1` and Schemastery `3.21.1-alpha.1`: move all pinned DSH packages together, make release planning prerelease-aware, migrate dsh-pi plugin registration to `ctx.use`, wait for the `agentLoop` service before the terminal creates its session, and refresh docs and fixtures for the new line.

## [0.18.0-rc.3] — 2026-12-29

Release candidate on the DSH 0.4 preview line, pairing DSH `0.4.0-rc.2` with OMP `19.8.16` and published to both the preview (`next`) and stable (`latest`) channels.

### Changed

- Pin the OMP terminal packages (`@oh-my-pi/pi-tui`, `@oh-my-pi/pi-natives`) and the bundled `@oh-my-pi/pi-coding-agent` helper to `19.8.16`, refresh `bun.lock`, and rebuild the shipped terminal bundle. OMP's replaced image-viewport helper and expanded clipboard APIs require no dsh-pi bridge changes; the bundled native checks load on both Node and Bun.
- Adapt the preview kernel to DSH `0.4.0-rc.2`: the 31 pinned DSH packages move together, peer ranges and `engines.dsh` move to `>=0.4.0-rc.2 <0.5.0`, and the launcher compatibility floor, `dsh-pi update-dsh` and doctor messages require `0.4.0-rc.2` on the 0.4 preview line. Upstream rc.2 carries no exported declaration changes; its release notes cover the default `0644` new-file permission and the session fork action fix.
- Refresh preview version references in README, Chinese docs, architecture, orchestration, configuration and upstream design guides for `0.18.0-rc.3`, DSH `0.4.0-rc.2` and OMP `19.8.16`.
- Trim the npm package to runtime assets and package metadata: stop shipping `docs/` (including demo assets), `examples/` and the developer-only `scripts/verify-copy.mjs`, add an empty `.npmignore`, and make `scripts/check-package.mjs` reject anything outside the allowlisted runtime files. README links now point at the repository docs.
- Publish this release to both channels: the Publish workflow accepts promoted prereleases on `master`/`latest`, can point an already-published version at the target dist-tag via `npm dist-tag add` with OIDC trusted publishing, and no longer waits for the removed local OMP native artifact (`lib/dsh-tui.*.node`).

## [0.18.0-rc.2] — 2026-12-27

Release candidate on the DSH 0.4 preview line, publishing the native diff refactor on the `next` channel.

### Changed

- Move transcript card diff rendering (`renderDiff`) and commit attribution hunks onto a shared TypeScript `diffLineRuns` utility; the previous Rust napi accelerator was removed so the checkout builds without a Rust toolchain.
- Add `test/diff-lines.test.ts` regression coverage comparing the shared line-diff utility with jsdiff semantics, including CRLF, trailing newlines, Unicode and edit budgets.

## [0.18.0-rc.1] — 2026-12-27

Release candidate on the DSH 0.4 preview line, pinned to DSH `0.4.0-rc.1` and published to the `next` channel.

### Added

- Adapt DSH `0.4.0-rc.1`: preview pins, `engines.dsh` and peer ranges move to `>=0.4.0-rc.1 <0.5.0`, Cordis to `4.3.0`, and Schemastery to `3.21.0`.
- Retarget `MessageSourceMap` augmentations and type-only LLM imports to `@deepseek-ai/dsh-llm/types`, matching the rc.1 type surface split; merged `skill-invocation` and `session-reference` sources need no local casts.
- Enable DSH's timed `ask_user_question` row by default (`mode: timed`, 120-second wait; a profile patch can restore `mode: legacy`). Timed questions let the turn continue independent work after the foreground wait while staying answerable: `Esc` hides a timed or continued dialog without cancelling, `Shift+←` reopens the newest unanswered question through its open waterfall or `ctx.userQuestions.answer` for a `continued` call, and hiding or timing out shows a localized notice.

### Changed

- Launcher compatibility now requires DSH `0.4.0-rc.1` or newer on the 0.4 preview line and rejects early alpha previews; `dsh-pi update-dsh` and doctor messages report the new floor.
- Refresh preview version references in README, Chinese docs, architecture, orchestration and configuration guides for rc.1.

### Fixed

- Save packaged provider presets that the installed pi-ai catalog does not describe (for example `commandcode`) as explicit endpoint, protocol and model routes instead of key-only profiles.
- Allow pressing `Enter` during provider model discovery to skip the connectivity check and keep the preset's default model.

## [0.18.0-alpha.1] — 2026-12-26

### Added

- Export the dsh-pi ADK with reusable agents, session restoration and streamed SDK notifications.
- Add `dsh-pi agent build` and `Runner.build()` for configurable LangGraph steps. Each OpenAI Agents SDK agent executes through the same dsh-pi session.
- Adapt DSH `0.4.0-alpha.2`: preview pins, `engines.dsh` and peer ranges move to `>=0.4.0-alpha.2 <0.5.0`, Cordis to `4.2.2-alpha.4`, and Schemastery to `3.20.2-alpha.4`; add `@deepseek-ai/dsh-agent-team` for typed Agent Teams integration.
- Track the alpha.2 architecture capabilities across existing surfaces: `ctx.agents.create()`/`resume()`/`createFromData()` with `AgentHandle` lifecycle and `agent.ctx` scoping, named `ctx.subagents` providers, `ctx.agentTeams`, `ctx.goals`, Session Event + Inbox state, and `SessionData`/`SessionPersistence`.
- SQLite session persistence now exposes a stable `persistenceId` (`sqlite` + canonical database path) and emits coalesced `session-persistence/flush` notifications after committed creates and non-empty appends, so derived indexes can reconcile by point `stat` without full listings.
- Single-session resume preflight and `/resume <id>` use the alpha.2 `SessionQueryEngine.filterSessions` id predicate to read only the requested session metadata.

### Changed

- Launcher compatibility now requires DSH `0.4.0-alpha.2` or newer on the 0.4 preview line (`rc` and final releases remain accepted); `dsh-pi update-dsh` and doctor messages report the new floor.
- Refresh preview version references in README, Chinese docs, architecture and configuration guides for alpha.2.

### Fixed

- Reuse the shared OMP native loader for Windows path and SQLite helpers so Node can load the terminal bundle.

## [0.18.0] — 2026-12-25

Preview release on the DSH 0.4 line. The stable channel (`master` / `latest`) stays on DSH `0.3.0-rc.4`; no stable files or data migrations are changed here.

### Added

- Adopt DSH `0.4.0-alpha.1`: preview pins and peer ranges move to `>=0.4.0-alpha.1 <0.5.0`, Cordis to `4.2.2-alpha.3`, and Schemastery to `3.20.2-alpha.3`. `dsh-pi update-dsh` resolves the highest compatible DSH release from the registry `dist-tags` (so the preview line tracks `alpha`/preview builds instead of the stable-only `latest` tag), while explicit downgrade floors stay enforced.
- Add auxiliary model configuration support: `/config models` now lists the shared auxiliary default and the four DSH task rows (Session titles, Timeline reports, Translation, Auto review), and lets you choose automatic/primary/shared or an exact provider/model route. Settings persist through the live DSH profile rows (`auxiliary-model`, `auxiliary-model-<task>`); `/config` and headless/ACP/SDK share the same provider catalog and keys.
- Repurpose the `workflowz` magic keyword for the DSH 0.4 PTC tool registry: it now activates only when the `run_code` program entry is visible and instructs the model to script deterministic pipelines with TypeScript `tools.<name>(...)` calls. The removed `workflow` and `ralph` tools are dropped from prompts, availability checks and task guidance.
- Adopt DSH 0.4's unified Session fork APIs: `/fork` and `/rewind` create child data through `Session.readonlyView().fork()` and start it with `ctx.agents.createFromData()`; SQLite persistence now stores fork parents by shared prefix, verifies the inherited cut, and reports `delete: false` / `SESSION_DELETE_UNSUPPORTED` from the new persistence contract.
- Document DSH 0.4 context compaction (`quoteRatio`, `quoteTokens`, `retainTail`, `minSummaryTokens`, overflow retries) and the PTC tool-registry opt-in in configuration docs; multi-directory workspaces remain available through DSH's Workspace v3 environment rows for profiles that mount the workspace registry (the shipped dsh-pi terminal profile keeps its single-workspace launcher behavior).

### Changed

- Migrate transport recovery and model quota failover to the `agent/request-finish` waterfall and `RequestFinishAction`; successful requests are never retried, and only `error`/`aborted` finishes classify transport, queue or quota failures.
- Migrate the host to Cordis 4.2 semantics: `agentCarrier`, `parentAgentOptionsForDelegation`, `dsh-agent-tool-presentation`, and the old fork/request-error shapes are no longer referenced; custom tools, presets and plugins register through the native or PTC `dsh-tools` roots.
- Refresh README, Chinese docs, architecture, commands and configuration references for the preview kernel, auxiliary models, PTC mode, compaction defaults and the stable-branch boundary; the 0.20.0 demo assets and changelog history remain unchanged.

## [0.20.0] — 2026-12-24

### Breaking changes

- Install OMP's platform package with optional dependencies enabled. The full native package increases installation size (about 262 MB on the tested Linux x64 system). Only macOS source builds require Rust.
- Remove the local OMP Rust fork, source merge scripts, copied declarations and custom Vim, math and Mermaid parsers. Editing and formatting now follow OMP behavior.

### Added

- Built-in provider onboarding is key-only: `/provider add` and `/provider` prompt for masked API keys only, storing the primary key in SQLite and additional keys as sibling credential references (`<BASE>_2`, …, up to ten) that rotate on `AUTH`/401/403 failures before transport retries. Custom endpoints, protocols and model lists are injected through `~/.dsh-pi/agent/models.yml` (or `models.yaml`), layered over the saved catalog and restored when removed.

### Changed

- Restore OMP parity in the composer: field key/paste handling uses the native OMP field layout and scroll path, and the chat editor derives its page rows and maximum height from the live terminal height using OMP's formula.

### Integration

- Pair OMP `19.8.14` with DSH `0.3.0-rc.4`. Keep the shared DSH host, plugin catalog, previews, prompt prediction, orchestration, SQLite sessions and encrypted credentials. No data migration is required.
- Use OMP 19's field painting/editing, `FrameWriter`, `TerminalImages`, input tokenizer, Markdown/Mermaid, Vim state and combined autocomplete through the `#omp-tui` compatibility entry; existing plugins, sessions and configuration require no migration.
- Check both upstreams every six hours. Resolve compatible updates in one lockfile, validate them against the real host and dispatch one patch release.
- Refresh the English and Chinese live demos for `dsh-pi v0.20.0` (`deepseek-v4.1-flash-fast`): `/git diff` and inline `!bun shipping.test.mjs` review, `F4` Git changes with `/preview` Markdown and source jumps, prompt prediction with a real `Edit` plus inline `Bash` verification and automatic Task edits, a `/config` center and `/marketplace` tour, provider onboarding, and the welcome capture.

## [0.17.4] — 2026-12-24

Adds the unified `/config` center and `/marketplace` plugin manager, SDK integration, model quota failover, double-Enter queue flush and the DevLex terminology plugin on top of 0.17.3, while defaulting sessions to `danger-full-access`, removing inbound/notify transports and refreshing full-viewport pages and live demos.

### Added

- Add the unified `/config` configuration center: one full-viewport, tabbed TUI page over terminal settings, host settings, providers, models, built-in plugins and advanced management panels. `1–5`, `Tab`/`Shift+Tab` and `←`/`→` switch sections, `Enter` changes the selected row, per-tab selection is remembered, and `/config <section>` opens directly on a section.
- Add a TUI plugin marketplace at `/marketplace`, with built-in plugins catalogued and enabled by default, launcher-wide enable/disable overrides shared across interactive, headless and ACP surfaces, profile bundle listing and restart-to-apply state. Add online `dsh-plugin` catalog search and confirmed `dsh plugin --profile dsh-pi add <spec>` installs through `/marketplace search`, the Plugins tab and **Search dsh-plugin online…**, with cached HTTPS catalog fetch, sanitized rows and failure states.
- Add an inline status line to interactive pages: per-tab guidance, action acknowledgements, loading/saving states, persistent error text with `✓`/`!`/`✗` glyph cues and tones, and retryable model-catalog loading.
- Add SDK integration: `dsh-pi sdk` serves DSH's shipped SDK stdio JSON-RPC profile with the dsh-pi host row, SQLite sessions and credentials, saved provider catalog and shared skill roots through `bin/sdk.patch.yml`; `dsh-pi --profile sdk` accepts the argv grammar of DSH's official TypeScript and Python SDK clients. Add the bundled `@deepseek-harness-pi/dsh-pi/sdk` client (`DshPiHarness`, `DshPiSession`, `DshPiClient`) to spawn `dsh-pi sdk` and drive sessions from code, with saved-route resolution, commands and images, streaming notifications, working-directory operations, user questions and approval requests. Add `examples/sdk-call.mjs` and English/Chinese SDK integration documentation.
- Add the **Model quota failover** built-in plugin (`modelFailover`, enabled by default, toggle from `/marketplace`): a quota failure (`QUOTA`, `ACCOUNT_QUOTA`, HTTP 402 or quota wording) switches the session to the next available model and automatically continues the turn, preferring the same model on another provider, then other models on the same provider, then other models on other providers; exhausted routes are skipped until they succeed again and subagent route allowlists are respected.
- Add configurable double-Enter queue flush and Esc queue recall: while a turn is running, two Enter taps abort the turn and immediately deliver all queued steering/follow-up messages, while Esc cancels the turn and restores the queued messages to the editor in order. Expose both through the `doubleEnterMs` and `escRecallsQueue` TUI settings.
- Add the **DevLex terminology** built-in plugin (`devlex`, enabled by default, toggle from `/marketplace`): connect to the DevLex MCP stdio server configured in `~/.dsh-pi/devlex.json` (or `DEVLEX_ROOT`) and expose the model-callable `devlex` tool backed by MCP `resolve_term`. Resolve developer jargon, colloquial descriptions and UI/UX symptoms to canonical concepts, definitions, disambiguation and English search keywords for code retrieval and Q&A, or use reverse mode for GitHub/Dribbble/Behance/Awwwards keywords.

### Changed

- Default interactive, headless, ACP and SDK sessions to `danger-full-access` sandbox mode and `never` approval policy, while keeping `DSH_PERMISSION_MODE` as a launch override and preserving headless `--add-dir` grants.
- Render every command and management page as a full-viewport, borderless page with one shared chrome: icon title, hairline rule, neutral bold section headings, dim helper rows, accent reserved for focus and current state, status row and consistent footer key hints. `ResumePicker` uses the same page shell; centered dialogs remain only for quick prompts and forms. Centralize `sectionRow`, `hintRow` and `primaryRow` row roles, normalize page titles with `⬢`, align help output and tool-card turn headers to the same hierarchy, standardize footer hints (including page range and `Home/End`) and add inline feedback for plugin marketplace toggles, online plugin search and queue removals.
- Refresh the English and Chinese live demos for `dsh-pi v0.17.3` (`deepseek-v4.1-flash-fast`): automatic Task edits after the prompt-prediction edit, tool label and activity-indicator updates, and refreshed welcome capture.

### Fixed

- Preserve literal JSON objects shaped like blob references when encoding session payloads so they round-trip without being mistaken for externalized blobs.
- Keep the live terminal and current conversation mounted when `/model` persists the default model and reconciles a profile patch changed on disk: the TUI no longer hard-depends on the subagent service, and terminal/agent disposal is awaited during plugin unload so a remount cannot race terminal modes or replace the conversation with a new blank session.
- Report malformed `devlex.json` errors instead of a missing-server message, close failed DevLex MCP server spawns promptly and preserve wrapped `devlex` tool error causes.

### Breaking

- Remove all channel-adapter/inbound event integrations, Feishu event/reply code and the outbound Notify channel (config, `/settings notify`, transport and tests). Task notifications stay local terminal modes (`off`, `osc9`, `bell`); hook settings remain under `/settings hooks`.

## [0.17.3-rc.5] — 2026-12-24

### Changed

- Refresh the `next` preview package from the current `preview` branch; no runtime behavior changed since `0.17.3-rc.4`.

## [0.17.3-rc.4] — 2026-12-24

### Added

- Add the **Model quota failover** built-in plugin (`modelFailover`, enabled by default, toggle from `/marketplace`): a quota failure (`QUOTA`, `ACCOUNT_QUOTA`, HTTP 402 or quota wording) switches the session to the next available model and automatically continues the turn, preferring the same model on another provider, then other models on the same provider, then other models on other providers; exhausted routes are skipped until they succeed again and subagent route allowlists are respected.

- Add configurable double-Enter queue flush and Esc queue recall: while a turn is running, two Enter taps abort the turn and immediately deliver all queued steering/follow-up messages, while Esc cancels the turn and restores the queued messages to the editor in order. Expose both through the `doubleEnterMs` and `escRecallsQueue` TUI settings.

### Changed

- Default interactive, headless, ACP and SDK sessions to `danger-full-access` sandbox mode and `never` approval policy, while keeping `DSH_PERMISSION_MODE` as a launch override and preserving headless `--add-dir` grants.

### Fixed

- Keep the live terminal and current conversation mounted when `/model` persists the default model and reconciles a profile patch changed on disk: the TUI no longer hard-depends on the subagent service, and terminal/agent disposal is awaited during plugin unload so a remount cannot race terminal modes or replace the conversation with a new blank session.

## [0.17.3-rc.3] — 2026-12-23

### Added

- Add SDK integration: `dsh-pi sdk` serves DSH's shipped SDK stdio JSON-RPC profile with the dsh-pi host row, SQLite sessions and credentials, saved provider catalog and shared skill roots through `bin/sdk.patch.yml`; `dsh-pi --profile sdk` accepts the argv grammar of DSH's official TypeScript and Python SDK clients.
- Add the bundled `@deepseek-harness-pi/dsh-pi/sdk` client (`DshPiHarness`, `DshPiSession`, `DshPiClient`) to spawn `dsh-pi sdk` and drive sessions from code, with saved-route resolution, commands and images, streaming notifications, working-directory operations, user questions and approval requests. Add `examples/sdk-call.mjs` and English/Chinese SDK integration documentation.

## [0.17.3-rc.2] — 2026-12-23

### Added

- Add the unified `/config` configuration center: one full-viewport, tabbed TUI page over terminal settings, host settings, providers, models, built-in plugins and advanced management panels. `1–5`, `Tab`/`Shift+Tab` and `←`/`→` switch sections, `Enter` changes the selected row, per-tab selection is remembered, and `/config <section>` opens directly on a section.
- Add a TUI plugin marketplace at `/marketplace`, with built-in plugins catalogued and enabled by default, launcher-wide enable/disable overrides shared across interactive, headless and ACP surfaces, profile bundle listing and restart-to-apply state. Add online `dsh-plugin` catalog search and confirmed `dsh plugin --profile dsh-pi add <spec>` installs through `/marketplace search`, the Plugins tab and **Search dsh-plugin online…**, with cached HTTPS catalog fetch, sanitized rows and failure states.
- Add an inline status line to interactive pages: per-tab guidance, action acknowledgements, loading/saving states, persistent error text with `✓`/`!`/`✗` glyph cues and tones, and retryable model-catalog loading.

### Changed

- Render every command and management page as a full-viewport, borderless page with one shared chrome: icon title, hairline rule, neutral bold section headings, dim helper rows, accent reserved for focus and current state, status row and consistent footer key hints. `ResumePicker` uses the same page shell; centered dialogs remain only for quick prompts and forms.
- Centralize `sectionRow`, `hintRow` and `primaryRow` row roles, normalize page titles with `⬢`, and align help output and tool-card turn headers to the same hierarchy. Standardize footer hints (including page range and `Home/End`) and add inline feedback for plugin marketplace toggles, online plugin search and queue removals.

## [0.17.3-rc.1] — 2026-12-22

### Changed

- Remove all channel-adapter/inbound event integrations, Feishu event/reply code and the outbound Notify channel (config, `/settings notify`, transport and tests). Task notifications stay local terminal modes (`off`, `osc9`, `bell`); hook settings remain under `/settings hooks`.
- Refresh the English and Chinese live demos for `dsh-pi v0.17.3` (`deepseek-v4.1-flash-fast`): automatic Task edits after the prompt-prediction edit, tool label and activity-indicator updates, and refreshed welcome capture.

### Fixed

- Preserve literal JSON objects shaped like blob references when encoding session payloads so they round-trip without being mistaken for externalized blobs.

## [0.17.3] — 2026-12-22

Adds schema-gated SQLite storage with content-addressed session payload blobs,
hybrid curated-memory search, self-update, persistent inbound task queues with
Feishu and notification-hub event sources, and refreshed terminal tool labels
and activity rendering on top of 0.17.2.

### Added

- Externalize large session payloads (strings over 16 KB in tool results, raw streams, request headers, system/developer messages and non-text message parts) to content-addressed `data/dsh/blobs/<prefix>/<sha256>` files referenced from `session_events`, rehydrating the exact event before validation or replay. Add `dsh-pi data maintain` and `/data maintain` to verify SQLite integrity, truncate the WAL and remove orphan blobs while retaining blobs referenced by live sessions and SQLite backups.
- Add hybrid curated-memory search: exact term matches first, then semantic matches from a rebuildable per-file vector cache controlled by `memoryEmbeddingProvider` (`local` offline feature-hash embeddings by default, `remote` OpenAI-compatible `/embeddings`, or `off`) with endpoint, model, credential reference, timeout and minimum-score settings.
- Add `dsh-pi update [--check] [--force] [--tag <tag>]` self-update for packaged installs, `/update`, the launcher update handoff and throttled interactive startup checks.
- Add persistent inbound task queues (`src/task-store.ts`), declarative trigger routing (`triggers`, `triggersDefaultAction`, prompt templates and reply policies), the host-owned `InboundTaskService`, the `/events` dashboard and `/settings events` panel, Feishu event receivers (webhook and long connection), notification-hub WebSocket triggers, outbound task-completion webhooks and Feishu reply delivery.
- Retry upstream API queue/overload responses (HTTP 429/503, provider `overloaded_error`) using `Retry-After` or bounded jittered backoff with `queueWaitRetries`, `queueWaitDelayMs` and `queueWaitMaxDelayMs`.
- Refine tool-call labels (`Edit`, `Read`, `OCR`, `Websearch`, `Bash`, `Browser` and a stable fallback tone), cap the `Agent ·` live preview at half the screen with symmetrical `⋯` ellipses, and replace the top progress animation with a stable-color firework bloom on the boundary rule.

### Changed

- Stamp `dsh-pi.sqlite` with application id `DSPI` and schema version 1, refusing newer, unupgradable or foreign databases before access while adopting unversioned known dsh-pi databases on first open; validate backups and restored copies through the same schema gate.
- Isolate corrupt or unsupported session rows in `/resume` listing with a warning instead of failing the whole scan, drop legacy JSONL import paths (`dsh-pi import-data`, `dsh-pi migrate-data`), and remove pre-0.11 profile rewriting and package-local data copying.
- Reduce long-session terminal resource use and repaint cost; disable DSH profile HMR in the shipped bundle patch so profile, catalog and package changes load only in newly started sessions.

### Fixed

- Keep plan progress aligned with actual progress by enabling DSH's stale-list reminder and folding `todo/write` consistently across the plan strip, `/todo`, DSH Hub and DSH stats.
- Render pending steering once, execute a slash completion selected by arrow-key navigation when Enter follows, and expose named `/secrets` variables to model-invoked shell tools without revealing values.

### Breaking

- SQLite storage requires the `DSPI` application id and schema version 1; legacy JSONL, preference, credential and preset imports and pre-0.11 profile migration are removed. Only the current DSH session format is read.

## [0.17.2-rc.5] — 2026-12-21

### Added

- Add self-update for dsh-pi itself: `dsh-pi update [--check] [--force] [--tag <tag>]` checks the published package (prerelease installs follow `next`, stables follow `latest`), installs the exact version with the owning bun/npm global installation and verifies the installed manifest; interactive launches check at most every six hours and update before booting unless `DSH_PI_AUTO_UPDATE=0` or `DSH_PI_SELF_UPDATE=0` is set; source checkouts are refused. `/update [--check]` checks in the terminal, and `/update` installs through the launcher handoff under the exclusive installation lock and resumes the session. `dsh-pi update-dsh` remains the managed DSH updater.
- Add notification-hub WebSocket channel triggers (`notifyWebsocket`, `notifyWebsocketUrl`, `notifyWebsocketChannel`): dsh-pi dials `wss://notify.lanshi.dev/ws?channel=websocket` with the existing `notifyWebhookTokenEnv` token, keeps a 30 s ping heartbeat, reconnects with bounded backoff, deduplicates notification ids, and queues each `notification` frame's `title + content` as a chat task. `/settings webhook` exposes the toggle/URL/channel rows; no public callback URL is needed. Feishu bot messages (`sender_type: bot`) are now accepted as group ops-alert triggers, and `<at ...>` mention markup is stripped from queued prompts.
- Refactor inbound event admission around a shared `TaskQueue` (`src/tasks.ts`): all adapters normalize to protocol-neutral `InboundTask` records with `replyTo` targets; cross-source idempotency (including shared notification `request_id` keys), busy-chat admission retries, pending limits and dedupe windows live in one queue instead of per-adapter loops. Feishu long-connection and notification-hub WebSocket adapters no longer schedule their own task retries or dedupe tables, and terminal notices are emitted once on queue acceptance.
- Persist the inbound `TaskQueue` in SQLite (`src/task-store.ts`: `inbound_tasks` and `inbound_task_dedupe`) with queued/accepted states, 24 h task expiry, cross-restart dedupe and at-least-once redelivery until `TaskQueue.complete`; fall back to memory when no DSH database is available. Add `ReplyRouter` (`src/reply-router.ts`) driven by `ChatAutomation.enqueue(prompt, meta)` completion callbacks with the final answer: Feishu replies use `src/feishu-reply.ts` (cached tenant token, message reply or chat post), notify replies send a `task-reply` notification, and unrouted/failed replies fall back to the configured task notification transport. Turns with inbound metadata skip the duplicate global completion notification.
- Move inbound source startup, the persistent `TaskQueue` and `ReplyRouter` into the host-owned `InboundTaskService` (`src/inbound-service.ts`) registered by `src/index.ts`. Sources start during host activation even in headless/RPC/ACP processes; terminal chats only attach a `ChatAutomation` sink and subscribe to status/task events for notices. Queued tasks survive host restarts and drain when a chat attaches later; `/settings` changes take effect on the next host restart.
- Add declarative inbound routing (`triggers`, `triggersDefaultAction`, `src/triggers.ts`): ordered rules match source/event/level/tags/mentions/chat/title/prompt/id/metadata conditions and select `enqueue` or `ignore`, optional static prompt templates under `prompts/triggers/` (with project/user overlays and task variable substitution), and reply policies (`origin`/`none`/`notify`). Matched tasks carry `metadata.triggerId`; missing templates log a warning and fall back to the raw prompt. `/dsh config` reports the rule count/default/prompt dirs.
- Add the `/events` TUI dashboard and `/settings events` configuration panel: source status rows, declarative trigger rule status with template provenance/conditions/detail, persisted task list with task detail panels, and editable inbound source switches/path, Feishu transport, Notify WebSocket URL/channel, trigger default action, hooks enable switch, per-event hook filters and trust/clear-trust actions. Add `dsh-pi/inbound-settings` and `dsh-pi/hooks-settings` host bridges plus `TriggerRuleDescription`/`TaskQueue.listTasks`/`InboundTaskService.triggerStatus`.

### Changed

- The `Agent ·` live preview shows the latest streamed content (reasoning when the reasoning phase indicator is enabled, otherwise response text) instead of phase labels, stays no wider than half the screen or the compact tool log rows, and brackets a truncated preview with symmetrical midline `⋯` ellipses on both ends.
- Refine tool-call labels across compact rows, card headers, tool pickers and session exports: title-cased tags highlight in bold and use distinct palette colors — `Edit` warning yellow for file edits, `Read` code cyan for file reads, `OCR` accent magenta, `Websearch` brand blue, `Bash` success green, `Browser` error red, and a stable fallback color for every other title-cased tool name; activity summaries count by the same tags instead of the coarse read/edit/command/other buckets.
- Replace the terminal's top indeterminate progress animation (OSC 9;4) with a compact ASCII/Unicode firework bloom on the boundary rule above the composer: frames follow the `/activity` preset, the palette color stays fixed per phase, `REDUCE_MOTION=1` freezes it, and the rule itself never flashes or shifts color.

### Fixed

- Keep plan progress aligned with actual progress: enable DSH's built-in
  `tool-todo` stale-list reminder in the shipped bundle, headless and ACP
  patches (24 assistant steps, overridable from the profile patch), and route
  DSH Hub and DSH stats through the same turn-scoped `todo/write` fold as the
  plan strip and `/todo` so a new turn no longer leaves the previous
  checklist in those panels.
- Disable DSH profile HMR in the shipped `cordis.patch.yml` so profile edits, catalog projection writes and in-place package updates no longer recompose and tear down other running TUI sessions; changes load only in sessions started after the edit or upgrade, and a profile patch can still opt into `hmr` explicitly.

## [0.17.2-rc.4] — 2026-12-21

### Added

- Add outbound task-completion webhook notifications compatible with notification-hub / MagicPush `POST /notify`: configure `notifyWebhookUrl`, the encrypted bearer token reference `notifyWebhookTokenEnv` (default `DSH_PI_NOTIFY_WEBHOOK_TOKEN`) and `notifyWebhookTimeoutMs`, or edit them live from `/settings` / `/settings webhook` including a test-send action. **Task notifications** gains the `webhook` mode, which POSTs `{title, content, level, tags, metadata}` after a completed turn and logs delivery failures without blocking the turn.
- Add a loopback Feishu / Lark event receiver (`feishuEvents`, `feishuEventsPort`, `feishuEventsPath`, `feishuEncryptKey`/`DSH_PI_FEISHU_ENCRYPT_KEY`, `feishuVerificationToken`/`DSH_PI_FEISHU_VERIFICATION_TOKEN`, `feishuAllowedChats`, `feishuEventsMaxSkewSeconds`): answers URL challenges, verifies `X-Lark-Signature` (`SHA256(timestamp + nonce + encrypt_key + raw_body)`), decrypts AES-256-CBC event bodies, deduplicates event ids, and queues `im.message.receive_v1` text messages as chat tasks through the active terminal session. Outbound webhook task notifications now include the truncated final assistant answer so Feishu-triggered tasks can report results.
- Extend the inbound webhook receiver with `webhookToken`/`DSH_PI_WEBHOOK_TOKEN` static bearer auth and `webhookRequireLoopbackHost` so a MagicPush notification **Webhook** channel can trigger dsh-pi tasks through a tunnel without computing HMAC headers; existing `webhookSecret` HMAC callbacks remain supported.
- Add Feishu long-connection event reception (`feishuEventsTransport: long-connection`, `feishuAppId`, encrypted `feishuAppSecretEnv` default `DSH_PI_FEISHU_APP_SECRET`) using the official `@larksuiteoapi/node-sdk` WebSocket client, needing only App ID and App Secret instead of a public callback URL. Auto-created ops-alert group messages from notify bot senders queue tasks without an @ mention; ordinary group chatter still requires a mention unless allowlisted. Add bounded retry on busy admission.

### Changed

- Enable `/bg` background shell commands in the shipped dsh-pi profile and document long-task and interruption-recovery rules in `AGENTS.md`.

### Fixed

- Render pending steering once in the message queue band above the composer instead of duplicating a transient transcript card.
- Slash-command completion now executes the selected command when Enter follows arrow-key menu navigation (`/resu` → select `resume` → Enter runs `/resume`), while Enter without navigation still submits the typed text verbatim.

## [0.17.2-rc.3] — 2026-12-21

### Added

- Add the AntDigital MaaS provider preset with its OpenAI-compatible endpoint and default `qwen3.6-plus` model, and wire its limited-time free `lingdt-decision-1.0` System One judge into TypeSafe auto mode authenticated by `ANTDIGITAL_API_KEY`.
- Add an opt-in loopback HTTP webhook receiver for notification-hub-compatible HMAC-SHA256 signed events: verify `X-Notify-Timestamp` skew and `X-Notify-Signature`, deduplicate `X-Notify-Action-Id` retries, cap body size, and queue validated events as operations tasks in the active chat via `ChatAutomation`. Configure with `webhook`, `webhookPort`, `webhookPath`, `webhookSecret`/`DSH_PI_WEBHOOK_SECRET` and `webhookMaxSkewSeconds`; docs and an app-boot end-to-end test cover the flow.

## [0.17.2-rc.2] — 2026-12-21

### Added

- Wait out upstream API queue and overload responses: the request-error recovery hook now handles `RATE_LIMIT` and `SERVER` failures (including HTTP 429/503 and provider `overloaded_error`), honours provider `Retry-After`, falls back to bounded jittered exponential backoff, and stays cancellable with the turn. Add `queueWaitRetries`, `queueWaitDelayMs` and `queueWaitMaxDelayMs`, classify in-band Responses queue errors as retryable, and show queue waits in the terminal.

### Changed

- Reduce long-session terminal resource use and repaint cost: settled tool cards drop duplicate raw arguments, result payloads and diff buffers while preserving expansion and tool-picker behavior, and animation-rate status updates use component-scoped renders in inline mode.

## [0.17.2-rc.1] — 2026-12-20

### Fixed

- Expose named `/secrets` variables to model-invoked shell tools for the same session and list their variable names in the system prompt so the model can reference `$NAME` without receiving the value.

## [0.17.2] — 2026-12-20

Adds embedded file previews and Git change review, temporary session secrets,
MinerU and PaddleOCR cloud presets, the opt-in self-evolution service, and a
bundled context-management skill on top of 0.17.1.

### Added

- Embedded file previews and Git change review: press `F4` or run `/changes` to review staged, unstaged and untracked files in the right-hand rail, use `/changes chat` for edits completed in the conversation, and open workspace files with `/preview <path>[:line]`; `Tab` switches between patch and file, `m` toggles formatted Markdown and numbered source, and completed tasks with file edits open their **Task edits** automatically (`autoPreview`, default on, toggle in `/settings`).
- Temporary session secrets kept in a per-session memory vault cleared when the conversation ends: detected keys, tokens, private keys and labeled passwords/passphrases stay out of the durable credential store; `/secrets [list|add [name]|rm <ref|name>]` manages entries, `!` shell lines prompt for masked passwords and substitute saved secrets, and named entries are exported only into each shell-line child environment.
- MinerU OCR presets (`precise` cloud task API and keyless `agent` lightweight API) and PaddleOCR presets (`cloud` PaddleOCR-VL jobs API), alongside the existing `custom` endpoints, in `/provider ocr`, `/settings ocr`, `/dsh ocr` and configuration.
- Opt-in self-evolution service: the `evolution` host row adds `/dsh evolve`, the `dsh_evolve` tool, a workspace candidate ledger, evaluator gate, SkillRegistry-backed staging, validation, approval, materialization and rollback, and an optional background loop.
- `/init [focus]` bootstraps a workspace as a BTAE project, writing or merging `AGENTS.md`, `SPEC.md`, and task-record/ADR templates without overwriting existing files, with configurable `initSkill`.
- `/compact` dispatches compaction through the host compaction service; `/shake` trims old tool results and pasted or recalled context through public surface replacements.
- Bundled `context-management` skill documenting the Outcome-Oriented Compaction protocol.
- Ranked fuzzy search across model, provider, OCR and web-search settings pickers, and a shared slow cursor blink across modal inputs and selection markers.

### Changed

- Paste attachment markers appended directly to `/skill:` or `/skills` invocations act as instructions, and skill invocations can carry attachments.
- Refresh live demos, README/Chinese documentation and package metadata for file previews, session secrets, OCR presets and evolution.
- Drop the `@deepseek-ai/dsh-session-store` peer dependency that existed only for the removed `/shake images` and `/shake thinking` projections; sessions saved by 0.17.1-rc.5 stay readable because the old records remain ignorable and are skipped.

### Fixed

- Reject command submissions that reference pasted attachments even when the payload lives beside a recalled prompt, keeping the draft for a chat message.
- Harden secret detection for private-key blocks and labeled passphrases/private keys, keeping detected chat values out of the durable SQLite credential store.
- Render terminal restart notices before handing off the session.
- Run launcher rebuilds with the host `HOME` so cargo and rustup find the local toolchain.

## [0.17.1-rc.6] — 2026-12-20

### Fixed

- Make `/compact` argument-free and dispatch it only through the host compaction service: removed the advertised `remote`, `snapcompact`, `handoff`, `shake`, `smolscan` and `soft` modes, the ignored `focus` text, and the argument completion and help rows the host API cannot implement.
- Remove `/shake images` and `/shake thinking` along with their plugin-record message projections; `/shake` again only trims old tool results and pasted context through public surface replacements. Sessions saved by 0.17.1-rc.5 stay readable because the old records remain ignorable and are skipped.

### Changed

- Drop the `@deepseek-ai/dsh-session-store` peer dependency that existed only for the removed projections.

## [0.17.1-rc.5] — 2026-12-20

### Added

- `/compact [remote|snapcompact|handoff|shake|smolscan|soft] [focus]` dispatches compaction modes to the host compaction service (with elision and local-summary fallbacks), exposes mode arguments in completion and `/help`, and reports the token change as a compact arrow such as `284K → 224K tokens`.
- `/shake [elide|images|thinking]` adds image-block and reasoning-block removal on top of the default elision; `images` and `thinking` persist replayable projection records so restored sessions hide the same blocks while the original log stays intact.
- `/init [focus]` bootstraps a workspace as a BTAE project, loading the `btae-coding-agent` skill by default (`initSkill`, empty for the packaged prompt), probing for `epe init`, and writing or merging `AGENTS.md`, `SPEC.md`, and task-record/ADR templates without overwriting existing files.
- Named `/secrets` entries are exported as environment variables into each typed `!` shell-line child process over both PTY and piped paths; unnamed entries stay limited to the masked password prompt, and the model or model-invoked tools never receive the variables.

### Changed

- Document `/compact`, `/shake` modes, BTAE initialization, `initSkill`, and session-secret environment export in English and Chinese.
- Declare `@deepseek-ai/dsh-session-store` as a peer dependency for durable shake projections.

## [0.17.1-rc.4] — 2026-12-19

### Added

- Embed file change previews in the right-hand rail instead of a modal window: the panel occupies one third of the screen, completed tasks open their **Task edits** automatically (`autoPreview`, default on, toggle **Auto-open changed files** in `/settings`), and navigation keeps working with `F4`, `Tab`, `Ctrl+B`, `Esc`/`q` and pointer events without discarding the draft.
- Temporary session secrets: detected keys, tokens, private keys and labeled passwords/passphrases stay in a per-session memory vault cleared when the conversation ends; `/secrets [list|add [name]|rm <ref|name>]` lists entries, adds a masked value under an optional temporary variable name, and removes entries.
- Running `!` shell lines detect password prompts (`sudo`, SSH passphrases and Chinese prompts) and ask for the value in a masked **Password required** overlay; saved session secrets can be selected with arrow keys, and shell lines run in a PTY when the host provides one.
- Shared slow cursor blink across modal inputs and selection markers in `/model`, `/resume`, `/find`, `/dsh hub`, provider and credential dialogs.
- Ranked fuzzy search across model, provider, OCR and web-search settings pickers.

### Changed

- Document embedded previews, temporary session secrets, shell password prompts and the auto-open setting in English and Chinese.
- Treat paste attachment markers appended directly to `/skill:` or `/skills` invocations as instructions, and let skill invocations carry attachments.

### Fixed

- Harden secret detection for private key blocks and labeled passphrases/private keys, and keep detected chat values out of the durable SQLite credential store.

## [0.17.1-rc.3] — 2026-12-19

### Added

- MinerU OCR presets in `/provider ocr`, `/settings ocr`, `/dsh ocr`, and configuration: `precise` uses the MinerU Cloud task API with a Bearer token, signed upload, batch polling and `full.md` extraction from the result ZIP; `agent` uses the keyless lightweight API with its 10 MiB limit; `custom` keeps the existing self-hosted `/file_parse` endpoint.
- PaddleOCR presets in `/provider ocr`, `/settings ocr`, `/dsh ocr`, and configuration: `cloud` uses the PaddleOCR-VL jobs API with a bearer token, multipart upload, polling and JSONL-to-Markdown conversion; `custom` keeps the existing self-hosted `/layout-parsing` and `/ocr` endpoints.

## [0.17.1-rc.2] — 2026-12-19

### Added

- Opt-in self-evolution service: the `evolution` host row adds `/dsh evolve`, the model-callable `dsh_evolve` tool, a workspace candidate ledger, evaluator gate, SkillRegistry-backed candidate staging, validation, approval, materialization and rollback, plus an optional background loop. See [Self-evolution service](docs/ARCHITECTURE.md#self-evolution-service) and [Configuration](docs/CONFIGURATION.md).

### Changed

- Refresh the live demos for v0.17.1-rc.1—file previews (`F4`/`/changes`/`/preview`), prompt prediction, panels and provider onboarding—in English and Chinese, and enrich both READMEs with repository details, architecture, layout and verification guidance.
- Update the npm package description and keywords for file previews, Git change review and ACP support.

## [0.17.1-rc.1] — 2026-12-19

### Added

- Press `F4` or run `/changes` to review Git changes by file. Use `Tab` to switch between the patch and the current file, or `/changes chat` to review completed edits in the current conversation.
- Open a workspace document with `/preview README.md` or jump to a line with `/preview src/index.ts:42`. Press `m` to switch between formatted Markdown and numbered source.
- With full-screen mouse capture enabled, Command-click or Ctrl-click a local path to preview it without losing your draft. Follow local links inside a document and press `Esc` to go back. See [Previewing files](docs/FEATURES.md#previewing-files) for setup and terminal support.

## [0.17.1] — 2026-12-18

**Before upgrading an install-local copy**, stop all instances and back up the directory printed by `dsh-pi data` outside the package. See [Data, Credentials & Backups](README.md#data-credentials--backups) for migration steps.

### Fixed

- Fullscreen selection keeps its starting point when you scroll in either direction over SSH, even if you drag past the header or prompt. Release the mouse and press `Ctrl+C` to copy the selected text, including full-width Chinese characters.
- Reattaching to shpool restores mouse tracking on redraw. If the wheel stops responding, leave tmux copy mode with `q` if necessary and press `Ctrl+L` to refresh tracking.

### Changed

- The `Agent ·` row appears when the first response text arrives and continues to show streamed text while tools run.
- The terminal uses OMP TUI with a smaller native module for text, keyboard input, file completion and SIXEL images. The npm package includes prebuilt modules for Linux and macOS on x64 and arm64, and Windows on x64.
- Source builds now require Bun, rustup and a system linker. See the [setup instructions](README.md).

### Added

- Maintainers can check OMP and DSH releases with `pnpm upstream:check`. Scheduled checks test compatible updates before opening separate pull requests.

## [0.17.0-rc.5] — 2026-12-18

### Added

- Agent Swarm design documentation under `docs/planned/agent-swarm/` and the default-off P1 host admission implementation: nested `swarm` config, resource pools and pressure gate, task graph state machine, bounded output and artifact helpers, opt-in `dsh_dispatch` wave admission, and `delegationBudget` range 1–256.

### Changed

- Fullscreen drag selection covers the header, dialogs, side panel and pinned prompt, with cross-page selection by scrolling and clipboard copy through the existing route.
- Status elapsed time renders at whole-second resolution.

## [0.17.0-rc.4] — 2026-12-18

### Added

- `dsh-pi acp` serves DSH's shipped ACP profile over JSON-RPC stdio, mounting the shared `dsh-pi` host row, SQLite persistence, web-search fallback, skill roots and saved provider/model selection while keeping stdout protocol-only.

### Fixed

- Transient status notices and retry warnings show above the composer and clear after a short timeout or on the next action instead of accumulating in the transcript; errors, command reports and turn outcomes remain in scrollback.

## [0.17.0-rc.3] — 2026-12-18

### Fixed

- Package installs keep sessions, providers, credentials and profiles in `~/.dsh-pi/data` across upgrades. Before upgrading an older installation, stop all instances and back up the directory printed by `dsh-pi data` outside the package. Use `dsh-pi migrate-data <old-data>` to recover a trusted offline copy before first launch.
- Recreating a missing profile preserves saved model routes. DSH updates accept npm's single-element version arrays.

## [0.17.0-rc.2] — 2026-12-18

Publishes the 0.17.0-rc.1 changes through the branch-driven npm release workflow to validate OIDC trusted publishing.

## [0.17.0-rc.1] — 2026-12-18

Adds queued-message re-editing, F5 retry, and permission preset cycling on
top of 0.17.0, with DSH 0.3.0-rc.4 compatibility.

### Added

- Pending steering and follow-up messages appear in a band above the composer; `Alt+Up`/`Shift+Up` or `/queue` restores one to the editor for re-editing while preserving its delivery boundary and attachments, and `/queue` can remove entries.
- `F5` retries the most recent failed turn through the same flow as `/retry`.
- `Shift+Tab` cycles host permission presets in the composer, and Tab completion lists `/permission` presets with descriptions and the current marker.

### Changed

- DSH dev dependencies move to 0.3.0-rc.4; blocking user-question dialogs show whole-second countdowns and hold on key press, and transcript cards accept optional bash runtime descriptions.

### Fixed

- Permission preset service data is parsed and deduplicated at the boundary so malformed catalog or current values cannot break cycling or completion.
- The remote clipboard app test disables session-title generation so it cannot race the prompt's image request.

## [0.17.0] — 2026-12-17

Adds model-generated prompt prediction in the chat composer with Tab and
Right-Arrow ghost completion, alongside a full terminal UI & UX polish pass
covering panel geometry, visual hierarchy, CJK column alignment, non-color
status glyphs, and unified Chinese localization across dialogs and panels.

### Added

- **TypeSafe judge auto mode**: `typesafe` now defaults to `auto`; when an `opencode-zen` or `opencode-go` provider route is configured, the judge enables itself with OpenCode's free `jev-1.13-free` System One model and that route's `OPENCODE_API_KEY`. Explicit `typesafe: true` keeps the configured TypeSafe endpoint, `false` disables the judge, and `/dsh judge status` plus the settings panel show the resolved source. Free availability is time-limited and failures still fall through to the human.
- **Grouped provider picker**: same-vendor plans in `providers.json` now carry a `group` label and collapse into expandable tree branches in `/provider add` (OpenCode, OpenAI, Google, DeepSeek, xAI, Moonshot/Kimi, MiniMax, Xiaomi MiMo, Zhipu/Z.AI, Qwen/Alibaba, Ollama, GitLab Duo, Cloudflare, Amazon Bedrock, CoralBricks, SiliconFlow and SingularityAPI). `Enter`/`→` expands a branch, `←` collapses it, and typed searches still list matching plans directly.
- **Model-generated prompt prediction (ghost text completion)**: after a turn completes—or when you pause typing a prompt—the composer predicts your likely next follow-up or inline sentence continuation using a lightweight, cancellable one-shot LLM call (`prompts/prompt-predict.md`). Accept the prediction with `Tab` or `Right Arrow` at the end of the line, narrow it seamlessly by typing its prefix, or dismiss it with `Esc`. Toggle live anytime via `/settings` (`Prompt prediction` / `输入预测补全`) or `tui.promptPrediction`.
- Thin dim horizontal divider (`─`) separating the scrolling transcript from the pinned status line and composer, plus a matching horizontal hairline above the stacked side panel on narrow terminals (`< 62` columns).
- Optical vertical centering (~35% offset) for the full welcome screen in tall viewports, gracefully falling back to top-aligned layout on short terminals.

### Changed

- **Unified Chinese localization & CJK alignment**: localized `/status`, `/context`, `/dsh hub`, `/dsh stats`, `/theme`, `/tool`, `/resume` status tags, `/help` shortcut footer, `Ctrl+O` notices, and transcript lifecycle labels (`你`, `引导`, `Agent · N 项操作`, `最终结果 · 已完成`, `完成于`, `上下文`), with `visibleWidth`-based column alignment across `/settings`, `/status`, `/context`, `/hotkeys`, `/dsh hub`, `/dsh stats`, `/theme`, and the right-hand session panel.
- **Improved transcript hierarchy**: added breathing space after user messages without adding per-line prefixes (preserving verbatim terminal drag-copy), collapsed redundant consecutive blank lines after fenced Markdown code blocks, and unified modal footer & picker separators on `·`.
- **Non-color-only error semantics**: failed tool cards now render a distinct `× Tool / <name>` glyph in expanded view as well as compact view so errors never rely on color alone.

### Fixed

- Fixed tall `PiPanel` overlays (such as `/status` and `/git diff`) losing their rounded bottom border and pagination footer when clamped by `pi-tui`'s `maxHeight` and `margin`.
- Removed duplicate inner headers in `/dsh hub` and `/dsh stats`, localized `notify: off` (`关`) in `/settings`, and prevented `/keys` mouse-selection descriptions from wrapping back under the key column.

## [0.16.1] — 2026-12-17

Brings fullscreen back with a pinned prompt, app-managed transcript scrolling
and cross-screen drag selection, alongside DeepSeek Responses/Anthropic API
support, live OCR and Web Search configuration, DSH-native naming, configurable
TypeSafe decisions, encrypted secret handling, a built-in provider catalog, and
framed, responsive terminal overlays.

### Added

- Fullscreen is back by default: the prompt stays at the bottom while the wheel scrolls the transcript; arrow keys continue to navigate prompt history. Hold the left button and scroll or drag to an edge to select across screens, then release to copy through the existing clipboard route. Set `fullscreen: false` in `/settings` and restart for inline output with native terminal scrollback and selection.
- DeepSeek Responses and Anthropic Messages API support, including server-side web search/fetch/image-search usage reporting, document upload/OCR media modes, refusal usage accounting, and reasoning effort mapping.
- Built-in `web_search` fallback provider chain (`dsh-pi-public`): supports Exa, Tavily, SerpApi, Semantic Scholar and OpenAlex (reading API keys from encrypted DSH credentials or environment variables), followed by keyless engines (Startpage, DuckDuckGo, Ecosia, Google, Mojeek) and Bing RSS as a final fallback.
- Live OCR and Web Search configuration across surfaces: interactive `/provider ocr`, `/provider search`, `/settings ocr` and `/settings search` panels with masked encrypted key entry, plus multi-surface `/dsh ocr` and `/dsh search` commands.
- `/secrets` opens the encrypted credential manager. Recognized keys, tokens, private-key blocks and labeled credentials are masked in the editor, paste previews, dialogs, history and user bubbles, encrypted into the SQLite credential store as `DSH_CHAT_*` references on submission, and refused in shell command lines that still contain plaintext.
- `/settings` now includes TypeSafe configuration: switches, endpoint, model, credential reference, confidence thresholds and timeout persist in the active DSH profile, while the API key uses masked input and the encrypted DSH credential store. `/dsh judge on|off` updates the runtime toggle, and `/dsh judge status` reports requested judgments and the last error.
- DSH-native orchestration: `dsh_decide`, `dsh_dispatch` and `dsh_assess` operate over native DSH tools and subagents, with concrete argument diagnostics, active worker-tool guidance, scoped assignment guards, timeline gating, readiness and recovery reconciliation, plus configurable `orchestration` and `delegationBudget`. The terminal shows delegated child activity and replay, and waits for pending child delivery before publishing a completed report.
- Shared `~/.agents/skills` and the workspace's `.agents/skills` load by default, with workspace entries taking precedence and `DSH_PI_GENERAL_SKILLS_DIR` as an override. Linked checkouts still mount them when an installed bundle shadows the checkout.
- A built-in provider catalog covering API, OAuth, plan, hosted, judge, gateway, cloud and local providers, synced with current pi-ai/oh-my-pi endpoints, credential names and default models. Choosing a built-in provider asks only for the API key: the route resolves a default model, selects it, and inherits the installed catalog endpoint, protocol and model list. Custom routes derive their credential reference from the route name instead of asking for a key-variable field.
- The host row mounts on headless, print and JSON profiles, and tool failures are reported as `isError` results.
- Live Vim mode badge (`[NORMAL]` / `[INSERT]`, also exposed as `${vim}` on `ctx.tuiPrompt`) in the status line and live elapsed duration in the running prompt hint.
- Architecture invariant gate (`pnpm run check:arch`) and PR PTY app-boot smoke CI job (`DSH_PI_REQUIRE_APP_BOOT=1`).

### Changed

- All `PiPanel` overlays (`/provider`, `/data`, `/setup`, `/settings`, `/status`, `/context`, `/git`, `/hotkeys`, `/theme`, `/timeline`, `/find`) now render inside a rounded frame so overlay text never collides with transcript output behind them, with fully localized Chinese footers and action verbs.
- `/model` opens immediately from the local/declared catalog with a live `Refreshing…` indicator while remote model discovery runs in the background and updates choices in-place without dropping filter input or reasoning effort selection.
- `/provider` and `/data providers` share one unified provider list row vocabulary showing display name, model count, credential reference, built-in status, and current/default route markers.
- `/resume` displays local `YYYY-MM-DD HH:MM` timestamps and localized scope/untitled labels; `/setup` aligns Chinese labels by visible column width and omits the redundant inner title inside the framed panel.
- `@file` autocomplete ranks shallower matches ahead of deeply nested directories with the same prefix (so root files like `package.json` surface first).
- The renderer protects scrollback from erasure on full redraws and resizes.
- User-facing controls use DSH names: `/dsh`, `/dsh-agents`, `/dsh-<name>` prompt commands, `dsh_rule`, `dsh_memory`, the `dsh-workflow` skill, and DSH Hub and stats panels. Historical persisted tool records remain readable for recovery.
- The plugin keeps the `dsh-pi` package, launcher, data paths and `pi-tui` terminal components, drops the legacy OMP bridge and Pi compatibility import surface, and keeps only DSH runtime integrations and origin attribution.
- Model prompts and provider presets live in packaged Markdown/JSON with shared hotkey and slash extension APIs and configurable hook and trust policies.
- The launcher resolves installed bundles even when package exports hide `package.json`, falls back to its own skill-roots overlay when appropriate, skips a missing overlay safely, and detects native Windows `.exe` DSH installs.

### Fixed

- Default `<dir>/tmp/` workspaces now apply only when launched from the user home directory, `/root`, or `/`; Git repository roots keep their own workspace.
- Fixed duplicate keyless status text in `/provider ocr` (`Keyless · default MINERU_API_KEY`) and isolated `SHELL=/bin/sh` in PTY test runners so `zsh` startup files cannot clobber test `PATH`.
- Enforced single-writer tokens, atomic catalog/settings writes, exclusive CLI locking, serialized custom-tools reloads, scoped LSP request IDs, and browser waiter / DAP stop cleanup.
- `dsh-pi setup` clears profile dependencies recorded against an old pnpm store before reinstalling, avoiding `ERR_PNPM_UNEXPECTED_STORE` after moving the installed package.
- Orchestration assessment errors now name the exact missing acceptance criteria, blockers, conflicts and invalid or stale evidence; successful background bash jobs count as evidence by call ID or job ID, read-only `skill` delegation is allowed, and worker scope errors list the permitted tools and files.
- Disabled config sub-switches retain consistent defaults between schema validation and direct config resolution.
- TypeSafe sub-switches follow live configuration, runtime opt-in respects explicit per-surface opt-outs, failed judgments fall back to the user with a visible last error, and `/dsh judge status` cannot report an enabled judge while the configured DSH credential is missing.
- Attachments, replay filtering and live timing align with the durable transcript.

## [0.15.6] — 2026-12-15

Adds a built-in data center for conversations, providers, models, credentials
and SQLite snapshots, plus `dsh-pi -c` to continue the latest chat.

### Added

- `/data` manages conversations, providers, models, credentials and local SQLite snapshots. `dsh-pi data --help` lists offline operations, including verified restore with a rollback snapshot. Database snapshots exclude the encryption key and attachments.
- `dsh-pi -c` (`--continue`) resumes the latest available conversation in the current directory or `--cwd`, starting fresh when none exists.

## [0.15.5] — 2026-12-15

Moves persistent data into the installation directory, adds chat automation
controls, and adapts the plugin to DSH 0.3.

### Added

- `dsh-pi data` locates installation-local storage. `dsh-pi import-data` copies legacy history, model settings, encrypted credentials and preferences. Back up the full `data/` directory before reinstalling.

- `/reload-plugins` refreshes prompts, skills, profile declarations and managed MCP servers. `/retry` appears first after a failed turn, keeps attached skill and session context, and asks before repeating work involving tools.
- `/restart`, `/pause`, `/schedule` and `/loop` control active chats. `/guided-goal` interviews you before starting a goal. `/autoresearch` tracks measured experiments.
- `/modelpreset` saves routes and sampling controls. `/sampling` changes per-session generation parameters and `/prewalk` switches models for one turn.
- `/shake` trims old, large context blocks while preserving original history.
- The slash menu shows live session counts and model information. `/btw` opens recent side answers. OMP shortcuts include `/switch`, `/fresh`, `/branch`, `/plugins`, `/hub`, `/memory`, `/advisor`, `/handoff` and `/review`.

### Changed

- Requires DSH 0.3.x (`>=0.3.0-rc.2 <0.4.0`); agents are created and resumed through the 0.3 session APIs and the launcher rejects 0.2 hosts.
- `/commit` now includes only verified edits by this chat and its subagents. Other staged and unstaged changes stay intact.
- `/export` now writes offline HTML. Continue using `/save` for Markdown.
- Short pastes stay editable through 10 lines and 1000 characters. Longer pastes show a four-line draft preview; `pasteLines: 1` restores the previous behavior. Local `Ctrl+V` now pastes text when there is no image.
- SSH copies no longer touch the server's desktop clipboard. `/copy` now works with tmux's default `set-clipboard external` when the client accepts OSC 52. Paste supports both OSC 5522 listing formats and immediately suggests the terminal paste shortcut when a forwarded `Ctrl+V` cannot read the client clipboard.

## [0.15.4] — 2026-12-15

Restores ordinary terminal mouse/copy behavior and improves cross-device
attachment compatibility.

### Changed

- Removed the custom in-app drag selection and copy-on-select. The full-screen UI no longer requests any mouse tracking (DEC 1000/1002/1003/1006) or changes alternate-scroll mode, so text selection, copy/paste and wheel handling stay native to iTerm2, Ghostty, Kitty, Windows Terminal, Terminal.app and persistent multiplexers such as tmux, screen and shpool. Keyboard scrolling (`PgUp`/`PgDn`, `Ctrl+Home`/`Ctrl+End`, `/scroll`) remains; the `mouseWheel` setting is gone.
- `/skill:<name>` and `/skills <name>` keep the typed prompt compact instead of inlining the skill body into the user message. The complete skill instructions travel as a `skill-invocation` context message for the model, while the transcript shows only `Skill · <name>` and never expands the body.

### Fixed

- Cross-device screenshot paste works without `pngpaste` on macOS and on Windows/WSL through the built-in PowerShell clipboard reader. Linux clients without `wl-copy`/`xclip` can use the terminal's OSC 52 write path. Pasted attachment URIs tolerate line wrapping inserted by terminals or tmux.

## [0.15.3] — 2026-12-15

### Changed

- Type `/` to see common commands first. `Tab` completes the highlighted command and `Enter` submits what you typed. Prompt hints and session details follow the selected interface language.
- The welcome banner collapses during conversation and in small terminals. The status line hides idle counters and keeps queued instructions and context usage visible when space is tight.
- `Ctrl+B` shows session details below the conversation in narrow terminals. When reading older messages, `Ctrl+End` returns to the latest output.

### Fixed

- Opening the session panel in a long conversation now keeps the latest messages in view when following live output.
- In Vim insert mode, pressing `Enter` on a typed slash command no longer substitutes a highlighted suggestion.

## [0.15.2] — 2026-12-14

Adds SSH clipboard attachments and condenses finished turns so completed work
no longer replays its tool history.

### Changed

- A completed turn no longer replays its tool history. The report block drops
  the duplicated `Modified`/`Command` fact lines (the rows already scrolled by
  in order, so printing them again under the report wrote every action twice),
  and a settled activity group condenses to one countable summary line —
  `12 actions (5 reads, 4 edits, 3 commands) · Ctrl+O to expand` — with failures
  still surfaced in the report in warning tone. Shell-line cards follow the same
  rule: streaming paints the generous tail, and the settled card shrinks to the
  tool-card budget, so a chatty `!npm install` no longer buries the answer that
  follows it. `Ctrl+O` still reopens the complete history.

### Added

- SSH clipboard attachments use the Kitty OSC 5522 paste-event protocol when the client terminal supports it. Remote image and text payloads stay collapsed in the editor, retain stable per-message references, travel through native model image/text paths, and survive session resume. `dsh-pi attach [--code] [file]` provides a bracketed-paste fallback for terminals without OSC 5522; `pasteLines` defaults to `1`, so every multi-line paste collapses.

- In-app drag selection with copy-on-select. Mouse reporting moves from wheel-only
  (DEC 1000) to button-drag tracking (DEC 1002, still never hover motion), which
  swallows the terminal's native selection, so the app owns one the way omp does:
  a left drag across the transcript paints the range in reverse video and
  releasing the button copies the text through the same two-lane clipboard write
  as `/copy` (OSC 52 plus the host clipboard writer — the only route a VTE
  terminal honors). A double-click selects the word under the pointer with
  iTerm2-style joiners, so `src/terminal/mouse.ts` selects as one token; a
  triple-click selects the row edge-to-edge; and dragging against the top or
  bottom edge scrolls the viewport to extend the range. The highlight stays
  painted after the copy as the visible evidence of what the clipboard holds and
  drops on the next press, keystroke, scroll or rebuild, and a fast drag's
  coalesced reports are decoded individually so the highlight follows the pointer
  instead of freezing on the press cell. Native selection stays reachable through
  the terminal's reporting override (Shift+drag; Option in Terminal.app and
  iTerm2), and `mouseWheel: false` still reports nothing at all, handing wheel
  and selection back to the terminal.

## [0.15.1] — 2026-12-13

The first npm publication carrying the 0.15.1 version number. The older
`v0.15.1` git tag never reached the registry and its content shipped in the
published 0.15.0 build; this release is the npm successor to that build, not a
repeat of the tag. It adds clipboard attachments, double-press `Ctrl+C`, the
terminal-native fullscreen input model, and the fixes below.

### Added

- Clipboard attachments in the prompt editor. Pasting an image-file path, a
  clipboard image (`Ctrl+V`, or an empty paste on an image-only clipboard), or
  text past the configurable `pasteChars`/`pasteLines` thresholds (1000
  characters / 10 lines by default) collapses it into a compact numbered
  placeholder — `[image #1 · 1920×1080]`, `[paste #2 · 128 lines]` — that
  never expands inline, deletes atomically as one grapheme, and keeps stable
  numbering for the life of the message (deleting one attachment never
  renumbers the survivors, and ids are not reused). The visual reference and
  the payload stay separate: submitting carries the reference lines in the
  user text while image bytes go through the host attachment store as vision
  inputs and pasted text rides verbatim inside an `<attachment>` context
  block, so the agent resolves `#N` references to complete, never-truncated
  content, and the durable session log preserves the association across
  resume. Clipboard image reads use `wl-paste` on Wayland, `xclip` on X11 and
  `pngpaste` on macOS, and are refused over SSH where the readable clipboard
  belongs to the remote host; a paste that is ordinary short text still
  inserts inline with no attachment.

### Changed

- `Ctrl+C` leaves only on a second press. The first press on an empty idle
  prompt arms the exit and shows `Press Ctrl+C again to exit.` in the prompt's
  placeholder row; any other keystroke disarms it, so a stray `Ctrl+C` costs one
  keystroke instead of the session. The wait between the two presses is
  unbounded — the arming ends when the user types, never on a timer — and one
  keystroke can never confirm itself: a `Ctrl+C` held down only arms. That takes
  two rules. Terminals speaking the Kitty keyboard protocol report each event's
  type, so repeats (`:2u`) and the key-up that ends the arming press (`:3u`) are
  neither presses nor confirmations — they used to arrive as `Ctrl+C` and the
  key-up confirmed the exit by itself. Legacy terminals send bare `\x03`, where
  the confirming press must stay quiet for a short settle window first: a tap is
  one press and then silence, whereas a held key keeps interrupting (its first
  repeat arrives after the keyboard's 250–660ms repeat delay, far slower than a
  hand taps) and cancels the exit. A burst the terminal delivers in a single
  chunk and a stray terminal reply (a wheel notch, a size or attribute report)
  are still ignored rather than counted. `Ctrl+C` still cancels a running turn
  and still clears a draft, while `/exit`, `/q` and `Ctrl+D` on an empty prompt
  leave at once.

- Fullscreen is full-screen again, in the terminal-native sense: the app takes
  the alternate buffer (DEC 1049) for the life of the session, so the layout
  fills the window and the shell's screen, cursor and scrollback come back
  byte-for-byte on exit (a signal-handler restore covers an interrupted
  process). The conversation is replayed into the restored scrollback
  afterwards. The wheel scrolls the transcript viewport through wheel-only
  reporting — DEC 1000 plus SGR 1006, never DEC 1002/1003 — so no drag or hover
  is ever an application event, the press/release pair the wheel protocol
  carries is ignored, and text selection stays the terminal's own through its
  reporting override (Shift+drag; Option in Terminal.app and iTerm2). The in-app selection engine, its `Ctrl+C` copy path and the
  `mouseSelection` key are gone; `mouseWheel` (default on) is the escape hatch
  that leaves the wheel to the terminal and turns alternate scroll off, so a
  notch cannot arrive as an arrow key and walk command history. The renderer's
  `\x1b[3J` scrollback clear is still dropped, and the wheel mode is
  re-asserted every two seconds for a reattached multiplexer client.
  `scripts/verify-copy.mjs` checks the split: `startup` (default) reports that
  the alternate buffer is taken and no pointer motion is reported, `--mode
  probe` still runs `/copy test` and requires its marker.
- The package manager moves to pnpm 12.29.0 (`packageManager` in
  `package.json`), and the project settings turn off pnpm's once-a-day "Update
  available!" banner. pnpm 12 records the pinned manager in a leading boot
  document inside `pnpm-lock.yaml`, so `pnpm install --frozen-lockfile` now
  checks the pin too; no dependency was re-resolved.

- Escape in a model or provider dialog no longer cancels the running turn. The
  dialog keeps the key while it is open, again for a moment after it closes (a
  held or repeated press used to fall straight through to the turn once the
  picker disappeared), and while the slash command that opens it is still
  working — `/model` refreshes the provider catalogs before the picker appears,
  and an Escape pressed in that gap killed the reply being read.
- A steering message no longer collects the rest of the turn's tool rows above
  itself. A user message that lands mid-turn seals the activity group before it,
  so later tool cards open a new group below the message and the transcript keeps
  the order things happened in; the turn's report still gathers result facts
  (created/modified files, command outcomes, failures) from every group.

### Fixed

- A copy reaches the clipboard on a desktop whose terminal ignores OSC 52. The
  host writer is now chosen from `PATH` — a stock GNOME desktop ships neither
  `wl-copy` nor `xclip`, so the old chain fired a write at a missing binary and
  copied nothing — and GPaste (`gpaste-client`) joins the chain, which is the
  only route into the clipboard of a VTE terminal (GNOME Terminal, Terminator,
  Tilix; VTE has no OSC 52). The writer also runs when the session carries SSH
  markers: a persistent multiplexer (shpool, tmux, `screen`) keeps the markers of
  whoever created the session, so gating on them decided against the person
  actually typing.
- The wheel channel re-asserts its mouse mode every two seconds. A multiplexer
  restores the client terminal around its own client, so after a detach/reattach
  — or a session started before anyone attached — the notches never reached the
  app and the wheel fell back to the terminal's alternate-scroll arrows, which
  the editor read as command history.
- Pasted text can no longer write terminal control sequences into the editor:
  control bytes are filtered before insertion, the way the stock paste path
  filtered them, so a crafted paste cannot emit an OSC/CSI sequence merely by
  being rendered.
- Clearing a draft drops its clipboard attachments too. A pasted reference typed
  afterwards is only text, never a route back to content the user had just
  cleared; a failed submission still restores both the draft and its live
  attachments.
- A pasted image-shaped path is checked as a regular file and by size before it
  is opened, so a FIFO or oversized file cannot hang the input loop or be read
  into memory only to be rejected.
- A steering message shows the same compact attachment references as a committed
  message instead of printing the machine-carried full paste while the turn is
  still running.
- Attachment payloads survive the two edit paths that temporarily hide their
  markers: recalling history while composing returns the draft with its
  attachments intact, and a message started while the previous paste is still
  being handed off keeps its payloads when that handoff completes.
- The interactive terminal no longer prints a message after each successful
  DeepSeek Account model-list refresh. Refreshes still run, and failures are
  still reported.

## [0.15.0] — 2026-12-12

The first 0.15 build published to npm: it carries everything tagged
`v0.15.0` and `v0.15.1` in git (those releases never reached the registry)
plus the clipboard route below.

### Added

- `/provider add` opens a searchable directory of provider presets and a
  custom-route option. Selecting a preset prefills the endpoint, protocol and
  credential variable and focuses the model field.
- `!<command>` runs a shell line inside the session: stdout/stderr stream into a
  transcript card with the exit status, long output folds tail-first under a
  bounded buffer, and the text never reaches the model. Only a typed line runs —
  a launcher-seeded initial prompt that starts with `!` is placed in the editor.
- `/copy test` sends a fixed marker through OSC 52 and says what a stale
  clipboard implies, so a terminal or multiplexer that drops the write is
  diagnosable from inside the session.
- `scripts/verify-copy.mjs` drives the real TUI under `script(1)` and reports
  whether the running build enables drag tracking and emits the OSC 52 write,
  so "the app never wrote it" is told apart from "the terminal dropped it"
  without guessing. Exit 1 means the app started and stayed silent; exit 2 is a
  usage or startup problem.

### Changed

- A copy reaches the clipboard through the layer that actually owns the screen:
  tmux gets the DCS passthrough envelope in addition to the plain OSC 52 write
  (it may keep the plain one in its own paste buffer when `allow-passthrough` is
  off), GNU screen the envelope chunked under its 768-character string limit, and
  zellij or a direct terminal the plain sequence. A local session also runs the
  host clipboard writer (`pbcopy`, `clip`/`clip.exe`, `wl-copy`, `xclip`,
  `termux-clipboard-set`) so a terminal that refuses OSC 52 still copies; an SSH
  session sends only the terminal sequence, because the server's clipboard is
  not the one being typed into.
- The model picker sizes its route column against the dialog's width and refits
  on resize, so wide terminals show complete `provider/model` routes and narrow
  ones keep the description column; on a short terminal it fits the viewport by
  giving up spacing and the hint footer before it gives up the highlighted row.
- `/resume` opens on the first resumable session, and the arrows skip rows
  `Enter` cannot take instead of landing on the live session.
- The footer shortens a long working directory by eliding middle components,
  falling back to the basename, and injected context collapses to one header
  line until `Ctrl+O`.
- Fullscreen reports button and SGR mouse events, so a left drag across the
  transcript paints a selection and `Ctrl+C` copies it through OSC 52; floating
  dialogs keep native `Shift`+drag, and `PgUp`/`PgDn` and `/scroll` stay the
  in-app scrolling path. Same-day step completions read as a bare clock.
- `/help` lists grouped commands without the discovered-skill catalog, while
  `/help <text>` still searches skills.
- A turn publishes its report once it completes instead of streaming prose into
  the log: while it runs, tool work reads as compact action rows (`Explored`,
  `Edited`, `Running`, `Ran`, `Failed`) and intermediate model text stays out of
  the transcript. `/details` and the tool panel still reach the tool output and
  reasoning, and failures and cancellations keep their notices.

### Fixed

- A copied mouse selection clears its highlight and reports how many lines and
  bytes it sent. The notice is the only in-session evidence that the app wrote
  the clipboard sequence, and dropping the highlight hands `Ctrl+C` back to its
  interrupt meaning instead of re-copying the same text.
- `Enter` no longer applies a pre-highlighted autocomplete: `/usage` submits as
  typed instead of loading an unrelated skill, and a leading space cannot
  smuggle a `!` line into a model prompt.
- A provider route is only persisted after its credential is stored, and a
  credential-store failure reports as a failed probe instead of an unhandled
  rejection.

## [0.15.1] — 2026-12-10

### Added

- `/provider add` with no arguments opens a keyboard form instead of demanding
  seven flags: name, base URL, protocol, credential variable, model, context
  window and default toggle, driven by `Tab`/`Shift+Tab`/`Enter`/`Esc`.
  `Ctrl+T` fetches the gateway's model list over the declared credential and
  turns the model row into a picker; a pasted `…/v1/responses` endpoint
  collapses to its base URL; the credential variable is derived from the route
  name and reports whether it is present in the shell. The flag form stays for
  scripts, and both paths write the same `llm-pi-ai` settings entry.

## [0.15.0] — 2026-12-09

The self-hosted terminal release. `dsh-pi` is now its own product end to end:
the default interactive path is `terminal → DSH` with no oh-my-pi binary,
bridge, or brand in it, and the startup banner, palette, and docs speak dsh.

### Changed

- `dsh-pi` starts the in-tree terminal directly. It runs in the DSH profile,
  needs no OMP installation, and keeps OMP as the deprecated `dsh-pi omp`
  compatibility frontend during migration (removal planned for 0.17.0);
  `dsh-pi legacy` is a deprecated alias of the default.
- The terminal opens with dsh-pi's own lockup — a `>` chevron dissolving into
  the `_` prompt cursor in the DeepSeek brand gradient — rather than the OMP
  welcome card. Startup is about 43% faster than the bridged OMP path on the
  recorded baseline (1441 ms vs 2533 ms warm median).
- `--resume` on the default path resolves the session's workspace through DSH
  session persistence, without loading the OMP bridge, and reopens in the
  recorded directory; a conflicting `--cwd` is rejected on both paths.
- Positional words on the interactive command line form one initial prompt
  submitted once the terminal is up; `--hide-thinking` now applies to the
  in-tree terminal too.
- The default palette flavor is renamed `violet` (same hues; `omp` stays
  silently accepted in settings and `/theme` input as a legacy alias), so the
  theme a new user sees carries no other product's name.
- `scripts/measure-startup.mjs` defaults to `--target terminal`; `--target omp`
  keeps the bridge measurable.
- The four oh-my-pi parity ledgers in `docs/` are frozen; the product
  direction lives in `docs/DEOMP-ROADMAP.md`.

### Fixed

- The deprecated OMP frontend is isolated from standalone OMP settings and
  inherited overlays; DSH profile configuration remains authoritative.
- Native session startup resolves workspace state without importing the OMP
  bridge helpers, and package checks enforce the required launcher artifacts.
- Tool configuration resolution types compile under the test configuration.
- The TTY guard's error points at `dsh-pi -p` / `dsh-pi headless` instead of
  the nonexistent upstream demo app.
- `/local` passes the file to shell-wrapped editors (`sh -c '… $1'`) as the
  first positional argument, and the picker regression test no longer depends
  on the host's `VISUAL` override.

### Added

- `src/capability/`: provider-prioritized config-discovery kernel (priority
  merge, dedupe-key shadowing, provenance metadata) adopted from oh-my-pi's
  capability layer. Prompt commands (`/pi-*`) load through it: a project
  command shadowing a same-named user command now carries provenance through
  `loadPromptCommandsDetailed`, with behavior unchanged.

### Migration notes

- Interactive use needs nothing: `dsh-pi` opens the terminal. Flows depending
  on the OMP frontend should pin `dsh-pi omp` explicitly and plan retirement
  before 0.17.0.
- Settings or profiles with `theme.palette: omp` keep working; the flavor is
  now named `violet` in pickers and docs.

## [0.14.3] — 2026-12-09 (unreleased; merged into 0.15.0)

The 0.14.3 version number was assigned to the launcher-flip work mid-stream,
but never reached npm. Its entire content ships in 0.15.0; the entry is kept
here only so the version sequence in git history stays explicable.

## [0.14.2] — 2026-12-09

### Fixed

- `/model` completion shows the active DSH profile's models from the first launch
  instead of offering the internal `dsh-bridge/agent` placeholder.
- A connection failure names the failing DSH route. Model discovery still works,
  so you can use `/model` to switch to another configured route.

## [0.14.1] — 2026-12-06

### Fixed

- OMP's `/model` picker shows providers and models saved to the active DSH
  profile without restarting the terminal.

## [0.14.0] — 2026-12-04

### Added

- TypeSafe judge for the two decisions that interrupt a turn. With
  `TYPESAFE_API_KEY` (or the variable named by `typesafeApiKeyEnv`) set, the
  bundle answers DSH's `approval/request` waterfall with one typed System One
  choice over the tool, its arguments, the asker's reason, the workspace and
  the last user prompt, and answers `ask_user_question` batches with one choice
  per single-select question and one yes/no per multi-select option. A verdict
  at or above `typesafeApprovalThreshold` (default 0.90) or
  `typesafeQuestionThreshold` (default 0.80) settles the request; a lower
  confidence, an unanswerable question (free text), a missing key, a timeout,
  an unreachable endpoint or a malformed body calls `next()`, so the human
  answers exactly as before. Provider and model come from
  `typesafeBaseUrl`/`TYPESAFE_BASE_URL` (default `https://api.typesafe.ai`),
  `typesafeModel`/`TYPESAFE_DEFAULT_MODEL` (default `jev-latest`) and
  `typesafeApiKeyEnv`; `typesafeApprovals`/`typesafeQuestions` gate each
  surface separately and `typesafeTimeoutMs` bounds one attempt.
  `/pi judge on|off|status` toggles the judge at runtime and reports the
  provider, endpoint, model, credential variable and counters (allowed,
  rejected, escalated, failed, answered). Registered in the host row, so the
  OMP frontend and the in-tree terminal share it; nothing is written to the
  transcript.

- `/supervisor` (a DSH command, so both the in-tree terminal and the OMP
  frontend forward it): fan one task out to N subagents running concurrently
  in the session's workspace. The current route plans the split in one
  tool-free `ctx.llm.stream()` call; every slice starts through the `spawn`
  subagent provider with the parent's route. The report gives each worker's
  status, elapsed time and bounded output. `--plan` prints the decomposition, a plan
  that cannot be produced (or `--workers 1`) runs one worker with the whole
  task, partial failures still report the rest, and cancellation disposes every
  started worker.
- OMP shows `/supervisor` planning and worker progress above the editor before
  the final report is ready. `/supervisor` runs local workers only.
- `scripts/measure-startup.mjs` measures how long the interactive app takes to
  become usable. It launches the real entry (`bin/dsh-pi`) through `script(1)`
  and stops at a readiness marker the app already emits — `bridge` (default,
  `DSH: <provider>/<model>`) or `frontend` — or at a caller-supplied regex or
  TCP port, reports one cold plus `--runs` warm launches, and can write
  (`--out`), label and compare the result against a recorded baseline
  (`--baseline`, `--max-regression`, exit 3 on a warm-median regression). The
  recorded pre-optimisation baseline and the rules for a trustworthy
  comparison are in `docs/perf/startup-baseline.md`.

### Changed

- The OMP `/` menu lists terminal commands and `/supervisor`. Type `/dsh ` to
  complete and run other DSH commands as `/dsh /<command>`. The OMP `/models`,
  `/provider` and `/exit` aliases are no longer accepted.

- Interactive startup no longer pays for work the first frame does not need.
  The terminal's `/`-command modules — worktree, local files, move, cost,
  provider add/remove, team, collaboration and join, marketplace search,
  commit, changelog, hotkeys, stats (panel and dashboard), cast recorder,
  hooks, custom tools, security runs, and the `/dump`, `/save`, `/copy` and
  `/context` renderers — join the graph on the keystroke that reaches them,
  and the LSP, DAP and browser suites load inside the effect that owns their
  teardown, so a profile that leaves them off never reads them off disk and a
  suite that cannot load degrades to one warning instead of a failed boot. The
  prompt's Git branch is probed after the first frame instead of on the mount
  path, and the coordination events are imported as types only. Every handler
  keeps its original error reporting: the command dispatch already settles a
  rejected handler as a `command/done` error.

### Fixed

- A launcher boot against a checkout whose `src` is newer than `lib` no longer
  goes through `pnpm build`: pnpm first verifies the dependency tree and
  reinstalls it when it considers it out of date, which needs a writable
  package store and network access the launcher does not need to run one
  `tsc` pass. The launcher now invokes the checkout's own compiler, falls back
  to `pnpm build` only when that binary is missing, and serializes concurrent
  rebuilds with a lock in the checkout's `node_modules`.
- A rebuild compiles in place and prunes only the outputs whose source is
  gone, instead of clearing `lib` first. A frontend booting from the same
  checkout while another process rebuilt it used to fail every import with
  `ERR_MODULE_NOT_FOUND` (the PTY suites reproduced this as 30–60 s timeouts
  whenever the tree was stale); the module tree now stays readable throughout
  the rebuild.

## [0.13.1] — 2026-12-03

### Added

- `/resume` in the OMP frontend: a pi-style picker over the persisted DSH
  sessions — newest activity first, pinned rows (`~/.dsh-pi/pins.json`, shared
  with the in-tree `/pin`) marked `★` and leading, a search box that filters by
  title and id, Tab for the all-workspaces scope, `⌃P` for a preview of the
  highlighted session's newest messages, Enter to reopen, Escape to clear the
  search or close, `⌥P` to pin the highlighted row. The chosen session restarts
  the frontend in its own workspace through the launcher handoff.
  `/resume <id-or-title>` skips the picker, an ambiguous prefix lists the
  candidates, and the attached session is never offered. The listing and the
  preview read run outside the input handler's 30 s budget, because a view
  still open when that budget expires would close and let OMP's own `/resume`
  run underneath it. A listing caps at the 100 most recently used sessions and
  reads titles from the projection cache, falling back to one bounded batch of
  log reads, so a large store answers in one request.
- A resumed transcript replays its recent conversation above the prompt: the
  bridge already sent the bounded history, and the frontend now draws it as one
  read-only, context-excluded custom card naming the session. DSH already holds
  that history, so nothing is sent to the model twice; `/dsh-session` still
  reprints it.
- The bridge gained `sessions` and `preview` request/response pairs and the
  transport its validating `sessions()`/`preview()` calls, covered by protocol,
  transport, listing and picker tests (subagent children excluded, corrupt
  titles degrade to untitled rows, a failed preview shows its reason instead of
  blocking the picker).

### Changed

- OMP's own session switching is still refused, and its refusal now names the
  two commands that work: `/resume` and `/new`.
- The npm package ships build products and runtime assets only. Source maps are
  off (`declarationMap`/`sourceMap`), since the maps pointed at `src/` which the
  tarball does not contain: 538 files / 3.22 MB → 276 files / 1.80 MB. The
  development-only docs (`OMP-PARITY-PLAN.md`, `PARITY-DSH-TUI.md`,
  `PARITY-STATUS.md`) and the package guards (`check-manifest.mjs`,
  `check-package.mjs`) stay in the repository and are now in the tarball's
  forbidden list. `dsh-pi doctor` still ships as `scripts/doctor.mjs`.
- `@deepseek-ai/schemastery` moves from `dependencies` to `peerDependencies`:
  the host plane always installs it, and a second copy risks two schema
  registries disagreeing about the same schema object. `@earendil-works/pi-tui`
  stays a real dependency — the profile cannot resolve it as a peer.

## [0.13.0] — 2026-12-03

### Changed

- `dsh-pi` opens the original OMP terminal for interactive use only. Print mode,
  piped input, redirected output and `--mode json` use native DSH headless.
  JSON consumers receive DSH events, not OMP events. `dsh-pi headless --help`
  lists native options; `dsh-pi legacy` opens the previous terminal.
- `/providers` now points at `/model` to change the route instead of telling
  you to edit the profile and restart; the picker already persists the DSH
  selection through `agentDefaultModel`. Credentials still live in
  `dsh web → Models` or the profile.

### Fixed

- A globally installed launcher no longer replaces a profile that links a
  development checkout with its own (possibly older) copy. Interactive boots
  drive the checkout the profile links — the one whose bridge and model
  catalog are loaded — and only an explicit `dsh-pi setup`
  installs the launcher's copy. This is what made a freshly fixed model
  catalog (declared provider models, `/model` entries) disappear when the
  older global 0.12.4 launcher ran against the checkout profile.

### Added

- The OMP terminal opens under the dsh-pi brand instead of OMP's hidden
  welcome card: oh-my-pi's 12×5 block mark on its pink→violet→cyan gradient,
  a two-line **DeepSeek Harness** wordmark and the dsh-pi version, centered
  above the editor. The first prompt removes it; guide commands like `/help`
  replace it with their own text. Missing-credential setup instructions render
  under the same mark. OMP's own `omp` card stays disabled.
- The OMP context meter now uses the exact window of the active DSH route
  instead of the 128k placeholder the bridge provider was registered with.
  The ready and `model-selected` packets carry the adapter-resolved
  `contextWindow`/`maxTokens`, and the extension patches the live bridge model
  before repainting, so a 1M route shows `1M` and an 8k route shows `8.2K`.
  Until the ready packet arrives, the bridge model keeps a conservative
  128k/16k registration placeholder rather than claiming a window the meter
  could not justify.
- The OMP context meter, token counters and session totals now use DSH's
  provider usage instead of the zeroes the bridge reported. Each `done` packet
  carries the turn's summed billable buckets (input, output, cache read/write)
  and the prompt of its newest step as `contextTokens`, so the footer anchors
  on what DSH actually sent and a tool-using turn still prices every step. A
  turn whose adapter reports no usage keeps OMP's own estimate rather than
  showing fabricated zeroes.
- Every user-invocable skill is now its own slash command, `skill:<name>`, in
  both frontends. The OMP `/` menu lists them next to the built-in commands
  (`/skill:proof-skill …`) and `/skill:<name> [instructions]` loads one
  directly; the in-tree terminal already completed them and now also lists
  each one under `/help` → Skills instead of only the generic
  `/skill:<name>` pattern. A partially failed discovery no longer suppresses
  the whole list in the terminal editor.
- `/skills` takes omp's subcommand shape in both frontends: `/skills search
  <query>` narrows the discovered catalog (every term must occur in the name,
  description or source) and `/skills installed` is the plain listing. Both
  resolve locally — `search` used to be read as a skill name, so `/skills
  search foo` failed with `Unknown skill "search"`. omp's `install`, `update`,
  `learned` and `forget` report that DSH resolves skills from local roots only,
  instead of being looked up as skill names.
- An unknown skill name now suggests near matches (`Did you mean
  "proof-skill"?`) and points at `/skills search` instead of only saying the
  name was not found.
- `/new` in the OMP frontend: the extension writes a `new` handoff request and
  shuts the frontend down, and `bin/dsh-pi` relaunches it on a fresh DSH
  session in the same workspace (bounded to five restarts). The previous
  conversation stays resumable through `/resume`/`--resume`.
- The model selector lists the models a stored provider profile declares even
  when its adapter advertises nothing — `llm-pi-ai` answers with an empty
  catalog while the route's credential is not stored, and a rejected catalog
  used to hide the whole provider. `/model` in both frontends and the OMP
  `/models` picker now merge the declared routes over the live catalog.
- Removing the route that is the new-session default now warns instead of
  silently leaving a dangling default; the PTY case adds a route with
  `--default`, removes it and asserts both notices and the patch state.
- `/fork [title]` names the new branch.
- `/provider add ... --default` also saves the route through
  `agentDefaultModel.saveSelection`, so new sessions start on it.
- `/marketplace indexes` lists configured market indexes, and `add <url>` /
  `remove <url>` edit them through `pluginMarket.setIndexes`; a URL argument
  selects the index verbs while a package spec keeps install/remove.
- `/tools list` shows every tool the agent can call (name + first description
  line), marking the ones loaded from `.dsh-pi/tools/`; the PTY suite asserts
  the panel appears.
- `/stats view` serves the summary as a loopback dashboard page (tokenized,
  refreshed every 2 s from the live log); `/stats stop` ends it and dispose
  closes it. Bare `/stats` still opens the panel. The PTY suite starts it,
  fetches the JSON and stops it.
- `/record [start|stop|status]` toggles an asciinema v2 cast: every terminal write is teed into
  `~/.dsh-pi/recordings/<timestamp>.cast` (header + `o` events), and the
  recording stops on dispose or when the session is replaced. Replay with
  `asciinema play`. The PTY suite
  toggles it and asserts the cast header and output events.
- `/stats` summarizes the session from the durable log: turns, steps,
  user/assistant messages, tool calls, elapsed wall time and the footer's
  token buckets, in a panel.
- `/queue <message>` queues a follow-up turn through `agent.followup`
  instead of steering the running turn; a queued message becomes its own
  turn when the current one ends.
- `/hotkeys` lists every keyboard shortcut the terminal binds, grouped by
  editing, transcript, panels/pickers and session, from the i18n catalog;
  `/keys` is now its alias instead of `/help`.
- `/changelog [full|last [N]]` renders this package's `CHANGELOG.md`
  release sections (last one by default), found by walking up from the
  workspace and then from the module directory.
- `/todo` shows the agent's current todo list from the durable `todo/write`
  snapshot: `done/total` counts and one glyph line per entry. Read-only —
  the model owns the list.
- `/commit [message]`: stages the working tree and creates one commit after
  confirmation. Without a message the current route drafts a Conventional
  Commit subject from the diff (bounded, first non-empty line); the command
  refuses a clean tree, a non-repository and unresolved merge conflicts, and
  reports git's own refusal verbatim. No push and no changelog edits.
- `/bg restart <id>` repeats a tracked command under a fresh id and log;
  `/team` with the mode off now answers `Team mode is off; /team on enables
  it.` instead of the host's raw error.
- `/marketplace search <text>` browses the plugin market indexes configured
  through the experimental market bundle (read-only: `listIndexes` +
  `search`, one row per entry). Without that bundle the command names it
  instead of failing; install/remove still go through the host CLI. The PTY
  suite asserts the not-mounted message and the upgrade refusal.
- `/join [<url>]` opens a shared collaboration viewer after validating the
  scheme (http(s)) and probing the page for the viewer markup; unreachable
  links and non-viewer pages are refused with the reason. Bare `/join` prints
  the local collab link when one is running. The PTY suite covers the
  validation paths (no local collab, `file:` scheme, unreachable host). The
  team case enables the mode, opens the board, disables it again, and checks
  `/balance`'s signed-out state.
- `/bg tail <id>` shows the last 20 lines of a background command's log (a
  panel, not a notice), and `/cost` now appends a per-turn cost breakdown
  from the step-keyed usage the footer already keeps.
- `/provider remove <name>` unsets a route from the `llm-pi-ai` user settings
  after confirmation, symmetric with `/provider add`. `/team on|off` switches
  the root session's Team mode through `dsh-agent-team` (the bare command
  still shows the task board).
- The `/provider add`, `/team` and `/balance` notices now come from the i18n
  catalog (titles, saved/cancelled/failure text, not-mounted and signed-out
  states), so `/lang zh` covers them like the rest of the terminal.
- `/team` renders the root session's Team mode and durable task board
  (status counts, task id/subject/owner). `/balance` renders the account
  state and, when a credential is stored, the recharge and bonus wallets with
  a 5-second query bound; signed-out, timeout and failure states are reported
  instead of guessed. Both say so when the host service is not mounted.
- `/provider add`: declares one pi-ai route from flags (`--base-url`,
  `--model`, optional `--api`, `--api-key-env`, `--display`, `--context`,
  `--max-tokens`), validates names/URLs/env vars/numbers, shows a confirmation
  with the exact settings value, then writes `providers.<name>` through the
  settings service. `llm-pi-ai` merges user settings per request, so the route
  is usable without editing the profile patch or restarting. The PTY suite
  covers the confirmation, the write and the resulting patch contents.
- `/cost`: estimates this session's spend by summing the logged usage
  buckets and applying `~/.dsh-pi/pricing.json` (`provider/model` → USD per
  million tokens, optional `cacheRead`/`cacheWrite`). Without a matching
  entry it reports the recorded tokens and the missing key instead of
  inventing a price. The PTY suite covers it: the fake provider returns a usage
  chunk, the footer shows it, and `/cost` matches a temporary price table.
  The same suite covers `/provider remove` and `/bg` start/list/tail.
- `/bg` (config `background`, default off): runs a shell command detached in
  its own process group, appends stdout/stderr to `~/.dsh-pi/bg/<id>.log`,
  lists tracked commands (`/bg list`), stops one (`/bg stop <id>`) and emits
  one notice when it exits. Commands are capped at 8 concurrent tasks; the
  terminal drops tracking on dispose but leaves detached children running.
- The remaining lifecycle notices are localized: turn-limit/blocked/
  interrupted warnings, fork and rewind guards, worktree and marketplace
  cancellations, transcript clear/bottom, `/find` guards, `/reload` states,
  `/skill:` usage, missing model and session-reference errors, and the
  exit-cancellation warnings. English output is unchanged.
- `/setup` values and hints are localized: provider/route/model state, branch
  and sandbox descriptions, editor and terminal capabilities, command/skill
  counts, the session-store line, plan-mode state and every "next step"
  suggestion. English output is unchanged.
- `/save`, `/copy`, `/theme` and `/dump` notices are localized, including the
  saved/overwrote verbs, session/turn scope, code-block labels, the dump
  truncation note and the save failure text; the model picker's `current`
  marker follows the language too.
- The model picker, the `/find` prompt and the user-question dialog are
  localized: titles, filter hints, empty states, the `Question n/m` header,
  the selected counter, submit/escape hints and both validation errors.
  English output is unchanged.
- The `/resume` picker is localized: its title and position counter, search
  placeholder, loading/empty/no-selection lines, preview heading and loading
  state, disabled reasons (current/live/no workspace), the unavailable and
  workspace prefixes, and every footer hint (`输入以搜索`, `Enter 恢复`, …).
  English output is unchanged, so existing assertions keep their meaning.
- Command notices and short values now come from the i18n catalog:
  `/collab` (link/stop/disabled), `/security` (disabled/scanning/no scans),
  `/local` (editor/edited) and `/open` (opening/no link), plus the settings
  values on/off and shown/hidden. The app-boot tests pin `LANG=en_US.UTF-8`
  so the default language is deterministic, and the `/lang zh` case asserts
  the Chinese notices.
- Overlay panel names now come from the i18n catalog: Context, Git, Worktrees,
  Security, scans, Timeline, Session tree, Local files, Theme, Marketplace,
  Pi Hub, Pi stats, Rewind, btw, Providers, MCP, Plugins, Presets,
  Workspaces, Credentials, Jobs and Session status follow `/lang`. Counts lose
  their English noun suffix (`· 3` instead of `· 3 finding(s)`).
- Full-app PTY boot test (`test/app-boot.test.ts`): creates a temporary
  `DSH_HOME` profile linked to this checkout, starts a local
  OpenAI-compatible SSE provider, boots the real terminal row through
  `dsh --profile`, types a prompt, asserts the streamed reply and exits with
  `/q`. A second case drives `/lang zh`, `/help`, `/collab view` and
  `/collab stop` through the same PTY with a settle helper (type, `Esc` to
  dismiss the command menu, `Enter` to submit) and a temp `HOME` so settings
  writes succeed. A third case gives the fake provider a `read` tool call and
  asserts the tool card content plus the follow-up answer, covering the
  model → tool → result loop. A fourth case drives the plan-review question
  panel: `/plan`, an `exit_plan_mode` call, Enter to approve, and the follow-up
  answer. A fifth case runs the real launcher and `/move <dir>`: the handoff
  restart is asserted through the restarted prompt and a follow-up reply. A
  sixth case persists a session, boots again, resumes it from the `/resume`
  picker and asserts the restored transcript. A seventh case sets `EDITOR` to
  a scriptable command, runs `/local notes`, and asserts the file write, the
  restored UI and a follow-up reply. Skipped unless `script`, `dsh` and a
  built `lib/types` exist.
- PTY test harness: `test/pty.test.ts` runs a real pi-tui app under `script`
  (Linux/macOS) and drives it with keystrokes. The fixture exercises the
  actual alternate-screen suspend/restore sequence (`withSuspendedUi`), a
  child process on the normal screen, a paint-time accent override and a
  clean exit, so terminal repaint paths are covered by end-to-end input, not
  only state-machine tests. The test skips on Windows or without `script`.
- `/setup` and `/settings` labels (and their panel titles) now render from the
  i18n catalog, so `/lang zh` switches those panels together with `/help`.
  Values, provider names and command descriptions stay English for now.
- `/collab view|status|stop` (config `collab`, default off): starts a
  loopback-only HTTP server, prints a tokenized viewer link, and streams the
  rendered transcript over Server-Sent Events once per second (terminal
  controls stripped). The token gates every request; there is no inbound
  prompt, steer or approval path, so a guest can only watch. SSE replaces
  oh-my-pi's WebSocket transport; exposing the link beyond localhost needs a
  tunnel.
- Named palettes beyond `omp`/`ansi`: `nord`, `solarized` and `gruvbox` join
  the `/theme` picker and the settings cycle, each with dark and light role
  sets. `/color #rrggbb` overrides the accent for the session and `/color
  reset` clears it; the accent role reads the override at paint time, so a
  repaint is enough and the palette object is not rebuilt.
- `/move <directory>` reopens the conversation in another workspace: the
  target is resolved against the workspace, `~` expands, and a missing path,
  a non-directory or the current directory is refused. The session is
  checkpointed and the launcher restarts in the new directory; a host
  without the launcher prints the target instead.
- `/lang [en|zh]` switches the terminal interface language and persists it in
  `~/.dsh-pi/settings.json`; a Chinese `LANG`/`LC_ALL` selects Chinese on
  first launch. The string catalog (`src/terminal/i18n.ts`) currently drives
  the `/help` dialog: its heading, usage hint and section names render in the
  chosen language. Other surfaces stay English until they join the catalog.
- `browser` tool (config `browser`, default off): a CDP client that discovers
  the local DevTools WebSocket, creates one page target and exposes open
  (http(s) only), snapshot (title/URL/visible text, optional selector), click,
  type (native setter + input/change events), eval and screenshot (default
  `.dsh-pi/browser/<time>.png`), plus close. The endpoint comes from
  `~/.dsh-pi/browser.json` or `DSH_BROWSER_ENDPOINT`, never the repository.
  A fake DevTools transport exercises correlation, errors, events and every
  action without a browser.
- `/security plan|scan [scanner]|list|show [id]` (config `security`, default
  off): plans scanner availability, runs the configured scanners (semgrep and
  trivy by default) over the workspace, normalizes their JSON into one finding
  shape (critical/high/medium/low/info with file:line), stores each run under
  `.dsh-pi/security/` and renders severity-ordered findings. Scanner commands
  come from `~/.dsh-pi/security.json`; a missing or failing scanner is
  recorded as a scan error instead of aborting the run.
- `dap` tool (config `dap`, default off): launch a configured debug adapter,
  set breakpoints, continue/next/stepIn/stepOut/pause, and inspect
  threads/stack/scopes/variables or evaluate an expression; disconnect ends
  the session. One session per workspace and adapter, disposed on unload;
  adapters come from `~/.dsh-pi/dap.json` (never the repository). DAP framing
  now shares the LSP `Content-Length` reader. A fake adapter in the tests
  exercises initialize, launch, breakpoints, stepping, inspection and
  disconnect end to end.
- `lsp` tool (config `lsp`, default off): hover, definition, references and
  published diagnostics over a language server started lazily per workspace
  and language and reused until unload. Servers come from `~/.dsh-pi/lsp.json`
  merged over built-in TypeScript/Python/Rust/Go defaults — never from the
  repository — and expected failures (no server for the extension, a server
  that will not start, a timeout) come back as tool text. A fake LSP server
  in the tests exercises the initialize handshake, didOpen/didChange,
  diagnostics and shutdown end to end.
- `/marketplace [list|install <package>|remove <package>]`: lists the
  profile's declared dependencies and bundles, and after confirmation runs
  the host's own `dsh plugin --profile dsh-pi add|remove <spec>` (pnpm inside
  the profile), reporting the exit status and reminding that a restart loads
  the change. Package specs are validated; catalog search, discovery and
  upgrade are not ported.
- Custom tools from `.dsh-pi/tools/*.js` and `~/.dsh-pi/tools/*.js` (config
  `customTools`, default off): a module default-exports one tool object or an
  array (`name`, `description`, JSON-Schema `parameters`, `output.schema`,
  `output.render`, `execute`), registered through `ctx.tools`. Loading is
  gated by hash-bound trust (`/tools trust`, editing revokes it) and
  `/tools reload` re-imports with a cache-busting hash and disposes the old
  registrations. Invalid modules and duplicate names are reported, never
  thrown into the agent.
- Shell hooks from `.dsh-pi/hooks.json` and `~/.dsh-pi/hooks.json` (config
  `hooks`, default off): `session-start` on `agent/created`, `pre-tool` on
  `tools/pre-execute` (exit 2 denies with stdout/stderr as the reason),
  `post-tool` on `tools/result`, and `turn-end` on `agent/turn-stopping`.
  Payload JSON on stdin, `DSH_HOOK_*` env, per-hook timeout (10 s default,
  60 s cap), bounded output. Trust binds to the file hash: `/hooks trust`
  records the current files, editing revokes it, `/hooks untrust` clears it;
  misconfigured entries are dropped instead of widened to every tool.
- `/setup` opens a readiness checklist: registered provider routes and the
  selected route, workspace/branch/sandbox, `$VISUAL`/`$EDITOR`, terminal
  color/hyperlink/image capabilities, registered command and available skill
  counts, the session store and plan mode. Missing pieces are warnings with
  the command or variable that fixes them; oh-my-pi's interactive provider
  wizard is not ported (routes live in `cordis.patch.yml`).
- `/wt` (alias `/worktree`) manages git worktrees: `add [branch]` creates a
  linked worktree from `HEAD` on a new branch under `~/.dsh-pi/worktrees/`,
  `list` opens a picker, `switch <target>` moves the session there through the
  launcher handoff, and `remove <target>` confirms first and lets git refuse a
  dirty worktree. Uncommitted changes stay in the source checkout; oh-my-pi's
  change-carrying worktree creation is not ported.
- Host plan mode is surfaced in the terminal: a strip above the prompt while
  the log's newest `plan/mode` event is active, a `Mode` field in `/status`,
  and `Mode` lines in Pi Hub and Pi stats. The mode itself, its guidance
  section and `exit_plan_mode` approval stay with `dsh-plan-mode`; the
  terminal reads the event structurally so a deployment without the plugin
  simply shows nothing.
- oh-my-pi advisor (`/pi advisor on|off|status`, config `advisor`): after a
  turn stops, one background `ctx.llm.stream()` review runs on the session's
  route; its findings are injected once as a hidden notice at the next
  turn's first step. `No issues.` is dropped, reviews are capped, and a
  missing LLM, missing route, empty turn or failing call degrades to status
  text instead of blocking the agent.
- `Alt+P` in the `/resume` picker toggles the highlighted session's pin and
  keeps the list pinned-first, with the footer advertising the binding and an
  explicit message when pinning is unavailable.
- `/retry` re-queues the prompt that started the last failed turn. DSH has no
  in-place turn continuation, so the command reads the durable log instead:
  only `error` and `interrupted` turns qualify, the turn's opening user
  message is taken (not runtime context or later steering), and completed,
  cancelled, blocked or token-limited turns are refused with the reason.
- `/btw <question>` asks the current route one side question outside the
  transcript through `ctx.llm.stream()`: no tools, no session events, a
  bounded tail of the conversation for context, a 120 s timeout, and the
  answer plus its token usage in a panel. Reasoning blocks are excluded from
  that tail, which also fixes `/open` and `/context` previews picking up
  reasoning text.
- `/dump` copies the whole transcript as Markdown through OSC 52 and reports
  its line count, UTF-8 byte size and whether the clipboard size cap truncated
  it; the empty-session and clipboard-write failures are reported instead of
  producing an empty copy.
- `/dirs` lists the session workspace plus the mounted sandbox's mode, root
  and extra writable roots; without a policy it says so instead of inventing
  directories. `/add-dir` keeps its longer policy explanation.
- `/local [name]` opens a Markdown file under `.dsh-pi/` in `$VISUAL`/`$EDITOR`
  (picker when the name is omitted; a new name creates the file and its
  parents). The terminal is released through the same stop/leave/enter/start
  sequence as the resume handoff and force-repainted on return; names resolve
  inside the `.dsh-pi` root only, the command requires an idle agent, and a
  missing editor or failing child is reported instead of swallowed.
- `/open [link|url]` opens the newest web link this session mentioned in the
  user's browser through the platform opener (`open` / `cmd /c start` /
  `xdg-open`). Model output is untrusted, so only bounded absolute `http:` and
  `https:` URLs are accepted, prose punctuation is trimmed without cutting
  balanced parentheses, and a missing browser reports the failing command
  instead of failing silently.
- `/pin [id]` and `/unpin [id]` keep sessions at the top of `/resume`
  (current session by default). Pins live in `~/.dsh-pi/pins.json`, tolerate a
  missing or corrupt store, cap at 200 entries and are read once per resume
  scan; the picker marks pinned rows with `★` in both scopes.
- `/git [status|diff [--staged] [path]|log [n]]` opens a read-only repository
  panel: branch and ahead/behind divergence, staged/unstaged/untracked groups
  with conflict highlighting, a stat summary plus a tone-colored unified
  patch, and the recent log. It never stages, discards or commits; a missing
  repository, unknown flag or failing git command reports the reason instead
  of an empty panel.
- `/context` opens a read-only context panel over `ctx.tokenMeter`: window
  occupancy and remaining tokens, the provider-usage or heuristic anchor,
  system-vs-conversation composition of the surface, cache and session totals,
  and the six heaviest surface messages with role, turn, price and a one-line
  preview. Unknown capacity and an empty surface are stated explicitly.
- Local markdown images render in the transcript: a standalone
  `![alt](path)` line loads `png`/`jpeg`/`gif`/`webp` from the workspace (8 MB
  cap) through pi-tui's Kitty/Sixel path, with `[Image: …]` text fallback on
  terminals without graphics and an `[image: alt]` marker for missing files.
- `/activity` switches the working-indicator glyph preset (ohm / dots /
  braille); the choice is live and persisted in `~/.dsh-pi/settings.json`,
  and the `/settings` panel exposes the same toggle.
- `/agentview` opens the resume picker across every workspace, while `/home`
  and `/workspace` list workspaces with session counts (current one marked)
  and explain that switching workspaces means resuming a session there.
  `/add-dir` resolves and displays the sandbox mode, workspace root and extra
  writable roots for this session.
- `Ctrl+B` (or `/panel [on|off]`) toggles a persistent right-hand session
  column: model, cwd, token totals, cache hit rate, context occupancy, goal
  and background jobs. The transcript keeps its full-height budget and wraps
  into the narrower column; the editor and footer stay pinned.
- Mermaid blocks render as text diagrams: `flowchart`/`graph` parse into
  nodes and edges, a linear chain draws boxed Unicode labels with arrows, a
  branch falls back to a node/edge list, and unrecognized directives stay as
  `?` notes instead of being dropped.
- Host status commands: `/provider` (registered adapters and the active
  route), `/mcp` (managed server states), `/plugin` (Loader inventory),
  `/preset` (declared presets), `/login` (credential record addresses and
  kinds only), plus `/hooks`, `/update`, `/migrate` and `/terminal-setup`
  guidance. Commands whose host service is not mounted say so instead of
  failing.
- LaTeX math renders as Unicode in the transcript: `$…$` and `$$…$$` become
  symbols, superscripts, subscripts, fractions and roots before Markdown
  (`\alpha + \beta`, `x^{n+1}`, `\frac{a+b}{c}`), while fenced blocks, inline
  code and prose dollars stay literal.
- Turn-complete notifications: `notify` in `/settings` (off / osc9 / bell)
  emits an OSC 9 desktop notification or a bell when a turn completes,
  including no rewritten screen output.
- `/vim` adds a normal/insert layer to the prompt editor: motions
  (`h j k l w b 0 $ G gg`), inserts (`i a I A o O`), edits (`x X dd D C s`),
  undo (`u`) and counts. Normal mode never types into the prompt, `/` or `!`
  on an empty prompt opens insert, `Esc` returns to normal, and the choice
  persists in `~/.dsh-pi/settings.json` (also toggled from `/settings`).
- `/timeline [turn]` opens the turn index (turn number, local time, prompt)
  with `Enter` jumping to that turn through `/view`; a numeric argument jumps
  directly.
- `/settings` toggles fullscreen, exit-transcript replay, reasoning blocks,
  palette flavor and the hardware cursor in a panel. Choices persist to
  `~/.dsh-pi/settings.json`, layer over the profile row on every launch, and
  apply live where the terminal can (palette, reasoning); the rest take effect
  on the next launch.
- `/jobs` opens this session's background jobs (status, label, kind, start
  time, progress or failure detail) from the host registry, and `/effort`
  lists or sets the current model's catalog-advertised reasoning levels,
  persisting the choice as the default for new sessions.
- Session family in the terminal: `/fork` seeds a new session from the
  turn-closed copy of this log (`parentSession`, `isSeeded`, exact inherited
  count) and swaps the channel onto it; `/rewind [turn]` forks the prefix just
  before a chosen turn, lists turns when called bare, and leaves the source
  session intact; `/tree` opens the lineage panel (ancestors, current,
  descendants) over the session store. All three run in-process through the
  same channel-swap seam as `/new`.
- dsh-TUI command-surface parity, phase 1: `/rename` (alias of `/title`),
  `/export` (alias of `/save`), `/q` (alias of `/exit`), `/tokens` (session
  usage and context occupancy), `/trace` (event-log tail in a scrollable
  panel), `/tips`, `/recap` (a bounded recap turn), `/init` (AGENTS.md turn)
  and `/agents` (the Pi Hub roster). `docs/PARITY-DSH-TUI.md` records the full
  dsh-TUI gap matrix, its phases, and the surfaces that are host-owned or not
  applicable to a DSH-only front door.
- `/new` starts a fresh conversation in the current workspace in-process: the
  mount creates a new agent/session through the same factory the loop uses at
  boot, checkpoints the conversation it is leaving (so `/resume` lists its
  final title and route), tears the old channel down without exiting, and
  mounts the new one on the same terminal. The previous session stays
  resumable, and a session still live in this process (the boot conversation,
  or one an earlier `/new` left behind) is adopted in place from `/resume`
  instead of restarting. A host without the in-process registry falls back to
  a launcher cold start through the handoff file (now carrying a `kind`; the
  launcher still accepts the older id-only shape).
- The transcript scrolls with the mouse wheel. Fullscreen owns the alternate
  screen, so the terminal's own scrollback cannot help there: the app now
  enables button reporting (DEC 1000, SGR 1006) whenever it owns the alternate
  buffer, routes wheel notches through the transcript viewport (three lines
  each), swallows every other mouse report so a click cannot reach the editor
  as text, and restores the terminal's mouse mode on exit. Arrow keys keep
  driving prompt history; most terminals select text with `Shift`+drag while
  reporting is on. `PgUp`/`PgDn` also keep scrolling once the view is scrolled,
  even with a multi-line draft in the editor.
- Fullscreen is the default screen mode, matching oh-my-pi: the terminal owns
  the alternate screen (DEC 1049) for the session, so the transcript viewport
  fills the window while the shell's scrollback stays untouched, and the
  conversation is written into scrollback when the session exits. The terminal
  restores the normal screen on dispose, on exit and from a process `exit`
  handler, so a crash cannot strand the shell in the alternate buffer.
  `fullscreen: false` keeps the inline mode, and `fullscreenExitTranscript:
  false` leaves the normal screen empty on exit.
- Slash-command argument completion derived from each command's advertised
  `input.hint`: `/pi `, `/details `, `/goal `, `/plan ` and every mounted host
  command with an enumerated hint complete their arguments on Tab. Nested
  groups such as `reasoning [on|off]` expand, `<placeholders>` are never
  offered, and accepting a prefix that still needs arguments leaves the caret
  ready for the next Tab. `/help ` completes command names.
- `/help [command]` renders grouped sections (Terminal, dsh-pi, Skills, Host)
  with aligned usage and wrapped descriptions, and describes one command on
  request, including whether Tab can complete its arguments. A query that is
  not an exact command name searches names, descriptions and argument hints, so
  `/help search` finds `/find`.
- Unknown slash commands, `/pi` subcommands, `/pi memory` subcommands and
  `/skill:<name>` invocations suggest the closest registered name.
- `/theme` with no argument opens a selectable palette picker (current flavor
  marked `●` and preselected), while `/theme omp|ansi` still switches directly; both repaint the
  running session, repainting the transcript, editor, dialogs and footer in place.
  Argument completion for it comes from the same hint path as every other
  command.
- `/permission ` completes the live preset names advertised by the mounted
  `permissionPresets` service; `/find ` suggests `--role` and its four values,
  and `/save ` suggests `--turn`/`--view`/`--json`/`--json-doc`/`--force`
  ahead of path candidates.
- `/model ` completes known `provider/model` routes from a cached provider
  catalog, matching the provider, model id or display name as a prefix. The
  cache is dropped when adapters or the selected route change.
- `/save --json` exports the raw durable events as newline-delimited JSON,
  while `--json-doc` (`--json-object`) writes one pretty-printed
  `{sessionId,title,cwd,createdAt,exportedAt,events}` document. Generated
  filenames use `.jsonl`/`.json`; both compose with `--turn` and `--view`.
- `/copy code [n|lang]` copies the nth newest complete fenced code block
  (backtick or tilde; last block by default) or the newest block of a language
  (`js`/`ts`/`py`/`bash` aliases normalized).
- `/copy [n]` sends the nth newest settled assistant reply (default 1) through
  OSC 52 (reasoning and tool blocks excluded, 20 replies retained, 100k-character
  cap); terminals without clipboard support simply ignore the sequence.
- `/save --code[:<n>|<lang>] [path]` writes the newest/selected fenced code block (language-derived
  extension, default `.dsh-pi/exports/<session>-code-<lang>-<time>.<ext>`) with the same overwrite
  confirmation and `--force` behavior; transcript-only flags are rejected.
- `/save` expands a leading `~/` to the home directory, rejects an explicit
  directory with a clear message, and completes `~/` paths while preserving the
  prefix.
- `/save --force` (`-f`) lets an explicit output path overwrite an existing
  file without prompting; without it the terminal asks `Overwrite existing
  file?` (y/Enter vs n/Esc). Generated default paths keep their numeric suffix
  behavior, and the completion notice says `Overwrote`.
- `/save --view` exports the turn that was open in `/view` when the command was
  submitted; the view is captured before the submission returns to the live
  transcript. Inspection commands (`/scroll`, `/theme`, `/details`, `/find`,
  `/save`, `/status`, `/title`, `/help`, `/model`) keep the turn view open,
  while prompts and model-triggering workflow commands return live.
- `/save ` completes its path argument from the current directory (directories
  keep the completion open, hidden entries need a dot prefix), preserving a
  `--turn <n>` scope.
- `/save [--turn <n>] [path]` writes the complete session transcript as
  Markdown (turns, human/assistant prose, tool calls, tool results and errors)
  with a generated header. `--turn` restricts the export to one turn and marks
  the filename/title. The default path is
  `.dsh-pi/exports/<session>-<time>.md`; an explicit existing path is refused
  and default collisions get a numeric suffix.
- `/title [text]` shows the current session title or pins a new one through the
  mounted `sessionTitle` service; the window title, welcome header and `/resume`
  list update through the usual `session/title` event.
- `/view [all|<turn>]` isolates one past turn in the transcript, with a
  `viewing turn N` banner; live events are frozen out until `/view all` or a
  submitted prompt returns to the live transcript. `/find` row turn numbers
  feed directly into it.
- `Ctrl+P` opens the prompt-history picker when no overlay or completion menu is
  active, mirroring the shortcut inside `/resume`.
- `/help` lists the hidden aliases in its footer so they stay discoverable.
- Hidden command aliases: `/search` → `/find`, `/hist` → `/history`, `/cls` →
  `/clear`, `/keys` → `/help`. They are invocable but omitted from `/help` and
  completion.
- `/history` supports `r` on a selected row to run that prompt immediately,
  while `Enter` still inserts it for editing.
- `/history` rows keep their full-history position numbers under a filter, so
  `/history --delete <n>` and the displayed numbers agree.
- `/history --delete <n>` removes the nth newest prompt from the live picker and
  the persisted file (matched by redacted text); inside the panel, `d`/Delete
  removes the selected row in place, refreshing numbering and the count title.
- `/history --clear` confirms and deletes the persisted prompt-history file (the
  in-memory picker clears immediately; the editor's up-arrow list keeps entries
  until exit).
- `/history [query]` opens a searchable, selectable list of submitted prompts
  (seeded from the session log and capped at 100), inserting the full original
  text — line breaks included — into the editor. New prompts append to
  `.dsh-pi/history.jsonl` after secret redaction, load back at startup (also
  seeding up-arrow history), and the file opportunistically prunes to 500
  records. Append failures are absorbed so a read-only workspace cannot block a
  submission.
- `/tool` titles summarize the total and running/failed/hidden counts; `/tool
  [all|running|ok|failed|hidden] [query]` (and `Ctrl+T` for all) opens a
  selectable tool-card list showing each card's settled title,
  `running`/`ok`/`failed` status and a bounded failure cause
  (`name: code: reason`); the query matches titles, tool names and failure causes (with `title:`,
  `name:` and `error:` field prefixes), and a bare word searches all three; `Enter` toggles one card between its collapsed preview and full body
  (a hidden card reopens expanded) without changing the global `/details` mode.
  `/save` notices now name the exported scope (`session` or `turn N`).
- `/status` now opens a scrollable panel instead of appending the diagnostics
  card, full system prompt and tool list to the transcript. The summary fields
  stay aligned and the prompt/tool sections can be scrolled and closed with Esc;
  `/status print` keeps the old transcript-output shape for copying or saving.
- `/pi skills ` completes invocable skill names from the live catalog, with
  each skill's description.
- `/pi-agents` completes live subagent names after `send`, `show`, `info`,
  `steer` and `interrupt`, including `path`/name/label addresses and their
  activity; `list ` completes `--live`.
- In-app transcript scrolling: `PgUp`/`PgDn` on a single-line input,
  `Ctrl+Home`/`Ctrl+End` for the top/live bottom (and
  `/scroll up|down|top|bottom`, or a bare `/scroll` to follow the live bottom)
  move a pinned window over older rows. The editor, todo strip and footer stay
  put, a dim indicator reports how many rows remain below, and new output never
  drags the reader away from the anchored window. While following, rendering is
  unchanged so the terminal's own scrollback keeps accumulating.
- `/resume` previews are cached (LRU, 10 sessions, 15 s TTL) while the picker is open;
  `Ctrl+R` bypasses the cache and re-reads the highlighted session, so
  browsing back and forth does not reread logs; the heading includes the
  workspace path in all-workspaces scope.
- Scrollable panel titles truncate with `…` on narrow terminals instead of
  overflowing.
- `/resume` gained a `Ctrl+P` preview pane: it reads only the highlighted
  session's log and shows up to 40 human/assistant messages, each stamped with
  its local `MM-DD HH:MM` time, with loading, error and current-session states. `PgUp`/`PgDn` page older excerpts, `Ctrl+E` returns to the newest, the heading
  reports the visible range, and stale reads for a row the user already left are
  dropped. The footer is width-budgeted and swaps to a compact preview key
  legend while the pane is open.
- `/pi` completion now reaches subcommand arguments: `memory` verbs and their
  `project`/`user`/`all` scopes, `rule` flags, and `commit --execute`. The
  advertised hint stays short; the terminal uses a nested grammar from
  `src/pi-grammar.ts`.
- `F3`/`Shift+F3` walk to the next/previous occurrence of the last `/find`
  query, visiting multiple hits on the same rendered line before moving on,
  wrapping at the ends and underlining only the focused occurrence.
- `/find` (and `Ctrl+F`) reopens its prompt with the last query prefilled and
  the cursor at the end; a role-scoped prompt shows the role in its title.
- `/find` rows show a `×N` occurrence count when an event contains the query
  more than once.
- `/find --role you|assistant|tool|result` restricts the search to one speaker
  bucket; `--role` completes its four values on Tab.
- `/find [text]` searches human prompts, assistant replies, tool calls and
  tool results in the current session and opens the matches in a wrapped,
  scrollable, selectable panel with turn numbers, one-line snippets and
  underlined hits. `Enter` closes the list, opens the selected turn through `/view`, scrolls the
  window to the matched line and underlines the matched text (whole-line fallback
  when the phrase wraps or Markdown rewrote it); rebuilds clear the stale mark. With no argument, and through `Ctrl+F`, it opens a centered search
  box that leaves the editor draft untouched.

- PTY coverage now spans 34 real-app cases: prompt/stream, help/lang/collab,
  `read`/`todo_write`/`ask_user_question` tool round trips, plan review,
  `/move`/`/resume`/`/fork`/`/rewind` lifecycles, `/local` (direct and picker),
  `/provider` add/remove/default, `/cost`/`/tokens`/`/context`, `/bg`,
  `/join`, `/team`/`/balance`, `/marketplace`, `/queue`, `/record`,
  `/stats view`, host `/goal`, `/pin`, `/model`, `/timeline`/`/view`,
  `/details`, `/panel`, `/status`, `/tips`/`/trace`, `/dirs`/`/jobs`,
  `/login`/`/plugin`/`/workspace`/`/mcp`/`/preset`, `/find`, `/git`, `/color`,
  `/settings` and `/save`.

### Fixed

- `/todo` now mirrors the host projection's turn-boundary reset: a
  `turn/start` after the last write clears the list, so a new turn never shows
  the previous turn's todos. The PTY suite drives `todo_write` through the
  fake provider and asserts the panel contents, answers an
  `ask_user_question` dialog with Enter, and checks the host `/goal` in the Pi
  Hub; the cost case also checks `/tokens` and `/context`.
- The parity ledger no longer contradicts the implementation: money cost is
  listed as shipped (`/cost` over a user price table) instead of host-bound,
  TTSR moved to host-bound with its frozen-request reason, and the scheduled
  list is empty. A summary line records the counts (59 shipped, 8 host-bound).
- `/help` now groups every command this terminal registers under Terminal
  instead of Host (the old fixed name list covered only 22 commands, and
  `/pin` was misread as a `/pi` command). Host keeps only commands the
  terminal does not own, and `/pi`/`/pi-*` stay in the dsh-pi section.
- A new session starts on the host's stored default model instead of `unset`,
  and `/model` writes the choice back, so a restart keeps it. A prompt sent
  with no route is refused with "Run /model", not the host's internal
  `AgentOptions.provider` error.
- `/resume` reopens the chosen session: the terminal hands the identity to the
  launcher through a request file, the launcher restarts the app in that
  session's workspace with `DSH_RESUME_SESSION`, and the agent rehydrates the
  log. `dsh-pi --resume <id>` works the same way, and an exiting session prints
  `Resume this session: dsh-pi --resume <id>`. Without the launcher, the
  picker prints that command instead of a dead end.
- The `Ctrl+P` resume preview publishes its result: the pane is off the
  picker's input-driven render path, so a preview that landed from a promise
  never repainted and stayed on "Loading preview…" forever. A read that does
  not answer now gives up after 8 s with a message.
- `Ctrl+C` on an idle prompt clears the buffer, dismisses the completion list
  and repaints; previously the cleared prompt stayed on screen and a second
  press exited.
- A completion the user already typed in full (`/theme ansi`, `/details
  expanded`, `/model provider/model`) no longer swallows the Enter that should
  run the command.
- `/clear` now hides history durably: toggling theme, reasoning or tool-card
  details no longer replays the cleared transcript. The running turn's live
  assistant stream is detached and re-attached across the rebuild instead of
  disappearing, and `/find` still searches the cleared events.
- Palette and terminal color-scheme repaints use the same stream-preserving
  rebuild, so a live reply no longer drops out when the theme changes.

### Changed

- The `/details` hint enumerates reasoning as a nested alternative
  (`reasoning [on|off]`) so argument completion reaches both values.
- `/pi help` documents Tab completion; `/help` drops the duplicate `/quit`
  alias from the listing while keeping it invocable.
- `/palette` now reads its SGR pairs through the active flavor instead of always
  printing the `ansi` table, so an `omp` session no longer shows the wrong codes.
- Pi Hub, Pi stats and the new transcript search panel wrap long rows to the
  panel width before scrolling, so a long goal, title or snippet is readable
  instead of cut at the right edge.

## [0.12.4] — 2026-12-02

### Fixed

- `/model` now opens the DSH model picker or accepts a route directly. The
  next request uses the selected model. `/models` still works when typed but
  is no longer suggested as a second command.
- `/skills` now lists and loads skills from the active DSH profile and
  workspace. Unknown skill names report an error without starting a turn.

## [0.12.3] — 2026-12-02

### Fixed

- The default terminal's `/` menu shows commands you can run, including those
  from your DSH profile. Run `/pi status` or `/plan` directly; Tab completes
  the command without sending it. `/dsh /` still lists only DSH commands.
- `/providers` shows whether the DeepSeek API key was configured at launch,
  and `/login` explains what to do next without showing the key.
- `/resume` points to the shell command for reopening a saved DSH session.

## [0.11.2] — 2026-11-30

### Fixed

- The published tarball no longer carries stale compiled modules from deleted
  sources. `prebuild` removes `lib/` before `tsc`, so a removed source cannot
  leave a reachable-looking module behind, and the package gate now rejects
  `lib/types/tui*`.
- `scripts/check-package.mjs` requires the in-tree terminal entry
  (`lib/types/terminal/index.js`) instead of the deleted dsh-TUI entry.

## [0.11.1] — 2026-11-30

Version-only release; no functional change.

## [0.11.0] — 2026-11-30

First registry publication of the standalone terminal.

### Fixed

- `/clear` now hides history durably: toggling theme, reasoning or tool-card
  details no longer replays the cleared transcript. The running turn's live
  assistant stream is detached and re-attached across the rebuild instead of
  disappearing, and `/find` still searches the cleared events.
- Palette and terminal color-scheme repaints use the same stream-preserving
  rebuild, so a live reply no longer drops out when the theme changes.

### Changed

- dsh-pi is now a standalone terminal application instead of a dsh-TUI
  plugin. The package is published as `@deepseek-harness-pi/dsh-pi`, its
  profile is `dsh-base` + this bundle, and `dsh-pi` boots it. Installing
  `@deepseek-ai/dsh` and `@deepseek-harness-pi/dsh-pi` is the whole setup.
- The terminal front door moved in-tree: `src/terminal/` is a port of DeepSeek
  Harness's former `@deepseek-ai/dsh-tui` application, adapted to the published
  0.2.x service API and rendered through `@earendil-works/pi-tui`.
- No part of dsh-pi declares, installs, patches or probes
  `@deepseek-harness-tui/dsh-tui` any more. `scripts/patch-dsh-tui.mjs`, the
  `postinstall` hook, the `DSH_TUI_*` environment hand-off and the plugin's
  theme/footer/panel/settings service registrations are gone.
- `dsh-pi doctor` now checks the dsh-pi profile (`dsh-base` + dsh-pi), the
  bundled terminal build and the package files; it no longer inspects dsh-TUI
  version or patch state.

## [0.10.0] — 2026-11-29

### Added

- `omp` and `omp-paper` runtime themes, taken from oh-my-pi's
  `packages/tui/src/theme/data/{dark,light}.json`: amber accent, blue borders,
  near-black page, omp's tool-card and user-band surfaces, and omp's syntax
  palette. The pair is the profile default; the earendil-works/pi violet
  `pi`/`pi-paper` pair and both high-contrast variants stay registered and
  selectable in `/theme`.
- The omp welcome card replaces the compact Pi header: a 12×5 block mark
  painted with oh-my-pi's pink→violet→cyan diagonal gradient, a two-line
  `DeepSeek Harness` wordmark, the version, and a day-rotated `Tip:` line.
  Narrow terminals fall back to the mark and version, then to nothing, like
  omp's lockup.
- The omp status bar replaces the two-row footer: `⬢ model · effort`, the
  folder, the git branch, the session token total, the reported cost, and the
  context percentage/window with the auto marker. The left side truncates
  before the right side, and the path budget reserves room for the branch.
- dsh-TUI's native tool cards keep their rich rendering (header args, output,
  diffs, folds, file paths) and now use the omp tool surfaces. The 0.9.0
  minimal-card override is removed on upgrade.
- User turns get one row of padding above and below their full-width band.
- The terminal window/tab title uses the `DeepSeek Harness` name instead of
  dsh-TUI's whale glyph while the pi/omp brand is active.

### Fixed

- `/clear` now hides history durably: toggling theme, reasoning or tool-card
  details no longer replays the cleared transcript. The running turn's live
  assistant stream is detached and re-attached across the rebuild instead of
  disappearing, and `/find` still searches the cleared events.
- Palette and terminal color-scheme repaints use the same stream-preserving
  rebuild, so a live reply no longer drops out when the theme changes.

### Changed

- The on-screen brand is the full DSH name, **DeepSeek Harness**: the welcome
  wordmark, terminal title, brand picker option, splash wordmark, launchpad
  label, and footer detail all say `DeepSeek Harness`; the package, profile id,
  and `/pi` commands stay `dsh-pi`. The `omp` / `omp-paper` theme ids still name
  the palette, so persisted `/theme` choices keep working.
- `bin/dsh-pi` no longer pins `DSH_TUI_THEME`; the `pi` brand maps to
  `omp`/`omp-paper` through dsh-TUI's brand default, so a persisted `/theme`
  choice survives a relaunch.
- The brand patch refreshes every generated component (welcome, footer) when
  its checked-in template changes, instead of only creating missing files;
  existing installs receive the new shell on the next launch. It also deletes
  the superseded `PiToolCard.js` and `PiArt.js` components, and skips the
  terminal-image probe this profile never draws.
- The brand patch gained an idempotent `replaceAny` migration so a re-run can
  upgrade a dsh-TUI package patched by an earlier dsh-pi release.
- The launcher reads `~/.dsh-tui/theme.json` and passes a valid saved `/theme`
  choice through `DSH_TUI_THEME`, so the brand default cannot replace it on the
  next launch; an explicit env override still wins. Four launcher tests cover
  the default, saved, explicit and invalid cases.
- `/settings` labels the theme row `omp themes` and documents the six
  registered palettes; the README, parity ledger and startup sample describe
  the omp shell.

## [0.9.0] — 2026-11-29

### Added

- Conditional rules: a `- [when: deploy|release] …` bullet stays out of the
  always-on prompt and is injected as a hidden notice only when the admitted
  user text contains one of the case-insensitive terms. Invalid/empty gates
  stay ordinary rules; the unconditional prompt budget ignores conditional
  entries, and `/pi context` reports their count.
- `/pi memory export [project|user|all] [path]` writes a portable Markdown
  snapshot (default `.dsh-pi/memory-export.md`), and
  `/pi memory import <path> [--user]` merges one back with deduplication,
  redaction, timestamp preservation and the 500-entry cap. Import also accepts
  native JSONL or a JSON array of `{at,text,scope?}` records for migration.
  Import/export are capped at 256 KB.
- `/pi stats`: a full-screen, read-only Pi session dashboard registered through
  `ctx.tuiScenes`. It shows state/tools/tps, model and effort, workspace and git
  branch, token totals, context occupancy %, last-turn usage, agent/job counts,
  goal progress and budget, todo counts, mode/plan/sandbox/approval, compaction
  progress, context composition, the backend cost report, and the last turn's
  outcome, usage, retries, duration and model; Esc/q closes it. The scene
  subscribes to the host channel so a running turn updates live.
- `/pi-agents list --live` filters the roster to running children, and
  `/pi-agents interrupt --all` cancels every running child and reports the
  count/names. Both are covered by tests.
- `/pi reload` re-reads Markdown prompt commands from the project and user
  command dirs without restarting, disposes the previous registrations first,
  and refreshes the discovered skill catalog. A disabled `commands` setting
  disposes the current set and reports zero.
- High-contrast theme pair `pi-contrast` (black page) and `pi-paper-contrast`
  (white page): every semantic key is present, body text is ≥ 7:1, and all
  semantic colors are ≥ 4.5:1.
- `/pi context` reports the injected prompt budget: persona bytes, rule and
  memory entries/bytes against their caps, bundled/discovered skill counts,
  registered prompt sections and `/pi-<name>` commands, and live magic-keyword
  gating (ready vs gated per tool).

### Fixed

- `/clear` now hides history durably: toggling theme, reasoning or tool-card
  details no longer replays the cleared transcript. The running turn's live
  assistant stream is detached and re-attached across the rebuild instead of
  disappearing, and `/find` still searches the cleared events.
- Palette and terminal color-scheme repaints use the same stream-preserving
  rebuild, so a live reply no longer drops out when the theme changes.

### Changed

- The Pi Hub footer count and the `π` footer detail share one count reader:
  rule and memory files are read together and reused for two seconds, so a
  visible Hub no longer performs up to four synchronous reads per render.
  `dsh-pi/rules-changed`, `/pi` mutations, and a session-directory change
  invalidate it immediately; external edits still appear within the TTL.
- `/pi memory search` and `pi_memory action=search` now require every
  whitespace-separated term (in any order, case-insensitive) instead of one
  contiguous substring.
- `/pi help` is grouped by Status and diagnostics / Rules / Memory / Workflows /
  Skills and persona / Subagents instead of one flat list.
- `/pi status` reports the registered Markdown prompt-command count.
- The bundled `pi-workflow` skill description now advertises memory, prompt
  commands, workflows and `/pi-agents` as well as rules and magic keywords.
- `/pi review` with no target and `/pi commit` refuse a clean git working tree
  before queueing a model turn. A directory outside any repository is refused
  too (`git rev-parse --is-inside-work-tree`, language-neutral); a missing
  `git` is treated as unknown and never blocks. The Pi Hub footer now hints
  `/agents` for the full dsh-TUI dashboard.
- Tool error paths for `pi_rule`/`pi_memory` (invalid action/scope, missing
  text/query/index, out-of-range edits, exec-cwd resolution) are covered.
- `pnpm check` now builds first and runs a package-integrity gate
  (`scripts/check-package.mjs`): the dry-run tarball must contain every runtime
  artifact and no source, tests, reference checkouts, lockfile, or local state.
- Added a GitHub Actions CI workflow (Node 22.19 + 24, frozen lockfile,
  `pnpm run check`).
- Memory redaction covers more credential families: Stripe `sk_live_`/`sk_test_`,
  Google `AIza`/`ya29.`, npm, Hugging Face, PyPI, SendGrid, Twilio, Slack app
  and webhook secrets, and DigitalOcean tokens; negative cases (`sk-learn`,
  short `SK123`) stay untouched.
- Parity ledger closed: every dsh-pi-owned oh-my-pi surface is shipped and
  tested; the remaining items are host-owned and documented with their
  equivalents. `pnpm check` also passes on Node 22.19 and 24.
- 129 unit/integration tests.

### Fixed

- Markdown memory import no longer treats a leading `[note]` as a timestamp and
  silently drops it; only valid dates are consumed.
- A malformed backend cost report renders `? ? · ?` in `/pi stats` instead of
  throwing.
- Keyword masking no longer degrades quadratically on pathological prompts:
  scans for an element close or an inline-code close share a per-pass budget
  (`max(100k, 4×length)` characters). 60 KB of unclosed `<a>` tags now masks in
  ~10 ms instead of ~5.7 s; normal prompts keep exact semantics.

## [0.8.0] — 2026-11-29

### Added

- `/pi skills` now lists the host's discovered skill catalog beside the four
  bundled skills: each row carries name, description, provider/source labels,
  and a `[bundled]` marker. The list is capped at 50 rows and names omissions.
- `/pi skills <name>` prints one skill's description, source, file path,
  invocation policy, and bundled marker, with close-match suggestions when the
  name is unknown.
- `/pi-agents show <name|id>` (alias `info`) prints one roster row in detail —
  id, path, name/label, mode, activity, depth and children — and
  disambiguates duplicate labels.
- The catalog is cached and refreshed on `skills/change` and when a `/pi`
  command reports a new session directory; `/pi doctor` reports the discovered
  count.
- Older hosts without `skills.list()` fall back to the bundled inventory with
  an explicit note.

### Fixed

- `/clear` now hides history durably: toggling theme, reasoning or tool-card
  details no longer replays the cleared transcript. The running turn's live
  assistant stream is detached and re-attached across the rebuild instead of
  disappearing, and `/find` still searches the cleared events.
- Palette and terminal color-scheme repaints use the same stream-preserving
  rebuild, so a live reply no longer drops out when the theme changes.

### Changed

- 102 unit/integration tests.

## [0.7.0] — 2026-11-29

### Added

- Markdown prompt commands: `.dsh-pi/commands/*.md` (project) and
  `~/.dsh-pi/commands/*.md` (user) register as `/pi-<name>` commands at boot.
  Frontmatter `name`/`description` are honored; `$ARGUMENTS`, `{{args}}`,
  `{{arguments}}` and `$1`…`$9` expand from the command line, and unplaced
  arguments are appended as a trailing line.
- The handler queues the expanded template through `agent.followup`; it never
  executes code, so the normal tool surface and approval policy apply.
- Discovery caps: 32 commands, 64 KB per file, 32 KB of body text, 48-character
  names; malformed files are skipped with a warning. Project files shadow
  same-named user files.
- `commands`, `projectCommandsDir`, `userCommandsDir` config, a Prompt commands
  settings group, and a `/pi doctor` line reporting the registered count.

### Fixed

- `/clear` now hides history durably: toggling theme, reasoning or tool-card
  details no longer replays the cleared transcript. The running turn's live
  assistant stream is detached and re-attached across the rebuild instead of
  disappearing, and `/find` still searches the cleared events.
- Palette and terminal color-scheme repaints use the same stream-preserving
  rebuild, so a live reply no longer drops out when the theme changes.

### Changed

- `/pi config` shows the command dirs and toggle.
- 100 unit/integration tests.

## [0.6.0] — 2026-11-29

### Added

- `/pi-agents` human subagent controls: `list` (recursive roster with
  activity, mode and depth), `send`/`steer` (resolve a name or id and deliver
  one text message), and `interrupt`/`kill` (exact ancestor authority), all
  backed by `ctx.subagents`.
- A composition without `ctx.subagents`, a missing Session id, name
  resolution failures and delivery failures return explicit command errors.

### Fixed

- `/clear` now hides history durably: toggling theme, reasoning or tool-card
  details no longer replays the cleared transcript. The running turn's live
  assistant stream is detached and re-attached across the rebuild instead of
  disappearing, and `/find` still searches the cleared events.
- Palette and terminal color-scheme repaints use the same stream-preserving
  rebuild, so a live reply no longer drops out when the theme changes.

### Changed

- The `/pi` help lists the subagent controls; the bundled `pi-workflow` skill
  documents them.
- 95 unit/integration tests.

## [0.5.0] — 2026-11-29

### Added

- `/pi review [target]`, `/pi commit [--execute] [note]`, and
  `/pi handoff [note]`: structured prompts queued on the calling agent through
  `agent.followup`, so the normal tool surface and approval policy apply and
  the expanded instructions are visible in the transcript.
- `/pi` completion rows for the three workflows and the `--execute` flag.
- A missing `agent.followup` (read-only/headless clients) and a throwing inbox
  fail with a clear error instead of a silent no-op.

### Fixed

- `/clear` now hides history durably: toggling theme, reasoning or tool-card
  details no longer replays the cleared transcript. The running turn's live
  assistant stream is detached and re-attached across the rebuild instead of
  disappearing, and `/find` still searches the cleared events.
- Palette and terminal color-scheme repaints use the same stream-preserving
  rebuild, so a live reply no longer drops out when the theme changes.

### Changed

- The `/pi` help and input hint list the workflow commands; the bundled
  `pi-workflow` skill documents them.
- Pi Hub footer and the `π` footer field detail report the curated memory count
  next to the rule count.
- 89 unit/integration tests.

## [0.4.0] — 2026-11-29

### Added

- Curated memory: project (`.dsh-pi/memory.jsonl`) and user
  (`~/.dsh-pi/memory.jsonl`) entries, injected as a `<dsh-pi-memory>` section
  newest first, capped at 100 entries / 12 KB.
- `pi_memory` tool (`add`, `list`, `search`, `remove`, `edit`, `clear`).
  Entries are one line, at most 1,000 characters; each file keeps at most 500
  entries and prunes the oldest. Common secrets are redacted before a write and
  when a hand-edited file is read.
- `/pi memory [status|list|add|search|remove|edit|clear]` with command-tree
  completion, a Memory group in `/settings`, and `projectMemoryPath` /
  `userMemoryPath` config.
- A memory prompt section after rules. It states that current repository state,
  user instructions and verified evidence win over memory.

### Fixed

- `/clear` now hides history durably: toggling theme, reasoning or tool-card
  details no longer replays the cleared transcript. The running turn's live
  assistant stream is detached and re-attached across the rebuild instead of
  disappearing, and `/find` still searches the cleared events.
- Palette and terminal color-scheme repaints use the same stream-preserving
  rebuild, so a live reply no longer drops out when the theme changes.

### Changed

- Prompt sections are now three (persona, rules, memory); `/pi status`,
  `/pi config` and `/pi doctor` report memory counts, paths, tool registration
  and the prompt budget.
- 83 unit/integration tests.

## [0.3.0] — 2026-11-29

### Added

- `jevify` magic keyword: freeze a question and rubric, judge homogeneous
  items in one batch, then read only the flagged items. It is tool-gated on
  `run_code`, `subagent`, `subagent_fork` or `workflow`, matching oh-my-pi's
  "the contract needs batch tooling" rule.
- `magicKeywordsJevify`, its `/settings → dsh-pi` row, `/pi keywords` gating
  line, and notice summary.
- `docs/PARITY.md`: an itemized oh-my-pi parity ledger with shipped surfaces,
  the prioritized backlog, and host-owned features dsh-pi deliberately does not
  fork.

### Fixed

- `/clear` now hides history durably: toggling theme, reasoning or tool-card
  details no longer replays the cleared transcript. The running turn's live
  assistant stream is detached and re-attached across the rebuild instead of
  disappearing, and `/find` still searches the cleared events.
- Palette and terminal color-scheme repaints use the same stream-preserving
  rebuild, so a live reply no longer drops out when the theme changes.

### Changed

- Magic-keyword matching now mirrors oh-my-pi's markdown-prose mask: fences of
  any length (backtick and tilde), matching-length inline backtick runs, and
  nested HTML/XML comments, tags and elements are all excluded; the mask keeps
  the original length so a match's index still addresses the prompt.
- Keyword boundaries are Unicode-aware (`\p{L}`/`\p{N}`), so a keyword glued
  to letters in any script stays part of that identifier; `foo::keyword`,
  `keyword()`, extensions and paths still do not trigger.
- `orchestrate` also fires when `subagent_fork` is visible.
- The Pi Hub shows dsh-TUI's live working-activity line (phase-toned), deriving
  it from `label`/`detail`/`phrase` when the host line is absent.
- 72 unit/integration tests.

## [0.2.0] — 2026-11-29

### Added

- Magic keywords `ultrathink`, `chillax`, `orchestrate`, and `workflowz`:
  hidden per-turn `notice` messages on `agent/pre-step`, tool-gated for the
  delegation keywords, each individually configurable.
- `/pi rule --remove <n> [--user]`, `/pi rule --edit <n> <text>`, and the
  `pi_rule` tool's `remove` / `edit` actions; `list` reports per-scope indices.
- `/pi doctor` (including the running profile/bundles, installed dsh-TUI
  version, Pi patch state, the TUI contributions actually registered, the
  prompt-section/skill/tool registrations), `/pi config`, `/pi keywords`, and
  `/pi persona` subcommands.
- `/pi` subcommand completion (top level, rule flags, clear scopes) through
  dsh-TUI's command-tree service, with Chinese descriptions.
- Pi Hub goal and todo blocks, live-first roster ordering, row folding,
  section dividers, and keyboard/wheel window scrolling.
- `dsh-pi doctor` CLI (text and `--json`), `--check` mode for the brand
  patch, and launcher `--help` / `--version` / `doctor` / `setup` commands;
  `setup` installs dependencies, builds, and installs both profile bundles.
- The launcher is a Node entry, so npm's Windows shim works like the POSIX bin.

### Fixed

- `/clear` now hides history durably: toggling theme, reasoning or tool-card
  details no longer replays the cleared transcript. The running turn's live
  assistant stream is detached and re-attached across the rebuild instead of
  disappearing, and `/find` still searches the cleared events.
- Palette and terminal color-scheme repaints use the same stream-preserving
  rebuild, so a live reply no longer drops out when the theme changes.

### Changed

- `/settings → dsh-pi` is editable: every exposed field is a DSH volatile
  setting and `resolveConfig` is a live view, so prompt, rule, keyword, and
  path edits apply on the next turn.
- Rules are capped at 200 entries / 24 KB per prompt; the section and
  `/pi rules` report what is omitted; the listing caps at 50 per scope and
  flags an unreadable rule path.
- `chillax` cancels `ultrathink` but leaves the delegation keywords active.
- The working style adds no-sycophancy and no-emoji communication rules.
- `/settings → dsh-pi` fields carry Chinese labels and hints (English fallback)
  and inline Prompt / Magic keywords / Rule files groups.
- Both Pi palettes cover every semantic dsh-TUI theme key; the light palette
  is contrast-tuned (all semantic text colors ≥ 4.5:1 on the page background).
- `/pi` completion is soft-probed; an older dsh-TUI without the command-tree
  service still activates the themes, footer, Hub and settings.
- 66 unit/integration tests (config volatility, rules, keywords, theme keys,
  Hub rendering, real Cordis composition, fake dsh-TUI services).

### Fixed

- The dsh-pi settings page no longer renders as “namespace not served”.
- `persona` and `rules` prompt sections read the live config instead of a
  snapshot taken at activation.
- A refused second prompt section now unwinds the first instead of leaving it
  registered for the session.
- `dsh-pi setup` reports a missing executable instead of exiting silently.

## [0.1.0] — 2026-11-28

### Added

- Pi dark/light themes, brand patch for installed dsh-TUI 0.20.x, Pi welcome
  shell, two-row footer, and the Pi Hub panel.
- oh-my-pi working style, project/user durable rules, four bundled skills,
  `/pi` status and rule management, and the `pi_rule` tool.
