# Changelog

All notable changes to dsh-pi. Keep a Changelog format; SemVer versions.

## [Unreleased]

### Changed

- `dsh-pi` now opens the original OMP terminal with DSH as its backend.
  Use `-p` for a one-shot answer or `--mode json` for OMP events. If you
  need the previous interface, run `dsh-pi legacy`.

### Added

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

### Fixed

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
