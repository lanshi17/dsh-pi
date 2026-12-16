# dsh-pi

**English** · [中文](docs/README.zh-CN.md) · [Quick start](#quick-start) · [Commands](docs/COMMANDS.md) · [Configuration](docs/CONFIGURATION.md)

**Review a diff, run the tests and ask about the code in one terminal.**

dsh-pi is a terminal and plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH). It keeps your prompt in reach while you scroll through tool output, switch models or pick up a previous conversation.

![dsh-pi shows a Git diff, checks shipping fees for three carts and drafts a question about the source file](docs/assets/demo-review.gif)

**Does a $50 order ship free?** In this sample shop, `/git diff` reveals a one-character change from `>` to `>=`. Running `!node shipping.test.mjs` checks orders just below, at and above the threshold. The final draft references `@shipping.mjs` to ask about the code behind the result.

## Quick start

Requires Node `^22.19 || >=24` and DSH `0.3.x` (`>=0.3.0-rc.2 <0.4.0`). Interactive profiles need `pnpm`.

```sh
npm install -g pnpm@12 @deepseek-ai/dsh @deepseek-harness-pi/dsh-pi
dsh-pi
```

1. Open `dsh-pi` in a repository. Type `/` to browse commands or `/git diff` to inspect unstaged edits. Press `Esc` to return to the prompt.
2. Run `/provider add`, search for your provider and enter your API key in the masked field. Press `Enter` to select a model and make it the default for new sessions. Use `Tab` to edit the endpoint, protocol or model first.
3. Try `Explain the first example in @README.md`. Press `Ctrl+O` during a turn to cycle through tool previews, full output and the compact log.

<details>
<summary>Watch provider setup · search, masked key entry and model selection</summary>

![Selecting DeepSeek in the provider catalog and entering a masked API key](docs/assets/demo-provider.gif)

</details>

The first interactive launch creates a profile. Use `dsh-pi setup` to create or repair it and `dsh-pi doctor` to check the runtime and profile. Interactive startup checks for a newer DSH at most once every six hours. Set `DSH_PI_AUTO_UPDATE=0` to disable the check or run `dsh-pi update-dsh` to check now.

## Work in the terminal

| When you want to… | Try this |
| --- | --- |
| Compare two approaches | Use `/fork` to branch the conversation and `/tree` to see how the sessions relate. |
| Find a decision from an earlier turn | Search with `/find`, or open `/history` to reuse a prompt. |
| Review a larger change | Run `/supervisor --plan Review the API and its tests` to preview the split before starting workers. Use `/team` to inspect the task board. |
| Reuse project conventions | Manage rules and memory with `/dsh`. Turn recurring tasks into [skills and prompt commands](docs/FEATURES.md#skills-and-magic-keywords). |
| Work over SSH | Run `dsh-pi attach` locally, then paste into the remote terminal. Use `/copy code` to bring a code block back. |
| Share a walkthrough | Use `/export` for a self-contained HTML transcript or `/save` for Markdown. |

Switch models with `/model`, adjust reasoning with `/effort`, or personalize the editor with `/theme`, `/vim on` and `/lang zh`.

For custom workflows, the [command reference](docs/COMMANDS.md#in-tree-terminal-commands) covers `/hooks` and `/tools`. The optional [TypeSafe judge](docs/FEATURES.md#typesafe-judge) can review approval requests and is off by default.

## From the shell

```sh
dsh-pi                               # interactive terminal, or one initial prompt
dsh-pi -p 'Summarize this repository' # native DSH one-shot answer
git diff | dsh-pi                    # native DSH reads stdin
dsh-pi -c                            # continue the latest available chat here, or start fresh
dsh-pi --resume <session-id>         # resume a session
```

Piped input, redirected output and `-p` use DSH headless. Use `dsh-pi --mode json 'Summarize this repository'` for newline-delimited events. DSH runs the same agent loop across the terminal, print/JSON, RPC, SDK and ACP, and manages models, tools, permissions and sessions.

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
