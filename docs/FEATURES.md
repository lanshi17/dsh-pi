# Features

Detailed reference for the interactive terminal and plugin features. For every command see [COMMANDS.md](COMMANDS.md); configuration keys are in [CONFIGURATION.md](CONFIGURATION.md).

## Default interactive terminal (`dsh-pi`)

| Surface | What you get |
| --- | --- |
| Transcript | During a turn, the `Agent ·` row previews the latest streamed content above compact action logs in every active phase, including while tool rows run: streamed reasoning while the reasoning phase indicator is enabled and response text while output streams. Tool rows and settled summaries use bold, title-cased tool tags with a distinct color per tool — `Edit` in warning yellow for file edits, `Read` in code cyan for file reads, `OCR` in accent magenta, `Websearch` in brand blue, `Bash` in success green, `Browser` in error red, and the title-cased registered name in a stable fallback color for every other tool. The preview appears only once streamed content arrives and keeps the latest streamed content while tools execute; the final report and session search never include raw reasoning, and tool arguments stay hidden. The preview is never wider than the compact tool log rows and disappears when the turn settles; it is omitted from history. A successful turn publishes its final Markdown report once, and the action log above it keeps a one-line summary plus the first two and last two actions (`Ctrl+O` expands the middle) — failures still surface inside the report in warning tone. Failures and cancellations keep their notices. A steering message closes the action log above it, so the rest of the turn renders below the message instead of updating a block that sits above it. Use `/details` or the tool panel to inspect tool output. A compaction checkpoint leaves a dim marker without erasing the history. |
| Screen | Inline startup clears the visible screen and earlier terminal scrollback. The prompt sits at the bottom of the live view. Inline mode uses native wheel scrolling and selection by default. Set `fullscreen: true` for the alternate buffer and exit replay. While a turn or compaction runs, the boundary rule above the composer shows a compact ASCII/Unicode firework bloom whose frames follow the `/activity` preset; its color is fixed per phase from the active palette (no whole-line color cycling or moving highlight), `REDUCE_MOTION=1` freezes the frame, and no terminal title/tab progress sequence is emitted. |
| Editor | Multiline editing with history, `@file` completion over the session workspace, slash-command and `/skill:` completion, hint-driven argument completion (`/dsh ` including nested `/dsh memory`/`/dsh rule` arguments, `/details `, `/goal `, `/plan `, `/permission` presets — Tab lists them and `Shift+Tab` cycles them in the composer, `/find --role` values, `/save` flags), and bracketed paste. Submitting while the agent runs steers the turn; pending steering and follow-up messages appear in a band above the composer, where `/queue` shows a panel to edit (`Enter`) or remove (`d`) one and `Alt+Up`/`Shift+Up` pulls the last one back into the editor for re-editing at the same delivery boundary. Double-pressing `Enter` while a reply runs (`doubleEnterMs`, default 350 ms; set 0 to disable) interrupts the reply and immediately sends every queued pending message. `Esc` on a running reply (`escRecallsQueue`, default true) cancels the turn and restores all queued user messages to the editor in queue order instead of discarding them. `F5` retries the most recent failed turn like `/retry`. With no selection, `Ctrl+C` or `Esc` cancels a turn; `Ctrl+C` on an idle prompt clears the buffer together with any open completion list, and on an empty idle prompt it only arms the exit — the placeholder row says `Press Ctrl+C again to exit.` and a second press leaves, while any other key disarms it (`Ctrl+D` still exits from an empty prompt). Holding `Ctrl+C` never leaves: the terminal's autorepeat and the key-up of the arming press are not presses, and a confirming press only counts once it stops repeating. |
| Shell lines | `!<command>` runs the line with `sh -c` in the session workspace and streams stdout/stderr into a transcript card (bounded tail buffer, tail-skewed folding for long output, exit status on completion); the editor stays live while it runs, and the output never reaches the model unless you quote it. Named `/secrets` entries for the current session are exported as environment variables into shell child processes only — `!<command>` (`$NAME` works in the command) and the model's shell tool calls for that session; the model sees only the variable names, never the values, and unnamed entries are not exported. When the command requests a password (for example `[sudo] password for …:`, `Password:`, an SSH passphrase or a Chinese password prompt), the terminal waits for manual input in a `Password required` overlay that masks every character with `*`, then forwards the password only to the child process; saved `/secrets` entries for the current session are listed there and can be selected with `↑`/`↓` + `Enter` instead of typing the value again; `Esc` cancels the command. Only a typed line runs: a launcher-seeded initial prompt that starts with `!` is placed in the editor instead, and closing the session stops a line still running. `/bg` runs commands detached instead. |
| Scrolling and selection | Drag to select with your terminal by default. Arrows navigate history. `PgUp`/`PgDn`, `Ctrl+Home`/`Ctrl+End` and `/scroll` move the viewport. For in-app wheel scrolling and cross-page selection, enable **Capture mouse in full screen** in `/settings` and restart. |
| Status line | The default layout keeps the model and workspace together, with usage and context on the right once available. The Git branch label follows HEAD checkouts live (from shell lines or another terminal), and `/setup`/the DSH Hub read the refreshed branch. Narrow terminals prioritize queued instructions and context over token counts. `Ctrl+B` shows session details in the right-hand rail or below the conversation in a narrow window. |
| Model picker | `/model` lists the advisory `ctx.llm` catalog with a fuzzy, ranked filter over routes, model ids, display names and descriptions; `Tab` completes a known `provider/model` route from the same cached catalog with the same ranking; `Shift+Tab` cycles the focused model's advertised reasoning efforts. A new session starts on the host's stored default (`agent-default-model`), and selecting a route persists it as that default, so a restart keeps it. `/config models` also edits the shared auxiliary model and per-task overrides for Session titles, Timeline reports, Translation and Auto review (DSH 0.4 preview). |
| Model failover | The **Model failover** built-in plugin (enabled by default; toggle in `/marketplace`) rotates through each configured API key of the current provider for the same model on authentication (`AUTH` / `INVALID_CREDENTIAL`, HTTP 401/403), quota (`QUOTA` / `ACCOUNT_QUOTA`, HTTP 402 or quota wording), rate-limit (`RATE_LIMIT`, HTTP 429) and server (`SERVER`, HTTP 5xx) failures before `agent/request-finish`; when all keys are rejected or quota is exhausted, it watches the failed attempt and selects only the next live `ctx.llm` provider that lists the same model id. It never switches to a different model: when every provider is exhausted for that model, the turn ends with the original error and no switch notice. When a provider remains, it records the session `model/selection`, shows a warning notice, and continues the failed turn with an empty `retry` message so the next step runs on the new provider with the standard model-switch notice. Providers exhausted for that model stay skipped in that session until they serve an assistant message again; a subagent obeys any mounted `subagentModelSelection` allowlist. The saved default model is not overwritten. |
| Sessions | `/resume` scans persisted sessions in the current workspace or across workspaces, using the projection cache when the profile mounts it. `Ctrl+P` opens a preview of the highlighted session's last messages (each row stamped with its local `MM-DD HH:MM` time); `PgUp`/`PgDn` page further back, `Ctrl+E` returns to the newest messages, `Ctrl+R` forces a fresh read, the heading shows the visible range (and the workspace in all-workspaces scope), and previews are cached (15 s TTL, 10 sessions) while the picker is open. `/new` starts a fresh conversation in the same workspace in-process: the app creates the agent/session through the same factory the loop uses at boot, checkpoints the conversation it is leaving, swaps the mounted transcript to the new one, and the previous conversation stays in `/resume`. A session that is still live in this process (the boot conversation, or one a previous `/new` left behind) is adopted in place instead of restarting. `/fork` and `/rewind` use DSH 0.4's unified `readonlyView().fork()` cut and `createFromData()` startup while keeping the same turn-closed boundary validation. Hidden aliases are listed at the bottom of `/help`: `/search`, `/hist`, `/cls`; `/hotkeys` shows every keybinding. `/title <text>` pins a session title. |
| Questions | `ask_user_question` renders inline between the transcript and the editor with numbered options, descriptions and paging. The shipped tool row uses DSH's timed mode: after the foreground wait (`timeout`, 120 s by default; `-1` waits indefinitely) the turn continues independent work and the unanswered call stays answerable. `Esc` on a timed or continued question hides the dialog without cancelling it, and `Shift+←` reopens the newest unanswered question — through its open waterfall or `ctx.userQuestions.answer` for a `continued` call; hiding or timing out shows a notice. Blocking questions with a Host deadline (DSH 0.4; also present on 0.3.0-rc.4, such as Computer Use approvals) show a live `Rejecting in Ns` / `N 秒后超时拒绝` countdown; the first key press holds the deadline through `holdTimeout`, so the question stays answerable instead of auto-rejecting. |
| History | `/history [query]` or `Ctrl+P` opens a searchable list of submitted prompts, seeded from the session log and SQLite (redacted, capped at 100 per workspace); `Enter` inserts the full prompt into the editor (including original line breaks), and `r` runs the selected prompt immediately. `/history --clear` asks for confirmation and removes this workspace’s persisted prompts. Row numbers are positions in the full history, so a filtered view still agrees with `/history --delete <n>`; `--delete` removes that entry from both the picker and disk, and `d`/Delete removes the selected row inside the panel. |
| Search | `/find [--role you\|assistant\|tool\|result] [text]` (or `Ctrl+F`) scans prompts, assistant replies, tool calls and tool results, then opens a scrollable match list with turn numbers, occurrence counts (`×N`), one-line snippets and underlined hits (`↑`/`↓`, `PgUp`/`PgDn`, `Home`/`End`, `Esc`). With no argument it opens a search box; the editor draft is preserved. Matches are selectable: `Enter` opens that turn through `/view`, scrolls to the hit and underlines the matched text (whole-line fallback when the phrase wraps). |
| Turn view | `/view <turn>` rebuilds the transcript around one past turn (with a `viewing turn N` banner and `/view all` to return live); live output stays out of the frozen view until it is closed. Inspection commands (`/scroll`, `/theme`, `/details`, `/find`, `/save`, `/status`, `/title`, `/help`, `/model`) keep the view; prompts and workflow commands return live. |
| Diagnostics | `/status` opens a scrollable point-in-time panel (summary fields, system prompt, registered tools); `/status print` appends the same text to the transcript; `/details` controls tool-card visibility. Private reasoning stays hidden. The **Diagnostics log** built-in plugin (local only; remote upload off) writes bounded redacted failure/routing events through host session telemetry and exposes `/dsh diagnostics [status\|show [n]\|export <path>\|clear]`. |
| Tool cards | `/tool [all\|running\|ok\|failed\|hidden] [query]` (or `Ctrl+T` for all) opens a selectable card list grouped under `Turn N` headers, showing each card's title, running/ok/failed status and (for failures) a one-line cause; the panel title summarizes total/running/failed/hidden counts; a query filters titles, tool names and failure causes (prefix `title:`, `name:`, `error:` or `turn:` narrows the field; `turn:` matches exactly and rejects non-numeric values), and a bare word searches all three. `Enter` expands/collapses the selected card in place (a hidden card reopens expanded), `h` hides/restores it, and the panel stays open for more actions; a title that differs from the tool name is shown as `title [name]`; `Esc` closes. It does not change the global `/details` mode. |
| Clipboard | Use your terminal's copy shortcut for native selections. With mouse capture enabled, press `Ctrl+C` to copy an in-app selection. Use `/copy` for a full reply and `/copy code` for a code block. Over SSH, the client terminal must allow OSC 52 clipboard writes and any multiplexer must forward them. Local sessions also use an installed clipboard writer. `/copy test` replaces the clipboard with `dsh-pi-copy-test` if allowed. Paste in another window to check. `bun scripts/verify-copy.mjs --mode probe` checks what the TUI emitted. |
| Save | `/save [--turn <n> \| --view] [--json \| --json-doc] [--code[:<n>\|<lang>]] [--force] [path]` writes the complete session, one turn, or the turn currently open through `/view` as Markdown, raw JSONL (`--json`) or one JSON document (`--json-doc`), independent of `/clear`; the default goes to a new `.dsh-pi/exports/<session>-<time>.*` file; explicit paths support `~/`, directories are rejected and an existing file asks for confirmation (`--force` skips the prompt). Tab completes the path argument. |
| Plan mode | DSH's `dsh-plan-mode` owns the mode: `/plan [message]` enters it, `/plan off` leaves, and `exit_plan_mode` presents the plan for approval through the question panel. The terminal shows a strip above the prompt, and `/status`, DSH Hub and DSH stats report the mode. |
| LSP | The model-callable `lsp` tool: hover, definition, references and published diagnostics from a language server started per workspace/language and reused; servers come from `~/.dsh-pi/lsp.json` over built-in defaults, never from the repository. |
| DAP | The model-callable `dap` tool: launch a configured adapter, set breakpoints, continue/step, inspect threads/stack/scopes/variables and evaluate; one session per workspace and adapter, disposed on unload. |
| Security | `/security plan\|scan [scanner]\|list\|show [id]` runs local scanners, normalizes their JSON into one finding shape, stores each run under `.dsh-pi/security/` and renders severity-ordered findings; scanner commands come from `~/.dsh-pi/security.json`. |
| Browser | The model-callable `browser` tool: open an http(s) URL in a local Chrome over CDP, snapshot the title/URL/visible text, click, type, evaluate JavaScript and capture a PNG; one session per process, closed on unload. |
| DevLex | The model-callable `devlex` tool over the DevLex MCP stdio server (`~/.dsh-pi/devlex.json` or `DEVLEX_ROOT`): resolve developer jargon, colloquial descriptions and vague UI/UX or engineering symptoms to canonical concepts, aliases, definitions, disambiguation and English search keywords for code retrieval and technical Q&A; `mode=reverse` maps a desired effect to concepts plus GitHub/Dribbble/Behance/Awwwards keywords. Configured servers are started lazily and reused until unload. |
| Web search | DSH's model-facing `web_search` tool with the `dsh-pi-public` fallback provider: Exa, Tavily, SerpApi, Semantic Scholar and OpenAlex when their keys/data exist, then pi's keyless engines (Startpage, DuckDuckGo, Ecosia, Google, Mojeek), then Bing RSS as a last resort. DSH still picks the model provider's native search first; the fallback applies only when no native provider is usable. Prompt guidance asks the model to prefer native search, then `web_search`, and to cite sources. |
| Collab | `/collab view\|status\|stop` starts a loopback-only HTTP server and prints a tokenized link; viewers watch the rendered transcript over Server-Sent Events. Read-only by construction: no inbound prompt, steer or approval path. `/join [<url>]` checks that a shared link is reachable and is a dsh-pi viewer, then opens it in the browser (bare shows the local link). |
| Hooks | `/hooks` shows project/user hook files, records trust hashes or revokes trust; `/settings hooks` edits the hooks switch and hook-event filters. Trusted hooks run as shell processes on session, tool and turn events. |
| DSH Hub | `/dsh hub` overlays the roster of live agents, background jobs, the durable goal and the current plan (the same turn-scoped `todo/write` fold as the plan strip and `/todo`). |
| DSH stats | `/dsh stats` overlays the session dashboard: model and effort, workspace and branch, token buckets and cache-hit rate, context occupancy, event/turn/step/tool counters, created/last times, goal and plan (the same turn-scoped `todo/write` fold as the plan strip and `/todo`). |
| Goal rounds | Automatic `/goal` continuation rounds compact the idle session between rounds when the **Goal round compaction** built-in plugin is enabled (default), keeping long autonomous objectives inside the context window; completed, paused, blocked or exhausted goals skip the extra compaction. |
| Welcome | The welcome screen shows the daily tip and, when space permits, `/model`, `/resume` and `/help`. During conversation or in a small terminal, the header fits on one line. Shortcuts appear on the divider above the empty prompt. Type `/` for common commands, keep typing to filter, press `Tab` to complete the highlighted command or `Enter` to submit exactly what you typed. `/keys` lists shortcuts. |
| Self-update | `dsh-pi update [--check] [--force] [--tag <tag>]` checks the published package (prerelease installs follow `next`, stables follow `latest`), installs the exact target with the owning bun/npm global installation, verifies the package version, and refreshes an existing profile. Interactive launches keep the installed compatible host and dsh-pi version instead of forcing updates; source checkouts are refused. `/update --check` reports versions in the terminal and `/update` exits through the launcher handoff so the package is replaced under the exclusive installation lock and the session resumes on the new code. `DSH_PI_AUTO_UPDATE=0` disables automatic managed DSH installation when no compatible host is available. |
| Colors | The default `violet` palette pins dsh-pi's accent and status hues (dark and light); `ansi` follows the terminal's own 16 colors; `nord`, `solarized` and `gruvbox` are named palettes with dark/light variants. Body text stays the terminal's foreground. `/theme` opens a picker with the current flavor preselected (`/theme <flavor>` selects directly), `/color #rrggbb` overrides the accent for the session, and the profile's `theme.palette` keeps a choice across launches. |

