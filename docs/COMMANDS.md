# Commands

Complete reference for commands available in the interactive terminal and in the `/dsh` control surface. Terminal surfaces are described in [FEATURES.md](FEATURES.md).

## Data center

`/data` opens the management menu. `/data sessions [query]` and `/data archived [query]` search across workspaces. Labels and archive status belong to this view, not the original log. `/data providers`, `/data models`, `/data keys`, `/data backups` and `/data maintain` open the corresponding controls. Use the masked key form; never type a secret into a slash command.

`dsh-pi data --help` lists the standalone commands. `summary`, `sessions`, `preview ID`, `providers`, `models`, `keys` and `backups` return JSON. `key set REF --stdin` accepts one key via a pipe, not an argument. Offline `provider set` adds a route or merges a model; `model set`, `model default` and `model remove` manage its declarations. Close running instances before offline route changes.

`dsh-pi data maintain` runs `PRAGMA integrity_check` and `foreign_key_check`, checkpoint-truncates the WAL under the exclusive installation lease, and removes content-addressed `blobs/` files that neither the live database nor any SQLite backup references. Large session payloads (tool results, raw streams, request headers, system/developer messages) are stored under `data/dsh/blobs/<sha256 prefix>/<sha256>` with a `$dshBlob` reference in `session_events`; searchable user/assistant text stays inline. `dsh-pi data backup` snapshots SQLite, including committed WAL changes, under `data/dsh/backups/`. `verify ID` checks the manifest, digest, database and any encrypted credentials. `restore ID --yes` requires exclusive access, creates an automatic rollback snapshot and prints its ID. Restoring from the terminal closes the app. `delete-backup ID --yes` permanently removes the selected snapshot. Only restore trusted local backups: snapshots do not include the master key, attachments, `blobs/` or other non-database files. Back up the entire installation data directory separately; orphan cleanup retains blobs referenced by SQLite backups.

## In-tree terminal commands

Run `dsh-pi data` to locate the private installation directory used as `~` below. `/local`, `/save` and `/export` resolve paths inside the workspace-specific directory under `data/dsh/workspaces/`. Paths outside it are rejected.

To configure a built-in provider, open `/provider add`, choose the provider, and type or paste its masked API key. `Enter` saves the key and opens a searchable default-model picker listing the models the catalog or endpoint advertises; `Enter` on the highlighted model selects it and makes it the new-session default, while `Esc` skips the default change and keeps the saved route. During the connectivity check, press `Enter` to skip model discovery and keep the preset's default model. When a provider already has keys, use `↑`/`↓` in the prompt to select an existing key slot and replace it, or select the new-key row to append another slot; `/provider edit` and the provider picker start on the first existing key in edit mode. Press `Delete` then `Enter` on an existing slot to confirm its removal (`Esc` cancels); the confirmation names the key number, credential reference and masked prefix. A blank `Enter` reuses an existing environment or stored key. The key prompt only manages credential slots and does not render fixed endpoint or default-model metadata. New DeepSeek setups use [openai-responses](CONFIGURATION.md#deepseek-with-openai-responses) with Flash and Pro. Installed pi-ai catalog routes inherit their endpoint, protocol and model catalog; packaged presets absent from the installed catalog store their endpoint, protocol and model list in configuration. Custom providers and endpoint overrides are injected through `~/.dsh-pi/agent/models.yml`; see [Custom providers](CONFIGURATION.md#custom-providers-modelsyml). Run `/model` to switch routes or fetch additional model IDs using the saved credential; if discovery fails, saved models remain available.

The chat editor masks recognized API keys, bearer tokens, private keys and labeled passwords/credentials, including pasted text. On submission each recognized value is kept temporarily in memory for the current session only; the conversation, history and model receive opaque references such as `[secret DSH_CHAT_…]`. Nothing is written to the SQLite credential store, and the session copies disappear when the conversation ends or the process exits. References are never expanded automatically. Use `/secrets` (or `/secrets list`, `/secrets add [name]`, `/secrets rm <ref|name>`) to list or delete automatically detected values, or to enter arbitrary temporary keys or passwords in the masked field with an optional temporary variable name. Named entries are exported as environment variables into shell child processes only: each typed `!` shell-line command (for example `!curl -H "Authorization: Bearer $NAME" …`) and the model's shell tool calls for the same session. The model sees only the variable names, never the values; unnamed entries are available only in the password prompt. Detection covers text only and does not rewrite earlier sessions, scan image or binary file contents, or clear the system clipboard. Global provider API keys remain in `/data keys` and `/login`.

