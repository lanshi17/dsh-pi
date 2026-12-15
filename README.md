# dsh-pi

**English** · [中文](docs/README.zh-CN.md)

Terminal front end and plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). DSH owns agents, models, tools, permissions and sessions; dsh-pi adds an interactive terminal, durable rules, memory, skills, prompt commands and `/pi` controls. The deprecated `dsh-pi omp` command keeps the upstream OMP frontend available.

## Install

Requires Node `^22.19 || >=24` and DSH `0.3.x` (`>=0.3.0-rc.2 <0.4.0`). Interactive profiles need `pnpm`.

```sh
npm install -g pnpm@12 @deepseek-ai/dsh @deepseek-harness-pi/dsh-pi
dsh-pi
```

`dsh-pi setup` creates the profile explicitly; `dsh-pi doctor` checks runtime and profile. Interactive startup checks for a newer DSH at most once every six hours (`DSH_PI_AUTO_UPDATE=0` disables it; `dsh-pi update-dsh` checks immediately).

## Usage

```sh
dsh-pi                               # interactive terminal, or one initial prompt
dsh-pi -p 'Summarize this repository' # native DSH one-shot answer
git diff | dsh-pi                    # native DSH reads stdin
dsh-pi -c                            # continue the latest available chat here, or start fresh
dsh-pi --resume <session-id>         # resume a session
dsh-pi omp                           # deprecated upstream OMP frontend
```

Highlights: `/provider add` (`Ctrl+K` masked key), `/model`, `/provider`, `/effort`; `/new`, `/resume`, `/fork`, `/rewind`; `/find`, `/history`; `!<command>` shell lines and `/bg`; `/pi` for rules, memory, skills, keywords and workflows; `/commit`, `/export`, `/shake`, `/retry`, `/reload-plugins`.

## Data and backups

Open `/data` for conversation search, archive and resume, provider and model settings, masked API key entry, and SQLite backups. `dsh-pi data --help` lists [offline management commands](docs/COMMANDS.md#data-center). Database snapshots exclude the encryption key and attachments.

Persistent data lives under the directory printed by `dsh-pi data`: sessions, providers, models, presets and AES-256-GCM encrypted credentials in `data/dsh/dsh-pi.sqlite`. Before upgrading or uninstalling, stop all processes and back up that whole directory; keep `data/dsh/credentials.key` with the database. `dsh-pi import-data` copies trusted legacy data and leaves the originals in place.

## Documentation

| Document | Contents |
| --- | --- |
| [docs/FEATURES.md](docs/FEATURES.md) | Terminal surfaces, SSH attachments, rules/memory/skills, OMP frontend |
| [docs/COMMANDS.md](docs/COMMANDS.md) | Terminal commands and `/pi` subcommands |
| [docs/CONFIGURATION.md](docs/CONFIGURATION.md) | Config keys, defaults and environment variables |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Row map, profile layout and package invariants |
| [CHANGELOG.md](CHANGELOG.md) | Release history |
| [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) | Upstream attribution |

Development: `pnpm install && pnpm run check`.

## License

MIT.
