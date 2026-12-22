# Configuration

Packages under `node_modules` share the invoking user's `~/.dsh-pi/data` across upgrades. Standalone checkouts use `<checkout>/data`. Run `dsh-pi data` to locate this private directory. Within launched processes `~` refers to that directory. Preferences live in `data/.dsh-pi/`. The `dsh` subdirectory holds SQLite, credentials, attachments and profiles. Prompt history is scoped by workspace in SQLite. Project rules, memory, notes and exports are scoped to `data/dsh/workspaces/<SHA-256 of absolute workspace path>/`. Project commands, hooks and tools can still be read from the workspace. Intentional project edits, Git operations and third-party programs have their own output paths. Running `dsh` directly uses its own environment.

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

Updating dsh-pi (`dsh-pi update`, the automatic startup update, or a manual
global `bun install -g`) still replaces package files on disk; close other
sessions before upgrading so every window is started from the new package.
To opt into DSH hot reload explicitly, add `- id: hmr` with `disabled: false`
to the profile's `cordis.patch.yml`; be aware that any profile patch edit or
package replacement then recomposes all sessions that have HMR enabled.

## Plan progress reminders

The shipped bundle patch — and the matching headless and ACP launcher patches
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

## Plugin and terminal settings

The `dsh-pi` row in `cordis.patch.yml` accepts:

