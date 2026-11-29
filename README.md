# dsh-pi

A Pi-styled terminal UI and host extension for
[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), built on
[dsh-TUI](https://github.com/ccch1mneyyy/dsh-TUI)'s rendering shell.

`dsh-pi` is its own profile/app: it does not modify your existing `dsh-tui`
profile. It composes dsh-TUI as the terminal renderer and adds a Pi brand plus
the dsh-pi capabilities.

| Surface | What you get |
| --- | --- |
| **Pi theme** | `pi` (Pi dark: violet accent, blue border) and `pi-paper` (Pi light) runtime themes. |
| **Pi brand** | Pi's 4×2 coral/blue/yellow mark, compact `v…` header with Pi's key hints, straight composer rules and the two-row Pi footer. |
| **Pi welcome** | No dsh-TUI launchpad; `dsh --profile dsh-pi` opens directly on a Pi-style transcript, matching Pi's empty startup screen. |
| **Pi Hub** | A side panel listing live subagents, background jobs, and pending attention. |
| **Pi settings** | A `dsh-pi` page in `/settings` with host and TUI sections. |
| **Working style** | A terse, evidence-first system-prompt section derived from omp's house style. |
| **Durable rules** | Project and user rules in the system prompt; `/pi rule` and the `pi_rule` tool. |
| **Bundled skills** | `pi-workflow`, plus adapted `system-prompts`, `semantic-compression`, and `tool-prompt-optimization` skills. |
| **`/pi` command** | Status, rule management, Pi Hub access, and the skill inventory. |
| **`pi_rule` tool** | The model can add, list, or clear rules without a human command. |

The visual language is Pi's (earendil-works/pi), not the earlier omp orange
skin: the 4×2 mark, Pi's violet/blue dark theme, its compact welcome header,
straight composer rules and two-row cwd/context/model footer. The terminal
engine, transcript, editor, sessions and backend stay dsh-TUI's; the Pi shell
is applied by `scripts/patch-dsh-tui.mjs` to the installed package.

## 中文速览

`dsh-pi` 是一个基于 dsh-TUI 渲染外壳的 Pi 风格 TUI，拥有独立的 `dsh-pi`
profile，不会改你现有的 `dsh-tui` profile。视觉上按 Pi 原版复刻：4×2 珊瑚/蓝/
黄标志、紧凑版本/快捷键头部、无 launchpad 的空会话、直边框输入区和两行
cwd/context/model 底栏；另加 Pi Hub、`/settings` 页，以及 oh-my-pi 风格的人格、
规则、技能和 `pi_rule` 工具。

## Install

Requirements: Node `^22.19 || >=24`, DSH `>=0.2.0-rc.1 <0.3.0`, and a terminal.

```sh
cd /mnt/data/Projects/OpenSource/Admin/dsh-pi
pnpm install
pnpm build
```

Create the `dsh-pi` TUI profile. This is a **fresh profile**, separate from
`dsh-tui`:

```sh
# dsh-TUI is the renderer/app for this profile.
dsh plugin --profile dsh-pi add @deepseek-harness-tui/dsh-tui

# Add the Pi brand + dsh-pi capabilities.
dsh plugin --profile dsh-pi add .
```

If `~/.dsh/profiles/dsh-pi` already exists from another app (for example a Web
profile), remove it first or use a new profile name; a profile should not
compose both a Web app and the TUI app.

Start with the launcher. It applies the Pi brand patch, then sets
`DSH_TUI_BRAND=pi` and `DSH_TUI_THEME=pi` for this process only:

```sh
dsh-pi
```

The launcher is `bin/dsh-pi`; when the package is linked globally it installs a
`dsh-pi` bin, and this checkout also has it linked at `~/.local/bin/dsh-pi`.

`dsh --profile dsh-pi` also gets the Pi brand: the package's `postinstall`
applies the patch once, and the patched dsh-TUI defaults the DSH backend to the
`pi` brand. If a dsh-TUI reinstall replaces the patch, run the launcher once or
`node scripts/patch-dsh-tui.mjs` again.

First run:

```text
/pi rule Run the failing test before editing the implementation
/pi
/pi hub
```

The startup screen matches Pi's empty TUI: the 4×2 mark and `v…` header, Pi's
key hints, a blank composer between straight rules, and the cwd/context/model
footer. There is no `π` footer cell in Pi parity mode.

## What is Pi-styled

- **Palette**: Pi dark (violet accent, blue borders) and Pi light; the old omp
  orange skin is gone.
- **Brand**: Pi's 4×2 coral/blue/yellow half-block mark, Pi's key hints and a
  compact `v…` header. No giant `PI` / `AGENT` splash and no dsh-TUI launchpad.
- **Composer**: straight full-width rules instead of the rounded dsh-TUI input
  card; session/effort/expand glyphs are hidden in Pi mode.
- **Footer**: two plain rows — cwd above, context usage and provider/model/
  effort below — like Pi's footer.
- **Pi Hub**: a plugin side panel over dsh-TUI's existing subagent/job snapshot.
- **Settings**: a dedicated `dsh-pi` tab; host fields and TUI fields live in two
  namespaces so each row owns its config.
- **Voice**: the working-style prompt section and `pi-workflow` skill carry the
  evidence-first, terse omp voice.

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
| `/pi` | Status: files, counts, enabled surfaces. |
| `/pi rules` | List project and user rules with indices. |
| `/pi rule <text>` | Append a project rule. |
| `/pi rule --user <text>` | Append a user rule. |
| `/pi clear [project\|user\|all]` | Remove rules from one scope, or both. |
| `/pi hub` | Open the Pi Hub panel. |
| `/pi skills` | List the four bundled skills. |
| `/pi help` | Usage. |

Model-callable `pi_rule`:

| Action | Arguments | Effect |
| --- | --- | --- |
| `add` | `text`, `scope: project\|user` | Append one rule; duplicates are a no-op. |
| `list` | — | Return the current rules, labeled by scope. |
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
| `projectRulesPath` | `.dsh-pi/rules.md` | Relative to the session directory. |
| `userRulesPath` | `~/.dsh-pi/rules.md` | A leading `~` expands to `$HOME`. |

TUI row (`dsh-pi-tui`):

| Key | Default | Effect |
| --- | --- | --- |
| `theme` | `true` | Register `pi` and `pi-paper`. |
| `statusField` | `true` | Show the `π` footer cell. |
| `hubPanel` | `true` | Register the Pi Hub panel. |
| `settingsSection` | `true` | Register the `dsh-pi` settings page. |

The settings page deliberately does not expose `settingsSection` itself.

## Architecture

```
dsh-pi row (host)                         dsh-pi-tui row (dsh-TUI)
├─ systemPrompt.section ─ persona          ├─ tuiThemes.register ───── pi, pi-paper
│                        rules             ├─ tuiStatus.setField ──── optional π field (off)
├─ skills.register ───── 4 SKILL.md        ├─ tuiPanels.register ──── Pi Hub
├─ commands.register ─── /pi               └─ tuiSettingsSections ── 2 sections
├─ tools.register ────── pi_rule
└─ emits dsh-pi/* ────────────────────────▶ listens: refresh, open hub, track cwd
```

- The host row loads in every DSH profile; the TUI row declares `inject` for the
  four dsh-TUI services, so it activates only after the TUI host is mounted.
- Service calls from the TUI row are made from its own live activation; this is
  what dsh-TUI's caller-bound registration checks require.
- Rules are read with `readFileSync` inside the prompt provider; missing files
  contribute nothing. Writes are atomic and preserve comments/prose.
- `pi_rule` is a plain DSH tool definition; the plugin does not import the host
  tool runtime.

## Verification

```sh
pnpm check
```

- `tsc` over `src/` and `test/`;
- `node scripts/check-manifest.mjs` (Community v0.15 field shapes);
- 18 unit/integration tests, including the real-Cordis host composition and a
  fake dsh-TUI service set that registers the theme, footer, Pi Hub, settings,
  and event-driven refreshes.

Build and package:

```sh
pnpm build
npm pack --dry-run
```

## Layout

```
src/index.ts             host row: persona, rules, skills, /pi, pi_rule
src/tui-entry.ts         TUI row: Pi theme, footer, Hub, settings
src/config.ts            schema + resolved defaults
src/rules.ts             rule files, parsing, atomic writes
src/persona.ts           system-prompt sections
src/skills.ts            bundled skill loading
src/command.ts           /pi
src/tool.ts              pi_rule
src/events.ts            host↔TUI coordination events
src/services.ts          soft probe + deferred service read
src/tui/theme.ts         pi / pi-paper
src/tui/status.ts        optional π field (disabled in Pi profile)
src/tui/panel.ts         Pi Hub
src/tui/settings.ts      two /settings sections
skills/                  four packaged SKILL.md bodies
prompts/persona.md       the working style
scripts/check-manifest.mjs
scripts/patch-dsh-tui.mjs  Pi brand patch for installed dsh-TUI
bin/dsh-pi               launcher: patch + brand + theme + profile
test/                    unit + real-Cordis + fake-dsh-TUI tests
```

## License

MIT. The adapted skills are derived from oh-my-pi (MIT); see
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