To manage an existing provider's keys, open `/provider` and select its row, or run `/provider edit <name>`. Built-in catalog routes expose only the API-key prompt; keys are stored in AES-256-GCM encrypted SQLite as the primary reference and `_2`, `_3`, … rotating on authentication failures. Custom routes injected from `~/.dsh-pi/agent/models.yml` keep their file-defined endpoint, protocol and models; the prompt only manages their keys. Use `/model` to switch the active session to the desired route.

During execution, a single `Agent ·` row sits above the tool log and previews the latest streamed content while tools run: streamed reasoning while the reasoning phase indicator is enabled and response text while output streams. It appears only once streamed content arrives, stays no wider than the compact tool log rows, and disappears when the turn settles. The default log shows the first two and latest two actions; if there are four or fewer, it shows them all. `Ctrl+O` cycles through action previews, full tool output, and the compact log. The final Markdown report stays expanded and shows the turn outcome, observed file changes, command exit statuses, and failed or unfinished tools. The final report and saved transcript never include raw model reasoning.

| Command | Meaning |
| --- | --- |
| `/help [command\|text]` | List commands by source without dumping the skill catalog. `/help <command>` describes one command, and `/help <text>` searches commands and installed skills. |
| `/model [model\|provider/model]` | Open the model picker, or select directly; Tab completes advertised routes with fuzzy ranking across provider, model id and display name. |
| `/permission [<preset>]` | Show the current permission preset or switch it (sandbox mode + approval policy). Tab after `/permission ` lists presets and `Shift+Tab` cycles them. Switch confirmations appear above the composer for two seconds; queries and errors stay in the transcript. |
| `/new` | Start a new conversation in this workspace without leaving the terminal: a fresh agent/session is created in-process, the current one is checkpointed and stays resumable, and the transcript swaps to the new conversation. |
| `/fork [title]` | Copy this conversation into a new session (seeded from the turn-closed log, `parentSession` recorded) and switch to it in-process; the source stays resumable. |
| `/rewind [turn]` | Fork the log up to just before a chosen turn and switch to it; with no argument, lists the rewindable turns. The current session is untouched. |
| `/tree` | Show this session's lineage — ancestors, the current session, and its forks — in a scrollable panel. |
| `/resume` | Pick a persisted session to resume; `Ctrl+P` previews its last messages. Enter reopens the chosen session in its own workspace: the launcher restarts the app there and the transcript comes back with its model route. |
| `/pin [id]`, `/unpin [id]` | Keep a session at the top of `/resume` (the current session when no id is given); pinned rows carry a `★` marker, and `Alt+P` toggles the highlighted row inside the picker. Stored in `~/.dsh-pi/pins.json`. |
| `/title [text]` | Show the session title, or pin a new one for this session. |
| `/rename <text>` | Alias of `/title` for the dsh-TUI habit; empty prints the current title. |
| `/save [--turn <n> \| --view] [--json \| --json-doc] [--code[:<n>\|<lang>]] [--force] [path]` | Write the full session, one turn, the current `/view` turn as Markdown, JSONL or JSON, or a code block with `--code[:<n>|<lang>]` (default under `exports/`, code files include the language in the name; existing explicit paths prompt for confirmation; `--force` skips it); Tab completes paths. |
| `/export [path]` | Write a self-contained HTML transcript for offline reading. Defaults to a unique file in `exports/`. Existing paths are never overwritten. Use `/save` for Markdown. |
| `/compact` | Compact older conversation history immediately through the host compaction service; takes no arguments. Success reports the direct token arrow, e.g. `284K → 224K tokens`. On DSH 0.4 the checkpoint defaults to quoting recent dialogue in `<recent-messages>`; see [Configuration](CONFIGURATION.md#context-compaction-dsh-04-preview) for `quoteRatio`, `quoteTokens`, `retainTail` and overflow retry settings. |
| `/shake` | Trim old tool results over 2,048 characters and pasted or recalled context blocks over 8,192 characters while keeping the latest turn and the original log. Takes no arguments. |
| `/copy [n\|code [n\|lang]\|test]` | Copy a final reply or code block via OSC 52, or send a fixed clipboard test marker. |
| `/dump` | Copy the whole transcript as Markdown via OSC 52 (reports lines, bytes and any size truncation). |
| `/open [link\|url]` | Open the newest http(s) link this session mentioned in the browser; non-http schemes are refused. |
| `/local [name]` | Edit a Markdown file in the workspace-specific data directory in `$VISUAL`/`$EDITOR` (a missing name opens a picker; naming a new file creates it). The TUI hands the terminal over and repaints on return; the command requires an idle agent. |
| `/status [panel\|print]` | Open a scrollable diagnostics panel, or append the same fields/prompt/tools to the transcript with `print`. |
| `/details [collapsed\|expanded\|hidden] [reasoning on\|off]` | Cycle global tool-card and reasoning visibility. |
| `/tool [all\|running\|ok\|failed\|hidden] [query]` | Filter/query tool cards (`name:`, `title:`, `error:`, `turn:` prefixes) and pick one to expand/collapse (`Ctrl+T` opens all). |
| `/history [--clear\|--delete <n>\|<query>]` | Search/insert a previous prompt (`Ctrl+P`); `--delete <n>` removes one record, `--clear` removes this workspace’s prompt history from SQLite after confirmation. |
| `/find [--role <role>] [text]` | Search this session's transcript, optionally only one speaker bucket; no argument opens a search box prefilled with the last query. `Ctrl+F` does the same, and `Enter` on a match opens its turn. |
| `/theme [violet\|ansi\|nord\|solarized\|gruvbox]` | Open a palette picker, or switch directly for this session. |
| `/color [#rrggbb\|reset]` | Override the accent color for this session (read at paint time, so the repaint is instant), or reset it to the active flavor. |
| `/tokens` | Show input, output including reasoning, cache reads/writes and hit rate, server web search/fetch/image-search counts, and context occupancy. |
| `/context` | Open the context panel: window occupancy, the provider/estimate anchor, system-vs-conversation composition, cache and session totals, and the six heaviest surface messages with a one-line preview. |
| `/changes [chat]` | `F4` toggles the embedded right-hand [file browser](FEATURES.md#previewing-files) for Git changes. `chat` shows completed tool edits from the current transcript view and is the default outside Git. Completed tasks with file edits open this panel automatically by default (`Auto-open changed files` in `/settings`). |
| `/preview [path[:line]]` | Read a workspace file in the right-hand preview rail. Try `/preview docs/FEATURES.md:20` to jump to a line or `/preview "my notes.md"` to view formatted Markdown. Press `m` to toggle the source. Omit the path to browse changes; `Esc` or `q` closes the rail and returns focus to the composer. |
| `/git [status\|diff [--staged] [path]\|log [n]]` | Browse changed files by Git status, inspect a patch with its summary, or view recent commits. All views are read-only. |
| `/commit [message]` | Preview and confirm a commit of verified edits from this open chat and its subagents. An omitted subject is drafted from that diff. Leaves other staged and unstaged changes in place. |
| `/todo` | Show the agent's current todo list (the latest `todo/write` snapshot of this turn; the host resets it at each turn boundary): counts plus one line per entry. Read-only; the model owns the list. |
| `/changelog [full\|last [N]]` | Show this package's release entries: the last release by default, the last N, or the whole changelog, rendered in a panel. |
| `/wt` (alias `/worktree`) `[list\|add [branch]\|switch <target>\|remove <target>]` | Managed git worktrees: create one on a new branch under `~/.dsh-pi/worktrees/`, list them, move the session into one through the launcher handoff, or remove one after confirmation (git refuses a dirty worktree). Uncommitted changes stay in the source checkout. |
| `/trace` | Open the tail of this session's event log — seq, local time, event type — in a scrollable panel. |
| `/tips` | Print the rotating keyboard and workflow tips. |
| `/recap` | Queue a bounded recap turn over the conversation so far (decisions, files, checks, next step). |
| `/btw [question]` | Ask a tool-free side question with a bounded conversation tail. Bare `/btw` browses up to 30 recent answers held in memory while this chat stays open. |
| `/retry` | Resend the latest failed or interrupted turn's original prompt as a new turn, including its attachments and matching skill or session context. If tools ran, confirm first. Later steering is excluded. A completed, cancelled, blocked or token-limited turn cannot be retried. `F5` is the keyboard shortcut for `/retry`. |
| `/reload-plugins` | When all agents are idle, reload Markdown prompt commands and skills, refresh agent presets and restart enabled managed MCP servers. Existing agents keep their preset revision. Profile declarations and extension hook/tool code changes need a restart (the shipped profile disables DSH HMR). |
| `/init [focus]` | Queue a BTAE initialization turn: loads the `btae-coding-agent` skill when installed (`initSkill`, default `btae-coding-agent`; empty disables the skill), runs `epe init` when the workspace ships the EPE CLI, then writes or merges the tracked authority set (`AGENTS.md`, `SPEC.md`, task-record and ADR templates); an omitted skill falls back to the packaged prompt. |
| `/agents` | Open the DSH Hub: live agent roster, background jobs, goal and plan. |
| `/jobs` | List this session's background jobs with status, progress and failure detail. |
| `/timeline [turn]` | Open the turn index (number, time, prompt); `Enter` opens that turn via `/view`, or pass a turn number to jump directly. |
| `/panel [on\|off]` | Toggle the right-hand session panel (`Ctrl+B`): model, cwd, tokens, cache, context, goal and jobs beside the transcript. When a preview is open, `Ctrl+B` switches the rail to these session facts. |
| `/agentview` | Open the session picker across all workspaces (`Tab` narrows to this one). |
| `/activity [ohm\|dots\|braille]` | Switch the working-indicator preset used by the prompt indicator and the ASCII/Unicode firework bloom on the boundary rule above the composer; the bloom frames cycle within the preset with one stable palette color per phase and the choice is persisted in `~/.dsh-pi/settings.json`. |
| `/home`, `/workspace` | List workspaces with session counts; resuming a session switches there. |
| `/add-dir` | Show the resolved sandbox scope (mode, workspace root, extra writable roots). |
| `/dirs` | List the session workspace and the sandbox's mode, root and extra writable roots. |
| `/setup` | Readiness checklist: registered provider routes and the selected model, workspace/branch/sandbox, `$VISUAL`/`$EDITOR`, terminal color/hyperlink/image capabilities, command and skill counts, session store and plan mode — with the fix for every missing piece. |
| `/lang [en\|zh]` | Show the current interface language or switch to English (`en`, default) or Chinese (`zh`). This updates the same saved preference as **Language** in `/settings`. |
| `/move <directory>` | Reopen this conversation in another workspace: the target is validated (exists, is a directory, not the current one, `~` expands), the session is checkpointed, and the launcher restarts there. |
| `/bg [list\|tail <id>\|restart <id>\|stop <id>\|<command>]` | Run a shell command detached with its output appended to `~/.dsh-pi/bg/<id>.log`, list tracked commands, show the last 20 log lines, restart one, or stop one by id; the terminal gets one notice when it exits. |
| `/collab [view\|status\|stop]` | Loopback HTTP/SSE server with a tokenized read-only viewer link. |
| `/join [<url>]` | Check a shared collab link (http(s) + viewer markup) and open it in the browser; bare shows the local link. |
| `/security plan\|scan [scanner]\|list\|show [id]` | Plan, run, list or show local scanner runs (semgrep/trivy); config in `~/.dsh-pi/security.json`. |
| `/cost` | Estimate this session's spend: sums the logged usage buckets, applies `~/.dsh-pi/pricing.json` (`provider/model` → USD per million tokens) and adds a per-turn breakdown; without an entry it names the missing key instead of guessing. |
| `/team [on\|off]` | Show the root session's Team mode and durable task board (task id, status, subject, owner), or switch the mode; the agent-team service is mounted by `dsh-base`. |
| `/supervisor [--workers N] [--plan] <task>` | Fan out to up to N concurrent local subagents in this workspace (default 3, max 5), then report each worker's status, elapsed time and answer. One tool-free planning call splits the task into independent slices. `--plan` prints the split without starting workers; a failed split (or `--workers 1`) runs one worker with the whole task. Cancelling disposes started workers. |
| `/balance` | Show the DeepSeek account state and, when signed in, recharge/bonus wallet balances (5 s query bound; failures and timeouts are reported, never guessed). |
| `/config [settings\|providers\|models\|plugins\|advanced]` | Open the unified configuration center: tabbed Settings, Providers, Models, Plugins and Advanced panels in one full-viewport TUI page. `1–5`, `Tab`/`Shift+Tab` and `←/→` switch sections, `Enter` changes the selected row, and `Esc` closes. The optional argument opens a section directly. On DSH 0.4, the Models tab also lists the shared auxiliary default and the Session titles, Timeline reports, Translation and Auto review overrides. |
| `/settings [typesafe\|ocr\|search\|hooks]` | Select **Language** and press `Enter` to switch between English and 中文 immediately. Terminal preferences — including **Auto-open changed files** (`autoPreview`, default on) — are saved in `~/.dsh-pi/settings.json`, and **Task notifications** can select `off`, `osc9` or `bell`. Open **TypeSafe**, **OCR providers**, **Web Search providers**, or **Hooks** (switch, per-event filters, hook-file trust) directly (or from the bottom of `/settings`) to configure host settings and encrypted API keys live. Hook listener changes save immediately with a restart hint. |
| `/vim [on\|off]` | Toggle Vim normal/insert handling in the editor (motions, inserts, `dd`/`x`/`D`, counts, `u`); persisted in `~/.dsh-pi/settings.json`. |
| Markdown | OMP renders supported Mermaid diagrams and math in the transcript. Unsupported diagrams retain their source. Standalone `![alt](path)` images use Kitty/Sixel with a text fallback. |
| `/provider [add\|edit <name>\|remove <name>\|ocr\|search]` | List configured routes plus quick entries for **OCR providers** (`/provider ocr`) and **Web Search providers** (`/provider search`). `/provider add` opens a searchable catalog of built-in providers across major APIs, OAuth subscriptions, coding/token plans, Git hosting helpers, hosted inference APIs, judge providers, gateways, cloud identity routing and local engines. Typing searches all plans flat with fuzzy ranked matching over ids, labels, aliases, vendor groups, default models, endpoints, credential variables and categories. With an empty query, same-vendor plans (for example OpenCode, OpenAI, Google, DeepSeek, Moonshot/Kimi, MiniMax, Xiaomi, Zhipu/Z.AI, Qwen/Alibaba and Cloudflare) collapse into tree branches: `Enter` or `→` expands a branch and `←` collapses it. Choosing one opens a key-only prompt: `↑`/`↓` selects an existing key slot to replace or the new-key row, `Delete` then `Enter` removes the selected existing slot, Enter saves the masked API key, then a searchable default-model picker lists the models the catalog or endpoint advertises; Enter sets the highlighted model as the new-session default and Esc skips the default change while keeping the route. The key prompt shows only editable credential state — fixed endpoint, protocol and model metadata are neither shown nor editable; custom routes are configured through `~/.dsh-pi/agent/models.yml`. Existing flag-based add and remove commands still work. |
| `/mcp`, `/plugin`, `/preset` | Inspect MCP servers, Loader entries and agent presets. |
| `/secrets [list\|add [name]\|rm <ref\|name>]` | Open the temporary session secret manager, or run `list` to print this conversation's entries, `add [name]` to enter a value in the masked field under an optional temporary variable name, and `rm <ref\|name>` to delete one entry. The panel's Add secret flow first asks for an optional variable name, then masks the value. Entries are named `DSH_CHAT_…`, stay in memory and are discarded when the session ends; named entries are exported as environment variables to shell child processes (typed `!` shell lines and the model's shell tools), with only their variable names listed to the model, while all saved entries remain reusable from the masked password prompt. Global key variables are managed by `/data keys` and `/login`. |
| `/login` | Open `/data keys` to manage stored credentials and view active sources. |
| `/hooks [status\|trust\|untrust]` | `.dsh-pi/hooks.json` shell hooks: show the project/user files and trust state, record the current file hashes, or revoke them. Editing a file requires trusting it again. `/settings hooks` edits the hooks switch and per-event filters. |
| `/tools [list\|status\|trust\|untrust\|reload]` | `.dsh-pi/tools/*.js` custom tools: `list` shows every tool the agent can call (`✚` marks custom ones); each module default-exports one tool object (or an array) with `name`, `description`, `parameters`, `output.schema`/`output.render` and `execute`; hash-bound trust, config `customTools`, and `/tools reload` after an edit. |
| `/marketplace [list\|indexes\|add <url>\|remove <url>\|search <text>\|install <package>\|remove <package>]` | Bare `/marketplace` (or `list`) opens the plugin marketplace page: built-in plugins appear installed and enabled by default, and `Enter` toggles the selected one; restart to apply. The page also lists profile bundles and **Search dsh-plugin online…**. `search <text>` queries the online dsh-plugin catalog over HTTPS and opens installable results; `install` and `remove` run `dsh plugin --profile dsh-pi add|remove <spec>`. The experimental `pluginMarket` service still powers custom `indexes`/`add <url>`/`remove <url>` when mounted. |
| `/update [--check]` | Check for a newer dsh-pi release; `--check` only reports current/available versions. Without `--check`, `/update` hands the checked version to the launcher, which acquires the exclusive installation lock, installs it with the owning package manager and reopens this session; without a launcher handoff it prints the `dsh-pi update` CLI guidance. Source checkouts are refused. |
| `/migrate`, `/terminal-setup` | Guidance: import status and the terminal capabilities this front door expects. |
| `/effort [id]` | List the current model's reasoning levels, or set one; the choice persists as the default. |
| `/palette` | Print every color and attribute role with its SGR pair. |
| `/view [all\|<turn>]` | Show only one past turn; `all` restores the live transcript. |
| `/scroll [top\|bottom\|up [n]\|down [n]]` | Scroll the transcript; no argument returns to the live bottom. `PgUp`/`PgDn` do the same on a single-line input. |
| `/clear` | Clear the transcript view. Session history is unchanged, the clear survives later theme/reasoning rebuilds, and `/find` still searches everything. |
| `/reload` | EXPERIMENTAL (dev): re-read the loader config files and apply the diff; requires an idle agent. |
| `/exit` | Leave the terminal. |
| `/q`, `/quit` | Aliases of `/exit`. |
| `/dsh …` | dsh-pi's own control surface (below). |
| `/dsh-<name>` | A Markdown prompt command (below). |
| `/hotkeys` | Every keyboard shortcut this terminal binds, grouped by editing, transcript, panels and session; `/keys` is its hidden alias. |
| `/queue [message]` | Queue a message as a follow-up turn instead of steering the running one; the driver runs it when the current turn ends. With no argument, open the pending-message panel: `Enter` pulls the selected message back into the editor, and `d`/`Delete` removes it. The composer band lists pending steering and follow-up messages; `Alt+Up` (or `Shift+Up`) restores the last one to the editor, preserving its delivery boundary and attachments. While a reply runs, double-press `Enter` to interrupt the reply and send all queued messages immediately, or press `Esc` to cancel and restore all queued messages to the editor in queue order. |
| `/stats [view\|stop]` | Whole-session summary from the durable log: turns, steps, user/assistant messages, tool calls, elapsed wall time and the token buckets the footer tracks. `view` serves the same numbers as a loopback dashboard page (`stop` ends it). |
| `/record [start\|stop\|status]` | Toggle an asciinema v2 cast of this screen under `~/.dsh-pi/recordings/`; replay with `asciinema play <file>`. |
| `/search`, `/hist`, `/cls` | Hidden aliases for `/find`, `/history`, `/clear`. |

### Session controls and automation

| Command | Behavior |
| --- | --- |
| `/restart` | Flush this session and reopen it in the same workspace with the launcher's flags. Finish active turns and jobs, cancel pending schedules and stop loops first. The launch prompt only runs on the first boot. |
| `/pause [on\|off\|status]` | Toggle the pause for agents in this runtime. Holds the next step, incoming model chunks and new tool dispatches. External work already started can finish. Use `/pause off` to continue. |
| `/schedule 10m check progress` | Queue a one-shot message. Also accepts `at 14:30`, ISO date-times and `reset` when the provider reported a future retry time. Times without offsets use the clock of the machine running dsh-pi. |
| `/schedule list`, `/schedule cancel <id\|all>` | Inspect or cancel pending messages in this chat. |
| `/loop 3 run checks` | Send up to three rounds, stopping on `LOOP_DONE` or a failed turn. Without a prompt, continue the current or next user task. Omit the count for an unbounded loop. `/loop off` stops future rounds. |
| `/guided-goal [objective]` | The current model asks about scope and acceptance criteria. Answer in chat, then use `/guided-goal start` to create a DSH goal or `/guided-goal cancel` to discard the interview. |
| `/autoresearch [count] <goal>` | Run measurable experiments for up to three rounds by default. The agent runs checks and reverts failed experiments. The controller requires a successful tool call and a consistent measurement report. Inspect with `status`, stop with `off`, or remove the local measurements with `clear`. |
| `/modelpreset [list\|save <name>\|load <name>\|delete <name>]` | Store model, effort and sampling controls in SQLite. `/modelpreset <name>` loads a preset. |
| `/sampling [temperature 0.3 maxTokens 512]` | Show or change this session's sampling overrides. `stop` accepts text or a JSON list. `/sampling clear [key]` removes overrides. Provider support varies. |
| `/prewalk [provider/model\|restart\|cancel]` | Use a different model for one turn, then restore the previous route. `restart` arms the previous handoff again. |

Schedules and loops wait for an idle chat and an empty editor. They run only while the chat stays open, and use normal model and tool permissions. `/loop` and `/autoresearch` are mutually exclusive. Automated turns count toward usage. Stopping a loop lets the active turn finish.

`/commit` records successful `edit`, `write` and `apply_patch` operations during this chat mount. It excludes shell modifications, restored history and unrelated sessions. Review overlapping edits manually. If the branch, index or selected files change during confirmation, run `/commit` again.

### Shortcuts

The slash menu shows the current model, context use, jobs, tools, follow-up queue and todo progress. After a failed turn, `/retry` moves to the top. Type `/help <command>` for the command's argument syntax.

| Shortcut | Action |
| --- | --- |
| `/switch`, `/fresh`, `/branch`, `/hub` | Use `/model`, `/new`, `/rewind` or `/agents` respectively. |
| `/plugins`, `/extensions` | Inspect the Loader inventory with `/plugin`. Use `/marketplace` to manage packages. |
| `/leave` | Stop sharing this session's local viewer. |
| `/advisor`, `/memory`, `/review`, `/handoff` | Call the corresponding `/dsh` workflow directly. |

### `/dsh`

`/dsh` reports status and manages dsh-pi's durable state:

| Subcommand | Meaning |
| --- | --- |
| `/dsh` or `/dsh status` | Working style, rules, memory, skills, keywords, tools and terminal status. |
| `/dsh config` | Effective configuration. |
| `/dsh context` | The prompt sections dsh-pi injects, with sizes. |
| `/dsh advisor [on\|off\|status]` | Second-model reviewer: reviews each finished turn and injects the review at the next step. |
| `/dsh judge [on\|off\|status]` | TypeSafe judge: provider, model, credential and counters for the automatic approval gate and question answerer. |
| `/dsh ocr [status\|auto\|native\|mineru\|paddle\|off]` | Show or update OCR provider mode, presets (`/dsh ocr mineru <precise\|agent\|custom\|url\|off> [KEY_REF\|keyless]`, `/dsh ocr paddle <cloud\|custom\|url\|off> [KEY_REF\|keyless]`), external endpoints & key references, and Responses/Anthropic media modes live across all surfaces. MinerU `precise` and PaddleOCR `cloud` use token cloud APIs; MinerU `agent` is keyless; `custom` targets self-hosted endpoints. |
| `/dsh search [status\|on\|off\|provider\|engines\|mode]` | Show or update DSH `web.searchProvider`, `dsh-pi-public` fallback toggle, ordered search engines, and Responses/Anthropic native web search modes live across all surfaces. |
| `/dsh rules` | List project and user rules, and their budget. |
| `/dsh rule <text>` | Add a rule. |
| `/dsh rule --remove <id>` | Remove a rule. |
| `/dsh clear` | Clear the project rule file. |
| `/dsh memory` | List, search, add, edit or remove curated memory entries. Search returns exact term matches first and semantic matches from `memoryEmbeddingProvider` (default local; open database `dsh-pi data`). |
| `/dsh skills` | Bundled skills plus the host's discovered catalog. |
| `/dsh hub` | Open the DSH Hub overlay. |
| `/dsh stats` | Open the DSH stats overlay. |
| `/dsh persona` | The working-style prompt actually in use. |
| `/dsh keywords` | Magic keyword state and tool-gated availability. |
| `/dsh doctor` | Diagnostics for the host row, profile and package. |
| `/dsh diagnostics [status\|show [n]\|export <path>\|clear]` | Local redacted diagnostics log: status, newest entries, export or clear. Nothing is uploaded; remote telemetry stays off by default. |
| `/dsh review`, `/dsh commit`, `/dsh handoff` | Queue one structured user turn for that workflow. |
| `/dsh help` | Full usage. |
| `/dsh evolve …` | Self-evolution service: targets, signals, propose, evaluate, approve, reject, apply, rollback, cycle and auto toggle (see below). |

### `/dsh evolve`

`/dsh evolve` is available when the host row enables `evolution: true` and a SkillRegistry checkout or `evolutionCommand` is configured. It evolves system-prompt assets (`prompt:<name>`), prompt commands (`command:<scope>:<name>`) and skill library skills (`skill:<name>`) through a candidate ledger in the workspace data directory. The model can inspect and propose with `dsh_evolve`; approval, rejection, apply and rollback are operator-only commands.

| Subcommand | Meaning |
| --- | --- |
| `/dsh evolve status` | Probe the SkillRegistry CLI, show the resolved path/command, candidate counts and auto-loop state. |
| `/dsh evolve targets` | List discoverable prompt, prompt-command and skill targets. |
| `/dsh evolve signals [target]` | Show merged SkillRegistry usage/search signals, optionally scoped to a skill target. |
| `/dsh evolve list` / `show <id>` | Candidate ledger rows, and one candidate's rationale, signals, evaluation and unified diff. |
| `/dsh evolve propose <target> [feedback] [--scope project\|user]` | Generate a candidate from the external optimizer or the active model route and stage it in SkillRegistry with `evolution stage` (bundle validation, version tags and experiment ledger included). Prompt baselines are seeded in the workspace prompt registry; skill targets must be released in the skills registry. |
| `/dsh evolve evaluate <id>` | Run `evolutionEvaluatorCommand` against the base/candidate bundle. |
| `/dsh evolve approve <id> [--reviewer NAME] [--reason TEXT]` | Independent approval through `skill-registry evolution decide`; records reviewer and reason in both registries. |
| `/dsh evolve reject <id> [--reason TEXT] [--reviewer NAME]` | Reject a pending candidate through `evolution decide --reject`. |
| `/dsh evolve apply <id>` | Apply an approved candidate after a base-drift check: write the released prompt to the override/command file, or materialize the released skill with `skill-registry materialize`. |
| `/dsh evolve rollback <id>` | Verify the applied local files were not edited, roll the SkillRegistry release pointer back to the pre-candidate version, and materialize or restore the local override. |
| `/dsh evolve cycle` | Run one automatic cycle now (respects `evolutionAutoTargets`, `evolutionAutoBatch`, evaluator approval and `evolutionAutoApprove`). |
| `/dsh evolve auto [on\|off\|status]` | Toggle and inspect the background loop. |
| `/dsh evolve help` | Full subcommand reference. |

`/dsh-agents list|send|interrupt` exposes the Agent Hub actions a terminal alone
cannot: roster, steer and cancel subagents. `/supervisor` is the inverse: it
starts the workers a fan-out needs and joins them instead of inspecting them.
Tab completes `/dsh` subcommands and
their own arguments (memory verbs and scopes, rule flags, workflow targets,
`skills <name>` from the invocable catalog), and completes live subagent names
after `send`, `show` and `interrupt` (plus `--live` after `list`).