| Key | Default | Meaning |
| --- | --- | --- |
| `persona` | `true` | Inject the working-style prompt section. |
| `personaText` | packaged | Override the persona text; empty uses `prompts/persona.md`. |
| `rules` | `true` | Inject project and user rules. |
| `memory` | `true` | Inject curated memory and register `dsh_memory`. |
| `skills` | `true` | Register the bundled skills. |
| `advisor` | `false` | Start with the second-model reviewer enabled; `/dsh advisor on\|off` toggles it at runtime. |
| `orchestration` | `true` | Give the Main Agent structured decisions, guarded delegation, assessment and recovery guidance. Set `false` to use the original DSH tool surface without the extra policy. |
| `delegationBudget` | `12` | Maximum new assignments per user request, including replacements (1–256). DSH depth and simultaneous capacity still apply. |
| `swarm` | disabled | Opt-in bounded admission for larger task graphs. `swarm.enabled` defaults to `false` and enabling it does not raise DSH capacity or grant tools. Nested fields: `initialConcurrency` (4), `maxActiveAgents` (8), `readyQueueSize` (32), `memoryBudgetMiB` (8192), `headroomMiB` (1024), `pools` (`modelRequests` 8, `fileReads` 12, `searches` 4, `shellProcesses` 3, `heavyProcesses` 1), and `buffers` (`previewKiB` 32, `pendingOutputMiB` 64, `sharedCacheMiB` 256). Invalid combinations (for example initial concurrency above the active ceiling, or headroom at least the memory budget) are rejected before the first dispatch. |
| `hooks` | `false` | Install the `.dsh-pi/hooks.json` shell-hook listeners; files still need `/hooks trust`. |
| `customTools` | `false` | Load `.dsh-pi/tools/*.js` modules; files still need `/tools trust`. |
| `lsp` | `false` | Register the `lsp` tool (hover, definition, references, diagnostics) over `~/.dsh-pi/lsp.json` servers merged with built-in TypeScript/Python/Rust/Go defaults. |
| `dap` | `false` | Register the `dap` tool (launch, breakpoints, stepping, stack, variables, evaluate) over `~/.dsh-pi/dap.json` adapters. |
| `security` | `false` | Enable `/security` scanner runs over `~/.dsh-pi/security.json` scanners (semgrep and trivy by default). |
| `browser` | `false` | Register the `browser` tool (CDP endpoint from `~/.dsh-pi/browser.json` or `DSH_BROWSER_ENDPOINT`). |
| `webSearch` | `true` | Register the `dsh-pi-public` fallback search provider: Exa, Tavily, SerpApi, Semantic Scholar and OpenAlex when configured (keys resolve from the DSH encrypted credential store first, then environment variables), then pi's keyless engines (Startpage, DuckDuckGo, Ecosia, Google, Mojeek, then Bing RSS). Set `false` to disable the fallback. |
| `webSearchGuidance` | `true` | Inject prompt guidance: use the model provider's built-in search first, otherwise `web_search` when available. |
| `webSearchEndpoint` | `https://www.bing.com/search` | Bing RSS endpoint used by the fallback provider (`format=rss` is added). |
| `webSearchEngines` | all 11 engines | Ordered list of built-in engines tried by `dsh-pi-public` (`exa`, `tavily`, `serpapi`, `semantic-scholar`, `openalex`, `startpage`, `duckduckgo`, `ecosia`, `google`, `mojeek`, `bing`). Configurable live via `/provider search`, `/settings search`, or `/dsh search engines`. |
| `webSearchOpenAlexMailto` | unset | Optional contact email sent to OpenAlex's polite pool (falls back to `OPENALEX_MAILTO`). |
| `collab` | `false` | Enable `/collab`: a loopback HTTP/SSE server that streams this session read-only to a browser link. |
| `notifyWebhookUrl` | `''` | Notify-channel endpoint for notification-hub (`POST /notify`). HTTPS, or loopback HTTP; must not contain credentials, query or fragment. Empty disables delivery. Configure live in `/settings notify`. |
| `notifyWebhookTokenEnv` | `DSH_PI_NOTIFY_WEBHOOK_TOKEN` | DSH credential reference holding the notify-channel bearer token. Store or rotate the token in `/settings notify`; a stored token wins over the launch environment. |
| `notifyWebhookTimeoutMs` | `10000` | Network bound for one outbound notify message in milliseconds (100–60000). |
| `triggers` | `[]` | Ordered declarative routing rules for normalized inbound tasks. The first enabled rule whose `when` conditions match decides: `enqueue` (optionally with a static prompt template and reply policy) or `ignore`. |
| `triggersDefaultAction` | `enqueue` | Outcome when no rule matches: enqueue the raw task prompt, or ignore the event (`ignore`). |
| `feishuEvents` | `false` | Start the Feishu / Lark long-connection event source that queues group @ mentions and direct messages as chat tasks. Disabled by default. |
| `feishuAppId` | unset (`DSH_PI_FEISHU_APP_ID`) | Feishu App ID for the long connection and for Feishu replies to inbound Feishu tasks. |
| `feishuAppSecretEnv` | `DSH_PI_FEISHU_APP_SECRET` | DSH credential reference holding the Feishu App Secret for long connection mode and Feishu task replies. Store or rotate it encrypted in `/settings events` (or with `/data keys`) or export the reference name; the stored value wins over the environment. |
| `feishuAllowedChats` | `[]` | Chat ids allowed to trigger tasks. Empty allows direct (`p2p`) chats and group chats with an @ mention; a non-empty list restricts events to those chats. |
| `typesafe` | `auto` | TypeSafe judge for approvals and choice questions. `auto` enables it when an `opencode-zen`, `opencode-go`, or `antdigital` provider route is configured, using that route's packaged free System One judge (`jev-1.13-free` for OpenCode with `OPENCODE_API_KEY`, or limited-time free `lingdt-decision-1.0` for AntDigital MaaS with `ANTDIGITAL_API_KEY`). `true` forces the configured `typesafeBaseUrl`/`typesafeModel`/`typesafeApiKeyEnv`; `false` disables it. Without a configured judge provider route, `auto` stays off. `/dsh judge on\|off` overrides the profile for the running process and respects explicit per-feature opt-outs. `/dsh judge status` shows the selected source, credential availability, judgment counts and the last error. |
| `typesafeApprovals` | `true` (only with `typesafe`) | Let the judge grant or refuse an approval; set `false` to leave approvals human while keeping question answering. |
| `typesafeQuestions` | `true` (only with `typesafe`) | Let the judge answer an `ask_user_question` batch; set `false` to leave questions human. |
| `typesafeBaseUrl` | `TYPESAFE_BASE_URL` or `https://api.typesafe.ai` | Explicit System One base URL (used with `typesafe: true`; `/v1/systemone` is appended). |
| `typesafeModel` | `TYPESAFE_DEFAULT_MODEL` or `jev-latest` | Explicit judge model id (`jev-latest`, `jev-1.14.0`, or any id the endpoint serves). |
| `typesafeApiKeyEnv` | `TYPESAFE_API_KEY` | Explicit DSH credential reference. Store or rotate the key in `/settings typesafe`. A saved key takes precedence over the launch environment. Use `/data` to delete a stored key. |
| `typesafeApprovalThreshold` | `0.9` | Minimum confidence before an approval is settled without you. |
| `typesafeQuestionThreshold` | `0.8` | Minimum confidence before a question is answered for you. |
| `typesafeTimeoutMs` | `10000` | Per-attempt network bound for one judgment. |
| `background` | `true` in the shipped dsh-pi profile (schema default `false`) | Enable `/bg` background shell commands. |
| `magicKeywords` | `true` | Install the `agent/pre-step` keyword listener. |
| `magicKeywordsUltrathink`, `magicKeywordsChillax`, `magicKeywordsOrchestrate`, `magicKeywordsWorkflowz`, `magicKeywordsJevify` | `true` | Per-keyword toggles. |
| `projectRulesPath` / `userRulesPath` | `rules.md` / `~/.dsh-pi/rules.md` | Project data and user rule files. |
| `projectMemoryPath` / `userMemoryPath` | `memory.jsonl` / `~/.dsh-pi/memory.jsonl` | Project data and user memory stores. |
| `memoryEmbeddingProvider` | `local` | Memory vector search provider: `local` deterministic offline character feature-hash embedding, `remote` OpenAI-compatible embeddings, or `off`. Exact text search always works; vector hits appear only for `/dsh memory search` and `dsh_memory action=search`. |
| `memoryEmbeddingEndpoint` | unset | Full OpenAI-compatible `/embeddings` URL for `remote`; requires HTTPS or loopback HTTP and must not embed credentials, query or fragment. Memory text is sent to this endpoint. |
| `memoryEmbeddingModel` | unset | Embedding model id sent to the remote endpoint. |
| `memoryEmbeddingApiKeyEnv` | `MEMORY_EMBEDDING_API_KEY` | DSH credential reference (or environment variable) for the remote endpoint; stored keys are resolved through the credential store first. |
| `memoryEmbeddingTimeoutMs` | `10000` | Per-request embedding timeout in milliseconds (100–120000). |
| `memoryEmbeddingMinScore` | `0.25` | Minimum cosine similarity for a semantic-only row (greater than 0 up to 1). |
| `projectCommandsDir` / `userCommandsDir` | `.dsh-pi/commands` / `~/.dsh-pi/commands` | Prompt-command directories. |
| `commands` | `true` | Load prompt commands. |
| `promptCommandPrefix` | `dsh-` | Prefix for prompt-command names; empty registers bare file names. |
| `ruleTool` | `true` | Register the `dsh_rule` tool. |
| `ocrProvider` | `auto` | Prefer the selected model route. Choose `native`, `mineru` or `paddle` to use one service exclusively, or `off` to remove `dsh_ocr`. Takes effect live via `/provider ocr`, `/settings ocr`, or `/dsh ocr`. |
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
| `evolution` | `false` | Enable the self-evolution service: `/dsh evolve`, the model-callable `dsh_evolve` tool and the optional background loop. |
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

