# dsh-pi

[![npm version](https://img.shields.io/npm/v/%40deepseek-harness-pi%2Fdsh-pi?color=5B58FF)](https://www.npmjs.com/package/@deepseek-harness-pi/dsh-pi)
[![license](https://img.shields.io/npm/l/%40deepseek-harness-pi%2Fdsh-pi)](https://github.com/lanshi17/dsh-pi/blob/master/LICENSE)
[![bun](https://img.shields.io/badge/runtime-Bun-f472b6?logo=bun)](https://bun.sh/)
[![CI](https://github.com/lanshi17/dsh-pi/actions/workflows/ci.yml/badge.svg)](https://github.com/lanshi17/dsh-pi/actions/workflows/ci.yml)
[![DSH](https://img.shields.io/badge/DSH-0.3.x-5B58FF)](https://github.com/deepseek-ai/deepseek-harness)

**English** · [中文](https://github.com/lanshi17/dsh-pi/blob/master/docs/README.zh-CN.md) · [Live Demos](#live-demos) · [Quick Start](#quick-start) · [Details](#repository-details) · [Commands](https://github.com/lanshi17/dsh-pi/blob/master/docs/COMMANDS.md) · [Configuration](https://github.com/lanshi17/dsh-pi/blob/master/docs/CONFIGURATION.md)

**A native fullscreen coding terminal and plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH).**

Review Git diffs, run workspace tests inline, predict your next prompt with `Tab` ghost completion, inspect live token & KV-cache usage, manage encrypted credentials, and run multi-agent workflows—all inside one responsive terminal that shares the same agent loop across interactive TUI, print/JSON, RPC, SDK, and ACP.

![Live dsh-pi v0.17.1-rc.1 walkthrough: /git diff, inline !bun test execution, and a real deepseek-v4.1-flash conversation about @shipping.mjs](https://raw.githubusercontent.com/lanshi17/dsh-pi/master/docs/assets/demo-review.gif)

*Real-machine capture (`deepseek-v4.1-flash`): `/git diff` inspects a one-character change (`>` → `>=`), `!bun shipping.test.mjs` verifies `$49`/`$50`/`$51` carts inline, and the agent reads `@shipping.mjs` and summarizes the boundary table.*

---

## Highlights

- **Embedded file previews** — Changes open in an embedded right-hand panel occupying one third of the screen, not a modal window. Each completed task with file edits opens its **Task edits** automatically (default; toggle **Auto-open changed files** in `/settings`). Press `F4` to toggle Git changes, run `/changes chat` to review conversation edits, or `/preview README.md:20` to read a workspace file. `Tab` switches between the patch and the file on disk; `Esc` returns to your draft.
- **Native scrollback and command history** — Scroll the terminal with the mouse wheel. At an empty prompt, use `↑` and `↓` to browse commands. Inline startup clears the screen and earlier scrollback, then places the prompt at the bottom of the live view.
- **Model-Generated Prompt Prediction (`v0.17.0`)** — After each turn (or on a typing pause), the model predicts your likely next follow-up as inline ghost text. Press **`Tab`** or **`Right Arrow`** at the end of the line to fill, narrow by typing its prefix, press `Esc` to dismiss, or toggle live in `/settings`.
- **Framed Diagnostics & Live Side Panel** — Toggle the live right-hand session panel with `Ctrl+B`, or open rounded, scrollable overlays for `/status`, `/context`, `/settings`, `/dsh hub`, `/dsh stats`, `/tool`, `/git diff`, `/model`, `/resume`, and `/keys`.
- **Built-in Provider Catalog & DeepSeek APIs** — Supports DeepSeek Responses, Anthropic Messages, and OpenAI-compatible routes. `/provider add` searches the built-in catalog, accepts masked API keys into AES-256-GCM encrypted SQLite storage, and selects a default model automatically.
- **Live OCR & 11-Engine Web Search** — Configure DeepSeek OCR, MinerU (self-hosted `/file_parse`, official `precise` token API, or keyless `agent` cloud preset), or PaddleOCR (self-hosted `/layout-parsing`/`/ocr` or token `cloud` PaddleOCR-VL jobs preset) via `/settings ocr`, and the built-in multi-engine `web_search` fallback (Exa, Tavily, SerpApi, Semantic Scholar, OpenAlex, Startpage, DuckDuckGo, Ecosia, Google, Mojeek, Bing) via `/settings search`.
- **Self-Evolution Service** — Opt-in `evolution` row adds `/dsh evolve` and `dsh_evolve` to propose, validate and evaluate system-prompt and skill-library candidates through a SkillRegistry checkout's versioned candidate/approval/materialization pipeline, with local evaluation, independent gates and a configurable background loop.
- **Encrypted Data Center & Multi-Agent Orchestration** — Manage cross-workspace sessions, backups, routes, and encrypted provider keys in `/data`; keep temporary session-only secrets in `/secrets`; coordinate subagents with `/supervisor`, `/team`, `dsh_decide`, `dsh_dispatch`, and `dsh_assess`.
- **Local Webhook Event-Driven Operations** — Opt in with `webhook: true` plus `webhookSecret` (or `DSH_PI_WEBHOOK_SECRET`) to run a loopback-only receiver (`127.0.0.1:8788/hooks/notify` by default). It verifies notification-hub-compatible HMAC-SHA256 signatures and timestamp windows, deduplicates action ids, and queues signed events as operations tasks in the active chat. A static `webhookToken` (`Authorization: Bearer`) and `webhookRequireLoopbackHost: false` let a MagicPush **Webhook** channel trigger the same receiver through an HTTPS tunnel.
- **Webhook Task Notifications** — Configure an outbound notification-hub / MagicPush target in `/settings webhook` (URL plus an encrypted bearer token), send a test notification from the panel, and select `webhook` for **Task notifications** to POST a `{title, content, level, tags, metadata}` message after each completed turn.
- **Feishu Event-Driven Tasks** — Opt in with `feishuEvents: true` and choose a transport: `long-connection` (`feishuAppId` + encrypted `feishuAppSecretEnv`, no public URL/tunnel; ideal when a notify service auto-creates an ops-alert group with the bot and posts a message) or `webhook` (loopback receiver with `DSH_PI_FEISHU_ENCRYPT_KEY` signature/decryption). Both verify senders, filter group chatter vs bot/ops messages, deduplicate event ids, and queue `im.message.receive_v1` text messages as tasks; completed turns flow back through the outbound notification webhook.
- **Notify WebSocket Triggers** — Enable `notifyWebsocket: true` to subscribe to notification-hub's realtime channel with the same `DSH_PI_NOTIFY_WEBHOOK_TOKEN`; alerts sent to `channel: "websocket"` arrive over an outbound WebSocket connection and queue `title + content` as tasks in the active chat, with heartbeats, reconnect backoff and id deduplication. No public URL or tunnel is required.
- **Persistent Inbound Queue & Reply Routing** — Inbound tasks and dedupe ids persist in DSH SQLite and survive restarts (at-least-once). `ReplyRouter` returns results to the origin: Feishu replies go to the originating message/chat using `feishuAppId`/`feishuAppSecretEnv`, notification-originated tasks send a `task-reply` notification, and failed or unrouted replies fall back to Task notifications.
- **Declarative Inbound Triggers** — `triggers` rules route normalized tasks by source, event, level, tags, mentions, chat type, title/prompt/id and metadata before queueing, choosing enqueue with a static `prompts/triggers/*.md` template + reply policy (`origin`/`none`/`notify`) or ignore; `triggersDefaultAction` handles unmatched events.
- **Events Dashboard & Settings** — `/events` shows inbound source status, trigger routing rules (action/template provenance/conditions) and persisted task queue rows with detail panels; `/settings events` edits source switches/path, Feishu transport, Notify WebSocket URL/channel, trigger default action, hooks switch, hook-event filters and hook trust actions.

---

## Live Demos

Every recording below is captured directly from real `dsh-pi v0.17.1-rc.1` PTY sessions; conversation demos run live on `deepseek-v4.1-flash`.

### 1. File Previews & Git Change Review (`F4`, `/changes`, `/preview`)

Press `F4` or run `/changes` to review staged, unstaged and untracked files in the embedded right-hand panel (one third of the screen); completed tasks open their changed files there automatically. `Tab` switches between the patch and the file currently on disk, `/preview README.md` opens formatted Markdown, `m` toggles numbered source, and `/preview README.md:11` jumps straight to a line—all without submitting the draft.

![Real-machine demo of F4 Git changes, Tab patch/file switching, /preview Markdown and source toggle](https://raw.githubusercontent.com/lanshi17/dsh-pi/master/docs/assets/demo-previews.gif)

### 2. Model-Generated Prompt Prediction (`Tab` / `→` Ghost Completion)

After the model explains `shipping.mjs`, `dsh-pi` predicts the next follow-up (`Change the condition to >= 50. · Tab`) directly inside the composer. One `Tab` fills it and `Enter` executes a real edit + verification command; the next prediction (`Add a test covering the boundary at 50.`) appears as the turn settles.

![Real-machine demo of v0.17.1-rc.1 model-generated prompt prediction and Tab acceptance](https://raw.githubusercontent.com/lanshi17/dsh-pi/master/docs/assets/demo-predict.gif)

### 3. Live Side Panel, Context Meter, Settings & Diagnostics

Toggle the persistent right-hand session panel (`Ctrl+B`), inspect token composition in `/context`, review live toggles in `/settings` (`Language`, `Prompt prediction`, `Auto-open changed files`, `TypeSafe`, `OCR providers`, `Web Search providers`), and browse the `DSH stats` and `Session status` overlays with full pagination.

![Real-machine tour of Ctrl+B side panel, /context, /settings, /dsh stats, and /status overlays](https://raw.githubusercontent.com/lanshi17/dsh-pi/master/docs/assets/demo-panels.gif)

### 4. Guided Provider Setup & Masked Key Entry

Search the built-in catalog via `/provider add`, enter your API key in the masked input field (stored in AES-256-GCM encrypted SQLite), and inherit the route's endpoint, protocol, and model list automatically.

<details>
<summary>Watch provider onboarding · catalog search, masked API key entry, and model selection</summary>

![Real-machine demo of /provider add catalog search, masked API key entry, and default model selection](https://raw.githubusercontent.com/lanshi17/dsh-pi/master/docs/assets/demo-provider.gif)

</details>

---

## Quick Start

Requires [Bun](https://bun.sh/) ≥1.4.4 and DSH `0.3.x` (`>=0.3.0-rc.2 <0.4.0`); DSH itself runs on Node `^22.19 || >=24`. The release package includes prebuilt TUI modules for Linux and macOS on x64 and arm64, and Windows on x64. Source builds also require [rustup](https://rustup.rs/) and a platform linker. Cargo selects the toolchain pinned in `native/rust-toolchain.toml`.

**Upgrading from an install-local release?** Close all instances and copy the entire directory printed by `dsh-pi data` outside the package **before** upgrading. Package replacement can delete the only copy. See [Data, Credentials & Backups](#data-credentials--backups).

```sh
bun install -g @deepseek-ai/dsh @deepseek-harness-pi/dsh-pi
dsh-pi
```

1. **Explore the workspace** — Launch `dsh-pi` in any Git repository. Type `/` to browse commands, `/git diff` to inspect unstaged edits, or `Ctrl+B` to toggle the live session panel.
2. **Connect a provider** — Run `/provider add`, search for DeepSeek or any built-in provider, enter your API key in the masked field, and press `Enter` to activate the default model (or press `Tab` to customize endpoint/protocol).
3. **Start working** — Try `Explain the first example in @README.md`. Press `Ctrl+O` to cycle tool detail levels, and press `Tab` or `→` to accept predicted follow-ups.

The first interactive launch initializes a DSH profile automatically. Use `dsh-pi setup` to repair a profile and `dsh-pi doctor` to check runtime health. Run `dsh-pi update [--check]` to update dsh-pi itself (or `/update` from the terminal): prerelease installs follow the `next` dist-tag, stable installs follow `latest`, and source checkouts update through git. Interactive launches also check at most every six hours and install a newer published release with the package manager that owns the installation before restarting. Set `DSH_PI_AUTO_UPDATE=0` to disable automatic DSH and dsh-pi updates, `DSH_PI_SELF_UPDATE=0` to disable only dsh-pi self-updates, `DSH_PI_DSH` to select a DSH executable, or run `dsh-pi update-dsh` to update the managed DSH manually.

Profile changes and package updates are not hot-swapped into running terminals: the shipped profile disables DSH HMR, so edited profile configuration, model catalog projection writes and a replaced package take effect only in a session started after the change. Close other sessions before upgrading and reopen them (optionally with `/resume` or `dsh-pi --resume`); see [Configuration](docs/CONFIGURATION.md#profile-changes-and-hot-reload).

Launching `dsh-pi` at the user home directory (`~`), `/root`, or the filesystem root `/` starts new sessions in `<dir>/tmp/` (created on demand). Other directories, including Git repository roots, keep their own workspace. Pass `--cwd <dir>` to keep any directory itself, or use `--resume`/`/resume` to reopen a session in its saved workspace.

---

## Work in the Terminal

| When you want to… | Try this |
| --- | --- |
| Change the interface language | Open `/settings`, select **Language** and press `Enter` to switch between English (default) and 中文. The change takes effect immediately and is saved for future sessions. |
| Accept a predicted follow-up | Press `Tab` or `→` at the end of the prompt; press `Esc` to dismiss or toggle in `/settings`. |
| Edit a queued message | Press `Alt+Up` (or `Shift+Up`) to restore the last pending message to the prompt, or run `/queue` to pick, edit or remove one. |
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
dsh-pi -c                                    # continue the latest session in this directory
dsh-pi --resume <session-id>                 # resume a specific session
dsh-pi update [--check] [--force]            # update dsh-pi itself (--check only reports)
dsh-pi update-dsh                            # update the managed DSH runtime
```

Piped stdin, redirected stdout, and `-p` / `--mode json` run through native DSH headless while still loading `dsh-pi` rules, memory, skills, hooks, and tools.
`dsh-pi acp` serves the shipped DSH `acp` profile over JSON-RPC stdio while
mounting the same `dsh-pi` host row (persona, rules, memory, skills, hooks and
tools) through `bin/acp.patch.yml`. Point an ACP client such as Zed at command
`dsh-pi` with argument `acp`; the saved provider/model selection supplies the
default route, clients can create, list, resume and cancel persistent sessions,
and stdout carries only protocol traffic.

---

## Data, Credentials & Backups

Open `/data` for cross-workspace session search, archiving, provider/model editing, masked AES-256-GCM API key storage, and SQLite snapshots. Use `/secrets` (with `list`, `add [name]` and `rm <ref|name>` subcommands, plus an optional temporary variable name in the masked add flow) for temporary keys or passwords kept in memory for the current conversation only. Named entries are exported as environment variables into shell child processes only — typed `!` shell lines and the model's shell tool calls for that session; the model sees only the variable names, never their values. Run `dsh-pi data --help` for offline CLI management.

Package installs use `~/.dsh-pi/data` across upgrades. Standalone source checkouts keep their own `data/`. Run `dsh-pi data` to locate the active directory. Back up the whole directory while the app is stopped, including `dsh/dsh-pi.sqlite` and `dsh/credentials.key`.

The SQLite database carries an explicit application id and schema version: a newer, older unupgradable or foreign database is refused before any service reads it, while an unversioned dsh-pi store is stamped on first open. Historical session rows are migrated through DSH's session format catalog on read and rewritten in the current format on write; a single corrupt or unsupported row is reported and skipped instead of hiding every other conversation. Legacy JSONL import accepts one physical encoding per root (`session.jsonl` / `session.vN.jsonl` plain or `.zstd`) and refuses mixed roots without touching the source.

On first use, the packaged launcher copies a surviving package-local `data/` if the user store does not exist. To recover a trusted offline copy, run `dsh-pi migrate-data /path/to/old/data` **before starting the upgraded app**, then `dsh-pi setup` and `dsh-pi data summary`. Migration retains the original and refuses to overwrite an existing store. If a fresh store was already created, close all instances and move it aside first. `import-data` is for older DSH JSONL data, not SQLite.

---

## Repository Details

| | |
| --- | --- |
| **Package** | [`@deepseek-harness-pi/dsh-pi`](https://www.npmjs.com/package/@deepseek-harness-pi/dsh-pi) |
| **Current version** | `0.17.2-rc.5` |
| **Host** | [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) `>=0.3.0-rc.2 <0.4.0` |
| **Runtime** | [Bun](https://bun.sh/) `>=1.4.4`; DSH itself runs on Node `^22.19 || >=24` |
| **Entry points** | Interactive TUI, print/JSON (`-p`, `--mode json`, piped stdin), RPC, SDK, and `dsh-pi acp` — all over one shared DSH agent loop |
| **Release platforms** | Prebuilt native TUI modules for Linux x64/arm64, macOS x64/arm64, and Windows x64; source builds add rustup and a system linker |
| **Storage** | `~/.dsh-pi/data` for package installs or repo-local `data/` for source checkouts: SQLite sessions, routes, backups, and AES-256-GCM credentials |
| **Terminal stack** | In-tree front end on `@oh-my-pi/pi-tui` plus a compact Rust Node-API module (`native/`) for ANSI text, input, completion, and SIXEL |
| **Upstream lineage** | DSH host row with terminal, skills, and prompt assets adapted from MIT-licensed oh-my-pi / Pi; see [THIRD_PARTY_NOTICES.md](https://github.com/lanshi17/dsh-pi/blob/master/THIRD_PARTY_NOTICES.md) |

### Architecture at a Glance

```mermaid
flowchart LR
  CLI["bin/dsh-pi launcher"] --> TUI["src/terminal TUI"]
  CLI --> HEADLESS["headless / ACP patch overlays"]
  TUI --> HOST["src host row: persona · rules · memory · skills · tools"]
  HEADLESS --> HOST
  HOST --> LOOP["DSH agent loop · tools · permissions · sessions"]
  LOOP --> SQLITE[("SQLite sessions + encrypted credentials")]
  TUI --> NATIVE["native Rust Node-API"]
```

The interactive terminal, headless modes, and ACP mount the same host row and provider/model selection; only the terminal rows are absent outside the TUI. See [docs/ARCHITECTURE.md](https://github.com/lanshi17/dsh-pi/blob/master/docs/ARCHITECTURE.md) for profile layout, service seams, and package invariants.

### Repository Layout

| Path | Contents |
| --- | --- |
| `bin/` | `dsh-pi` launcher, profile overlays (`headless`, `acp`, `workspace`), self-update, DSH-update and migration entry points |
| `src/` | DSH host row (persona, rules, memory, skills, hooks, tools), provider catalog/routes, SQLite data layer, orchestration, evolution service |
| `src/terminal/` | Interactive TUI: transcript, composer, overlays, file previews, settings, localization, input handling |
| `native/` | Rust Node-API module implementing the TUI fast path (text, keys, completion, SIXEL framing) |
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
bun run omp:check       # compare pinned OMP/Pi packages with the registry
bun run dsh:check       # compare pinned DSH packages with the registry
```

CI runs the full check matrix on Bun `1.4.4` and `1.4.5`, a real PTY boot smoke test, and scheduled DSH-latest startup checks. Upstream sync and verification steps live in [docs/ARCHITECTURE.md](https://github.com/lanshi17/dsh-pi/blob/master/docs/ARCHITECTURE.md#maintaining-omp-and-dsh). Contributions via issues and pull requests are welcome; run `bun run check` before opening one.

---

## Documentation

| Document | Contents |
| --- | --- |
| [docs/README.zh-CN.md](https://github.com/lanshi17/dsh-pi/blob/master/docs/README.zh-CN.md) | 完整中文文档与中文实机演示 |
| [docs/FEATURES.md](https://github.com/lanshi17/dsh-pi/blob/master/docs/FEATURES.md) | Terminal surfaces, prompt prediction, SSH attachments, OCR, Web Search, TypeSafe judge |
| [docs/COMMANDS.md](https://github.com/lanshi17/dsh-pi/blob/master/docs/COMMANDS.md) | All terminal slash commands and `/dsh` subcommands |
| [docs/CONFIGURATION.md](https://github.com/lanshi17/dsh-pi/blob/master/docs/CONFIGURATION.md) | Configuration schema, defaults, and environment variables |
| [docs/ARCHITECTURE.md](https://github.com/lanshi17/dsh-pi/blob/master/docs/ARCHITECTURE.md) | Architecture map, profile layout, and package invariants |
| [docs/ORCHESTRATION.md](https://github.com/lanshi17/dsh-pi/blob/master/docs/ORCHESTRATION.md) | Multi-agent delegation, orchestration audit, and opt-in swarm admission |
| [docs/GLOSSARY.md](https://github.com/lanshi17/dsh-pi/blob/master/docs/GLOSSARY.md) | Canonical domain terms and their primary sources |
| [CHANGELOG.md](https://github.com/lanshi17/dsh-pi/blob/master/CHANGELOG.md) | Release history |
| [THIRD_PARTY_NOTICES.md](https://github.com/lanshi17/dsh-pi/blob/master/THIRD_PARTY_NOTICES.md) | Upstream attribution |

Development: `bun install && bun run check`.

## License

MIT.
