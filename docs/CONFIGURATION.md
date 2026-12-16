# Configuration

The `dsh-pi` launcher requires a writable installation. Run `dsh-pi data` to locate its private `data/` directory. Within launched processes `~` refers to that directory. Preferences live in `data/.dsh-pi/`. The `dsh` subdirectory holds SQLite, credentials, attachments and profiles. Prompt history is scoped by workspace in SQLite. Project rules, memory, notes and exports are scoped to `data/dsh/workspaces/<SHA-256 of absolute workspace path>/`. Project commands, hooks and tools can still be read from the workspace. Intentional project edits, Git operations and third-party programs have their own output paths. Running `dsh` directly uses its own environment.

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
| `delegationBudget` | `12` | Maximum new assignments per user request, including replacements (1–64). DSH depth and simultaneous capacity still apply. |
| `hooks` | `false` | Install the `.dsh-pi/hooks.json` shell-hook listeners; files still need `/hooks trust`. |
| `customTools` | `false` | Load `.dsh-pi/tools/*.js` modules; files still need `/tools trust`. |
| `lsp` | `false` | Register the `lsp` tool (hover, definition, references, diagnostics) over `~/.dsh-pi/lsp.json` servers merged with built-in TypeScript/Python/Rust/Go defaults. |
| `dap` | `false` | Register the `dap` tool (launch, breakpoints, stepping, stack, variables, evaluate) over `~/.dsh-pi/dap.json` adapters. |
| `security` | `false` | Enable `/security` scanner runs over `~/.dsh-pi/security.json` scanners (semgrep and trivy by default). |
| `browser` | `false` | Register the `browser` tool (CDP endpoint from `~/.dsh-pi/browser.json` or `DSH_BROWSER_ENDPOINT`). |
| `webSearch` | `true` | Register the `dsh-pi-public` fallback search provider: Exa, Tavily, SerpApi, Semantic Scholar and OpenAlex when configured, then pi's keyless engines (Startpage, DuckDuckGo, Ecosia, Google, Mojeek, then Bing RSS). Set `false` to disable the fallback. |
| `webSearchGuidance` | `true` | Inject prompt guidance: use the model provider's built-in search first, otherwise `web_search` when available. |
| `webSearchEndpoint` | `https://www.bing.com/search` | Bing RSS endpoint used by the fallback provider (`format=rss` is added). |
| `collab` | `false` | Enable `/collab`: a loopback HTTP/SSE server that streams this session read-only to a browser link. |
| `typesafe` | `false` | Opt in to the TypeSafe judge for approvals and choice questions when its key resolves. `/dsh judge on\|off` overrides this setting for the running process and respects explicit per-feature opt-outs. `/dsh judge status` shows credential availability, judgment counts and the last error. |
| `typesafeApprovals` | `true` (only with `typesafe`) | Let the judge grant or refuse an approval; set `false` to leave approvals human while keeping question answering. |
| `typesafeQuestions` | `true` (only with `typesafe`) | Let the judge answer an `ask_user_question` batch; set `false` to leave questions human. |
| `typesafeBaseUrl` | `TYPESAFE_BASE_URL` or `https://api.typesafe.ai` | System One endpoint. |
| `typesafeModel` | `TYPESAFE_DEFAULT_MODEL` or `jev-latest` | Judge model id (`jev-latest`, `jev-1.14.0`, or any id the endpoint serves). |
| `typesafeApiKeyEnv` | `TYPESAFE_API_KEY` | DSH credential reference. Store or rotate the key in `/settings typesafe`. A saved key takes precedence over the launch environment. Use `/data` to delete a stored key. |
| `typesafeApprovalThreshold` | `0.9` | Minimum confidence before an approval is settled without you. |
| `typesafeQuestionThreshold` | `0.8` | Minimum confidence before a question is answered for you. |
| `typesafeTimeoutMs` | `10000` | Per-attempt network bound for one judgment. |
| `background` | `false` | Enable `/bg` background shell commands. |
| `magicKeywords` | `true` | Install the `agent/pre-step` keyword listener. |
| `magicKeywordsUltrathink`, `magicKeywordsChillax`, `magicKeywordsOrchestrate`, `magicKeywordsWorkflowz`, `magicKeywordsJevify` | `true` | Per-keyword toggles. |
| `projectRulesPath` / `userRulesPath` | `rules.md` / `~/.dsh-pi/rules.md` | Project data and user rule files. |
| `projectMemoryPath` / `userMemoryPath` | `memory.jsonl` / `~/.dsh-pi/memory.jsonl` | Project data and user memory stores. |
| `projectCommandsDir` / `userCommandsDir` | `.dsh-pi/commands` / `~/.dsh-pi/commands` | Prompt-command directories. |
| `commands` | `true` | Load prompt commands. |
| `promptCommandPrefix` | `dsh-` | Prefix for prompt-command names; empty registers bare file names. |
| `ruleTool` | `true` | Register the `dsh_rule` tool. |
| `customToolMaxFiles` / `customToolMaxBytes` | `20` / `131072` | Custom-tool module count and size caps. |
| `customCommandMaxFiles` / `customCommandMaxBytes` | `32` / `64000` | Prompt-command file count and size caps. |
| `customCommandMaxBodyChars` / `customCommandMaxArgChars` | `32000` / `2000` | Expanded prompt-command body and argument length caps. |
| `hookTimeoutMs` / `hookMaxTimeoutMs` | `10000` / `60000` | Default and maximum hook timeout in milliseconds. |
| `hookMaxOutputChars` | `64000` | Retained hook stdout/stderr length. |
| `hookDenyExitCode` | `2` | Hook exit code that denies a pre-tool call. |
| `projectHooksPath` / `userHooksPath` | `''` (`.dsh-pi/hooks.json` / `~/.dsh-pi/hooks.json`) | Optional hook-file overrides. |
| `hooksTrustPath` / `toolsTrustPath` | `''` (`~/.dsh-pi/hooks-trust.json` / `~/.dsh-pi/tools-trust.json`) | Optional hash-trust record overrides. |
| `hookEvents` | all four | Enabled host hook seams (`session-start`, `pre-tool`, `post-tool`, `turn-end`). |

