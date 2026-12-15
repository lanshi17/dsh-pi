# dsh-pi

**English** · [中文](docs/README.zh-CN.md)

A terminal and plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).

The default terminal (`dsh-pi`) runs directly inside DSH. DSH owns the agent, models, credentials, permissions, tools and sessions; it also runs non-interactive commands natively. dsh-pi adds the terminal front door, plus durable rules, curated memory, bundled skills, magic keywords, prompt commands and the `/pi` control surface. The deprecated `dsh-pi omp` command keeps the upstream OMP frontend available during migration.

Configure models, credentials, permissions and tools in DSH, not in OMP. Use `$DSH_HOME/cordis.patch.yml` for settings shared by DSH profiles, or `$DSH_HOME/profiles/dsh-pi/cordis.patch.yml` for the interactive profile.

## Install

Requirements: Node `^22.19 || >=24` for dsh-pi (DSH may require a newer Node), and DSH stable or RC releases on the `0.2.x` line from `0.2.2-rc.5` onward. The interactive profile requires `pnpm` for installation. Only the deprecated `dsh-pi omp` command requires [OMP](https://omp.sh) on `PATH` (or via `DSH_PI_OMP`).

```sh
npm install -g pnpm@12 @deepseek-ai/dsh @deepseek-harness-pi/dsh-pi
dsh-pi
```

The first interactive launch creates `$DSH_HOME/profiles/dsh-pi` (`~/.dsh/profiles/dsh-pi` by default) from `@deepseek-ai/dsh-base` and this bundle. `dsh-pi setup` does this explicitly; `dsh-pi doctor` checks the DSH runtime and profile.

Already installed? Upgrade the launcher and confirm the version:

```sh
npm install -g @deepseek-harness-pi/dsh-pi@latest
dsh-pi --version
dsh-pi setup
```

Interactive startup checks `@deepseek-ai/dsh@latest` at most once every six hours and installs a newer supported release for dsh-pi only, without changing the global `dsh`. If the update fails, startup continues with the existing host if it is compatible. Headless commands, `setup` and `doctor` do not check for updates. Set `DSH_PI_AUTO_UPDATE=0` to turn off automatic checks or `DSH_PI_DSH` to select a specific DSH executable; `dsh-pi update-dsh` checks immediately.

### Credentials

If the selected DeepSeek API route has no key, the terminal shows setup instructions before you send a prompt. For the default route, set `DEEPSEEK_API_KEY` in the launch environment, or run `dsh web` and save the key on the **Models** page. If the route uses a different credential reference, use the variable named in the terminal. Restart `dsh-pi` after setup. Never paste credentials into the chat.

The optional TypeSafe judge reads `TYPESAFE_API_KEY` (or the variable named by `typesafeApiKeyEnv`) from the launch environment. With a key present it answers approvals and choice questions it is confident about; without one it stays out of the way. See [TypeSafe judge](docs/FEATURES.md#typesafe-judge).

## Usage

```sh
dsh-pi                                   # interactive terminal, or one initial prompt
dsh-pi -p 'Summarize this repository'     # native DSH one-shot answer
git diff | dsh-pi                        # native DSH reads the task from stdin
dsh-pi --mode json 'Explain this module'  # native DSH newline-delimited events
dsh-pi headless --help                   # native DSH headless options
dsh-pi --resume <dsh-session-id>          # resume a DSH session
dsh-pi omp                               # deprecated upstream OMP frontend
```

`-p`, `--print`, `--json`, `--mode text|json`, piped stdin, or redirected stdout select the native `headless` DSH profile, not the interactive `dsh-pi` profile. In the interactive terminal, positional words form one initial prompt submitted after startup; use `--` before a prompt that starts with a dash. Scripts can use `dsh-pi headless` to pass options directly to DSH. To resume headlessly, run from the session's recorded workspace and pass `--session-id` (or `--resume` through the launcher). Native headless mode does not use the interactive terminal's commands or JSON events.

## Interactive terminal at a glance

| Area | Highlights |
| --- | --- |
| Transcript | Compact action logs during a turn, one final Markdown report, warnings for failures. `/details`, `/view` and `/tool` inspect output and past turns. |
| Editor and shell | Multiline editing, `@file` and argument completion, bracketed paste; `!<command>` runs a shell line in the workspace, `/bg` runs detached commands. |
| Sessions | `/new` starts a session in-process, `/resume` picks a persisted one, and `/fork`, `/rewind`, `/tree`, `/pin` and `/title` manage lineage and titles. |
| Models | `/model` picks or selects a route, `/provider` edits routes, `/effort` sets reasoning effort; choices persist as defaults. |
| Search and history | `/find` searches prompts, replies, tool calls and results; `/history` searches submitted prompts; `/status` and `/context` show diagnostics and context occupancy. |
| Display and output | `/theme` and `/color` change colors, `/scroll` and `PgUp`/`PgDn` page the transcript, `/save` exports Markdown or JSON. |
| Extensions | `/pi` manages rules, memory, skills, keywords and workflows; optional `lsp`, `dap`, `browser`, `/security` and `/collab` surfaces are enabled by config, and `/marketplace` manages profile packages. |
| Fullscreen | Takes the alternate screen, leaves mouse reporting to the terminal, and restores the shell on exit. See [terminal features](docs/FEATURES.md#default-interactive-terminal-dsh-pi). |

Pasting attachments over SSH, the working style, rules and memory, skills and magic keywords, prompt commands, TypeSafe judge and the deprecated OMP frontend are documented in [docs/FEATURES.md](docs/FEATURES.md).

## Commands

Type `/` for completion, `/help` for command groups, `/help <command>` for one command, and `/help <text>` to search commands and skills. Common entries:

| Command | Purpose |
| --- | --- |
| `/model` | Pick or select a model route. |
| `/new`, `/resume`, `/fork`, `/rewind` | Start, reopen, fork or rewind a session. |
| `/find`, `/history`, `/view` | Search the transcript or prompt history, or freeze one turn. |
| `/status`, `/context`, `/tokens` | Diagnostics, context breakdown and token usage. |
| `/save`, `/copy`, `/open` | Export, copy or open session output. |
| `/pi` | Status and control surface for rules, memory, skills, keywords, advisor, judge and workflows. |
| `/exit` | Leave the terminal (`/q` and `/quit` are aliases). |

The complete command reference, including `/pi` subcommands and hidden aliases, is in [docs/COMMANDS.md](docs/COMMANDS.md).

## Configuration

The `dsh-pi` row in the profile's `cordis.patch.yml` configures the host extension; the `tui` row configures the terminal (`fullscreen`, `fullscreenExitTranscript`, palette and prompt templates). See [docs/CONFIGURATION.md](docs/CONFIGURATION.md) for every key, default and environment variable, and [`src/terminal/config.ts`](src/terminal/config.ts) for the terminal schema.

Inspect the effective profile without touching your own DSH home:

```sh
DSH_HOME=/tmp/dshpi dsh plugin --profile dsh-pi add "$PWD"
DSH_HOME=/tmp/dshpi dsh --profile dsh-pi --dump-config
```

## Documentation

| Document | Contents |
| --- | --- |
| [docs/FEATURES.md](docs/FEATURES.md) | Interactive terminal surfaces, SSH paste attachments, OMP frontend, rules/memory/skills, prompt commands, TypeSafe judge. |
| [docs/COMMANDS.md](docs/COMMANDS.md) | Every terminal command and `/pi` subcommand. |
| [docs/CONFIGURATION.md](docs/CONFIGURATION.md) | `dsh-pi` and `tui` config keys, defaults and environment variables. |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Row map, profile layout and package invariants. |
| [docs/PARITY-DSH-TUI.md](docs/PARITY-DSH-TUI.md) | Feature parity with the community `dsh-TUI` terminal. |
| [docs/PARITY.md](docs/PARITY.md), [docs/PARITY-STATUS.md](docs/PARITY-STATUS.md), [docs/OMP-PARITY-PLAN.md](docs/OMP-PARITY-PLAN.md) | oh-my-pi parity and completion plan. |
| [CHANGELOG.md](CHANGELOG.md) | Release history. |
| [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) | Upstream attribution. |
| [docs/README.zh-CN.md](docs/README.zh-CN.md) | Chinese quick overview. |

The front door is a port of DeepSeek Harness's former official terminal application.

## Development

```sh
pnpm install
pnpm run check          # build + test type-check + manifest + package + tests
node scripts/doctor.mjs
```

## Layout

```
bin/dsh-pi             launcher and profile bootstrap
cordis.patch.yml       bundle patch (agent, terminal, host row)
omp/                   original OMP extension and host overlay
src/                   host extension (persona, rules, memory, skills, /pi)
src/terminal/          in-tree terminal front door
prompts/               packaged persona
skills/                bundled skills
scripts/               manifest, package and doctor checks
docs/                  feature, command and configuration references
test/                  node:test suites (test/pty.test.ts and test/app-boot.test.ts drive real PTYs under script)
```

## License

MIT. Bundled skills and visual ideas are adapted from MIT-licensed oh-my-pi; the terminal front door is adapted from DeepSeek Harness's MIT-licensed former terminal application. See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
