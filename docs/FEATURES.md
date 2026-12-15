# Features

Detailed reference for the default interactive terminal, plugin features, and the deprecated OMP frontend. For every command see [COMMANDS.md](COMMANDS.md); configuration keys are in [CONFIGURATION.md](CONFIGURATION.md).

## Default interactive terminal (`dsh-pi`)

| Surface | What you get |
| --- | --- |
| Transcript | During a turn, the default view shows compact action logs such as `Explored`, `Edited`, and `Ran`, not intermediate model prose, reasoning, or raw tool output. A successful turn publishes its final Markdown report once, and the action log above it condenses to one countable summary line (`12 actions (5 reads, 4 edits, 3 commands) · Ctrl+O to expand`) instead of replaying every row — failures still surface inside the report in warning tone. Failures and cancellations keep their notices. A steering message closes the action log above it, so the rest of the turn renders below the message instead of updating a block that sits above it. Use `/details` or the tool panel to inspect tool output. A compaction checkpoint leaves a dim marker without erasing the history. |
| Screen | Fullscreen by default takes the alternate buffer (DEC 1049) for the life of the session, the way any full-screen terminal program does: the layout fills the window while the shell's screen, cursor and scrollback sit untouched behind it, and the terminal comes back exactly as it was on exit. The conversation is then written into the scrollback as ordinary lines. `fullscreen: false` in the `tui` row draws inline instead. |
| Editor | Multiline editing with history, `@file` completion over the session workspace, slash-command and `/skill:` completion, hint-driven argument completion (`/pi ` including nested `/pi memory`/`/pi rule` arguments, `/details `, `/goal `, `/plan `, `/permission` presets, `/find --role` values, `/save` flags), and bracketed paste. Submitting while the agent runs steers the turn; `Ctrl+C` or `Esc` cancels it; `Ctrl+C` on an idle prompt clears the buffer together with any open completion list, and on an empty idle prompt it only arms the exit — the placeholder row says `Press Ctrl+C again to exit.` and a second press leaves, while any other key disarms it (`Ctrl+D` still exits from an empty prompt). Holding `Ctrl+C` never leaves: the terminal's autorepeat and the key-up of the arming press are not presses, and a confirming press only counts once it stops repeating. |
| Shell lines | `!<command>` runs the line with `sh -c` in the session workspace and streams stdout/stderr into a transcript card (bounded tail buffer, tail-skewed folding for long output, exit status on completion); the editor stays live while it runs, and the output never reaches the model unless you quote it. Only a typed line runs: a launcher-seeded initial prompt that starts with `!` is placed in the editor instead, and closing the session stops a line still running. `/bg` runs commands detached instead. |
| Scrolling and selection | The app never requests mouse reporting (no DEC 1000/1002/1003/1006 or alternate-scroll 1007 writes), so drag selection, copy/paste and wheel behavior stay exactly as in a normal terminal across iTerm2, Ghostty, Kitty, Windows Terminal, Terminal.app and persistent multiplexers such as tmux, screen and shpool. Use `PgUp`/`PgDn` (on a single-line input or once the view is scrolled), `Ctrl+Home`/`Ctrl+End` and `/scroll` to move the transcript viewport. |
| Status line | The default layout keeps the model and workspace together, with usage and context on the right once available. Narrow terminals prioritize queued instructions and context over token counts. `Ctrl+B` shows session details beside the conversation or below it in a narrow window. |
| Model picker | `/model` lists the advisory `ctx.llm` catalog with a filter box; `Tab` completes a known `provider/model` route from the same cached catalog; `Shift+Tab` cycles the focused model's advertised reasoning efforts. A new session starts on the host's stored default (`agent-default-model`), and selecting a route persists it as that default, so a restart keeps it. |
| Sessions | `/resume` scans persisted sessions in the current workspace or across workspaces, using the projection cache when the profile mounts it. `Ctrl+P` opens a preview of the highlighted session's last messages (each row stamped with its local `MM-DD HH:MM` time); `PgUp`/`PgDn` page further back, `Ctrl+E` returns to the newest messages, `Ctrl+R` forces a fresh read, the heading shows the visible range (and the workspace in all-workspaces scope), and previews are cached (15 s TTL, 10 sessions) while the picker is open. `/new` starts a fresh conversation in the same workspace in-process: the app creates the agent/session through the same factory the loop uses at boot, checkpoints the conversation it is leaving, swaps the mounted transcript to the new one, and the previous conversation stays in `/resume`. A session that is still live in this process (the boot conversation, or one a previous `/new` left behind) is adopted in place instead of restarting. Hidden aliases are listed at the bottom of `/help`: `/search`, `/hist`, `/cls`; `/hotkeys` shows every keybinding. `/title <text>` pins a session title. |
| Questions | `ask_user_question` renders inline between the transcript and the editor with numbered options, descriptions and paging. |
| History | `/history [query]` or `Ctrl+P` opens a searchable list of submitted prompts, seeded from the session log and `.dsh-pi/history.jsonl` (redacted, capped at 100); `Enter` inserts the full prompt into the editor (including original line breaks), and `r` runs the selected prompt immediately. New prompts append asynchronously, so a read-only workspace never blocks a submission. `/history --clear` asks for confirmation and removes the persisted file; Row numbers are positions in the full history, so a filtered view still agrees with `/history --delete <n>`; `--delete` removes that entry from both the picker and disk, and `d`/Delete removes the selected row inside the panel. |
| Search | `/find [--role you\|assistant\|tool\|result] [text]` (or `Ctrl+F`) scans prompts, assistant replies, tool calls and tool results, then opens a scrollable match list with turn numbers, occurrence counts (`×N`), one-line snippets and underlined hits (`↑`/`↓`, `PgUp`/`PgDn`, `Home`/`End`, `Esc`). With no argument it opens a search box; the editor draft is preserved. Matches are selectable: `Enter` opens that turn through `/view`, scrolls to the hit and underlines the matched text (whole-line fallback when the phrase wraps). |
| Turn view | `/view <turn>` rebuilds the transcript around one past turn (with a `viewing turn N` banner and `/view all` to return live); live output stays out of the frozen view until it is closed. Inspection commands (`/scroll`, `/theme`, `/details`, `/find`, `/save`, `/status`, `/title`, `/help`, `/model`) keep the view; prompts and workflow commands return live. |
| Diagnostics | `/status` opens a scrollable point-in-time panel (summary fields, system prompt, registered tools); `/status print` appends the same text to the transcript; `/details` cycles tool-card and reasoning visibility. |
| Tool cards | `/tool [all\|running\|ok\|failed\|hidden] [query]` (or `Ctrl+T` for all) opens a selectable card list grouped under `— turn N —` headers, showing each card's title, running/ok/failed status and (for failures) a one-line cause; the panel title summarizes total/running/failed/hidden counts; a query filters titles, tool names and failure causes (prefix `title:`, `name:`, `error:` or `turn:` narrows the field; `turn:` matches exactly and rejects non-numeric values), and a bare word searches all three. `Enter` expands/collapses the selected card in place (a hidden card reopens expanded), `h` hides/restores it, and the panel stays open for more actions; a title that differs from the tool name is shown as `title [name]`; `Esc` closes. It does not change the global `/details` mode. |
| Clipboard | `/copy` sends replies or code blocks via OSC 52. Every copy writes the terminal sequence through the multiplexer that owns the screen (tmux gets the DCS envelope as well as the plain write, GNU screen the chunked envelope), and it also feeds the first installed host clipboard writer, whichever layer the session came from: `pbcopy`, `clip`/`clip.exe`, `wl-copy`, `xclip`, `xsel`, `gpaste-client` or `termux-clipboard-set`. Only writers found on `PATH` are used, so a stock GNOME desktop that ships neither `wl-copy` nor `xclip` falls back to GPaste instead of writing into a missing binary. This is the only route that works in a VTE terminal (GNOME Terminal, Terminator, Tilix): VTE ignores OSC 52, so the copy lands through the host writer and pastes with the terminal's own paste shortcut. Over SSH the terminal sequence is the one that reaches your client, so the client must allow clipboard writes and any multiplexer must forward them. `/copy test` sends only `dsh-pi-copy-test`; paste into a separate local window to check whether it arrived. This replaces the clipboard if allowed; no session content is sent. Native selection (Shift+drag while the wheel is reported) works even in a terminal that blocks OSC 52. To settle both halves on the machine that hosts the TUI, run `node scripts/verify-copy.mjs` there: it drives the real TUI under `script(1)`, reports whether the app took the alternate buffer and reports the wheel without tracking drags (`startup` mode, the default) and whether `/copy test` writes its marker (`--mode probe`), and exits non-zero when either answer is wrong. |
| Save | `/save [--turn <n> \| --view] [--json \| --json-doc] [--code[:<n>\|<lang>]] [--force] [path]` writes the complete session, one turn, or the turn currently open through `/view` as Markdown, raw JSONL (`--json`) or one JSON document (`--json-doc`), independent of `/clear`; the default goes to a new `.dsh-pi/exports/<session>-<time>.*` file; explicit paths support `~/`, directories are rejected and an existing file asks for confirmation (`--force` skips the prompt). Tab completes the path argument. |
| Plan mode | DSH's `dsh-plan-mode` owns the mode: `/plan [message]` enters it, `/plan off` leaves, and `exit_plan_mode` presents the plan for approval through the question panel. The terminal shows a strip above the prompt, and `/status`, Pi Hub and Pi stats report the mode. |
| LSP | The model-callable `lsp` tool: hover, definition, references and published diagnostics from a language server started per workspace/language and reused; servers come from `~/.dsh-pi/lsp.json` over built-in defaults, never from the repository. |
| DAP | The model-callable `dap` tool: launch a configured adapter, set breakpoints, continue/step, inspect threads/stack/scopes/variables and evaluate; one session per workspace and adapter, disposed on unload. |
| Security | `/security plan\|scan [scanner]\|list\|show [id]` runs local scanners, normalizes their JSON into one finding shape, stores each run under `.dsh-pi/security/` and renders severity-ordered findings; scanner commands come from `~/.dsh-pi/security.json`. |
| Browser | The model-callable `browser` tool: open an http(s) URL in a local Chrome over CDP, snapshot the title/URL/visible text, click, type, evaluate JavaScript and capture a PNG; one session per process, closed on unload. |
| Collab | `/collab view\|status\|stop` starts a loopback-only HTTP server and prints a tokenized link; viewers watch the rendered transcript over Server-Sent Events. Read-only by construction: no inbound prompt, steer or approval path. `/join [<url>]` checks that a shared link is reachable and is a dsh-pi viewer, then opens it in the browser (bare shows the local link). |
| Pi Hub | `/pi hub` overlays the roster of live agents, background jobs, the durable goal and the current plan. |
| Pi stats | `/pi stats` overlays the session dashboard: model and effort, workspace and branch, token buckets and cache-hit rate, context occupancy, event/turn/step/tool counters, created/last times, goal and plan. |
| Welcome | The DeepSeek Harness mark, version and daily tip collapse to one line during conversation and in small terminals. The empty prompt shows shortcuts. Type `/` for common commands, keep typing to filter, press `Tab` to complete the highlighted command or `Enter` to submit exactly what you typed. `/keys` lists shortcuts. |
| Colors | The default `omp` palette pins oh-my-pi's accent and status hues (dark and light); `ansi` follows the terminal's own 16 colors; `nord`, `solarized` and `gruvbox` are named palettes with dark/light variants. Body text stays the terminal's foreground. `/theme` opens a picker with the current flavor preselected (`/theme <flavor>` selects directly), `/color #rrggbb` overrides the accent for the session, and the profile's `theme.palette` keeps a choice across launches. |

