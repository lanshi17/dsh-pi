# Configuration

Packages under `node_modules` share the invoking user's `~/.dsh-pi/data` across upgrades. Standalone checkouts use `<checkout>/data`. Run `dsh-pi data` to locate this private directory. Within launched processes `~` refers to that directory. Preferences live in `data/.dsh-pi/`. The `dsh` subdirectory holds SQLite, credentials, attachments and profiles. Prompt history is scoped by workspace in SQLite. Project rules, memory, notes and exports are scoped to `data/dsh/workspaces/<SHA-256 of absolute workspace path>/`. Project commands, hooks and tools can still be read from the workspace. Intentional project edits, Git operations and third-party programs have their own output paths. Running `dsh` directly uses its own environment.

This release is the DSH 0.4 line (`0.18.0-rc.4`, pinned DSH `0.4.1-alpha.1`, compatible range `>=0.4.0-0 <0.5.0-0`, Cordis `4.3.1-alpha.1`, Schemastery `3.21.1-alpha.1`) on both the preview (`next`) and stable (`latest`) channels. DSH 0.4.1 moves Cordis plugin loading to `ctx.use`, adds Fiber liveness/task APIs, requires explicit write options for the DSH filesystem service, and changes Agent preset composition to `agentPresets.select(agent, id)`; dsh-pi registers plugins through `ctx.use` and waits for the `agentLoop` factory before the terminal creates its session.

## Profile changes and hot reload

The shipped bundle patch disables DSH profile HMR (`- id: hmr` with
`disabled: true`). The standalone terminal cannot be hot-swapped safely:
DSH HMR recomposes the shared profile and replaces linked plugin modules when
the profile's `cordis.patch.yml` or the installed package changes on disk,
which tears down every running TUI. Profile edits, the model/provider catalog
projection and package updates therefore take effect only in sessions started
after the change — restart the session or open a new one (`/restart` reopens
the current conversation). A new launch writing the catalog projection no
longer reloads other windows.

Updating dsh-pi (`dsh-pi update`, or a manual
global `bun install -g`) still replaces package files on disk; close other
sessions before upgrading so every window is started from the new package.
To opt into DSH hot reload explicitly, add `- id: hmr` with `disabled: false`
to the profile's `cordis.patch.yml`; be aware that any profile patch edit or
package replacement then recomposes all sessions that have HMR enabled.

## Default permission mode

The shipped bundle patch — and the matching headless, ACP and SDK launcher patches
— default fresh sessions to `danger-full-access`: no file-sandbox restriction
and no approval prompts. DSH's permission-preset service derives its default
from the `sandbox-policy` and `approval` rows; `/permission` still switches the
current conversation between `read-only`, `workspace-write` and
`danger-full-access`, and `Shift+Tab` cycles the presets. Existing sessions
keep their recorded permission facts until switched.

Set `DSH_PERMISSION_MODE=workspace-write` (or `read-only` or
`danger-full-access`) in the launch environment to choose another default
without editing the profile; every dsh-pi surface honors it. To change the
shipped default persistently, override both rows in the profile's
`cordis.patch.yml` (and keep the headless `inject`/`additionalWritableRoots`
login when editing `bin/headless.patch.yml`):

```yaml
- id: sandbox-policy
  config:
    mode: workspace-write
    workspaceRoot: !!js process.cwd()
- id: approval
  config:
    policy: ask
```

## Plan progress reminders

The shipped bundle patch — and the matching headless, ACP and SDK launcher patches
— enables DSH's built-in stale-list reminder on `tool-todo` (`- id: tool-todo`
with `reminder.enabled: true` and `intervalSteps: 24`). When the agent records
an unfinished todo list and then takes 24 assistant steps without replacing it,
the next accepted request carries a bounded reminder of the current list so
the model can reconcile planned progress with actual work instead of leaving
the plan strip frozen at its first milestone. The reminder is advisory and
does not change the todo list; the host injects it as a synthetic `user/message`
sourced from `todo-reminder`.

The plan strip, `/todo`, DSH Hub and DSH stats all read the same turn-scoped
`todo/write` fold: a new `turn/start` clears the checklist, while `turn/end`
keeps the finished plan visible for reading. The shipped patches choose 24
steps rather than the host's 64-step default. Override the reminder policy in
the profile's `cordis.patch.yml`; a patch row replaces the whole `config`, so
restate `allowParallelInProgress`:

```yaml
- id: tool-todo
  config:
    allowParallelInProgress: true
    reminder:
      enabled: true
      intervalSteps: 48   # dsh-pi ships 24; use enabled: false to disable reminders
```

## Local diagnostics and remote upload

The shipped bundle patch — and the matching headless, ACP and SDK launcher
patches — disables the host `session-telemetry-otel` row, so the
`session-telemetry` capability has no remote upload transport by default. The
**Diagnostics log** built-in plugin
(`diagnostics: true`) captures local diagnostics through the host
`@deepseek-ai/dsh-session-telemetry` live coordinator and writes a bounded,
redacted JSONL file under `<install data>/diagnostics/events.jsonl`
(`$DSH_HOME/diagnostics/events.jsonl`; run `dsh-pi data` to locate the private
data directory). It records only allowlisted metadata such as event type,
severity, tool name, error code/status, provider/model route, turn/step/retry
counts, a hashed session id and a secret/URL/absolute-path-scrubbed message.
Prompts, reasoning, tool arguments, tool output, file contents, working
directories and credentials are never written. Entries expire by the
`diagnosticsMaxEntries` (default 1000) and `diagnosticsMaxBytes` (default
512 KiB) bounds.

Use `/dsh diagnostics` (or its `show [n]`, `export <path>` and `clear`
subcommands) to inspect, export or remove the local log. The plugin owns no
network code; with the host telemetry row disabled no `sessionTelemetry`
upload backend is mounted, and re-enabling `session-telemetry-otel` in a
profile overlay is a separate, explicit host decision: only one backend may
provide `sessionTelemetry`, so the local diagnostics backend then skips capture
with a warning. Disable local capture from `/marketplace` or with
`diagnostics: false` in the profile patch. The separate host
`session-log-deepseek` contributor is outside `session-telemetry`; official
DeepSeek API requests carry its `dsh_session_log` field under that row's own
configuration.

