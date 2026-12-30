# dsh-pi

[![npm version](https://img.shields.io/npm/v/%40deepseek-harness-pi%2Fdsh-pi?color=5B58FF)](https://www.npmjs.com/package/@deepseek-harness-pi/dsh-pi)
[![license](https://img.shields.io/npm/l/%40deepseek-harness-pi%2Fdsh-pi)](https://github.com/lanshi17/dsh-pi/blob/master/LICENSE)
[![bun](https://img.shields.io/badge/runtime-Bun-f472b6?logo=bun)](https://bun.sh/)
[![CI](https://github.com/lanshi17/dsh-pi/actions/workflows/ci.yml/badge.svg)](https://github.com/lanshi17/dsh-pi/actions/workflows/ci.yml)
[![DSH](https://img.shields.io/badge/DSH-0.4.x%20preview-5B58FF)](https://github.com/deepseek-ai/deepseek-harness)

**English** · [中文](https://github.com/lanshi17/dsh-pi/blob/master/docs/README.zh-CN.md) · [Live Demos](#live-demos) · [Quick Start](#quick-start) · [Details](#repository-details) · [Commands](https://github.com/lanshi17/dsh-pi/blob/master/docs/COMMANDS.md) · [Configuration](https://github.com/lanshi17/dsh-pi/blob/master/docs/CONFIGURATION.md)

**dsh-pi brings the OMP terminal and [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) together.** OMP provides the editor, Markdown renderer and terminal primitives. DSH runs the agent. dsh-pi connects them and adds plugins, storage and workflows.

Review Git diffs, run workspace tests inline, predict your next prompt with `Tab` ghost completion, inspect live token & KV-cache usage, manage encrypted credentials, and run multi-agent workflows—all inside one responsive terminal that shares the same agent loop across interactive TUI, print/JSON, RPC, SDK, and ACP.

![Live dsh-pi v0.18.0-rc.4 walkthrough: /git diff, inline !bun test execution, and a real deepseek-v4.1-flash-fast conversation about @shipping.mjs](https://raw.githubusercontent.com/lanshi17/dsh-pi/master/docs/assets/demo-review.gif)

*Real-machine capture (`deepseek-v4.1-flash-fast`): `/git diff` inspects a one-character change (`>` → `>=`), `!bun shipping.test.mjs` verifies `49→5`, `50→0`, `51→0` inline, and the agent reads `@shipping.mjs` and summarizes the boundary table.*

---

## Highlights

- **Unified Configuration Center** — `/config` opens one full-screen TUI page filling the entire viewport for settings, providers, models, plugins and advanced management panels. Switch sections with `1–5`, `Tab` or `←/→`; `Enter` changes the selected row. `/config providers` (or any section name) opens directly on that tab. On the DSH 0.4 preview kernel, `/config models` also edits the shared auxiliary model and the per-task overrides for Session titles, Timeline reports, Translation and Auto review.
- **DSH 0.4 preview kernel** — This release pins DSH `0.4.1-alpha.1` while accepting every 0.4 prerelease and later 0.4.x release (`>=0.4.0-0 <0.5.0-0`), with Cordis `4.3.1-alpha.1` and Schemastery `3.21.1-alpha.1`: `ctx.agents.create()`/`resume()`/`createFromData()` with `AgentHandle` ownership and `agent.ctx` scoping, named `ctx.subagents` providers and Agent Teams (`ctx.agentTeams`), `ctx.goals`, Session Event + Inbox state, and `SessionData`/`SessionPersistence` with stable store identity plus coalesced `session-persistence/flush` notifications. Message-source extensions and type-only LLM imports use the `@deepseek-ai/dsh-llm/types` surface. Task-level auxiliary model routing, `agent/request-finish` recovery, PTC `run_code` tool bindings (the `workflowz` keyword), and compaction with quoted recent dialogue, route-matched summary reasoning effort and overflow retries remain included. Both the preview (`next`) and stable (`latest`) channels ship this DSH `0.4.1-alpha.1` kernel.
- **Plugin Marketplace** — `/marketplace` opens the plugin marketplace. Built-in plugins ship installed and enabled by default; select an entry and press Enter to disable or re-enable it, then restart dsh-pi. The page lists profile bundles and built-ins alongside `Search dsh-plugin online…`, which queries the community `dsh-plugin` catalog over HTTPS and installs a chosen plugin after confirmation through `dsh plugin --profile dsh-pi add <spec>`. `/marketplace search <text>` opens the same online results directly; `/marketplace install|remove` still manage exact package specs.
- **Embedded file previews** — Changes open in an embedded right-hand panel occupying one third of the screen, not a modal window. Each completed task with file edits opens its **Task edits** automatically (default; toggle **Auto-open changed files** in `/settings`). Press `F4` to toggle Git changes, run `/changes chat` to review conversation edits, or `/preview README.md:20` to read a workspace file. `Tab` switches between the patch and the file on disk; `Esc` returns to your draft.
- **Native scrollback and command history** — Scroll the terminal with the mouse wheel. At an empty prompt, use `↑` and `↓` to browse commands. Inline startup clears the screen and earlier scrollback, then places the prompt at the bottom of the live view.
- **Model-Generated Prompt Prediction (`v0.17.0`)** — After each turn (or on a typing pause), the model predicts your likely next follow-up as inline ghost text. Press **`Tab`** or **`Right Arrow`** at the end of the line to fill, narrow by typing its prefix, press `Esc` to dismiss, or toggle live in `/settings`.
- **Queue Steering & Double-Enter Flush** — Messages sent while a turn runs steer or queue above the composer; edit the last one with `Alt+Up`/`Shift+Up` or `/queue`. Press `Enter` twice to interrupt the reply and send every queued message immediately, or press `Esc` to cancel and restore the queue to the editor in order.
- **Timed Questions with Recall (`Shift+←`)** — `ask_user_question` uses DSH's timed mode by default: after the foreground wait (`timeout`, 120 s unless the model chooses another duration or `-1`) the turn continues independent work while the question stays answerable. Press `Esc` on a timed or continued question to hide it without cancelling, then `Shift+←` to reopen the newest unanswered question and submit its answer through the open wait or `ctx.userQuestions.answer`.
- **Model Failover** — The **Model failover** built-in plugin rotates through the provider's configured API keys for the same model when a key hits authentication, quota exhaustion, rate limiting or an upstream server failure; when every key of that provider is rejected or quota is exhausted, it switches the session to the next provider offering the same model and continues the turn. It never switches to a different model: if no provider offers that model, the turn ends with the original error, and the saved default model is not overwritten.
- **Full-Viewport Pages & Live Side Panel** — Toggle the live right-hand session panel with `Ctrl+B`, or open full-viewport, scrollable pages for `/status`, `/context`, `/settings`, `/dsh hub`, `/dsh stats`, `/tool`, `/git diff`, `/resume`, and `/keys`. Pages share one hierarchy: an accented header, a hairline rule, neutral bold section headings, accent reserved for focus and primary actions, an inline status line, and consistent footer key hints. Quick prompts and forms such as `/model` stay in centered dialogs.
- **Built-in Provider Catalog & DeepSeek APIs** — Supports DeepSeek Responses, Anthropic Messages, and OpenAI-compatible routes. `/provider add` searches the built-in catalog, accepts masked API keys into AES-256-GCM encrypted SQLite storage (multiple keys per route rotate on auth, quota, rate-limit or server failures before other retries), then opens a searchable default-model picker so you choose which advertised model new sessions start on. Built-in routes are key-only; add custom endpoints and model lists through `~/.dsh-pi/agent/models.yml`.
- **Live OCR & 11-Engine Web Search** — The **OCR** and **Web search fallback** built-in plugins are enabled by default (toggle them from `/marketplace`); configure DeepSeek OCR, MinerU (self-hosted `/file_parse`, official `precise` token API, or keyless `agent` cloud preset), or PaddleOCR (self-hosted `/layout-parsing`/`/ocr` or token `cloud` PaddleOCR-VL jobs preset) via `/settings ocr`, and the built-in multi-engine `web_search` fallback (Exa, Tavily, SerpApi, Semantic Scholar, OpenAlex, Startpage, DuckDuckGo, Ecosia, Google, Mojeek, Bing) via `/settings search`.
- **DevLex Terminology Plugin** — The **DevLex terminology** built-in plugin (enabled by default; toggle from `/marketplace`) connects to the DevLex MCP server through `~/.dsh-pi/devlex.json` (or a `DEVLEX_ROOT` checkout) and exposes the model-callable `devlex` tool. Resolve developer jargon, colloquial descriptions and UI/UX symptoms to canonical concepts and English search keywords for code retrieval and technical Q&A, or use reverse mode to turn a desired effect into search keywords for GitHub, Dribbble, Behance and Awwwards.
- **Self-Evolution Service** — The **Self-evolution** built-in plugin is enabled by default (toggle from `/marketplace`) and adds `/dsh evolve` and `dsh_evolve` for proposing, validating and evaluating system-prompt and skill-library candidates through a SkillRegistry checkout's versioned candidate/approval/materialization pipeline.
- **Goal Round Compaction** — The **Goal round compaction** built-in plugin is enabled by default (toggle from `/marketplace`): after each admitted `/goal` continuation round reaches idle, the host runs idle context compaction (`ctx.compaction.compactNow`) before the next automatic round starts, keeping long autonomous objectives inside the context window. Completed, paused or blocked goals and goals with no remaining rounds skip the extra compaction.
- **Encrypted Data Center & Multi-Agent Orchestration** — Manage cross-workspace sessions, backups, routes, and encrypted provider keys in `/data`; keep temporary session-only secrets in `/secrets`; the **Orchestration & swarm** built-in plugin is enabled by default (toggle from `/marketplace`) and coordinates subagents with `/supervisor`, `/team`, `dsh_decide`, `dsh_dispatch`, and `dsh_assess`.
- **Hooks** — The **Hooks** built-in plugin is enabled by default (toggle from `/marketplace`); `.dsh-pi/hooks.json` shell hooks are then inspected and trusted/re-voked with `/hooks`, and `/settings hooks` edits the hooks switch and per-event filters.
- **Local Diagnostics Log** — The **Diagnostics log** built-in plugin (enabled by default; toggle from `/marketplace`) captures bounded, redacted local failure and routing events through the host `session-telemetry` coordinator; `/dsh diagnostics [status|show [n]|export <path>|clear]` previews, exports or clears the file. The shipped profile disables remote OTel upload by default, and this module has no upload transport.

---

## Live Demos

Every recording below is captured directly from real `dsh-pi v0.18.0-rc.4` PTY sessions; conversation demos run live on `deepseek-v4.1-flash-fast`.

### 1. File Previews & Git Change Review (`F4`, `/changes`, `/preview`)

Press `F4` or run `/changes` to review staged, unstaged and untracked files in the embedded right-hand panel (one third of the screen); completed tasks open their changed files there automatically. `Tab` switches between the patch and the file currently on disk, `/preview README.md` opens formatted Markdown, `m` toggles numbered source, and `/preview README.md:11` jumps straight to a line—all without submitting the draft.

![Real-machine demo of v0.18.0-rc.4 F4 Git changes, Tab patch/file switching, /preview Markdown and source toggle](https://raw.githubusercontent.com/lanshi17/dsh-pi/master/docs/assets/demo-previews.gif)

### 2. Model-Generated Prompt Prediction (`Tab` / `→` Ghost Completion)

After the model explains why `shipping.mjs` charges $5 at exactly $50 and suggests switching `>` to `>=`, `dsh-pi` predicts the next follow-up (`Apply that change now. · Tab`) directly inside the composer. One `Tab` fills it and `Enter` executes a real `Edit` plus inline `Bash` verification (`49.99 → 5`, `50 → 0`, `50.01 → 0`), then opens this turn's changed file in the embedded **Task edits** panel; `Tab` switches between patch and source.

![Real-machine demo of v0.18.0-rc.4 model-generated prompt prediction, Tab acceptance, inline Edit + Bash verification, and automatic Task edits panel](https://raw.githubusercontent.com/lanshi17/dsh-pi/master/docs/assets/demo-predict.gif)

### 3. Live Side Panel, Unified Configuration Center, Marketplace & Diagnostics

After a short explanation of `shipping.mjs`, toggle the persistent right-hand session panel (`Ctrl+B`), inspect token composition in `/context`, browse all five `/config` tabs (`Settings`, `Providers`, `Models`, `Plugins`, `Advanced`), open `/marketplace` to see built-in plugins and the online `Search dsh-plugin online…` entry, then inspect the `DSH stats` and `Session status` full-viewport pages.

![Real-machine tour of Ctrl+B side panel, /context, the /config center tabs, /marketplace, /dsh stats, and /status pages](https://raw.githubusercontent.com/lanshi17/dsh-pi/master/docs/assets/demo-panels.gif)

### 4. Guided Provider Setup & Masked Key Entry

Search the built-in catalog via `/provider add`, enter one or more API keys in the masked input field (stored in AES-256-GCM encrypted SQLite), and inherit the route's endpoint, protocol, and model list automatically (packaged presets absent from the installed pi-ai catalog store their endpoint, protocol, and models explicitly). The key prompt only manages credentials: `↑`/`↓` selects an existing key slot to replace or the new-key row, and `Delete` then `Enter` removes the selected slot; after saving, a searchable picker lists the advertised models so you choose the new-session default (`Esc` skips the change). During the connectivity check, press `Enter` to skip model discovery and keep the preset's default model. Custom providers are injected through `~/.dsh-pi/agent/models.yml`.

<details>
<summary>Watch provider onboarding · catalog search, masked API key entry, and model selection</summary>

![Real-machine demo of /provider add catalog search, masked API key entry, and default model selection](https://raw.githubusercontent.com/lanshi17/dsh-pi/master/docs/assets/demo-provider.gif)

</details>

---

## Quick Start

Install [Bun](https://bun.sh/) ≥1.4.4 and use a Node version supported by your DSH CLI. The `0.18.0-rc.4` release targets DSH `0.4.1-alpha.1` (Node `^24.22.3 || >=26.13.1`) on both the preview (`next`) and stable (`latest`) channels. Keep optional dependencies enabled so OMP can install its platform binary. The line-diff utility and the macOS Command key probe are implemented in TypeScript; the Bun build samples I/O Kit/CoreGraphics through FFI and no local Rust toolchain is required.

**Before upgrading or uninstalling**, close all instances and back up the entire directory printed by `dsh-pi data`. Legacy package-local, JSONL or other-agent stores are not imported. See [Data, Credentials & Backups](#data-credentials--backups).

```sh
bun install -g @deepseek-ai/dsh @deepseek-harness-pi/dsh-pi
dsh-pi
```

1. **Explore the workspace** — Launch `dsh-pi` in any Git repository. Type `/` to browse commands, `/git diff` to inspect unstaged edits, or `Ctrl+B` to toggle the live session panel.
2. **Connect a provider** — Run `/provider add`, search for DeepSeek or any built-in provider, and enter its API key in the masked field. `Enter` saves the key and opens the default-model picker; choose a model to make it the new-session default, or press `Esc` to skip and keep the current default. Use `↑`/`↓` in the prompt to replace an existing key slot or add another, and `Delete` then `Enter` to remove one. Built-in endpoints are fixed; custom routes live in `~/.dsh-pi/agent/models.yml`.
3. **Start working** — Try `Explain the first example in @README.md`. Press `Ctrl+O` to cycle tool detail levels, and press `Tab` or `→` to accept predicted follow-ups.

Fresh sessions start with the `danger-full-access` permission preset: the file
sandbox does not restrict edits and tool calls do not ask for approval. Switch
the current conversation with `/permission read-only` or
`/permission workspace-write` (or cycle with `Shift+Tab`), or set
`DSH_PERMISSION_MODE=workspace-write` before launch to change the default for
every surface; see [Configuration](https://github.com/lanshi17/dsh-pi/blob/master/docs/CONFIGURATION.md#default-permission-mode).

The first interactive launch initializes a DSH profile automatically. Use `dsh-pi setup` to repair a profile and `dsh-pi doctor` to check runtime health. Interactive launches use any installed DSH inside the supported `0.4` range as-is and do not force a newer DSH or published dsh-pi update; an older compatible runtime therefore keeps starting normally. Run `dsh-pi update [--check]` to update dsh-pi itself (or `/update` from the terminal): prerelease installs follow the `next` dist-tag, stable installs follow `latest`, and source checkouts update through git. Set `DSH_PI_DSH` to select a DSH executable, or run `dsh-pi update-dsh` to update the managed DSH manually; it selects the highest compatible release from the registry `dist-tags` (so preview DSH builds are eligible). When no compatible DSH host is available, interactive startup installs one automatically unless `DSH_PI_AUTO_UPDATE=0` is set.

Profile changes and package updates are not hot-swapped into running terminals: the shipped profile disables DSH HMR, so edited profile configuration, model catalog projection writes and a replaced package take effect only in a session started after the change. Close other sessions before upgrading and reopen them (optionally with `/resume` or `dsh-pi --resume`); see [Configuration](https://github.com/lanshi17/dsh-pi/blob/master/docs/CONFIGURATION.md#profile-changes-and-hot-reload).

Launching `dsh-pi` at the user home directory (`~`), `/root`, or the filesystem root `/` starts new sessions in `<dir>/tmp/` (created on demand). Other directories, including Git repository roots, keep their own workspace. Pass `--cwd <dir>` to keep any directory itself, or use `--resume`/`/resume` to reopen a session in its saved workspace.

---

## Work in the Terminal

| When you want to… | Try this |
| --- | --- |
| Change the interface language | Open `/settings`, select **Language** and press `Enter` to switch between English (default) and 中文. The change takes effect immediately and is saved for future sessions. |
| Accept a predicted follow-up | Press `Tab` or `→` at the end of the prompt; press `Esc` to dismiss or toggle in `/settings`. |
| Edit a queued message | Press `Alt+Up` (or `Shift+Up`) to restore the last pending message to the prompt, or run `/queue` to pick, edit or remove one. |
| Send or reclaim the queue | Press `Enter` twice while a reply runs to interrupt it and send every queued message now; press `Esc` to cancel the reply and return the queue to the prompt. |
| Answer a question later | Press `Esc` to hide a non-blocking `ask_user_question` dialog, then `Shift+←` to reopen the newest unanswered question (including a timed-out `continued` call). |
| Compare two approaches | Use `/fork` to branch the conversation and `/tree` to inspect session lineage. |
| Find an earlier decision | Search transcripts with `Ctrl+F` / `/find`, or reuse past prompts via `Ctrl+P` / `/history`. |
| Inspect tokens & KV cache | Open `/context` for message-level occupancy or `Ctrl+B` for the live session panel. |
| Review a larger change | Run `/supervisor --plan Review the API and tests` to preview parallel workers; open `/team` for the task board. |
| Reuse project conventions | Manage rules, memory, and skills via `/dsh` (`dsh_rule`, `dsh_memory`, `/skill:<name>`). |
| Work over SSH | Run `dsh-pi attach` locally to paste images/files to a remote session; use `/copy code` to copy code blocks back. |
| Share a walkthrough | Export a self-contained HTML transcript with `/export` or Markdown with `/save`. |

Switch models with `/model`, tune reasoning effort with `/effort`, or personalize the terminal with `/theme`, `/vim on`, and `/lang zh`.

---

## From the Shell (Headless & Scripting)

```sh
dsh-pi                                       # interactive terminal, or pass an initial prompt
dsh-pi -p 'Summarize this repository'        # native DSH one-shot answer
git diff | dsh-pi                            # native DSH reads stdin
dsh-pi --mode json 'Summarize this repo'     # newline-delimited JSON events
dsh-pi acp                                   # Agent Client Protocol server over stdio
dsh-pi agent build "Fix the parser tests"    # plan, implement and verify in one SDK session
dsh-pi sdk                                   # DSH SDK JSON-RPC server over stdio
dsh-pi -c                                    # continue the latest session in this directory
dsh-pi --resume <session-id>                 # resume a specific session
dsh-pi update [--check] [--force]            # update dsh-pi itself (--check only reports)
dsh-pi update-dsh                            # update the managed DSH runtime
```

Piped stdin, redirected stdout, and `-p` / `--mode json` run through native DSH headless while still loading `dsh-pi` rules, memory, skills, tools and the launcher-wide built-in plugin state.
`dsh-pi acp` serves the shipped DSH `acp` profile over JSON-RPC stdio while
mounting the same `dsh-pi` host row (persona, rules, memory, skills and
tools) through `bin/acp.patch.yml`. Point an ACP client such as Zed at command
`dsh-pi` with argument `acp`; the saved provider/model selection supplies the
default route, clients can create, list, resume and cancel persistent sessions,
and stdout carries only protocol traffic.

Use the [dsh-pi ADK](https://github.com/lanshi17/dsh-pi/blob/master/docs/SDK.md#dsh-pi-adk) to define an agent, reuse sessions and stream events from TypeScript or JavaScript.

`dsh-pi sdk` serves DSH's shipped `sdk` profile over JSON-RPC stdio while
mounting the same `dsh-pi` host row through `bin/sdk.patch.yml`. Call it from
application code with the bundled SDK client:

```ts
import { DshPiHarness } from '@deepseek-harness-pi/dsh-pi/sdk'

const harness = new DshPiHarness()
try {
  const result = await harness.run('Summarize this repository in one sentence.')
  console.log(result.finalResponse)
} finally {
  await harness.close()
}
```

The client uses the saved dsh-pi provider/model selection when no route is
given; `dsh-pi --profile sdk` also accepts the argv grammar of DSH's official
TypeScript and Python SDK clients. See [docs/SDK.md](https://github.com/lanshi17/dsh-pi/blob/master/docs/SDK.md)
for sessions, commands, images, notifications, questions, approvals and
official-client examples.

---

## Data, Credentials & Backups

Open `/data` for cross-workspace session search, archiving, provider/model editing, masked AES-256-GCM API key storage, and SQLite snapshots. Use `/secrets` (with `list`, `add [name]` and `rm <ref|name>` subcommands, plus an optional temporary variable name in the masked add flow) for temporary keys or passwords kept in memory for the current conversation only. Named entries are exported as environment variables into shell child processes only — typed `!` shell lines and the model's shell tool calls for that session; the model sees only the variable names, never their values. Run `dsh-pi data --help` for offline CLI management.

Package installs use `~/.dsh-pi/data` across upgrades. Standalone source checkouts keep their own `data/`. Run `dsh-pi data` to locate the active directory. Back up the whole directory while the app is stopped, including `dsh/dsh-pi.sqlite`, `dsh/credentials.key` and `dsh/blobs/`. Run `dsh-pi data maintain` to check SQLite integrity, truncate the WAL and remove unreferenced blobs.

The SQLite database carries an explicit application id and schema version: a newer, unupgradable or foreign database is refused before any service reads it, while an unversioned current dsh-pi store is stamped on first open. Only the current session format is accepted; older or newer session formats are refused, and a single corrupt or unsupported row is reported and skipped instead of hiding every other conversation. There is no import compatibility with JSONL or other agent stores.

---

## Repository Details

| | |
| --- | --- |
| **Package** | [`@deepseek-harness-pi/dsh-pi`](https://www.npmjs.com/package/@deepseek-harness-pi/dsh-pi) |
| **Current version** | `0.18.0-rc.4` (preview and stable channels) |
| **Host** | [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) `>=0.4.0-0 <0.5.0-0` on both the preview and stable channels |
| **Runtime** | [Bun](https://bun.sh/) `>=1.4.4` and Node as required by the installed DSH CLI |
| **Entry points** | Interactive TUI, print/JSON (`-p`, `--mode json`, piped stdin), RPC, `dsh-pi sdk`, and `dsh-pi acp` — all over one shared DSH agent loop |
| **Release platforms** | Linux x64/arm64, macOS x64/arm64 and Windows x64 with OMP platform packages |
| **Storage** | `~/.dsh-pi/data` for package installs or repo-local `data/` for source checkouts: SQLite sessions, routes, backups, and AES-256-GCM credentials |
| **Terminal stack** | `@oh-my-pi/pi-tui` and `@oh-my-pi/pi-natives` at matching versions |
| **Upstream lineage** | DSH host row with terminal, skills, and prompt assets adapted from MIT-licensed oh-my-pi / Pi; see [THIRD_PARTY_NOTICES.md](https://github.com/lanshi17/dsh-pi/blob/master/THIRD_PARTY_NOTICES.md) |

### Architecture at a Glance

```mermaid
flowchart LR
  CLI["bin/dsh-pi launcher"] --> TUI["src/terminal TUI"]
  CLI --> HEADLESS["headless / ACP / SDK patch overlays"]
  TUI --> HOST["src host row: persona · rules · memory · skills · tools"]
  HEADLESS --> HOST
  HOST --> LOOP["DSH agent loop · tools · permissions · sessions"]
  LOOP --> SQLITE[("SQLite sessions + encrypted credentials")]
  TUI --> OMP["OMP pi-tui"] --> NATIVE["OMP pi-natives"]
```

The interactive terminal, headless modes, ACP and SDK mount the same host row and provider/model selection; only the terminal rows are absent outside the TUI. See [docs/ARCHITECTURE.md](https://github.com/lanshi17/dsh-pi/blob/master/docs/ARCHITECTURE.md) for profile layout, service seams, and package invariants.

### Repository Layout

| Path | Contents |
| --- | --- |
| `bin/` | `dsh-pi` launcher, profile overlays (`headless`, `acp`, `sdk`, `workspace`), self-update, DSH-update and migration entry points |
| `src/app/` | Composition root: host row, profile, SDK/JSON-RPC, self-update, built-in plugin registry, terminal bridge wiring |
| `src/shared/` | Contracts and kernel shared by host and terminal: `contracts/`, `config/`, `providers/`, `runtime/`, `text/` |
| `src/providers/` | Protocol adapters and model routing: `anthropic/`, `responses/`, `keys/`, `models/`, streaming and media |
| `src/tools/` | Model tools and integrations: `browser/`, `dap/`, `devlex/`, `lsp/`, `memory/`, OCR, search, skills, custom tools |
| `src/security/` | Scanners, TypeSafe judge, hooks, rules, trust store, persona |
| `src/storage/` | Persistence: `sqlite/` stores, `data/` backups/history/data center/maintenance, `credentials/` |
| `src/commands/` | Host slash command implementations |
| `src/orchestration/`, `src/evolution/`, `src/capability/` | Delegation/swarm orchestration, self-evolution, multi-root discovery registry |
| `src/session/` | Session workspace preparation |
| `src/terminal/` | Interactive TUI: `app/` composition root, `core/` leaf UI primitives (i18n/text/theme/prompt/config defaults/settings/screen/mouse/clipboard/hotkeys/timing), `chat/` grouped into `commands/`, `settings/`, `session/`, `composer/`, `git/`, `workspace/`, `automation/`, `marketplace/`, `providers/`, `host/`, `shared/`, `components/` (`dialogs/`, `layout/`, `transcript/`), plus `extension/` and `omp/` |
| `native/` | macOS Command key probe for local mouse clicks |
| `prompts/`, `skills/` | Static Handlebars prompt templates and bundled skills |
| `scripts/` | Build, native/package/architecture/manifest checks, doctor, and upstream sync/verification CLIs |
| `test/` | Bun unit tests, PTY app-boot integration tests, previews, provider onboarding, orchestration, and upstream checks |
| `docs/` | Feature, command, configuration, architecture, orchestration references and demo assets |

### Development & Verification

```sh
bun install
bun run check           # build + native/size + upstream + typecheck + arch + manifest + package + tests
bun run test            # full Bun test suite, including PTY app-boot tests
bun run typecheck
bun run pack:dry        # inspect the published package contents
bun scripts/doctor.mjs  # check runtime, profile, and package health
bun run upstream:check          # inspect both release channels
bun run upstream:sync --dry-run # preview the joint lockfile update
bun run upstream:verify         # requires the pinned DSH CLI on PATH
bun run omp:diff --latest       # inspect changes outside the compatible range
```

The [upstream workflow](https://github.com/lanshi17/dsh-pi/blob/master/.github/workflows/upstream.yml) checks both channels every six hours. Compatible updates share one patch release after validation. See [maintenance](https://github.com/lanshi17/dsh-pi/blob/master/docs/ARCHITECTURE.md#maintaining-omp-and-dsh) and the [0.18 preview design (Chinese)](https://github.com/lanshi17/dsh-pi/blob/master/docs/UPSTREAM-DESIGN.zh-CN.md).

---

## Documentation

| Document | Contents |
| --- | --- |
| [docs/README.zh-CN.md](https://github.com/lanshi17/dsh-pi/blob/master/docs/README.zh-CN.md) | 完整中文文档与中文实机演示 |
| [docs/FEATURES.md](https://github.com/lanshi17/dsh-pi/blob/master/docs/FEATURES.md) | Terminal surfaces, prompt prediction, SSH attachments, OCR, Web Search, TypeSafe judge |
| [docs/COMMANDS.md](https://github.com/lanshi17/dsh-pi/blob/master/docs/COMMANDS.md) | All terminal slash commands and `/dsh` subcommands |
| [docs/CONFIGURATION.md](https://github.com/lanshi17/dsh-pi/blob/master/docs/CONFIGURATION.md) | Configuration schema, defaults, and environment variables |
| [docs/ARCHITECTURE.md](https://github.com/lanshi17/dsh-pi/blob/master/docs/ARCHITECTURE.md) | Architecture map, profile layout, and package invariants |
| [docs/SDK.md](https://github.com/lanshi17/dsh-pi/blob/master/docs/SDK.md) | SDK server, bundled client, sessions, streaming, approvals and official-client integration |
| [docs/ORCHESTRATION.md](https://github.com/lanshi17/dsh-pi/blob/master/docs/ORCHESTRATION.md) | Multi-agent delegation, orchestration audit, and opt-in swarm admission |
| [docs/GLOSSARY.md](https://github.com/lanshi17/dsh-pi/blob/master/docs/GLOSSARY.md) | Canonical domain terms and their primary sources |
| [CHANGELOG.md](https://github.com/lanshi17/dsh-pi/blob/master/CHANGELOG.md) | Release history |
| [THIRD_PARTY_NOTICES.md](https://github.com/lanshi17/dsh-pi/blob/master/THIRD_PARTY_NOTICES.md) | Upstream attribution |

Development: `bun install && bun run check`.

## License

MIT.
