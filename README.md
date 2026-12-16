# dsh-pi

**English** · [中文](docs/README.zh-CN.md)

![dsh-pi terminal demo](docs/assets/demo-welcome.png)

Terminal front end and plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). DSH owns agents, models, tools, permissions and sessions; dsh-pi adds an interactive terminal, durable rules, memory, skills, prompt commands and `/dsh` controls.

## Highlights

- **Native DSH core** — same agent loop, sessions, tools, permissions and model catalog across interactive, print/JSON, RPC, SDK and ACP surfaces.
- **Fast terminal UX** — pinned prompt, full transcript search and history, vim bindings, themes, SSH clipboard/image attachments, synced output and export.
- **Zero-friction providers** — searchable built-in catalog, masked key-only onboarding, automatic model selection and catalog inheritance; custom routes derive their credential reference automatically.
- **Durable control plane** — project/user rules and memory, reusable skills, prompt commands, magic keywords, hooks, custom tools and `/dsh` management.
- **Delegation and review** — `dsh_decide` / `dsh_dispatch` / `dsh_assess`, `/supervisor`, `/team`, TypeSafe judge and encrypted local credentials.
- **Local-first data** — SQLite sessions and catalog, encrypted credentials, offline data/backup commands and whole-directory restore guidance.

## Demo

![Built-in provider onboarding: search, masked API key, auto-selected model](docs/assets/demo-provider.gif)

Search a built-in provider, enter only its masked API key, and dsh-pi resolves the model, selects it and sets the new-session default. Press `Tab` on the key prompt for the full editable form.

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
```

Highlights: `/provider add` (pick a built-in provider, enter only its masked API key), `/model`, `/provider`, `/effort`; `/new`, `/resume`, `/fork`, `/rewind`; `/find`, `/history`; `!<command>` shell lines and `/bg`; `/dsh` for rules, memory, skills, keywords and workflows; `/commit`, `/export`, `/shake`, `/retry`, `/reload-plugins`.

## Data and backups

Open `/data` for conversation search, archive and resume, provider and model settings, masked API key entry, and SQLite backups. `dsh-pi data --help` lists [offline management commands](docs/COMMANDS.md#data-center). Database snapshots exclude the encryption key and attachments.

Persistent data lives under the directory printed by `dsh-pi data`: sessions, providers, models, presets and AES-256-GCM encrypted credentials in `data/dsh/dsh-pi.sqlite`. Before upgrading or uninstalling, stop all processes and back up that whole directory; keep `data/dsh/credentials.key` with the database. `dsh-pi import-data` copies trusted legacy data and leaves the originals in place.

## Documentation

| Document | Contents |
| --- | --- |
| [docs/FEATURES.md](docs/FEATURES.md) | Terminal surfaces, SSH attachments, rules/memory/skills |
| [docs/COMMANDS.md](docs/COMMANDS.md) | Terminal commands and `/dsh` subcommands |
| [docs/CONFIGURATION.md](docs/CONFIGURATION.md) | Config keys, defaults and environment variables |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Row map, profile layout and package invariants |
| [CHANGELOG.md](CHANGELOG.md) | Release history |
| [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) | Upstream attribution |

Development: `pnpm install && pnpm run check`.

## License

MIT.