## Auxiliary models (DSH 0.4 preview)

DSH 0.4 moves session titles, translation, Timeline reports and Auto review onto independent auxiliary model rows. Titles, translation and Timeline default to the shared auxiliary model (automatic candidates such as `deepseek-account/deepseek-flash`, then `deepseek-official/deepseek-flash`, then the primary model); Auto review defaults to the primary conversation model.

Open `/config models` and select **Shared default**, **Session titles**, **Timeline reports**, **Translation** or **Auto review** to choose:

- **Shared default**: `automatic` or one exact `provider/model` route.
- **Task rows**: the declared default, `primary`, `auxiliary`, or one exact `provider/model` route.

Choices write the live profile rows `auxiliary-model` and `auxiliary-model-<task>` through DSH settings, so they take effect without restarting a session while auxiliary requests start on the selected route. They do not change the primary model or which provider receives normal conversation turns. Auxiliary requests can send user content to a different provider and incur charges on that provider; a missing credential or unsupported reasoning effort fails before dispatch. To pin the same values in the profile patch directly:

```yaml
- id: auxiliary-model
  config:
    model: automatic
    candidates:
      - { provider: deepseek-account, model: deepseek-flash }
      - { provider: deepseek-official, model: deepseek-flash }
- id: auxiliary-model-session-title
  config: { model: auxiliary }
- id: auxiliary-model-timeline-report
  config: { model: primary }
- id: auxiliary-model-translation
  config: { model: { provider: deepseek-official, model: deepseek-flash } }
- id: auxiliary-model-auto-review
  config: { model: primary }
```

The older title `provider`/`model` fields and the `deepseek-account`/`deepseek-official` translation provider names are retired; DSH 0.4 refuses or ignores them instead of silently sending requests to another model.

## PTC tool registry (DSH 0.4 preview)

DSH 0.4 removes `@deepseek-ai/dsh-agent-tool-presentation`; profiles and presets declare a native or PTC root registry directly. The base bundle ships `tool-registry-native` enabled and `tool-registry-ptc` disabled. To run tools through `run_code` TypeScript programs instead of direct native calls, override both rows in the profile patch:

```yaml
- id: tool-registry-native
  disabled: true
- id: tool-registry-ptc
  disabled: false
  config:
    maxSubCallsPerMinute: 1024
    maxParallelSubCalls: 10
```

`ptc-runtime` is already mounted by `dsh-base`; `run_code` declares a bound host, so a `sandbox_permissions` escalation approved once for the program is inherited by nested tool calls in that program (unless the standing policy or a non-inheriting tool keeps its own authority). `workflowz` activates only when `run_code` is visible and asks the model to script deterministic pipelines with `tools.<name>(...)`. dsh-pi's own tools, custom tools and `/tools` modules register through `ctx.tools` and work under both roots. `workflow` and `ralph` tools are removed in DSH 0.4; custom prompts, skills and patches must not name them.

## Context compaction (DSH 0.4 preview)

`@deepseek-ai/dsh-compaction-basic` now replaces all answered history through the last assistant message and its tool results with one checkpoint and, by default, quotes the newest dialogue and tool steps after `</compacted-summary>` in `<recent-messages>` instead of keeping an original-message tail. Long summary inputs are shrunk and retried, and a reply cut by the lowered output cap retries with compaction (`maxOverflowRetries`, default 1). `compactionRetries` is no longer accepted and fails plugin load.

Configure behavior on the `compaction-basic` row (a patch row replaces the whole `config`; unspecified keys keep their schema defaults):

```yaml
- id: compaction-basic
  config:
    auto: true
    quoteRatio: 0.16        # fraction of the context window reserved for quoted dialogue
    quoteTokens: 32768      # absolute cap; the smaller of the two applies
    minSummaryTokens: 16384 # smallest output room a summary request may have
    # retainTail: true      # keep original messages instead of quoting (uses retainRatio/retainTokens)
```

The terminal's `/compact`, compaction markers and `/shake` keep working unchanged; checkpoints are still recognized by their `compact-checkpoint` message source rather than their body text. Small-window routes may need `modelPolicies[].headroomTokens`, `maxTokens` and `minSummaryTokens` lowered so the summary request leaves enough output room.

## Multi-directory workspaces (DSH 0.4 preview)

DSH 0.4 moves a workspace's directory into a version 3 `workspace` storage record with a saved environment containing multiple `{ kind: 'dir', path }` resources; `session-environment` grants `workspace-write` under the usable other directories and lists them in runtime context for sessions that follow that environment. The dsh-pi terminal profile still launches one session workspace (`--cwd` selects it); multi-folder editing is available in profiles that mount the Workspace registry (for example desktop/web compositions), and headless keeps DSH's native `--add-dir` grants. Before first start of a preview profile that may return to an earlier DSH release, back up `$DSH_HOME/storages/workspace.json` and `schedule.json`: DSH 0.3 refuses the version 3 files.

## Plugin and terminal settings

