# Changelog

All notable changes to dsh-pi. Keep a Changelog format; SemVer versions.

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
