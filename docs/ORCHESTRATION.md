# DSH orchestration audit and migration

> Preview-kernel note (DSH `0.4.0-alpha.1`): the `workflow` and `ralph` tools below were removed by DSH 0.4. This audit's 0.3 baseline is kept as historical evidence; dsh-pi's preview prompts and tool gating now use `subagent`/`subagent_fork`/`task` for `orchestrate` and the PTC `run_code` entry for `workflowz`. See [Configuration](CONFIGURATION.md#ptc-tool-registry-dsh-04-preview).

TASK-ORCH · Protocol v2 · feature T3 · Tooling repo-native (omp 19.6.1, 2026-12-15) · ChangeSet n/a. Base c84c5ef. Design draft. See the evidence section for implementation and verification scope.

## Observed composition before migration

```mermaid
flowchart LR
  CLI[bin/dsh-pi] --> T[terminal/index.ts]
  CLI --> H[headless.patch.yml]
  T --> A[DSH agents]
  H --> A
  I[src/app/index.ts] --> P[systemPrompt and pre-step]
  P --> A
  A --> R[tools and permissions]
  R --> S[subagents]
  S -->|parent inbox| A
  A --> L[Session events and sqlite-sessions.ts]
  L --> T
```

Scope is the checkout's `data/dsh/profiles/dsh-pi` package, empty override patch, shipped `@deepseek-ai/dsh-base` and `cordis.patch.yml`. Enabled means composed by those layers. Session overrides, credentials, OS access and successful provider calls require separate evidence. DSH CLI and all installed project `@deepseek-ai/dsh-*` packages report **0.3.0-rc.2**. The exact project list is in [package.json](../package.json) under devDependencies, including session-data, session-data-persisted and session-store in addition to the runtime peers. Cordis 4.2.0 and Schemastery 3.20.0 are installed. Host package names below omit `@deepseek-ai/dsh-`.

|Capability|Source|Installed|Enabled|Interface|Configuration|Limits|
|---|---|---|---|---|---|---|
|Main loop|agent, agent-loop, tools|yes|yes|agents, agent/pre-step, agent/turn-stopping, agents.create/resume|10 maxParallelToolCalls|only concurrency-safe calls overlap, exclusive barriers apply|
|Delegation|subagent, tool-subagent, subagent-{spawn,fork}-in-process|yes|yes|`subagent` → spawn, `subagent_fork` → fork|depth 1, maxActiveSubagents 8|tree shares slots, no queue, 0 depth disables inherited calls|
|Presets|agent-preset-registry|yes|registry only|agentPresets, optional `agent_preset` enum|no preset rows or model selection in this profile|fork inherits, only spawn can select independent preset|
|Messages|tool-subagent-control|yes|yes|send_message, subagent/start and end, subagent/catalog|interrupt false|parent must be online to receive settlement, activation only returns a name|
|Shell|tool-bash, shell-env|yes|yes|bash|bash-sandbox|session policy applies|
|Web|tool-web, web|yes|yes|web_search, web_fetch|route-dependent, HTTP fetch|credentials/network unverified|
|Computer Use|computer-use|yes|no|plugin tools when mounted|absent base row|requires desktop environment|
|Timeline|timeline|yes|no|timeline_tree, timeline_tasks, timeline_read, timeline_pull, timeline_reply|replaces Todo by default on enable, reminder after 24 iterations|use visible tools, otherwise context plan. Base tool-todo supplies todo_write|
|Restart|session-auto-resume|yes|no|native continuation via sessionController|resume settled, ask unsettled, 60s, concurrency 2|requires Host dependencies, ordinary sessions only|
|Auto Review|experimental-auto-review|yes|no|permission mode auto|explicit selection|reviews pending actions, cannot certify results|
|Ralph|experimental-ralph-bundle, tool-ralph|yes|no|ralph(objective,maxRounds?)|default ceiling 256|explicit human request, foreground|
|Session Search|experimental-session-search|yes|no|plugin search|optional layer|no base activation|
|Inspector Profile|experimental-inspector-profile|yes|no|separate profile|optional|no base activation|
|Codex, Claude Code|subagent-codex, subagent-claude-code|no|no|provider-specific tools|source checkout only|never infer from source availability|
|MCP, connectors|mcp-resources, mcp-manager, plugin manager|yes|resources only in base|tools.getAll(agent), live plugin registrations|profile and account dependent|no assumed authorized server|
|Validation|tools, schemastery|yes|yes|defineTool, InferArgs, validateArgs, validateJsonSchemaValue|native schemas|TypeSafe judge is optional external approval assistance|
|Persistence|session-data-persisted, session-query, dsh-pi SQLite|yes|yes|session/event, snapshotEvents, inbox, projections, compaction checkpoints|bundle disables JSONL|unknown tool outcomes must be reconciled|
|Policy|permission-presets, user-approval, tools|yes|yes|tools/pre-execute, guard, tools/execute, tools/result|read-only and workspace-write ask, full access never|agent-scoped masks, user overrides and approval answerers apply|
|Terminal|dsh-pi terminal and pi-tui|yes|yes in TTY|agent/assistant-stream, session/event, replay|fullscreen drag selection, optional inline scrollback, attachment editor|terminal-dependent clipboard support|

Both native delegation tools require string `description` and `prompt`, optional `name` (lowercase letter then lowercase letters, digits or hyphens, ≤32, excluding lead). Optional `provider`, `model`, `reasoning_effort` and preset fields depend on the actual schema. The tool uses `startActivation` with parent delivery. `/supervisor` separately awaits caller-delivered results. It cannot provide the asynchronous autonomous path.

## ADR-ORCH and phased acceptance

Keep the existing plugin boundary across frontends. No changes to DSH, profile selection, optional plugin state, credentials, transport or persistence. Protect unrelated launcher/OMP work. Existing keyword hints and manual fan-out lack validated plans, a verification gate, recovery reconciliation and a compact child view.

|Requirement|Migration order and ownership|Acceptance evidence required|
|---|---|---|
|REQ-1 decisions|P0 static prompt, native typed contracts and policy in host|invalid decisions, denied tools and unavailable providers rejected, simple queries direct|
|REQ-2 delegation|P0 Main Agent submits a bounded plan and calls existing tools, then verifies results|activation distinct from settlement, evidence-backed aggregation|
|REQ-3 coordination|P1 derive state from DSH session and Timeline, gate dependencies and ownership|parallel and dependent cases, blockers, disabled Timeline|
|REQ-4 recovery|P1 reconcile native child logs and pending calls on restore|undelivered result and duplicate prevention tests|
|REQ-5 presentation|P1 extend existing terminal components and event projection|live, replay, history, attachments, PTY|
|REQ-6 evaluation|P2 select visible capabilities and routes, compare direct vs delegated work|focused integration, timings, quality and reliability with limitations|

## Operating the host extension

No slash command is needed. The Main Agent can answer directly, request clarification or approval, propose a native tool call, or submit a graph via `dsh_decide`. The ordinary response path has no extra model invocation. A local provisional intent is refined by the model's structured proposal. `dsh_dispatch` starts one eligible wave in the current DSH tool step. `yield: true` closes the turn when there is no independent work left. Parent notices wake DSH. `dsh_assess` checks settlement, evidence and acceptance before downstream work or Timeline completion. Uncertain operations are never replayed by the extension. After a restart inspect the outcomes, and use explicit task IDs to continue assignments from an earlier request.

- Configure `orchestration` and `delegationBudget` on the host row. No changes to plugin installation or account authorization are required. The native registry must expose the delegation tool to the Main Agent. Program-only tools cannot be invoked as root tools.
- With orchestration enabled, the Main Agent considers delegation for independent work. Native names such as `subagent` and `subagent_fork` select a backend in `dsh_decide`. Only `dsh_dispatch` starts children. The prompt lists the current worker tools. For a read-only review, include `files: []`, `dependencies: []` when independent, a priority, restrictions and matching required and allowed tools. The Main Agent runs shell checks. Correct rejected proposals before dispatching.
- The worker tool allowlist covers scoped local `edit`/`write`, `read`, `read_image`, `grep`, `glob`, `web_search`, `web_fetch` and the read-only `skill` loader. The parent keeps shell, integration and approvals. Native Sandbox and tool policies remain authoritative. Host guards cannot enforce the internal operations of an external provider. Do not treat a worker prompt or a file assignment as an OS sandbox.
- Model selection follows the tool schema and DSH route policy. If the model identifies equally suitable alternatives, the host uses the existing `~/.dsh-pi/pricing.json` table and switches only when both prices are known and neither rises. Without price or route data, retain the primary selection or inherit the native default.
- Timeline's `timeline_tasks` schema has no writable priority field. Main Agent suggestions appear in notes and order the wave; the native projection's user priorities win. The plugin owns persistence and Todo masking. Session Auto Resume also needs the Session Controller and its host dependencies. A base-only terminal can resume explicitly without that layer. Auto Review is an execution policy, not a correctness checker. Ralph, Inspector, Search, Computer Use, MCP and external providers are not enabled by this upgrade.
- Recovery compares uncertain calls by tool, normalized JSON structure and supported idempotency keys. It cannot prove equivalence for rewritten commands or remote operations without receipts. Independent verification requires successful later Main Agent calls, matching criteria copied verbatim, and for edits a read per file plus distinct diff and test call IDs. Background bash jobs count when settled successfully with exit code 0 and may be cited by call ID or job ID. Semantic relevance and conflict resolution are still Main Agent judgments.

## Opt-in swarm admission

`swarm.enabled` is false by default. When enabled, `dsh_dispatch` still validates the plan through `dsh_decide` and launches only native delegation tools, but each ready wave passes through the host resource gate (`src/orchestration/swarm/`): the active concurrency window starts at `initialConcurrency` and grows by at most one slot per normal-pressure round up to `maxActiveAgents`, bounded by native capacity and the indexed `readyQueueSize`. Each admitted forecast reserves memory using the documented formula and conservatively charges one model-request slot for the active child until its native settlement releases the lease; failed activations release their reservations immediately. A wave blocked by pressure, sampling or pools returns a `waiting` receipt instead of a tool failure. Pressure samples come from process RSS; invalid samples stop new admission, and paused/emergency states refuse ordinary work until pressure recovers or an audit acknowledges emergency recovery. Cross-window lease sharing, per-tool pool leases, route backoff and wired streaming tool outputs remain design work recorded in the swarm chapters.

## Evidence and limitations

EVIDENCE-ORCH · local-only · implementation: host extension and terminal · verification passed for the cases below · evidence valid for input digest `49a6c01168a9657507c1a77a09fa19646bf19f46cdebbfa12b70f24d97f151b0`. Node 26.15.0 on Linux x64. From the repository root, 2026-12-15 15:58:57–15:59:34 UTC, expected and actual exit 0. The local manifest and exact argument vectors are in `.dsh-pi/orch-evidence.json`; the focused test log is `.dsh-pi/orch-results.log`.

- `bun run build` and `bun x tsc -p tsconfig.test.json` passed. Manifest and dry-run packaging checks passed.
- `bun test --timeout 120000` on the focused host, orchestration, recovery, terminal and bridge files passed 188 tests. The selected `test/app-boot.test.ts` and `test/omp-integration.test.ts` PTY/headless cases passed 10 tests, none skipped. Run `bun test --timeout 120000 -t 'native Auto Resume|native orchestration PTY' test/app-boot.test.ts` after building to repeat the two orchestration integrations.
- The integration uses an isolated profile and scripted local SSE model with the actual rc.2 Host, tool policies, SQLite persistence and terminal. The first two workers must reach the provider before either gets its answer; the third requires both verified prerequisites. The enabled case checks the durable tree and its three leaves. Separate negative controls reject a missing tool, a worker write and premature Timeline completion. A real process exit after a write but before recording the result exercised Session Auto Resume. The next host denied a duplicate and retained an external edit (1/1 restart scenario). Four recovery tests additionally cover missing, interrupted, running, queued and undelivered children and stale task observations. This is scenario coverage, not a statistical uptime estimate.

|Three-file comparison|Model requests|Estimated request tokens|Elapsed ms|Both workers reached provider ms|First wave returned ms|Values correct|Successful children|
|---|---:|---:|---:|---:|---:|---:|---:|
|Direct|3|36,337|165|—|—|3/3|—|
|Delegated, Timeline|20|254,369|753|93|134|3/3|3/3|
|Delegated, context plan|16|177,590|493|104|167|3/3|3/3|

Elapsed is one local run from first model request to rendered final answer. Wave timings start at dispatch and end at the scripted provider, not at final aggregation. Token figures use DSH `estimateContent` on serialized requests, not billed usage. The extra 17 model requests with Timeline bought no quality gain on these short reads. Prefer direct execution there. A separate controlled gate evaluation accepted one valid assessment and rejected 12 invalid cases: conflict, absent proof, missing output, incorrect or incomplete work, weak evidence, unmet criterion, blocker, failed or stale check, pending or failed execution. A completion-only rule classified 3/13 correctly, versus 13/13 for the verification gate. These are policy decisions on labeled evidence, not a measure of a model's ability to discover errors.

Separately, five synthetic requests were sent to the evaluation host's live `smol` model with the Main Agent instructions, a tool inventory and the proposal schema. The final compiled validator accepted all five original outputs: direct question, coding tool choice, two clarifications (ambiguous goal and missing research attachment), and a three-way read-only monorepo audit. The latter plan passed capability and graph checks and yielded three ready assignments. This was a proposal-only exercise, separate from the scripted end-to-end Host test.

No production model route, remote desktop, external vendor agent, production connector or user credential was exercised. General decomposition quality, billed token savings and speedups on larger projects are unestablished. The terminal cannot distinguish wheel-generated arrows from physical ones or verify a specific emulator's native clipboard behavior from PTY bytes alone.
