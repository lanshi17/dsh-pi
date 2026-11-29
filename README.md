# dsh-pi

A Pi-styled terminal UI and host extension for
[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), built on
[dsh-TUI](https://github.com/ccch1mneyyy/dsh-TUI)'s rendering shell.

`dsh-pi` is a Pi-styled TUI, Pi profile, oh-my-pi working style, and model
toolset for DeepSeek Harness. It does not modify your existing `dsh-tui`
profile. It composes dsh-TUI as the terminal renderer and adds Pi's brand plus
the dsh-pi capabilities.

| Surface | What you get |
| --- | --- |
| **Pi theme** | `pi` (Pi dark: violet accent, blue border) and `pi-paper` (Pi light, contrast-tuned) runtime themes. |
| **Pi brand** | Pi's 4×2 coral/blue/yellow mark, compact `v…` header with Pi's key hints, straight composer rules and the two-row Pi footer. |
| **Pi welcome** | No dsh-TUI launchpad; `dsh --profile dsh-pi` opens directly on a Pi-style transcript, matching Pi's empty startup screen. |
| **Pi Hub** | A side panel listing live subagents, background jobs, pending attention, and the session goal/todo progress. |
| **Pi settings** | A `dsh-pi` page in `/settings` with host and TUI sections. |
| **Working style** | A terse, evidence-first system-prompt section derived from omp's house style. |
| **Magic keywords** | `ultrathink`, `chillax`, `orchestrate`, and `workflowz` inject hidden per-turn notices, like oh-my-pi; the delegation ones are tool-gated. |
| **Durable rules** | Project and user rules in the system prompt; `/pi rule`, `/pi rule --remove`, and the `pi_rule` tool. |
| **Bundled skills** | `pi-workflow`, plus adapted `system-prompts`, `semantic-compression`, and `tool-prompt-optimization` skills. |
| **`/pi` command** | Status, diagnostics, rule management, Pi Hub access, persona display, and the skill inventory. |
| **`/pi` completion** | Structured subcommand rows in the slash menu, with Chinese descriptions. |
| **`pi_rule` tool** | The model can add, list, remove, or clear rules without a human command. |
| **`dsh-pi doctor`** | Checks node, dsh, the profile bundles, the dsh-TUI version, the brand patch, package files, dependencies, the build, and the plugin link. |

The visual language is Pi's (earendil-works/pi), not the earlier omp orange
skin: the 4×2 mark, Pi's violet/blue dark theme, its compact welcome header,
straight composer rules and two-row cwd/context/model footer. The terminal
engine, transcript, editor, sessions and backend stay dsh-TUI's; the Pi shell
is applied by `scripts/patch-dsh-tui.mjs` to the installed package.

## 中文速览

`dsh-pi` 是一个基于 dsh-TUI 渲染外壳的 Pi 风格 TUI，拥有独立的 `dsh-pi`
profile，不会改你现有的 `dsh-tui` profile。视觉上按 Pi 原版复刻：4×2 珊瑚/蓝/
黄标志、紧凑版本/快捷键头部、无 launchpad 的空会话、直边框输入区和两行
cwd/context/model 底栏；另加 Pi Hub（含 goal/todo 进度）、可实时编辑的
`/settings` 页、`/pi` 子命令补全，以及 oh-my-pi 风格的人格、规则、技能、
`ultrathink`/`chillax` 魔法关键词和 `pi_rule` 工具。`dsh-pi doctor` 可一键
检查安装状态。

## Install

Requirements: Node `^22.19 || >=24`, DSH `>=0.2.0-rc.1 <0.3.0`, and a terminal.

```sh
cd /mnt/data/Projects/OpenSource/Admin/dsh-pi
pnpm install
pnpm build
```

Create the `dsh-pi` TUI profile and install both bundles:
`dsh-TUI` (the renderer/app) and this package (the Pi brand plus dsh-pi
capabilities):

```sh
dsh-pi setup
```

`setup` installs dependencies and builds the package when either is missing,
then runs both `dsh plugin` commands:

```sh
pnpm install
pnpm build
dsh plugin --profile dsh-pi add @deepseek-harness-tui/dsh-tui
dsh plugin --profile dsh-pi add .
```

If `~/.dsh/profiles/dsh-pi` already exists from another app (for example a Web
profile), remove it first or use a new profile name; a profile should not
compose both a Web app and the TUI app.

Check the result before launching:

```sh
dsh-pi doctor
```

It prints one PASS/WARN/FAIL line per check — node, dsh, profile, dsh-TUI
version, brand patch, package files, dependencies, build, and plugin link — and
exits non-zero on a failure. `dsh-pi doctor --json` emits the same checks as one
JSON object for CI. `dsh-pi --version` prints the package version; `dsh-pi
--help` lists the launcher commands.

Start with the launcher. It applies the Pi brand patch, then sets
`DSH_TUI_BRAND=pi` and `DSH_TUI_THEME=pi` for this process only:

```sh
dsh-pi
```

The launcher is `bin/dsh-pi`, a Node entry (not a shell script) so npm's
Windows shim and the POSIX bin behave the same. When the package is linked
globally it installs a `dsh-pi` bin, and this checkout also has it linked at
`~/.local/bin/dsh-pi`. Any argument the launcher does not own is passed through
to the profile app (`dsh-pi --resume <session>`).

`dsh --profile dsh-pi` also gets the Pi brand: the package's `postinstall`
applies the patch once, and the patched dsh-TUI defaults the DSH backend to the
`pi` brand. If a dsh-TUI reinstall replaces the patch, run the launcher once or
`node scripts/patch-dsh-tui.mjs` again. `node scripts/patch-dsh-tui.mjs --check`
reports the patch state without writing.

First run:

```text
/pi rule Run the failing test before editing the implementation
/pi rule --remove 1
/pi doctor
/pi hub
ultrathink check the migration for failure modes before editing
```

The startup screen matches Pi's empty TUI: the 4×2 mark and `v…` header, Pi's
key hints, a blank composer between straight rules, and the cwd/context/model
footer. There is no `π` footer cell in Pi parity mode.


## Startup screen

```text
  ▀▀█  v0.2.0
  █▀ █ escape interrupt · ctrl+c/ctrl+d clear/exit · / commands · ! bash · ctrl+o more
  Press ctrl+o to show full startup help and loaded resources.

  Pi can explain its own features and look up its docs. Ask it how to use or extend Pi.

  ────────────────────────────────────────────────────────────────────────────────────────────────

  ────────────────────────────────────────────────────────────────────────────────────────────────
  /tmp
  0.0%/1.0M (auto)                                         (provider) model · max
```

## What is Pi-styled

- **Palette**: Pi dark (violet accent, blue borders) and Pi light; the old omp
  orange skin is gone.
- **Brand**: Pi's 4×2 coral/blue/yellow half-block mark, Pi's key hints and a
  compact `v…` header. No giant `PI` / `AGENT` splash and no dsh-TUI launchpad.
- **Composer**: straight full-width rules instead of the rounded dsh-TUI input
  card; session/effort/expand glyphs are hidden in Pi mode.
- **Footer**: two plain rows — cwd above, context usage and provider/model/
  effort below — like Pi's footer.
- **Pi Hub**: a plugin side panel over dsh-TUI's existing subagent/job snapshot,
  extended with the live goal and todo progress. Live rows sort first; long
  rosters fold to eight rows each, todos to five, and section rules separate the
  goal, todo, agent and job blocks. The panel windows long content and scrolls
  with ↑/↓, PgUp/PgDn, Home/End, or the mouse wheel.
- **Settings**: a dedicated `dsh-pi` tab; host fields and TUI fields live in two
  namespaces so each row owns its config. Every field on the page is a live
  DSH volatile setting, with English labels and Chinese translations, grouped
  under inline Prompt / Magic keywords / Rule files headers.
- **Completion**: `/pi ` lists its subcommands in the slash menu with Chinese
  descriptions, driven by dsh-TUI's command-tree service.
- **Voice**: the working-style prompt section and `pi-workflow` skill carry the
  evidence-first, terse omp voice; `ultrathink` / `chillax` add per-turn depth
  control without polluting the transcript.

dsh-TUI's transcript, editor, model picker, sessions, and keybindings remain
the engine. The Pi startup shell (header, no launchpad, straight composer
rules, two-row footer) is a version-guarded text patch over the installed
dsh-TUI 0.20.x package; it does not fork the renderer.

## Brand patch

`scripts/patch-dsh-tui.mjs` adds the Pi brand to the **installed** dsh-TUI
package in the `dsh-pi` profile (`~/.dsh/profiles/dsh-pi/node_modules/...`):

- adds the `pi` value to the brand setting and the `pi` / `pi-paper` theme pair;
- defaults the DSH backend's auto brand to Pi, so direct profile launches match the launcher;
- replaces the launchpad with Pi's empty welcome: the 4×2 mark, `v…`, Pi's key
  hints and the “Pi can explain…” line;
- replaces the rounded composer with straight rules and hides dsh-TUI's
  session/effort/expand glyphs in Pi mode;
- replaces the segmented status line with Pi's two-row cwd/context/model footer.

The script is idempotent, runs as `postinstall`, runs before every `dsh-pi`
launch, and refuses to patch a dsh-TUI version other than `0.20.x` (it then
leaves the TUI running with the stock launchpad). After a dsh-TUI update, run
it again:

```sh
node scripts/patch-dsh-tui.mjs
```

The patch only touches that profile's installed package; your existing
`dsh-tui` profile and its node_modules are not changed.

## Copy & paste

Pi-style clipboard behavior in the fullscreen TUI:

- drag-select text and release to copy it; the same path works while the
  transcript is scrolled (the selection keeps the rows that scrolled off the
  viewport), and the highlight stays until Esc/typing clears it;
- `Ctrl+C` copies the active mouse/input selection instead of clearing it;
- `Ctrl+X` copies the active selection, or the last assistant message when
  there is no selection;
- `Ctrl+V` / `Alt+V` pastes text, file paths, or images (the terminal-native
  bracketed paste remains available with `Ctrl+Shift+V`);
- writes go to OSC 52 and the platform clipboard (`wl-copy`, `xclip`, `xsel`,
  PowerShell, `pbcopy`/`osascript`), including tmux passthrough, so copy/paste
  works across terminal windows and SSH sessions without a GUI clipboard.

With `fullscreen: false`, mouse selection is left to the terminal emulator's
native scrollback and clipboard.

## Commands

| Command | Behavior |
| --- | --- |
| `/pi` | Status: files, counts, magic keywords, enabled surfaces. |
| `/pi config` | Show the effective host-row and TUI-row settings. |
| `/pi rules` | List project and user rules with indices (max 50 per scope), plus prompt-budget and unreadable-file notes. |
| `/pi rule <text>` | Append a project rule. |
| `/pi rule --user <text>` | Append a user rule. |
| `/pi rule --remove <n>` | Delete rule n (`--user` for the user file). |
| `/pi rule --edit <n> <text>` | Replace rule n (`--user` for the user file). |
| `/pi clear [project\|user\|all]` | Remove rules from one scope, or both. |
| `/pi hub` | Open the Pi Hub panel. |
| `/pi skills` | List the four bundled skills and how many registered. |
| `/pi persona` | Print the effective working style and its source. |
| `/pi keywords` | List the magic keywords and whether their delegation tools are visible. |
| `/pi doctor` | Diagnose node, dsh, the running profile/bundles, the installed dsh-TUI and Pi patch, the TUI services and registered contributions, skill registration, and the rule files. |
| `/pi help` | Usage. |

Model-callable `pi_rule`:

| Action | Arguments | Effect |
| --- | --- | --- |
| `add` | `text`, `scope: project\|user` | Append one rule; duplicates are a no-op. |
| `list` | — | Return the current rules with per-scope indices. |
| `remove` | `index`, `scope: project\|user` | Delete one rule by its 1-based index. |
| `edit` | `index`, `text`, `scope: project\|user` | Replace one rule by its 1-based index. |
| `clear` | `scope: project\|user\|all` | Remove rules from one or both files. |

Rules:

```markdown
# dsh-pi rules

- Run the failing test before editing the implementation.
- Never narrate token budgets or effort estimates.
```

| Scope | Default file | Applies to |
| --- | --- | --- |
| Project | `<session cwd>/.dsh-pi/rules.md` | The current workspace |
| User | `~/.dsh-pi/rules.md` | Every session |

The prompt section keeps at most 200 rules / 24 KB and names the number it
omitted; `/pi rules` shows 50 per scope and notes the budget overflow (the file
itself is untouched). Writes are atomic and preserve
comments and prose. AGENTS.md / CLAUDE.md files stay owned by DSH's own
workspace-instruction loader; dsh-pi rules are a separate, explicit store.

## Magic keywords

A standalone lowercase prose word opts the turn into a mode without changing
the visible prompt. dsh-pi reads the step's admitted user messages and appends
one hidden, user-attributed notice:

| Keyword | Effect |
| --- | --- |
| `ultrathink` | Restate the goal, enumerate failure modes, compare approaches, then act; verify before claiming. |
| `chillax` | Keep reasoning brief and the change minimal; do not widen scope or narrate effort. Cancels `ultrathink` for the turn. |
| `orchestrate` | Scope the whole task, delegate independent slices to subagent/workflow tools in parallel, verify each phase. Only fires when such a tool is visible. |
| `workflowz` | Script a deterministic multi-phase workflow with the workflow tool, not ad-hoc calls. Only fires when that tool is visible. |

`chillax` cancels `ultrathink` when both appear, but `orchestrate` and
`workflowz` still apply. Fenced/inline code and identifiers do not trigger (`ultrathink.ts`, `foo::ultrathink`,
`ultrathink()` stay ordinary prose). Each keyword can be disabled globally or
individually in `/settings → dsh-pi`; `/pi keywords` shows the live gating.
The notice is a `notice`-form context message, not a normal user prompt, so it is not attributed to the user's
transcript row.

## Configuration

The `/settings` → **dsh-pi** page edits both namespaces. The profile rows also
accept config directly.

Host row (`dsh-pi`):

| Key | Default | Effect |
| --- | --- | --- |
| `persona` | `true` | Inject the working style into the system prompt. |
| `personaText` | `""` | Override the packaged `prompts/persona.md`. |
| `rules` | `true` | Inject project and user rules. |
| `skills` | `true` | Register the bundled skills. |
| `magicKeywords` | `true` | Inject `ultrathink` / `chillax` notices. |
| `magicKeywordsUltrathink` | `true` | Recognize `ultrathink`. |
| `magicKeywordsChillax` | `true` | Recognize `chillax`. |
| `magicKeywordsOrchestrate` | `true` | Recognize `orchestrate` when a subagent/workflow tool is visible. |
| `magicKeywordsWorkflowz` | `true` | Recognize `workflowz` when the workflow tool is visible. |
| `projectRulesPath` | `.dsh-pi/rules.md` | Relative to the session directory. |
| `userRulesPath` | `~/.dsh-pi/rules.md` | A leading `~` expands to `$HOME`. |

TUI row (`dsh-pi-tui`):

| Key | Default | Effect |
| --- | --- | --- |
| `theme` | `true` | Register `pi` and `pi-paper`. |
| `statusField` | `true` | Show the `π` footer cell. |
| `hubPanel` | `true` | Register the Pi Hub panel. |
| `commandTree` | `true` | Add `/pi` subcommand completion. |
| `settingsSection` | `true` | Register the `dsh-pi` settings page. |

The settings page deliberately does not expose `settingsSection` itself.
Every exposed field is a DSH volatile setting: prompt, rules, keyword and path
edits apply on the next turn. Fields that own a registration (`skills`,
`theme`, `statusField`, `hubPanel`, `commandTree`) are saved immediately and
take effect on the next start; the page says so in the field hint.

## Architecture

```
dsh-pi row (host)                         dsh-pi-tui row (dsh-TUI)
├─ systemPrompt.section ─ persona          ├─ tuiThemes.register ───── pi, pi-paper
│                        rules             ├─ tuiStatus.setField ──── optional π field (off)
├─ agent/pre-step ────── magic keywords    ├─ tuiPanels.register ──── Pi Hub
├─ skills.register ───── 4 SKILL.md        ├─ tuiCommandTrees ─────── /pi subcommands
├─ commands.register ─── /pi               └─ tuiSettingsSections ── 2 sections
├─ tools.register ────── pi_rule
└─ emits dsh-pi/* ────────────────────────▶ listens: refresh, open hub, track cwd
```

- The host row loads in every DSH profile; the TUI row declares `inject` for the
  four required dsh-TUI services, so it activates only after the TUI host is
  mounted. `tuiCommandTrees` is optional and soft-probed, so an older host
  still gets the themes, footer, Hub and settings.
- Service calls from the TUI row are made from its own live activation; this is
  what dsh-TUI's caller-bound registration checks require.
- Resolved config is a live view: volatile config references are unwrapped on
  every read, so `/settings` edits reach the next prompt assembly, rule read,
  or keyword match without a re-activation.
- Rules are read with `readFileSync` inside the prompt provider; missing files
  contribute nothing. Writes are atomic and preserve comments/prose.
- Magic-keyword listener: the dsh-pi listener calls `next()` first, then appends
  one `notice`-form user message per recognized keyword, so it composes with
  DSH's own pre-step providers instead of replacing them.
- `pi_rule` is a plain DSH tool definition; the plugin does not import the host
  tool runtime.

## Verification

```sh
pnpm check
dsh-pi doctor
```

- `tsc` over `src/` and `test/`;
- `node scripts/check-manifest.mjs` (Community v0.15 field shapes);
- The magic-keyword path was also verified end-to-end in a real DSH turn: a
  prompt naming `ultrathink` produced a persisted `user/message` whose
  `source.kind` is `dsh-pi-magic-keyword`, and the model answered the turn.
- 66 unit/integration tests: config volatility and the live view, rule
  add/remove/edit/clear plus prompt caps and budget warnings, magic-keyword
  matching and tool gating, full semantic theme-key coverage, Hub roster
  ordering/folding/windowing, WCAG contrast for every semantic palette color,
  the full `/pi` command surface, a real-Cordis magic-keyword waterfall, the
  profile/patch probe, contribution-state refusal handling for themes, hub,
  footer, settings and completion,
  prompt-section/skill/tool registration reporting, unreadable rule paths,
  package/manifest/file-list consistency, the real-Cordis
  host composition, and a fake dsh-TUI service set that registers the theme,
  footer, Pi Hub, settings, `/pi` completion tree, event-driven refreshes, and
  the Node launcher's `--version` / `--help`.

Build and package:

```sh
pnpm build
npm pack --dry-run
```

## Layout

```
src/index.ts             host row: persona, rules, skills, keywords, /pi, pi_rule
src/tui-entry.ts         TUI row: Pi theme, footer, Hub, settings, completion
src/config.ts            volatile schema + live resolved view
src/rules.ts             rule files, parsing, add/remove/edit, prompt caps
src/persona.ts           system-prompt sections
src/magic-keywords.ts    keyword matching and pre-step notices
src/profile.ts           profile/dsh-TUI/patch probe for /pi doctor
src/registry-state.ts    what the TUI row actually registered
src/skills.ts            bundled skill loading
src/command.ts           /pi
src/tool.ts              pi_rule
src/events.ts            host↔TUI and agent pre-step contracts
src/services.ts          soft probe + deferred service read
src/tui/theme.ts         pi / pi-paper
src/tui/status.ts        optional π field (disabled in Pi profile)
src/tui/panel.ts         Pi Hub (agents, jobs, goal, todos)
src/tui/settings.ts      two /settings sections
src/tui/command-tree.ts  /pi subcommand completion
skills/                  four packaged SKILL.md bodies
prompts/persona.md       the working style
scripts/check-manifest.mjs
scripts/doctor.mjs       dsh-pi doctor
scripts/patch-dsh-tui.mjs  Pi brand patch for installed dsh-TUI
bin/dsh-pi               launcher: help, version, setup, doctor, patch, boot
test/                    unit + real-Cordis + fake-dsh-TUI tests
```

## License

MIT. The adapted skills are derived from oh-my-pi (MIT); see
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