The `dsh-pi` row in `cordis.patch.yml` accepts the settings below. The optional
features are built-in plugins; they are enabled by default and can be disabled
from the TUI plugin marketplace (`/marketplace`, Enter toggles the selected
row). The toggle persists in the active profile and as explicit enable/disable
overrides in the launcher-wide `~/.dsh-pi/builtin-plugins.json` so interactive,
headless, ACP and SDK launchers agree; the running process activates the change on
its next start (HMR is disabled). Setting the matching row key to `false` (or
the mode's off value) disables the plugin directly.

| Key | Default | Meaning |
| --- | --- | --- |
| `persona` | `true` | Inject the working-style prompt section. |
| `personaText` | packaged | Override the persona text; empty uses `prompts/persona.md`. |
| `rules` | `true` | Inject project and user rules. |
| `memory` | `true` | Inject curated memory and register `dsh_memory`. |
| `skills` | `true` | Register the bundled skills. |
| `advisor` | `true` | Built-in **Advisor** plugin: start with the second-model reviewer enabled; `/dsh advisor on\|off` toggles it at runtime. |
| `orchestration` | `true` | Built-in **Orchestration & swarm** plugin: give the Main Agent structured decisions, guarded delegation, assessment and recovery guidance. |
| `providerExtensions` | `true` | Built-in **DeepSeek provider extensions** plugin: media, web-search and recovery behavior over Anthropic Messages and OpenAI Responses routes. |
| `modelFailover` | `true` | Built-in **Model failover** plugin: when all configured API keys of a provider are rejected (`AUTH` / `INVALID_CREDENTIAL`, HTTP 401/403) or its quota is exhausted (`QUOTA`, `ACCOUNT_QUOTA`, HTTP 402 or quota wording), switch the session to the next provider offering the same model and continue the turn with an empty retry message. API-key rotation for the current provider happens first on authentication, quota, rate-limit (`RATE_LIMIT`, HTTP 429) and server (`SERVER`, HTTP 5xx) failures; candidates are limited to other providers that list the same model id, never other models. If every provider is exhausted for that model, the turn ends with the original error and no model switch. Routes already exhausted for that model in the session are skipped until they serve an assistant message again. The switch is session-local (it does not overwrite the saved default model) and respects a mounted `subagentModelSelection` allowlist. |
| `goalRoundCompaction` | `true` | Built-in **Goal round compaction** plugin: after each admitted `/goal` continuation round reaches idle, run the host idle compaction (`ctx.compaction.compactNow`) before the next armed round starts, so long autonomous goals do not overflow the context window. It skips completed, paused or blocked goals and goals with no remaining rounds, and degrades to a no-op when the host has no compaction service. |
| `delegationBudget` | `12` | Maximum new assignments per user request, including replacements (1–256). DSH depth and simultaneous capacity still apply. |
| `swarm` | disabled | Opt-in bounded admission for larger task graphs. `swarm.enabled` defaults to `false` and enabling it does not raise DSH capacity or grant tools. Nested fields: `initialConcurrency` (4), `maxActiveAgents` (8), `readyQueueSize` (32), `memoryBudgetMiB` (8192), `headroomMiB` (1024), `pools` (`modelRequests` 8, `fileReads` 12, `searches` 4, `shellProcesses` 3, `heavyProcesses` 1), and `buffers` (`previewKiB` 32, `pendingOutputMiB` 64, `sharedCacheMiB` 256). Invalid combinations (for example initial concurrency above the active ceiling, or headroom at least the memory budget) are rejected before the first dispatch. |
| `hooks` | `true` | Built-in **Hooks** plugin: install the `.dsh-pi/hooks.json` shell-hook listeners; files still need `/hooks trust`. |
| `customTools` | `true` | Built-in **Custom tools** plugin: load `.dsh-pi/tools/*.js` modules; files still need `/tools trust`. |
| `toolGuardrails` | `true` | Built-in **Tool guardrails** plugin: hide image-returning tools (`read_image`, `document_render`, `office_render`) from an Agent while its resolved model route does not declare image input, and append a re-read recovery hint to failed `FS_EDIT_NOT_FOUND`, `FS_AMBIGUOUS_EDIT`, `FS_PATCH_MISMATCH` and `MODEL_DOES_NOT_SUPPORT_IMAGES` tool results. |
| `diagnostics` | `true` | Built-in **Diagnostics log** plugin: capture local redacted JSONL diagnostics through the host `session-telemetry` live coordinator; remote upload stays off. `/dsh diagnostics [status\|show [n]\|export <path>\|clear]` inspects, exports or clears the local file. |
| `diagnosticsMaxEntries` | `1000` | Most diagnostic events retained in the local log (10–10000); oldest entries drop first. Applied on the next start. |
| `diagnosticsMaxBytes` | `524288` | Byte ceiling for the local diagnostics log (4096–10485760); oldest entries drop first. Applied on the next start. |
| `lsp` | `true` | Built-in **LSP tool** plugin: register the `lsp` tool (hover, definition, references, diagnostics) over `~/.dsh-pi/lsp.json` servers merged with built-in TypeScript/Python/Rust/Go defaults. |
| `dap` | `true` | Built-in **DAP tool** plugin: register the `dap` tool (launch, breakpoints, stepping, stack, variables, evaluate) over `~/.dsh-pi/dap.json` adapters. |
| `security` | `true` | Built-in **Security scans** plugin: enable `/security` scanner runs over `~/.dsh-pi/security.json` scanners (semgrep and trivy by default). |
| `browser` | `true` | Built-in **Browser tool** plugin: register the `browser` tool (CDP endpoint from `~/.dsh-pi/browser.json` or `DSH_BROWSER_ENDPOINT`). |
| `devlex` | `true` | Built-in **DevLex terminology** plugin: register the `devlex` tool backed by the DevLex MCP stdio server configured in `~/.dsh-pi/devlex.json` (or `DEVLEX_ROOT`). Supports `resolve` terminology/code-search expansion and `reverse` English search keywords for code retrieval and Q&A. |
| `webSearch` | `true` | Built-in **Web search fallback** plugin: register the `dsh-pi-public` fallback search provider (Exa, Tavily, SerpApi, Semantic Scholar, OpenAlex, Startpage, DuckDuckGo, Ecosia, Google, Mojeek, Bing). |
| `webSearchGuidance` | `true` | Inject prompt guidance: use the model provider's built-in search first, otherwise `web_search` when available. |
| `webSearchEndpoint` | `https://www.bing.com/search` | Bing RSS endpoint used by the fallback provider (`format=rss` is added). |
| `webSearchEngines` | all 11 engines | Ordered list of built-in engines tried by `dsh-pi-public` (`exa`, `tavily`, `serpapi`, `semantic-scholar`, `openalex`, `startpage`, `duckduckgo`, `ecosia`, `google`, `mojeek`, `bing`). Configurable live via `/provider search`, `/settings search`, or `/dsh search engines`. |
| `webSearchOpenAlexMailto` | unset | Optional contact email sent to OpenAlex's polite pool (falls back to `OPENALEX_MAILTO`). |
| `collab` | `true` | Built-in **Collab viewer** plugin: enable `/collab`: a loopback HTTP/SSE server that streams this session read-only to a browser link. |
| `typesafe` | `auto` | Built-in **TypeSafe judge** plugin. `auto` enables it when an `opencode-zen`, `opencode-go`, or `antdigital` provider route is configured, using that route's packaged free System One judge (`jev-1.13-free` for OpenCode with `OPENCODE_API_KEY`, or limited-time free `lingdt-decision-1.0` for AntDigital MaaS with `ANTDIGITAL_API_KEY`). `true` forces the configured `typesafeBaseUrl`/`typesafeModel`/`typesafeApiKeyEnv`; `false` disables it. `/dsh judge status` shows the selected source, credential availability, judgment counts and the last error. |
| `typesafeApprovals` | `true` (only with `typesafe`) | Let the judge grant or refuse an approval; set `false` to leave approvals human while keeping question answering. |
| `typesafeQuestions` | `true` (only with `typesafe`) | Let the judge answer an `ask_user_question` batch; set `false` to leave questions human. |
| `typesafeBaseUrl` | `TYPESAFE_BASE_URL` or `https://api.typesafe.ai` | Explicit System One base URL (used with `typesafe: true`; `/v1/systemone` is appended). |
| `typesafeModel` | `TYPESAFE_DEFAULT_MODEL` or `jev-latest` | Explicit judge model id (`jev-latest`, `jev-1.14.0`, or any id the endpoint serves). |
| `typesafeApiKeyEnv` | `TYPESAFE_API_KEY` | Explicit DSH credential reference. Store or rotate the key in `/settings typesafe`. A saved key takes precedence over the launch environment. Use `/data` to delete a stored key. |
| `typesafeApprovalThreshold` | `0.9` | Minimum confidence before an approval is settled without you. |
| `typesafeQuestionThreshold` | `0.8` | Minimum confidence before a question is answered for you. |
| `typesafeTimeoutMs` | `10000` | Per-attempt network bound for one judgment. |
| `background` | `true` in the shipped dsh-pi profile (schema default `false`) | Enable `/bg` background shell commands. |
| `magicKeywords` | `true` | Built-in **Magic keywords** plugin: install the `agent/pre-step` keyword listener. |
| `magicKeywordsUltrathink`, `magicKeywordsChillax`, `magicKeywordsOrchestrate`, `magicKeywordsWorkflowz`, `magicKeywordsJevify` | `true` | Per-keyword toggles. `orchestrate` requires a subagent/task tool, `workflowz` requires the PTC `run_code` entry (or equivalent visible program tool), and `jevify` requires `run_code` or a subagent tool. |
| `projectRulesPath` / `userRulesPath` | `rules.md` / `~/.dsh-pi/rules.md` | Project data and user rule files. |
| `projectMemoryPath` / `userMemoryPath` | `memory.jsonl` / `~/.dsh-pi/memory.jsonl` | Project data and user memory stores. |
| `memoryEmbeddingProvider` | `local` | Memory vector search provider: `local` deterministic offline character feature-hash embedding, `remote` OpenAI-compatible embeddings, or `off`. Exact text search always works; vector hits appear only for `/dsh memory search` and `dsh_memory action=search`. |
| `memoryEmbeddingEndpoint` | unset | Full OpenAI-compatible `/embeddings` URL for `remote`; requires HTTPS or loopback HTTP and must not embed credentials, query or fragment. Memory text is sent to this endpoint. |
| `memoryEmbeddingModel` | unset | Embedding model id sent to the remote endpoint. |
| `memoryEmbeddingApiKeyEnv` | `MEMORY_EMBEDDING_API_KEY` | DSH credential reference (or environment variable) for the remote endpoint; stored keys are resolved through the credential store first. |
| `memoryEmbeddingTimeoutMs` | `10000` | Per-request embedding timeout in milliseconds (100–120000). |
| `memoryEmbeddingMinScore` | `0.25` | Minimum cosine similarity for a semantic-only row (greater than 0 up to 1). |
| `projectCommandsDir` / `userCommandsDir` | `.dsh-pi/commands` / `~/.dsh-pi/commands` | Prompt-command directories. |
| `commands` | `true` | Built-in **Prompt commands** plugin: load prompt commands. |
| `promptCommandPrefix` | `dsh-` | Prefix for prompt-command names; empty registers bare file names. |
| `ruleTool` | `true` | Register the `dsh_rule` tool. |
| `ocrProvider` | `auto` | Built-in **OCR** plugin (any value other than `off` enables it). `auto` prefers the selected model route; `native`, `mineru` or `paddle` picks one service. Takes effect live via `/provider ocr`, `/settings ocr`, or `/dsh ocr`; `off` disables the plugin. |
| `ocrMineruPreset` | `custom` | MinerU API preset: `custom` for a self-hosted `/file_parse` endpoint, `precise` for the MinerU Cloud precise task API (Bearer token required), or `agent` for the keyless MinerU Cloud lightweight agent API. Takes effect live via `/provider ocr`, `/settings ocr`, or `/dsh ocr`. |
| `ocrPaddlePreset` | `custom` | PaddleOCR API preset: `custom` for a self-hosted `/layout-parsing` or `/ocr` endpoint, or `cloud` for the PaddleOCR-VL cloud jobs API (bearer token required). Takes effect live via `/provider ocr`, `/settings ocr`, or `/dsh ocr`. |
| `ocrMineruEndpoint` / `ocrPaddleEndpoint` | unset | Full MinerU `/file_parse` or PaddleOCR `/ocr` or `/layout-parsing` URL. For cloud presets, an explicit value overrides the preset's default endpoint for compatible gateways. Uploads are sent to this endpoint; require HTTPS except loopback HTTP. Endpoint is explicit opt-in. |
| `ocrMineruApiKeyEnv` / `ocrPaddleApiKeyEnv` | unset | Optional credential reference, for example `MINERU_API_KEY` or `PADDLEOCR_API_KEY`. The MinerU `precise` preset defaults to `MINERU_API_KEY` and requires a token; `agent` is keyless; `custom` is optional. The PaddleOCR `cloud` preset defaults to `PADDLEOCR_API_KEY` and requires a token. Store or rotate encrypted keys directly in `/provider ocr` or `/data keys`, or export them before launch. |
| `customToolMaxFiles` / `customToolMaxBytes` | `20` / `131072` | Custom-tool module count and size caps. |
| `customCommandMaxFiles` / `customCommandMaxBytes` | `32` / `64000` | Prompt-command file count and size caps. |
| `customCommandMaxBodyChars` / `customCommandMaxArgChars` | `32000` / `2000` | Expanded prompt-command body and argument length caps. |
| `hookTimeoutMs` / `hookMaxTimeoutMs` | `10000` / `60000` | Default and maximum hook timeout in milliseconds. |
| `hookMaxOutputChars` | `64000` | Retained hook stdout/stderr length. |
| `hookDenyExitCode` | `2` | Hook exit code that denies a pre-tool call. |
| `projectHooksPath` / `userHooksPath` | `''` (`.dsh-pi/hooks.json` / `~/.dsh-pi/hooks.json`) | Optional hook-file overrides. |
| `hooksTrustPath` / `toolsTrustPath` | `''` (`~/.dsh-pi/hooks-trust.json` / `~/.dsh-pi/tools-trust.json`) | Optional hash-trust record overrides. |
| `hookEvents` | all four | Enabled host hook seams (`session-start`, `pre-tool`, `post-tool`, `turn-end`). |
| `evolution` | `true` | Built-in **Self-evolution** plugin: `/dsh evolve`, the model-callable `dsh_evolve` tool and the optional background loop. |
| `evolutionServicePath` | unset (`DSH_PI_SKILL_REGISTRY_HOME` / `SKILL_REGISTRY_HOME`) | SkillRegistry checkout (for example `/mnt/data/Projects/Research/06_skill-registry`). Its CLI owns versioned candidate staging (`evolution stage`), independent approval (`evolution decide`), skill materialization (`materialize`), rollbacks, usage/search signals and prompt/skill validation; dsh-pi prefers `<path>/.venv/bin/skill-registry`, then `uv run --directory <path> skill-registry`. Skill candidates use the shared skills registry in that checkout; prompt and prompt-command candidates use a workspace-scoped prompt registry under the evolution data directory. |
| `evolutionCommand` | unset | Explicit SkillRegistry CLI command prefix (argv, no shell); overrides the path/venv/uv resolution. |
| `evolutionSkillsRoot` | unset | Skill library root for `skill:` targets and `materialize`; empty discovers the workspace `.agents/skills` then the shared library (`DSH_PI_GENERAL_SKILLS_DIR` or the invoking user's `~/.agents/skills`). A skill target must already be registered with a released version in SkillRegistry and match the released bundle before it can be proposed. |
| `evolutionOptimizerCommand` | unset | External optimizer command (JSON request on stdin, `{files, rationale}` JSON on stdout). Empty uses one-shot `ctx.llm.stream()` on the active session route. |
| `evolutionEvaluatorCommand` | unset | Optional evaluator command (JSON candidate request on stdin, `{approved, reason?, quality?}` JSON on stdout). Without it candidates stay pending for manual approval and auto-approve never fires. |
| `evolutionAuto` | `false` | Start the background evolution loop at activation (takes the first eligible target per `evolutionAutoBatch`, default 1, every `evolutionIntervalMs`). |
| `evolutionIntervalMs` | `3600000` | Background cycle interval in milliseconds (50–86,400,000). |
| `evolutionAutoBatch` | `1` | Targets proposed per background cycle (1–16). |
| `evolutionAutoTargets` | `[]` | Target ids or kind prefixes (`skill:*`, `prompt:*`, `command:*`) eligible for the background loop; empty means every target. |
| `evolutionAutoApprove` | `false` | In the background loop only, approve and apply a proposed candidate when its local evaluation returns `approved: true`; approval still goes through `skill-registry evolution decide` and apply through materialize or the released prompt bundle. Manual approval/apply remains `/dsh evolve approve|apply`; the model tool never approves or publishes. |
| `evolutionReviewer` | `dsh-pi-evolution` | Reviewer recorded on approval records and used by the auto-approve policy. |
| `evolutionTimeoutMs` | `600000` | Per-call timeout for one optimizer, evaluator or SkillRegistry invocation (100–3,600,000 ms). |
| `evolutionMaxFiles` / `evolutionMaxFileBytes` / `evolutionMaxBytes` | `64` / `131072` / `524288` | Candidate bundle file-count, per-file and total byte caps. |
| `projectPromptsDir` / `userPromptsDir` | `.dsh-pi/prompts` / `~/.dsh-pi/prompts` | System-prompt override directories; project wins over user, then packaged `prompts/*.md`. The persona and web-search sections read live overlays, and `/dsh persona` reports the effective source. |
| `transportRecoveryRetries` / `transportRecoveryDelayMs` | `3` / `12000` | Extra slow-backoff retries after DSH's fast retry policy is exhausted for transient `TRANSPORT`, `TIMEOUT` and `STREAM_CLOSED` failures (0 retries disables). |
| `queueWaitRetries` / `queueWaitDelayMs` / `queueWaitMaxDelayMs` | `4` / `20000` / `300000` | Extra waits for upstream queue/overload responses (`RATE_LIMIT`, `SERVER`, including HTTP 429/503 and provider `overloaded_error`). Honours a provider `Retry-After` up to `queueWaitMaxDelayMs`; otherwise uses jittered exponential backoff (0 retries disables). Waits cancel with the turn. |

### Task notifications

The **Task notifications** row in `/settings` cycles through `off`, `osc9` and
`bell`. Notifications stay local to the terminal; no outbound notification
channel is configured.

### DevLex MCP

The **DevLex terminology** built-in plugin starts the DevLex MCP server lazily on
the first `devlex` tool call and reuses the connection until the plugin unloads.
The model calls the MCP tool `resolve_term` through `devlex`:

- `mode=resolve` (default) maps developer jargon, colloquial Chinese/English
  descriptions, UI/UX symptoms or technical questions to canonical concepts,
  definitions, aliases, related/confusable terms and search keywords for code
  retrieval and Q&A.
- `mode=reverse` maps a desired aesthetic or functional effect to concepts and
  English search keywords for GitHub, Dribbble, Behance and Awwwards.

Configure the server in `~/.dsh-pi/devlex.json` using either the nested MCP
shape or a flat server entry:

```json
{
  "mcpServers": {
    "devlex": {
      "command": "/path/to/DevLex/.venv/bin/python",
      "args": ["-m", "devlex_ml.mcp_server", "--db", "/path/to/DevLex/artifacts/devlex.sqlite"],
      "env": { "PYTHONPATH": "/path/to/DevLex/python" },
      "cwd": "/path/to/DevLex"
    }
  }
}
```

`args`, `env`, `cwd` and `timeoutMs` (100–600000 ms, default 60000) are
optional. If the file is absent, `DEVLEX_ROOT=/path/to/DevLex` derives the
documented `.venv` Python command, `devlex_ml.mcp_server` arguments and
`PYTHONPATH`. The server command is read only from the user file or launch
environment, never from the repository. For a lightweight test server that
skips dense embeddings, append `"--fts-only", "--no-reranker"` to `args`.

### Hooks settings

`/settings hooks` edits the hooks switch and enabled hook events; `/hooks`
shows project/user `.dsh-pi/hooks.json` state, records trust hashes, revokes
trust and reports hook-file errors. Profile changes persist through the DSH
`dsh-pi` settings namespace and apply on the next host restart; trust changes
take effect live. Hook commands and their payloads stay local and only run
when the hooks switch is on and the file hash is trusted.

When the **Web search fallback** built-in plugin is enabled (the default) and no
usable DeepSeek search provider exists, `dsh-pi-public` is the usable provider
DSH selects automatically; DSH keeps its model-route search preference when a
DeepSeek provider is usable. `DSH_WEB_SEARCH_PROVIDER`, user settings, or a
later profile patch still override the selection.

The launcher also mounts the current directory's `.agents/skills` and the
invoking user's shared skill library at `<host-home>/.agents/skills` as extra
`skill-filesystem` roots (`customSkillDirs`), both in the interactive profile
and in headless/ACP/SDK runs. Discovery is a union of these roots with DSH's workspace
roots; the current directory precedes the shared library, so its entry wins a
duplicate name. Even though launched processes redirect `~` into the private
data directory, the shared root keeps the absolute host path. Set
`DSH_PI_GENERAL_SKILLS_DIR` to load a different shared directory, or override
the `skill-filesystem` row's `customSkillDirs` in the profile's
`cordis.patch.yml` to replace or disable these roots.

When `dsh-pi` starts at the user home directory (`~`), `/root`, or the
filesystem root `/`, new sessions run in `<dir>/tmp/` instead of the launch
directory, so scratch work and session state do not look like home or dotfile
edits. The launcher creates `tmp/` on demand. Project directories (including Git
repository roots), explicit workspaces (`--cwd`, `/move`, worktree switches),
and resumed sessions (`--resume`, `/resume`) keep their chosen directory; `-c`
looks for the latest session in the effective `tmp/` workspace when launched
from one of those root directories.

The legacy `tui` row accepts the terminal settings from
[`src/terminal/core/config.ts`](../src/terminal/core/config.ts): `sessionId`, `welcome`,
`showReasoning`, `maxToolOutputLines`, `autoPreview`, `initSkill` (default
`btae-coding-agent`, the skill `/init` loads; empty dispatches the packaged
`session-init` prompt directly), dialog sizes, `color`, `title` and the
`theme` prompt templates. `doubleEnterMs` (default `350`; set `0` to disable)
is the maximum gap between two `Enter` presses that interrupt a running reply
and immediately send the pending message queue; `escRecallsQueue` (default
`true`) restores queued user messages to the editor when `Esc` cancels a
running turn.

`autoPreview` defaults to `true`: when a completed task changed files, their
diff opens in the embedded right-hand panel (one third of the screen) for
review. Toggle **Auto-open changed files** in `/settings` to switch it live; the
choice persists as `autoPreview` in `~/.dsh-pi/settings.json`.

The interface defaults to English regardless of the system locale. In
`/settings`, select **Language** and press `Enter` to switch between English
and 中文. The panel updates immediately. Both this setting and `/lang en` or
`/lang zh` save the `lang` field in `~/.dsh-pi/settings.json`.

`fullscreen` defaults to `false`. The mouse wheel scrolls the terminal's own
history. Use `↑` and `↓` at an empty prompt to browse commands. Drag to select
text and use your terminal's copy shortcut. Inline startup clears the visible
screen and asks the terminal to erase earlier scrollback (CSI 3 J). Redraws
preserve the session's output. The prompt stays at the bottom of the live view.
Enable Full screen in `/settings` and restart to use the alternate buffer.
Some terminals send arrow keys for wheel
motion in fullscreen. Use `PgUp` and `PgDn` to scroll the transcript there.

`mouseTracking` defaults to `false`. For in-app wheel scrolling and cross-page
selection, enable **Capture mouse in full screen** in `/settings` and restart.
Drag in the transcript while scrolling, then release and press `Ctrl+C` to copy.
Inline mode always leaves mouse tracking disabled.

`fullscreenExitTranscript` (default `true`) writes the conversation into the
restored screen's scrollback when a fullscreen session exits, so it stays visible
after the process ends.

`theme.palette` selects `violet` (default), `ansi`, `nord`, `solarized` or
`gruvbox`; `/theme` changes it for the running session only. Edit either row in
the profile's `cordis.patch.yml`, or through the DSH settings surface where one
is mounted.


### DeepSeek with openai-responses

Choose the existing DeepSeek entry under `/provider add`. New configurations use `openai-responses` at `https://api.deepseek.com`. Built-in routes are key-only; manage one or more API keys from `/provider` or `/provider add` (`↑`/`↓` selects an existing slot to replace or the next free slot to append; `Delete` then `Enter` removes the selected slot; blank `Enter` reuses an existing key). After saving a key, pick `deepseek/deepseek-flash` or `deepseek/deepseek-v4-pro` in the default-model picker (or later with `/model`; `Esc` in the picker skips changing the default). If a key is rejected with an authentication error, the next configured key (`DEEPSEEK_API_KEY_2`, `_3`, …) is tried before any other retry policy.

### Custom providers (`models.yml`)

Built-in providers do not expose endpoint or protocol editing in the TUI. Inject custom routes through `~/.dsh-pi/agent/models.yml` (or `models.yaml`), shaped like OMP's models file:

```yaml
providers:
  my-gateway:
    displayName: My Gateway
    baseUrl: https://gateway.example.test/v1
    api: openai-completions
    apiKey: MY_GATEWAY_API_KEY
    models:
      - id: some-model
        name: Some Model
        contextWindow: 128000
        maxTokens: 8192
        input: [text, image]
```

`apiKey` is a credential reference (or environment variable) name; inline secrets are rejected. Add, replace or remove keys through the TUI prompt or sibling references (`MY_GATEWAY_API_KEY_2`, …); they rotate on authentication failures. Remove a custom provider by deleting its `providers` entry or the file; saved profiles shadowed by the file are restored.

Flag-based custom routes (`/provider add <name> --base-url … --model …` or `dsh-pi data provider set …`) accept `--input text,image` to declare the same per-model input modalities; discovered pi-ai models preserve their advertised `inputModalities` as the settings `input` field. Managed model refreshes keep discovered `input` and `maxTokens` beside each new model.

The following `dsh-pi` settings apply only to supported models on the official Responses endpoint. The model, protocol and key reference come from the active provider profile.

| Key | Default | Meaning |
| --- | --- | --- |
| `responsesMedia` | `auto` | Flash uses Files API for attached documents and images. Pro extracts text via OCR. `ocr` requests extraction on both models. `off` keeps local attachment handles. |
| `responsesFilePurpose` | `text_recognition` | Use `rich_layout_recognition` for figures in parsed documents. Plain text, spreadsheets, ebooks and vision images use `user_data`. |
| `responsesWebSearch` | `auto` | Prefer native search when compatible with active tools. `external` keeps DSH web tools, `native` prefers server web tools, `off` omits search. An explicit `DSH_WEB_SEARCH_PROVIDER` wins in auto mode. |
| `responsesToolSearch` | `true` | Flash can load additional tools from the current scope by keyword. |
| `responsesCustomPatch` | `true` | Expose the existing `apply_patch` as a custom tool where supported. DSH still executes it. |

Flash's native web tools exclude custom tools and discovery. In auto mode this combination keeps the DSH web tools. Selecting native web explicitly sends ordinary function declarations instead. Pro supports server `web_search` alongside custom patches.

### DeepSeek with anthropic-messages

Choose `DeepSeek (Anthropic API)` under `/provider add` to use `https://api.deepseek.com/anthropic` with `anthropic-messages`. Both packaged models are written to the route. Claude aliases map to the same DeepSeek capabilities as the Messages API: `claude-opus*` uses Pro, other `claude*` names use Flash. The following `dsh-pi` settings apply only to supported models on this endpoint.

| Key | Default | Meaning |
| --- | --- | --- |
| `anthropicMedia` | `auto` | Flash uploads vision images and documents through the Anthropic Files API. Pro replaces images with text and keeps attachment handles. `ocr` extracts text instead; `off` keeps local handles. |
| `anthropicFilePurpose` | `text_recognition` | Document parsing purpose for PDFs, Word, PowerPoint and document images. Use `rich_layout_recognition` to retain figures. |
| `anthropicWebSearch` | `auto` | Prefer server web tools when no deferred tools are active. `external` keeps DSH web tools, `native` prefers server tools, `off` omits search. An explicit `DSH_WEB_SEARCH_PROVIDER` wins in auto mode. |
| `anthropicDeferLoading` | `true` | Pass DSH deferred tool declarations as `defer_loading` on Flash; server web tools disable deferred loading. |
| `anthropicSafetyCheck` | `off` | Set `high` to enable DeepSeek content safety review; `low` is the API default check. |
| `anthropicTitle` | `false` | Request the response conversation title extension. |

A Messages request that references uploaded images or documents sends `anthropic-beta: files-api-2025-04-14`; the Files API always requires it. Thinking effort maps to `thinking.type` plus `output_config.effort`, and Messages requests preserve recorded thinking signatures and server-tool blocks for multi-turn replay.

`dsh-pi attach report.pdf` prepares a transfer for pasting into the terminal. For a one-shot prompt, pipe the transfer on the first line followed by your question.

```sh
{ dsh-pi attach --stdout report.pdf && printf '\nSummarize the report.\n'; } | dsh-pi -p
```

The existing paste transfer limit is 8 MiB. Native attachments go to [Files API](https://api-docs.deepseek.com/zh-cn/guides/files_api.md) with 24-hour expiry. The running process reuses successful uploads across turns with the same credential and purpose. Reopening a session after restart can upload and bill the document again. File parsing can be billed on upload and the text contributes to input tokens on each request. A pasted path alone never authorizes an automatic upload.

### Document OCR

Ask the model to use `dsh_ocr` with a file in the current workspace. The entire file goes to the selected service and the recognized text enters the conversation. DeepSeek accepts PDFs, Word, PowerPoint and common images up to 100 MiB and 1,000 pages. `purpose` defaults to `text_recognition`. Use `rich_layout_recognition` to request page layout for all documents. Both modes preserve raw text and coordinates when present. Page labels start at 1 and show when the service cut a page short.

`auto` prefers native OCR when the active route is a DeepSeek API connection. A missing native credential or non-DeepSeek route falls through to MinerU, then PaddleOCR, when the corresponding external endpoint or MinerU preset is configured. Provider selection happens before upload and an OCR request is never retried at another provider: a timeout or disconnect may still leave a completed, billable recognition running remotely.

MinerU ships three presets. Switch them live with `/provider ocr`, `/settings ocr`, or `/dsh ocr mineru <precise|agent|custom>`:

- **`custom` (default)** — a self-hosted or compatible endpoint such as [MinerU FastAPI](https://github.com/opendatalab/MinerU/blob/release-2.5.4/mineru/cli/fast_api.py) at `ocrMineruEndpoint` using multipart upload and a synchronous Markdown response. A gateway can require a Bearer key via `ocrMineruApiKeyEnv`.
- **`precise`** — [MinerU precise parsing API](https://mineru.net) (`https://mineru.net/api/v4/file-urls/batch` by default). Requires a token through `ocrMineruApiKeyEnv` (defaults to `MINERU_API_KEY`). dsh-pi requests a signed upload URL, uploads the workspace file, polls `/api/v4/extract-results/batch/{batch_id}`, and extracts `full.md` from the returned result ZIP. MinerU accepts PDF, Office and image files up to 200 MB / 200 pages; `dsh_ocr` keeps its own 100 MiB upload bound.
- **`agent`** — MinerU's keyless lightweight Agent API (`https://mineru.net/api/v1/agent/parse/file` by default), with no token and IP rate limiting. dsh-pi uses the signed upload URL, polls `/api/v1/agent/parse/{task_id}`, and downloads the Markdown result. MinerU limits this preset to PDF, Office and image files up to 10 MiB / 20 pages; `dsh_ocr` rejects larger files before upload.

For example, add these settings to the `dsh-pi` row's `config` for a keyless local MinerU fallback:

```yaml
ocrProvider: auto
ocrMineruPreset: custom
ocrMineruEndpoint: http://127.0.0.1:8000/file_parse
```

Or select the official MinerU cloud presets. `precise` needs a token stored in `/data keys` or exported in the launching environment; `agent` is keyless:

```yaml
ocrProvider: auto
ocrMineruPreset: precise
ocrMineruApiKeyEnv: MINERU_API_KEY
```

```yaml
ocrProvider: auto
ocrMineruPreset: agent
```

PaddleOCR has two presets. `custom` (default) selects your deployment's [PaddleOCR](https://paddlepaddle.github.io/PaddleOCR/v3.3.1/en/version3.x/pipeline_usage/PP-StructureV3.html) `/layout-parsing` URL for Markdown or `/ocr` for plain text; both accept PDFs and images, and a keyless service can omit `ocrPaddleApiKeyEnv`. `cloud` selects the PaddleOCR-VL jobs API (`https://paddleocr.aistudio-app.com/api/v2/ocr/jobs` by default, model `PaddleOCR-VL-1.8`). It requires a bearer token through `ocrPaddleApiKeyEnv` (defaults to `PADDLEOCR_API_KEY`), uploads the workspace file as multipart form data, polls the job until it reports `done`, and converts the returned JSONL pages to Markdown.

```yaml
ocrProvider: paddle
ocrPaddlePreset: custom
ocrPaddleEndpoint: https://ocr.example.org/layout-parsing
ocrPaddleApiKeyEnv: PADDLEOCR_API_KEY
```

```yaml
ocrProvider: paddle
ocrPaddlePreset: cloud
ocrPaddleApiKeyEnv: PADDLEOCR_API_KEY
```

Use `/provider ocr`, `/settings ocr`, or `/dsh ocr` to select OCR providers and MinerU/PaddleOCR presets, override external endpoints, and manage encrypted API keys live without restarting. Use `/provider search`, `/settings search`, or `/dsh search` to configure DSH's `web.searchProvider`, the `dsh-pi-public` fallback engine order, and encrypted search API keys (`EXA_API_KEY`, `TAVILY_API_KEY`, `SERPAPI_API_KEY`, `SEMANTIC_SCHOLAR_API_KEY`, `OPENALEX_API_KEY`). Use `/dsh config` to inspect the active state. Keep keys out of chat and configuration files. Only configure endpoints you trust.

## Environment variables

| Variable | Used for |
| --- | --- |
| `DSH_HOME` | The `dsh` subdirectory of the path printed by `dsh-pi data`. External overrides are ignored. |
| `DSH_PI_GENERAL_SKILLS_DIR` | Shared skill library loaded by default; defaults to the invoking user's `~/.agents/skills` before `HOME` is redirected. |
| `DSH_PI_SKILL_REGISTRY_HOME`, `SKILL_REGISTRY_HOME` | SkillRegistry checkout used by the self-evolution service when `evolutionServicePath` is empty. |
| `DEEPSEEK_API_KEY` | DeepSeek credential for the default route when not stored in the DSH profile. |
| `TYPESAFE_API_KEY` | TypeSafe judge credential; `typesafeApiKeyEnv` changes the variable name. |
| `TYPESAFE_BASE_URL` | Overrides the TypeSafe endpoint (`typesafeBaseUrl` also overrides it). |
| `TYPESAFE_DEFAULT_MODEL` | Overrides the judge model id (`typesafeModel` also overrides it). |
| `OPENCODE_API_KEY` | OpenCode route credential; also authenticates the auto TypeSafe judge on configured `opencode-zen`/`opencode-go` routes. |
| `ANTDIGITAL_API_KEY` | AntDigital MaaS route credential; also authenticates the auto TypeSafe judge on a configured `antdigital` route. |
| `DSH_BROWSER_ENDPOINT` | CDP endpoint for the optional `browser` tool (`~/.dsh-pi/browser.json` is the other source). |
| `EXA_API_KEY` | Exa search provider in the `web_search` service chain. |
| `TAVILY_API_KEY` | Tavily search provider in the `web_search` service chain. |
| `SERPAPI_API_KEY` | SerpApi search provider in the `web_search` service chain. |
| `SEMANTIC_SCHOLAR_API_KEY` | Optional Semantic Scholar API key; keyless requests still run at lower limits. |
| `OPENALEX_API_KEY`, `OPENALEX_MAILTO` | Optional OpenAlex key and polite-pool contact email. |
| `DSH_PI_DSH` | Selects a specific DSH executable for the launcher. |
| `DSH_PI_AUTO_UPDATE=0` | Turns off automatic managed DSH installation when no compatible DSH host is available at interactive startup. |
