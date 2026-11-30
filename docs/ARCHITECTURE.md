# Architecture

dsh-pi is one npm package that plays two roles in the same process:

1. **A DSH bundle** (`lib/types/index.js`) — persona prompt section, durable
   rules, curated memory, bundled skills, magic keywords, `/pi` commands, the
   `pi_rule` / `pi_memory` tools.
2. **A terminal front door** (`lib/types/terminal/index.js`) — the interactive
   app that renders the transcript and drives one agent.

Both are Cordis plugins in the same composition. The terminal is ours; dsh-pi
does not declare, install, patch, probe or import
`@deepseek-harness-tui/dsh-tui`.

## Profile

`dsh-pi` boots `$DSH_HOME/profiles/dsh-pi`, a base-backed profile:

```
package.json   dependencies: { "@deepseek-harness-pi/dsh-pi": "link:…" }
               dsh.profile.bundles: ["@deepseek-ai/dsh-base", "@deepseek-harness-pi/dsh-pi"]
```

`cordis.patch.yml` is the bundle patch applied after `dsh-base`:

- patches `agent-loop` to create the single agent `main` in `process.cwd()`;
- inserts `session-reference`, the terminal prompt provider, the terminal row,
  `tool-ask-user`, and the `dsh-pi` host row.

The launcher (`bin/dsh-pi`) creates the profile on first use with
`dsh plugin --profile dsh-pi add <package>`, builds the package when
`lib/types` is missing, and then spawns `dsh --profile dsh-pi`.

## Terminal

`src/terminal/` is a port of DeepSeek Harness's former official terminal
application (`@deepseek-ai/dsh-tui`), removed upstream and maintained here.
It renders through `@earendil-works/pi-tui`.

The terminal injects `agents`, `sessions`, `commands`, `userInteraction`,
`tools`, `llm`, `systemPrompt`, `tokenMeter` and `tuiPrompt`, and mounts only
when `agent-loop` publishes the configured agent. Agent lifecycle, session
persistence and the model-facing `ask_user_question` tool stay in the host.

`src/terminal/screen.ts` owns the alternate screen: fullscreen is the default
screen mode (the transcript viewport is budgeted to the terminal's rows
already), and exiting replays the transcript into the normal screen's
scrollback. `src/terminal/config.ts` exposes `fullscreen` and
`fullscreenExitTranscript` for deployments that want the inline mode back.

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
- The bundle must stay importable on a headless profile; only the terminal row
  requires a TTY.
- Host imports are limited to the `@deepseek-ai/dsh-*` packages declared in
  `peerDependencies`, resolved from the running DSH installation.
