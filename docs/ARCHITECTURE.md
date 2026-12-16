# Architecture

dsh-pi is a DSH bundle with an in-tree terminal. The host row
(`lib/types/index.js`) contributes the persona, rules, memory, skills,
keywords, `/pi` commands and `pi_rule` / `pi_memory` tools. The deprecated
OMP frontend uses the same DSH profile as the default terminal.

## Profile

`dsh-pi` boots `$DSH_HOME/profiles/dsh-pi`, a base-backed profile:

```
package.json   dependencies: { "@deepseek-harness-pi/dsh-pi": "link:…" }
               dsh.profile.bundles: ["@deepseek-ai/dsh-base", "@deepseek-harness-pi/dsh-pi"]
```

The host row also owns the TypeSafe judge (`src/typesafe.ts` for the System One
transport, `src/judge.ts` for the two answerers). It registers on the
`approval/request` and `user-questions/request` waterfalls before either
frontend does, claims a request only when the judge's confidence clears the
configured threshold, and otherwise calls `next()`; a missing key, an outage or
a malformed answer never fails a request closed.

`cordis.patch.yml` is the bundle patch applied after `dsh-base`:

- replaces JSONL sessions and credentials with the install-local SQLite services. The terminal creates or resumes its Main Agent through `agent-loop`;
- inserts `session-reference`, the terminal prompt provider, the terminal row,
  `tool-ask-user`, and the `dsh-pi` host row;
- unions the current directory's `.agents/skills` with the launcher-resolved
  shared skill library (`DSH_PI_GENERAL_SKILLS_DIR`, the invoking user's
  `~/.agents/skills`) on `skill-filesystem`.

The launcher (`bin/dsh-pi`) creates the profile on first use with
`dsh plugin --profile dsh-pi add <package>` and builds the checkout when
needed. The default TTY launch starts the in-tree terminal directly; `dsh-pi omp`
is the compatibility frontend.

## Autonomous delegation

The [capability audit](ORCHESTRATION.md) describes the installed rc.2 profile and limits. The shared host contributes structured tool decisions, scoped guards and a replayable view of native session events. The model selects a strategy; DSH still owns every tool call, permission check, child and notification. The terminal displays the assignment, child progress, settlement and the Main Agent's assessment separately. `/supervisor` remains the explicit command with caller delivery.

## Deprecated OMP interactive terminal (`dsh-pi omp`)

`omp/dsh-extension.mjs` registers the command-backed OMP model
`dsh-bridge/agent`. It starts `dsh --profile dsh-pi --patch …/host.patch.yml`
with private stdin/stdout pipes. The patch disables the in-tree terminal and
mounts `src/omp-bridge.ts`. Prompts, cancellation, commands and dialog replies
go to DSH; committed model output, tool status and DSH dialogs come back. No
HTTP service or separate model credentials are needed. The OMP session is
in-memory and its local tools are not used for DSH turns.

The startup brand (`omp/dsh-welcome.mjs`) draws oh-my-pi's gradient mark
beside a two-line `DeepSeek Harness` wordmark and the dsh-pi version as an
extension widget above the editor; the first prompt or a guide command
replaces it with the hint, and OMP's own `omp` welcome card stays disabled.

OMP owns presentation only. Its route picker is a view over the DSH catalog,
`/skills` reads the DSH registry, and the footer's window and usage numbers
come from the `ready`, `model-selected` and `done` packets rather than OMP's
estimates. The root `/` menu lists terminal commands and `/supervisor`. Other DSH commands complete
and run as `/dsh /<command>`; they never fall through to an OMP command of the
same name. Sessions, models, credentials, tools, compaction and memory stay in DSH.

The launcher gives the OMP renderer its own config root (`~/.dsh-pi/omp`) and
ignores inherited `PI_CONFIG_FILES` unless `DSH_PI_OMP_CONFIG_FILES` is set;
`DSH_PI_OMP_CONFIG` or `~/.dsh-pi/omp/frontend.yml` overrides the bundled
overlay. The bundled overlay disables the native
OMP project settings provider. OMP still opens in the real workspace for file
completion and attachments: this is configuration isolation, not a filesystem
sandbox. DSH retains the original `DSH_HOME` and workspace and merges its own
shared and profile patches.

`/supervisor` fans a task out to local subagents directly. OMP shows planning
and worker status above the editor; only the final report enters the transcript.

`/resume` is the one session surface the frontend drives: it asks the bridge for
one bounded listing (`sessions`, answered by `src/omp-bridge/sessions.ts` from
the profile's session query, projection-cache titles and artifact mtimes),
shows it in a pi-style picker (`omp/dsh-resume-picker.mjs`: search, scopes,
pins, and an on-demand `preview` request for the highlighted session), and the
picked row — or `/resume <id|title>` — writes a resume request to the launcher
handoff file before exiting. `bin/dsh-pi` re-execs OMP in the session's
recorded workspace with `DSH_RESUME_SESSION`, so the DSH agent rehydrates the
log. The bridge then includes the bounded tail as `history` in its `ready`
packet, and the frontend replays it as one context-excluded custom card, which
is why a resumed terminal shows the earlier conversation while OMP itself keeps
no session store.

## Native DSH headless

Print mode, JSON mode, non-TTY stdin/stdout and `dsh-pi headless` delegate
to `dsh --profile headless`. DSH owns the headless profile, CLI parsing,
permissions, output format and exit status. The launcher mounts the same
`dsh-pi` host row through `bin/headless.patch.yml` (persona, rules, memory,
skills, prompts, hooks, `pi_rule`/`pi_memory` and the judge) so non-interactive
surfaces behave like the interactive one; only the terminal rows are absent.
The launcher does not start OMP or mount the bridge on this path.

## Default interactive terminal (`dsh-pi`)

`src/terminal/` is a port of DeepSeek Harness's former official terminal
application (`@deepseek-ai/dsh-tui`), removed upstream and maintained here.
It renders through `@earendil-works/pi-tui`.

The terminal injects `agents`, `sessions`, `commands`, `userInteraction`,
`tools`, `llm`, `systemPrompt`, `tokenMeter` and `tuiPrompt`, and mounts only
when `agent-loop` publishes the configured agent. Agent lifecycle, session
persistence and the model-facing `ask_user_question` tool stay in the host.

`src/terminal/screen.ts` owns the alternate screen: fullscreen is the default
screen mode (the transcript viewport is budgeted to the terminal's rows
already). It never requests mouse reporting and never changes alternate-scroll
mode, so native selection, copy/paste and wheel handling stay with the terminal
or multiplexer (iTerm2, Ghostty, Kitty, Windows Terminal, Terminal.app, tmux,
screen, shpool). Exiting restores the normal screen and replays the transcript
into its scrollback. `src/terminal/config.ts` exposes `fullscreen` and
`fullscreenExitTranscript` for deployments that want inline mode or a different
replay policy.

`src/terminal/prompt.ts` provides the `tuiPrompt` service: the prompt templates
and their live values (cwd, git branch, model, tokens, context). The status bar
is a template, not hard-coded rows.

`src/terminal/compat.ts` holds the few seams DSH does not publish as standalone
packages (the compaction-checkpoint predicate, the ask-user-question types, the
invariant installer). They mirror host shapes structurally; the runtime objects
always come from the host.

## Invariants

- No `@deepseek-harness-tui/*` dependency, script, environment variable or
  profile probe.
- The bundle must stay importable on a headless profile: the host row loads
  there, and only the terminal row requires a TTY.
- Host imports are limited to the `@deepseek-ai/dsh-*` packages declared in
  `peerDependencies`, resolved from the running DSH installation.