### Notify channel notifications

The **Task notifications** row in `/settings` cycles through `off`, `osc9`,
`bell` and `notify`. Selecting `notify` sends one notification after each
completed turn to `notifyWebhookUrl` with `Authorization: Bearer <token>`
(token resolved through the credential reference in `notifyWebhookTokenEnv`).
The JSON body uses the notification-hub shape: `title`, `content`, `level`
(`info`), `tags` and `metadata`; `content` includes the final assistant answer
(truncated to the 5000-character content cap). Configure the URL, token and
token reference live from `/settings` or `/settings notify`; the panel also has
a **Send test notification** action that reports the HTTP status and request id.
Delivery failures log one warning and never fail or block the turn. The notifier
adds only the session title, workspace path, the `turn-complete` marker and the
final answer; tool arguments and credentials are never added.

### Inbound queue persistence and reply routing

When DSH's SQLite database is available (`DSH_HOME`), inbound tasks and their
dedupe ids persist in `inbound_tasks` / `inbound_task_dedupe`:

- tasks are stored as `queued`, marked `accepted` when the active chat admits
  them and deleted by `TaskQueue.complete` when their turn finishes;
- tasks left queued or accepted across a restart are redelivered at-least-once
  (24 h expiry), while the persisted dedupe table suppresses duplicate source
  deliveries;