Feature-by-feature parity with the community `dsh-TUI` terminal is tracked in
[`docs/PARITY-DSH-TUI.md`](PARITY-DSH-TUI.md) with phases and host-owned gaps.
oh-my-pi parity is tracked in [`docs/PARITY.md`](PARITY.md) with a
one-page snapshot in [`docs/PARITY-STATUS.md`](PARITY-STATUS.md), and the
completion plan for every remaining oh-my-pi surface is
[`docs/OMP-PARITY-PLAN.md`](OMP-PARITY-PLAN.md).

The front door is a port of DeepSeek Harness's former official terminal
application; see [`docs/ARCHITECTURE.md`](ARCHITECTURE.md) and
[`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md).

### Pasting attachments over SSH

The `tui` settings `pasteLines` (1) and `pasteChars` (1000) set the maximum
inline paste size. Longer pastes appear as numbered references. Backspace
removes one reference. The agent receives the full text and, on a vision
route, the images. The session keeps the attachments when you resume.

Terminals with [OSC 5522 paste events](https://sw.kovidgoyal.net/kitty/clipboard/)
can send clipboard images directly through SSH. `Ctrl+V` explicitly requests
an image and may trigger a terminal permission prompt. If your terminal or
multiplexer lacks support, run one of these commands **on the client** with
dsh-pi installed, then paste normally in the remote prompt.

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

## Working style, rules, memory

- **Working style** — a terse, evidence-first persona section derived from
  oh-my-pi's house style (`prompts/persona.md`, or `personaText`).
- **Durable rules** — project `.dsh-pi/rules.md` and user `~/.dsh-pi/rules.md`
  injected as a dynamic system-prompt section, edited by `/pi rule` or the
  model's `pi_rule` tool. A bullet starting with `[when: a|b]` is injected as a
  per-step hidden notice only when the prompt contains one of the terms.
- **Curated memory** — project and user `memory.jsonl` stores injected as a
  `<dsh-pi-memory>` section, edited by `/pi memory` and the `pi_memory` tool.
  Newest-first caps, 500-entry pruning, and secret redaction on write.

## Skills and magic keywords

Bundled skills: `pi-workflow`, `system-prompts`, `semantic-compression` and
`tool-prompt-optimization`. They merge with the host's discovered catalog, and
`/pi skills <name>` prints details.

Magic keywords inject a hidden per-turn notice on `agent/pre-step`:
`ultrathink`, `chillax`, `orchestrate`, `workflowz`, `jevify`. The ones that
need a capability (`orchestrate`, `workflowz`, `jevify`) are tool-gated;
`chillax` cancels `ultrathink`. Matching masks code fences, inline code and
HTML/XML elements, and respects identifier and path boundaries, so a keyword in
code never triggers a notice.

## Prompt commands

Markdown files in `.dsh-pi/commands/*.md` and `~/.dsh-pi/commands/*.md` become
`/pi-<name>` commands. `$ARGUMENTS` and `$1`…`$9` expand from the typed
arguments; project commands shadow user commands with the same name. The
command queues its expanded template as the next user turn.

## TypeSafe judge

TypeSafe's System One answers small typed decisions over one JSON state, and
dsh-pi spends its calls on the two places the terminal interrupts a turn:
permissions and choice questions.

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

`/pi judge status` reports the provider (`typesafe`), endpoint, model,
credential variable and per-process counters (allowed, rejected, escalated,
failed, answered). The judge is registered in both frontends because it lives
in the host row, not the terminal.

## Deprecated OMP frontend (`dsh-pi omp`)

The compatibility frontend uses dsh-pi's bundled settings rather than standalone
OMP settings or `PI_CONFIG_FILES` overlays. DSH still owns the conversation.

In OMP, type `/` for terminal commands or `/dsh ` (with a trailing space) for
commands from the active DSH profile. Tab inserts the selected command so you
can add arguments. `/help` shows common actions. `/model` opens the DSH route
picker (arrow keys move the highlight, Enter commits it) and
`/model [provider/]model` selects a route directly; both switch the route the
next model request uses. `/providers` checks the active route, registered
providers and whether the DeepSeek API key was configured at launch. None of
them calls a model. `/resume` opens a pi-style picker over the persisted DSH
sessions: newest activity first, pinned rows `★`-marked and leading, a search
box, Tab for all workspaces, `⌃P` for a preview of the highlighted session's
last messages, Enter to reopen and Escape to clear the search or close. The
chosen session reopens through the launcher with its recent conversation
replayed as read-only rows above the prompt; `/resume <id-or-title>` skips the
picker, and `/new` starts fresh in the same workspace. Search for `/skill:` in
completion to find user-invocable skills. `/skill:<name> [instructions]`
loads one directly: the model receives the complete skill instructions, while
the transcript keeps the typed prompt and a compact `Skill · <name>` chip
instead of expanding the body. `/skills` lists the same catalog by name,
source and description; `/skills search <query>` filters it and
`/skills <name> [instructions]` loads a skill into the conversation.
The picker lists every route the profile registers, including a provider whose
credential is not stored yet: its profile's declared models are shown so the
route can still be selected (the request then reports the missing credential).
The picker and `/model ` argument completions read DSH settings, not OMP's
provider settings. Put shared DSH providers in `$DSH_HOME/cordis.patch.yml`,
or use `$DSH_HOME/profiles/dsh-pi/cordis.patch.yml` for a provider specific to
this profile. If the active provider cannot be reached, `/model` can still switch
to another configured route.
The OMP status bar's context meter uses the active route's resolved window
(for example `1M`, or `8.2K` for an 8k model), refreshed after every route
switch, rather than the bridge's registration placeholder. Its occupancy and
token counters come from DSH's provider usage as well: each turn reports the
prompt of its newest step plus the summed billable buckets, so the meter shows
what DSH actually sent to the model instead of OMP's estimate of the bridge
stream.

Use `/login` for credential setup. If the launcher reports an older DSH version,
run `dsh-pi update-dsh`. If you set `DSH_PI_DSH`, update that executable or unset the override.
A launcher installed globally drives whichever dsh-pi checkout the profile
already links, so a development checkout is not silently replaced by the older
global copy; run `dsh-pi setup` from the checkout to point the profile at it explicitly.

In the default terminal, `/dsh-session` shows the DSH session ID. DSH commands
are available through the `/` completion surface, and credentials and
permissions stay in the DSH profile.

`/supervisor <task>` is visible in the OMP `/` menu and fans the task out to local subagents directly —
there is nothing to pick, so the work starts at once. The terminal shows
planning and each worker's status as it changes, then the final report.
`/supervisor --plan <task>` prints the decomposition only.

The `/resume` command opens the pi-style
picker over the persisted DSH sessions (newest first, pins first, `/`-style
typing to search, Tab for all workspaces, `⌃P` to preview, Enter to reopen,
Escape to clear or close), after which the launcher restarts the frontend in
that session's workspace; `/resume <id-or-title>` reopens one without the
picker. The resumed transcript replays the
recent conversation above the prompt as read-only rows — DSH already holds that
history, so the model is not asked twice. Without
the launcher (`dsh --profile dsh-pi`), start `dsh-pi` again for a fresh terminal
session, or pass `dsh-pi --resume <id>`. `/dsh-session` shows the attached ID
and recent history.
Tool status, approval prompts and questions come from DSH. Text and reasoning are
shown when DSH commits a model step, so discarded attempts never appear as
part of the answer.