The bundle patch defaults `web.searchProvider` to `dsh-pi-public` when
`DEEPSEEK_API_KEY` is unset, so `web_search` falls back to the keyless provider
instead of the unusable DeepSeek search providers; with the key set, DSH keeps
its model-native search preference. `DSH_WEB_SEARCH_PROVIDER`, user settings,
or a later profile patch still override the selection.

The launcher also mounts the current directory's `.agents/skills` and the
invoking user's shared skill library at `<host-home>/.agents/skills` as extra
`skill-filesystem` roots (`customSkillDirs`), both in the interactive profile
and in headless runs. Discovery is a union of these roots with DSH's workspace
roots; the current directory precedes the shared library, so its entry wins a
duplicate name. Even though launched processes redirect `~` into the private
data directory, the shared root keeps the absolute host path. Set
`DSH_PI_GENERAL_SKILLS_DIR` to load a different shared directory, or override
the `skill-filesystem` row's `customSkillDirs` in the profile's
`cordis.patch.yml` to replace or disable these roots.

The legacy `tui` row accepts the terminal settings from
[`src/terminal/config.ts`](../src/terminal/config.ts): `sessionId`, `welcome`,
`showReasoning`, `maxToolOutputLines`, dialog sizes, `color`, `title` and the
`theme` prompt templates.

`fullscreen` defaults to `true`. The editor stays at the bottom while the wheel
scrolls the transcript. Hold the left button and scroll or drag to an edge to
select across screens. Release to copy through the same clipboard route as `/copy`.
Arrow keys still navigate prompt history. `Ctrl+End` returns to live output.

For terminal-native selection and scrollback, turn off Full screen in `/settings`
and restart, or set `fullscreen: false` in the profile. Inline mode leaves mouse
tracking disabled and the editor scrolls with the terminal.

`fullscreenExitTranscript` (default `true`) writes the conversation into the
restored screen's scrollback when a fullscreen session exits, so it stays visible
after the process ends.

`theme.palette` selects `violet` (default), `ansi`, `nord`, `solarized` or
`gruvbox`; `/theme` changes it for the running session only. Edit either row in
the profile's `cordis.patch.yml`, or through the DSH settings surface where one
is mounted.


## Environment variables

| Variable | Used for |
| --- | --- |
| `DSH_HOME` | Set by the launcher to `<install>/data/dsh`. External overrides are ignored. |
| `DSH_PI_GENERAL_SKILLS_DIR` | Shared skill library loaded by default; defaults to the invoking user's `~/.agents/skills` before `HOME` is redirected. |
| `DEEPSEEK_API_KEY` | DeepSeek credential for the default route when not stored in the DSH profile. |
| `TYPESAFE_API_KEY` | TypeSafe judge credential; `typesafeApiKeyEnv` changes the variable name. |
| `TYPESAFE_BASE_URL` | Overrides the TypeSafe endpoint (`typesafeBaseUrl` also overrides it). |
| `TYPESAFE_DEFAULT_MODEL` | Overrides the judge model id (`typesafeModel` also overrides it). |
| `DSH_BROWSER_ENDPOINT` | CDP endpoint for the optional `browser` tool (`~/.dsh-pi/browser.json` is the other source). |
| `EXA_API_KEY` | Exa search provider in the `web_search` service chain. |
| `TAVILY_API_KEY` | Tavily search provider in the `web_search` service chain. |
| `SERPAPI_API_KEY` | SerpApi search provider in the `web_search` service chain. |
| `SEMANTIC_SCHOLAR_API_KEY` | Optional Semantic Scholar API key; keyless requests still run at lower limits. |
| `OPENALEX_API_KEY`, `OPENALEX_MAILTO` | Optional OpenAlex key and polite-pool contact email. |
| `DSH_PI_DSH` | Selects a specific DSH executable for the launcher. |
| `DSH_PI_AUTO_UPDATE=0` | Turns off the launcher's periodic check for a newer supported DSH. |