- without `DSH_HOME` the queue stays in memory.

`ReplyRouter` returns a completed task's result to its origin:

- tasks with `replyTo.kind = feishu` reply to the originating Feishu message
  (`im/v1/messages/:message_id/reply`) or chat (`receive_id_type=chat_id`) using
  `feishuAppId` plus the secret resolved from `feishuAppSecretEnv`; the tenant
  access token is cached per app credential pair;
- triggers with `reply: notify` send a `task-reply` notification through the
  configured `notifyWebhookUrl` / `notifyWebhookTokenEnv` channel (metadata
  carries the task id, source and outcome);
- tasks with no reply target or `reply: none` stay silent; reply failures are
  logged and never sent through the separate **Task notifications** transport.

### Declarative inbound triggers

`triggers` routes normalized inbound events before they enter the persistent
queue. Every present condition in `when` must match; list conditions are OR
unless noted; rules evaluate in order and the first matching enabled rule wins:

```yaml
- id: dsh-pi
  config:
    triggersDefaultAction: ignore
    triggers:
      - id: feishu-human
        when:
          sources: [feishu]
          chatTypes: [p2p, group]
        action: enqueue
        promptTemplate: triggers/feishu-message
        reply: origin
      - id: feishu-ignore
        when:
          sources: [feishu]
          events: [heartbeat]
        action: ignore
```

Match fields under `when`:

- `sources`: `feishu`
- `events`: `metadata.event` (for example `im.message.receive_v1`)
- `levels`: optional task level (`info`, `success`, `warning`, `error`)
- `tagsAny` / `tagsAll`: any / every tag present on the task
- `mentionsAny`: any mention present on the task
- `chatIds` / `chatTypes`: `metadata.chatId`, `metadata.chatType` (`p2p`/`group`)
- `titleContains` (case-insensitive), `promptContains`, `idPrefix`
- `metadata`: exact string comparisons against `metadata.<key>` values

Rule actions:

- `action: enqueue` (default): queues the task; `promptTemplate` names a static
  prompt asset under `prompts/` without `.md` (for example
  `triggers/ops-alert`, `triggers/feishu-message`). Packaged templates are
  overridden by the project/user prompt directories (`projectPromptsDir` /
  `userPromptsDir`) like every other prompt asset.
- `action: ignore`: acknowledges the source event without queueing a task.
- `enabled: false` skips a rule.
- `reply`: `origin` (default; reply to the originating Feishu message/chat),
  `none` (do not reply), or `notify` (send a `task-reply` through the configured
  notify channel).

Template variables: `{{source}}`, `{{id}}`, `{{title}}`, `{{prompt}}`,
`{{event}}`, `{{level}}`, `{{tags}}`, `{{mentions}}`, `{{chatId}}`,
`{{chatType}}`, `{{userId}}`, `{{messageId}}`, `{{metadata}}` (pretty JSON) and
`{{receivedAt}}`. A missing template is logged as a warning and the raw task
prompt is queued as a fallback; matched tasks carry `metadata.triggerId`.
`/dsh config` reports the rule count, default action and prompt directories.

### Events dashboard and settings panel