The terminal combines OMP's editor, Markdown renderer and terminal primitives
with dsh-pi's previews, settings, prediction and command layer; the front end
was adapted from DeepSeek Harness's former official terminal application. See
[`docs/ARCHITECTURE.md`](ARCHITECTURE.md),
[`docs/UPSTREAM-DESIGN.zh-CN.md`](UPSTREAM-DESIGN.zh-CN.md) and
[`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md).

### Previewing files

Previews open embedded in the main interface instead of as a modal window: the
right-hand rail takes one third of the screen while the transcript keeps the
left two thirds. Press `F4` or run `/changes` to review files in the
repository. The list groups conflicts, staged, unstaged and untracked files. A
file with both staged and unstaged edits has a separate patch in each group.
`/changes chat` shows successful tool edits in the current transcript view,
including a turn selected with `/view`. Outside Git, `/changes` opens that view
automatically.

When a task completes with file edits, the panel opens automatically with that
turn's changed files (labelled **Task edits**) and takes the keyboard for
review. This is the default; turn **Auto-open changed files** off in `/settings`
(or set `autoPreview: false`) to keep the rail closed after tasks. Press `F4`
to toggle the preview, `Ctrl+B` to switch the rail to the session panel, and
`Esc` or `q` to close the preview and return to the draft. The draft is never
submitted or discarded by preview navigation.

| Action | Controls |
| --- | --- |
| Select a file | `↑` or `↓`, or click a file in the list |
| Switch between the patch and the file currently on disk | `Tab` |
| Toggle formatted Markdown and numbered source in a document | `m` |
| Expand the preview and return to the list | `Enter` |
| Scroll the preview | `PgUp`, `PgDn`, `Home`, `End`, or the wheel over the preview |
| Reload the list and selected file | `r` |
| Return or close | `Esc`, or `q` to close the embedded panel and return focus to the composer |

Run `/preview src/app/index.ts:42` to open a workspace file at line 42. With
**Full screen** and **Capture mouse in full screen** enabled in `/settings`,
restart and use `Command+left click` or `Ctrl+left click` on a path in the
transcript, composer or changes list. The terminal must forward the click.
If the terminal or a multiplexer intercepts Command, use Ctrl or `/preview`.
Paths can include `:line:column` or `#L42`. Quote paths with spaces in chat.

Opening a Markdown file directly shows the formatted document unless you
specify a line number. Command-click or Ctrl-click local links inside the
document to follow them. Relative links resolve beside the open file.
Press `Esc` to return to the previous document.

Direct previews resolve paths from the session workspace. Git list entries
use the repository root. The viewer reads regular UTF-8 files in that root,
limits the preview to the first 256 KiB or 5,000 lines, and indicates truncation.
Previewing a file leaves the draft intact and sends no file contents to the model.

### Selecting and copying over SSH

Native selection works locally in the client terminal. The following steps
apply only when **Capture mouse in full screen** is enabled in `/settings`.

In Ghostty, enable mouse reporting and drag without Shift. Start in the
transcript and keep the left button down while scrolling, or hold the pointer
at the upper or lower edge. You can move past the edge into the header or
prompt. Release, press `Ctrl+C`, then paste in another Mac window with `Cmd+V`.

If a reattached shpool session ignores the mouse, press `Ctrl+L` to redraw and
request mouse reports again. If tmux is in copy mode, press `q` to leave it
first. If highlighting works but pasting fails, run `/copy test` and check for
`dsh-pi-copy-test` in the local clipboard.

Inside tmux, selection copy and `/copy` ask tmux to put the text in its paste buffer and forward
it to the attached terminal. If the terminal blocks OSC 52, you can still use
`prefix` then `]` to paste the buffer in tmux.

### Pasting attachments over SSH

Use your terminal's paste shortcut (`Ctrl+Shift+V` or `Cmd+V`) both locally
and over SSH. Up to 10 lines and 1000 characters stay editable. Longer pastes
show a numbered reference and a four-line preview while you compose. Backspace
removes the attachment in one step. Set `tui.pasteLines` to `1` to collapse
every multi-line paste, or adjust `tui.pasteChars` for long lines. The agent
receives the full text and, on a vision route, the images.

When the terminal forwards `Ctrl+V` as a key, local sessions try an image
first, then text. Over SSH, dsh-pi never reads the server's desktop clipboard.
Terminals with [OSC 5522 paste events](https://sw.kovidgoyal.net/kitty/clipboard/)
can send images directly; an explicit read on a supporting terminal may ask
for permission. If your terminal or multiplexer lacks support, run one of
these commands **on the client**, then paste normally in the remote prompt.

```sh
dsh-pi attach                   # clipboard screenshot
dsh-pi attach screenshot.png    # PNG, JPEG, GIF or WebP
dsh-pi attach report.csv        # saved file available to the agent
dsh-pi attach --code main.ts    # complete UTF-8 source in model context
```

`attach` replaces the local clipboard with encoded text. It needs a clipboard
writer such as `wl-copy`, `xclip`, `pbcopy` or `clip`; without one, it uses the
terminal's OSC 52 clipboard write. Screenshots need `wl-paste`/`xclip` on Linux;
macOS and Windows/WSL use built-in AppleScript and PowerShell readers (with
`pngpaste` preferred when installed). Use `--stdout` to pipe to your own writer.
The helper and SSH image transfers accept up to 8 MiB per attachment. The host
can impose lower limits. A pasted path alone refers to the remote filesystem.

## Plugin marketplace

`/marketplace` opens the interactive plugin marketplace. Built-in plugins are
listed as installed and enabled by default; select a row and press `Enter` to
disable or re-enable it. Changes persist in the profile's `dsh-pi` settings and
as explicit overrides in the launcher-wide `~/.dsh-pi/builtin-plugins.json`, so
headless, ACP and SDK launchers see the same choice. Activation happens on the next
start because the shipped profile disables DSH HMR; the row shows `restart to
apply` until then.

Built-in plugins: Orchestration & swarm, TypeSafe judge, DeepSeek provider
extensions, LSP tool, DAP tool, Browser tool, DevLex terminology, Hooks, Custom
tools, Tool guardrails, Diagnostics log, Web search fallback, OCR, Security scans, Collab viewer, Self-evolution,
Advisor, Prompt commands, Magic keywords. External profile packages remain
installable and searchable through `/marketplace search|install|remove`.

The page also offers **Search dsh-plugin online…**: it fetches the community
`dsh-plugin` catalog over HTTPS (`https://api.dsh-plugin.org/plugins.en.json` or
`plugins.zh.json`, overridable with `DSH_PI_DSH_PLUGIN_CATALOG_URL`), searches
names, descriptions, features, topics and owners locally, and installs the
selected entry after confirmation through
`dsh plugin --profile dsh-pi add <spec>` (npm package when listed, otherwise
`github:owner/repo`). `/marketplace search <text>` opens the same online results
directly.

## Configuration center

`/config` opens the unified configuration center, a tabbed full-screen TUI page
that fills the entire terminal viewport and keeps terminal preferences,
providers, models, plugins and management links under one surface:

- **Settings** — terminal preferences from `/settings` (including fullscreen
  mode for the next launch, language, palette, prompt prediction and
  notifications) plus the mounted host settings entries (TypeSafe, OCR, Web
  Search, Hooks). `Enter` toggles a preference inline; host entries open their
  specialized settings panels.
- **Providers** — model provider routes with add/API-key actions (and the
  post-key default-model picker during onboarding), plus the OCR and Web Search
  provider panels.
- **Models** — advertised model routes with current/default markers; `Enter`
  selects a route inline and persists it as the new-session default.
- **Plugins** — the same built-in plugin marketplace list (enabled by default)
  plus **Search dsh-plugin online…** for the online catalog; `Enter` toggles a
  built-in plugin and shows `restart to apply` when the running process still
  uses the previous state.
- **Advanced** — links to the Data center, session secrets, MCP servers, agent
  presets, Loader plugins and workspaces panels.

Switch sections with `1`–`5`, `Tab`/`Shift+Tab` or `←`/`→`; move with `↑`/`↓`
and activate with `Enter`. `/config <settings|providers|models|plugins|advanced>`
opens directly on that section. `Esc` closes the center. `q` still acts as the
panel close key. The status line above the footer explains the active tab and
confirms or reports each action inline.

## Working style, rules, memory

- **Working style** — a concise, evidence-first persona section (`prompts/persona.md`, or `personaText`).
- **Durable rules** — project `.dsh-pi/rules.md` and user `~/.dsh-pi/rules.md`
  injected as a dynamic system-prompt section, edited by `/dsh rule` or the
  model's `dsh_rule` tool. A bullet starting with `[when: a|b]` is injected as a
  per-step hidden notice only when the prompt contains one of the terms.
- **Curated memory** — project and user `memory.jsonl` stores injected as a
  `<dsh-pi-memory>` section, edited by `/dsh memory` and the `dsh_memory` tool.
  Newest-first caps, 500-entry pruning, secret redaction on write, and optional
  hybrid search: exact term matches plus cosine hits from a derived per-file
  vector cache (`local` offline hash embedding by default, or a configured
  OpenAI-compatible `/embeddings` endpoint). The JSONL files stay the only
  source of truth; changing model or dimension rebuilds the cache.
- **Large session payloads** — strings over 16 KB in tool results, raw
  assistant streams, request headers, system/developer messages and non-text
  message parts are stored under `data/dsh/blobs/<sha256>/<sha256>` and
  rehydrated transparently before replay. See `dsh-pi data maintain`.

## Skills and magic keywords

Bundled skills: `dsh-workflow`, `context-management`, `system-prompts`,
`semantic-compression` and `tool-prompt-optimization`. By default the launcher
also mounts the current directory's `.agents/skills` and the invoking user's
shared skill library
(`~/.agents/skills` on the host home, configurable with
`DSH_PI_GENERAL_SKILLS_DIR`), taking the union with the workspace roots. They
merge with the host's discovered catalog, and `/dsh skills <name>` prints
details. `/init` loads the `btae-coding-agent` skill by default to bootstrap
the workspace as a BTAE project, falling back to the packaged
`prompts/session-init.md` prompt when the skill is not installed.

Magic keywords inject a hidden per-turn notice on `agent/pre-step`:
`ultrathink`, `chillax`, `orchestrate`, `workflowz`, `jevify`. The ones that
need a capability (`orchestrate`, `workflowz`, `jevify`) are tool-gated:
`orchestrate` needs a subagent/task tool, `workflowz` needs the DSH 0.4 PTC
`run_code` entry (and asks for a deterministic `tools.<name>(...)` program),
and `jevify` needs `run_code` or a subagent tool. DSH 0.4 removed the
`workflow` and `ralph` tools, so those keywords no longer reference them;
`chillax` cancels `ultrathink`. Matching masks code fences, inline code and
HTML/XML elements, and respects identifier and path boundaries, so a keyword in
code never triggers a notice.

## Prompt commands

Markdown files in `.dsh-pi/commands/*.md` and `~/.dsh-pi/commands/*.md` become
`/dsh-<name>` commands. `$ARGUMENTS` and `$1`…`$9` expand from the typed
arguments; project commands shadow user commands with the same name. The
command queues its expanded template as the next user turn.

## Self-evolution service

The **Self-evolution** built-in plugin (enabled by default, toggle from `/marketplace` or `/config`) adds `/dsh evolve`, the `dsh_evolve` tool and a configurable background loop. SkillRegistry (for example `/mnt/data/Projects/Research/06_skill-registry`) owns the evolution lifecycle: it stages externally produced proposals as pending candidates with version tags, records the experiment ledger, validates prompt and skill bundles, promotes candidates only through `evolution decide`, materializes released skills and rolls release pointers back. dsh-pi keeps a workspace ledger mapping each local candidate to its SkillRegistry experiment plus the local evaluation result and apply record.

- **Targets** — built-in system prompts under `prompts/*.md` with workspace `.dsh-pi/prompts/*.md` and user `~/.dsh-pi/prompts/*.md` override precedence, prompt commands from `.dsh-pi/commands` and `~/.dsh-pi/commands`, and skills from the workspace/shared `.agents/skills` library. The persona and web-search sections read overlays live.
- **Proposals** — `evolutionOptimizerCommand` runs an external wrapper with one JSON request (`asset_kind`, `target_kind`, `target_id`, `base_files`, `feedback`, `signals`) on stdin and expects `{"files": {...}, "rationale": "..."}` on stdout; when unset, one-shot `ctx.llm.stream()` proposes on the active session route with `prompts/evolution-propose.md` as the system prompt. dsh-pi writes the candidate bundle to a temporary directory and calls `skill-registry evolution stage --kind prompt|skill`, which validates the bundle and commits a pending candidate. Prompt and prompt-command assets live in a workspace-scoped prompt registry; the current local prompt is seeded as an approved baseline when absent or changed. Skill targets must already exist as a released SkillRegistry skill whose files match the local skill directory; a drift error asks you to sync and approve it first.
- **Gates** — candidates start `pending`; the optional local evaluator receives base/candidate files and returns `{"approved": bool, "reason": ..., "quality": ...}`. Approval and rejection call `skill-registry evolution decide` with the reviewer and reason; the model tool cannot approve, apply or roll back. `evolutionAutoApprove` only fires inside the background loop after an approving evaluation.
- **Apply and rollback** — prompt candidates write the released `PROMPT.md` from the workspace prompt registry to the project or user override file; skill candidates call `skill-registry materialize` after checking the local base bundle did not drift. Rollback verifies the applied local files were not edited, calls the SkillRegistry rollback for the asset, materializes or restores the previous local override, and records the rolled-back state.
- **Automation** — `evolutionAuto`, `evolutionIntervalMs`, `evolutionAutoBatch` and `evolutionAutoTargets` control background cycles; pending/approved candidates block their target so one target never accumulates concurrent candidates.

## TypeSafe judge

TypeSafe's System One answers small typed decisions over one JSON state, and
dsh-pi spends its calls on the two places the terminal interrupts a turn:
permissions and choice questions.

The judge is the **TypeSafe judge** built-in plugin, enabled by default (toggle it from `/marketplace` or `/config`; `typesafe: false` disables it). Open `/settings` → **TypeSafe** or run `/settings typesafe`. `typesafe: auto` turns the judge on when an `opencode-zen`, `opencode-go`, or `antdigital` provider route is configured, using that route's free System One model. OpenCode uses `jev-1.13-free` (Zen at `https://opencode.ai/zen/v1/systemone`, Go through the Console endpoint `https://opencode.ai/inference/systemone/v1/systemone`) authenticated by `OPENCODE_API_KEY`; AntDigital MaaS uses the limited-time free `lingdt-decision-1.0` at `https://maas-api.antdigital.com/v1/systemone` authenticated by `ANTDIGITAL_API_KEY`. Free availability is time-limited; `typesafe: true` uses an explicit TypeSafe endpoint. For explicit mode, save the API key through the masked input or set `TYPESAFE_API_KEY` in the launch environment; the DSH credential store takes precedence. `/dsh judge on` and `/dsh judge off` override the profile for this process until you change the master switch in the panel.

- **Approvals.** When DSH asks whether a tool call may run, the judge sees the
  tool, its arguments, the asker's reason, the workspace and your last prompt,
  and answers `allow` or `reject` with a confidence. A verdict at or above
  `typesafeApprovalThreshold` (default `0.90`) settles the request; anything
  lower falls through to the interactive answerer, which asks you.
- **Choice questions.** An `ask_user_question` batch becomes one typed question
  per option. Single-select questions are one choice; multi-select questions
  are one yes/no per option. A question with no options expects free text and
  cannot be answered by the judge, so the whole batch — DSH requires one answer
  per question — falls through to you.
- **Fail-open by construction.** A missing key, an unreachable endpoint, a
  malformed body or a timeout calls `next()`: the human answers exactly as
  before. Nothing is written to the transcript; DSH already records the
  approval outcome and the answer batch.
- **It reads untrusted text.** Prompts, tool arguments and question details
  are what the judge reasons over, and a request that talks its way past the
  judge is a real risk. The judge is a convenience gate, not a security
  boundary: keep `/permission` presets and the sandbox for anything
  irreversible, and set `typesafeApprovals: false` to leave approvals to you
  while keeping question answering. The state — the last user prompt, the
  pending tool call and its arguments — is sent to the configured endpoint.

`/dsh judge status` reports the provider (`typesafe`), source (explicit or
auto OpenCode route), endpoint, model, credential variable and per-process
counters (allowed, rejected, escalated, failed, answered). The judge lives in the host row, so it runs in both the
interactive terminal, headless runs, ACP sessions and SDK sessions.