`/events` opens the TUI events dashboard over the host inbound service: source
status, trigger routing status (rule id/state/action/reply/template provenance
and condition summary), and up to 60 persisted tasks from the SQLite queue with
selectable detail views. `/settings events` (or `/events settings`) edits:

- Feishu / Lark long connection: events switch, App ID, App Secret reference and
  allowed chats;
- trigger default action (`enqueue`/`ignore`, applied live);
- hooks switch, per-event hook filters (`session-start`, `pre-tool`,
  `post-tool`, `turn-end`) and hook-file status;
- **Trust hook files** / **Clear hook trust** actions (live trust changes);
- quick links to the trigger/task overview and a refresh action.

Source and hook listener changes are persisted through the DSH `dsh-pi` settings
namespace and apply on the next host restart; trigger default action applies
live. The App Secret is stored only through the `feishuAppSecretEnv` credential
reference in the DSH encrypted credential store or environment; values are never
written into the profile or logged.

### Feishu event-driven tasks

Feishu self-built apps receive events over an outbound WebSocket long
connection. In the app console use **使用长连接接收事件** and configure:

```yaml
- id: dsh-pi
  config:
    feishuEvents: true
    feishuAppId: cli_xxxxxxxxxxxx
    feishuAppSecretEnv: DSH_PI_FEISHU_APP_SECRET
    feishuAllowedChats: []
```

Store the App Secret in the DSH credential store under
`DSH_PI_FEISHU_APP_SECRET` (or export that variable before launch); App ID and
Secret are the only credentials needed. When the host activates, dsh-pi opens the
connection and reports `Feishu long connection ready`. No public URL, tunnel,
callback path, Encrypt Key or Verification Token is involved.

Group @ mentions and direct messages trigger tasks. For groups created on demand
by a notification service (for example an ops alert that creates a group, adds
the dsh-pi bot and sends an alert message), group messages from **bot/app
senders** trigger tasks without an @ mention; ordinary human group chatter still
needs an @ mention unless the chat id is in `feishuAllowedChats`. Direct chats
always trigger unless the allowlist excludes them. The SDK auto-acknowledges
events immediately; the shared inbound task queue retries admission with bounded
backoff when the active chat is busy. Other event types and non-text messages
are ignored. Completed tasks reply to the originating Feishu message/chat with
`feishuAppId`/`feishuAppSecretEnv`.

The bundle patch defaults `web.searchProvider` to `dsh-pi-public` when
`DEEPSEEK_API_KEY` is unset, so `web_search` falls back to the keyless provider
instead of the unusable DeepSeek search providers; with the key set, DSH keeps
its model-native search preference. `DSH_WEB_SEARCH_PROVIDER`, user settings,
or a later profile patch still override the selection.

The launcher also mounts the current directory's `.agents/skills` and the
invoking user's shared skill library at `<host-home>/.agents/skills` as extra
`skill-filesystem` roots (`customSkillDirs`), both in the interactive profile
and in headless/ACP runs. Discovery is a union of these roots with DSH's workspace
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
[`src/terminal/config.ts`](../src/terminal/config.ts): `sessionId`, `welcome`,
`showReasoning`, `maxToolOutputLines`, `autoPreview`, `initSkill` (default
`btae-coding-agent`, the skill `/init` loads; empty dispatches the packaged
`session-init` prompt directly), dialog sizes, `color`, `title` and the
`theme` prompt templates.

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

Choose the existing DeepSeek entry under `/provider add`. New configurations use `openai-responses` at `https://api.deepseek.com`. Existing profiles keep their protocol. To switch an existing one, open `/provider edit deepseek`, press `Tab` if shown the key-only prompt and set the endpoint and protocol. Select `deepseek/deepseek-flash` or `deepseek/deepseek-v4-pro` with `/model`.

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
| `DSH_PI_AUTO_UPDATE=0` | Turns off the launcher's periodic checks for a newer supported DSH and a newer published dsh-pi. |
| `DSH_PI_SELF_UPDATE=0` | Turns off only the launcher's periodic dsh-pi self-update check; DSH updates still run. |
