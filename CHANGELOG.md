# Changelog

All notable changes to dsh-pi. Keep a Changelog format; SemVer versions.

## [0.11.2] — 2026-11-30

### Fixed

- The published tarball no longer carries stale compiled modules from deleted
  sources. `prebuild` removes `lib/` before `tsc`, so a removed source cannot
  leave a reachable-looking module behind, and the package gate now rejects
  `lib/types/tui*`.
- `scripts/check-package.mjs` requires the in-tree terminal entry
  (`lib/types/terminal/index.js`) instead of the deleted dsh-TUI entry.

## [0.11.1] — 2026-11-30

Version-only release; no functional change.

## [0.11.0] — 2026-11-30

First registry publication of the standalone terminal.

### Changed

- dsh-pi is now a standalone terminal application instead of a dsh-TUI
  plugin. The package is published as `@deepseek-harness-pi/dsh-pi`, its
  profile is `dsh-base` + this bundle, and `dsh-pi` boots it. Installing
  `@deepseek-ai/dsh` and `@deepseek-harness-pi/dsh-pi` is the whole setup.
- The terminal front door moved in-tree: `src/terminal/` is a port of DeepSeek
  Harness's former `@deepseek-ai/dsh-tui` application, adapted to the published
  0.2.x service API and rendered through `@earendil-works/pi-tui`.
- No part of dsh-pi declares, installs, patches or probes
  `@deepseek-harness-tui/dsh-tui` any more. `scripts/patch-dsh-tui.mjs`, the
  `postinstall` hook, the `DSH_TUI_*` environment hand-off and the plugin's
  theme/footer/panel/settings service registrations are gone.
- `dsh-pi doctor` now checks the dsh-pi profile (`dsh-base` + dsh-pi), the
  bundled terminal build and the package files; it no longer inspects dsh-TUI
  version or patch state.

## [0.10.0] — 2026-11-29

### Added

- `omp` and `omp-paper` runtime themes, taken from oh-my-pi's
  `packages/tui/src/theme/data/{dark,light}.json`: amber accent, blue borders,
  near-black page, omp's tool-card and user-band surfaces, and omp's syntax
  palette. The pair is the profile default; the earendil-works/pi violet
  `pi`/`pi-paper` pair and both high-contrast variants stay registered and
  selectable in `/theme`.
- The omp welcome card replaces the compact Pi header: a 12×5 block mark
  painted with oh-my-pi's pink→violet→cyan diagonal gradient, a two-line
  `DeepSeek Harness` wordmark, the version, and a day-rotated `Tip:` line.
  Narrow terminals fall back to the mark and version, then to nothing, like
  omp's lockup.
- The omp status bar replaces the two-row footer: `⬢ model · effort`, the
  folder, the git branch, the session token total, the reported cost, and the
  context percentage/window with the auto marker. The left side truncates
  before the right side, and the path budget reserves room for the branch.
- dsh-TUI's native tool cards keep their rich rendering (header args, output,
  diffs, folds, file paths) and now use the omp tool surfaces. The 0.9.0
  minimal-card override is removed on upgrade.
- User turns get one row of padding above and below their full-width band.
- The terminal window/tab title uses the `DeepSeek Harness` name instead of
  dsh-TUI's whale glyph while the pi/omp brand is active.

### Changed

- The on-screen brand is the full DSH name, **DeepSeek Harness**: the welcome
  wordmark, terminal title, brand picker option, splash wordmark, launchpad
  label, and footer detail all say `DeepSeek Harness`; the package, profile id,
  and `/pi` commands stay `dsh-pi`. The `omp` / `omp-paper` theme ids still name
  the palette, so persisted `/theme` choices keep working.
- `bin/dsh-pi` no longer pins `DSH_TUI_THEME`; the `pi` brand maps to
  `omp`/`omp-paper` through dsh-TUI's brand default, so a persisted `/theme`
  choice survives a relaunch.
- The brand patch refreshes every generated component (welcome, footer) when
  its checked-in template changes, instead of only creating missing files;
  existing installs receive the new shell on the next launch. It also deletes
  the superseded `PiToolCard.js` and `PiArt.js` components, and skips the
  terminal-image probe this profile never draws.
- The brand patch gained an idempotent `replaceAny` migration so a re-run can
  upgrade a dsh-TUI package patched by an earlier dsh-pi release.
- The launcher reads `~/.dsh-tui/theme.json` and passes a valid saved `/theme`
  choice through `DSH_TUI_THEME`, so the brand default cannot replace it on the
  next launch; an explicit env override still wins. Four launcher tests cover
  the default, saved, explicit and invalid cases.
- `/settings` labels the theme row `omp themes` and documents the six
  registered palettes; the README, parity ledger and startup sample describe
  the omp shell.

## [0.9.0] — 2026-11-29

### Added

- Conditional rules: a `- [when: deploy|release] …` bullet stays out of the
  always-on prompt and is injected as a hidden notice only when the admitted
  user text contains one of the case-insensitive terms. Invalid/empty gates
  stay ordinary rules; the unconditional prompt budget ignores conditional
  entries, and `/pi context` reports their count.
- `/pi memory export [project|user|all] [path]` writes a portable Markdown
  snapshot (default `.dsh-pi/memory-export.md`), and
  `/pi memory import <path> [--user]` merges one back with deduplication,
  redaction, timestamp preservation and the 500-entry cap. Import also accepts
  native JSONL or a JSON array of `{at,text,scope?}` records for migration.
  Import/export are capped at 256 KB.
- `/pi stats`: a full-screen, read-only Pi session dashboard registered through
  `ctx.tuiScenes`. It shows state/tools/tps, model and effort, workspace and git
  branch, token totals, context occupancy %, last-turn usage, agent/job counts,
  goal progress and budget, todo counts, mode/plan/sandbox/approval, compaction
  progress, context composition, the backend cost report, and the last turn's
  outcome, usage, retries, duration and model; Esc/q closes it. The scene
  subscribes to the host channel so a running turn updates live.
- `/pi-agents list --live` filters the roster to running children, and
  `/pi-agents interrupt --all` cancels every running child and reports the
  count/names. Both are covered by tests.
- `/pi reload` re-reads Markdown prompt commands from the project and user
  command dirs without restarting, disposes the previous registrations first,
  and refreshes the discovered skill catalog. A disabled `commands` setting
  disposes the current set and reports zero.
- High-contrast theme pair `pi-contrast` (black page) and `pi-paper-contrast`
  (white page): every semantic key is present, body text is ≥ 7:1, and all
  semantic colors are ≥ 4.5:1.
- `/pi context` reports the injected prompt budget: persona bytes, rule and
  memory entries/bytes against their caps, bundled/discovered skill counts,
  registered prompt sections and `/pi-<name>` commands, and live magic-keyword
  gating (ready vs gated per tool).

### Changed

- The Pi Hub footer count and the `π` footer detail share one count reader:
  rule and memory files are read together and reused for two seconds, so a
  visible Hub no longer performs up to four synchronous reads per render.
  `dsh-pi/rules-changed`, `/pi` mutations, and a session-directory change
  invalidate it immediately; external edits still appear within the TTL.
- `/pi memory search` and `pi_memory action=search` now require every
  whitespace-separated term (in any order, case-insensitive) instead of one
  contiguous substring.
- `/pi help` is grouped by Status and diagnostics / Rules / Memory / Workflows /
  Skills and persona / Subagents instead of one flat list.
- `/pi status` reports the registered Markdown prompt-command count.
- The bundled `pi-workflow` skill description now advertises memory, prompt
  commands, workflows and `/pi-agents` as well as rules and magic keywords.
- `/pi review` with no target and `/pi commit` refuse a clean git working tree
  before queueing a model turn. A directory outside any repository is refused
  too (`git rev-parse --is-inside-work-tree`, language-neutral); a missing
  `git` is treated as unknown and never blocks. The Pi Hub footer now hints
  `/agents` for the full dsh-TUI dashboard.
- Tool error paths for `pi_rule`/`pi_memory` (invalid action/scope, missing
  text/query/index, out-of-range edits, exec-cwd resolution) are covered.
- `pnpm check` now builds first and runs a package-integrity gate
  (`scripts/check-package.mjs`): the dry-run tarball must contain every runtime
  artifact and no source, tests, reference checkouts, lockfile, or local state.
- Added a GitHub Actions CI workflow (Node 22.19 + 24, frozen lockfile,
  `pnpm run check`).
- Memory redaction covers more credential families: Stripe `sk_live_`/`sk_test_`,
  Google `AIza`/`ya29.`, npm, Hugging Face, PyPI, SendGrid, Twilio, Slack app
  and webhook secrets, and DigitalOcean tokens; negative cases (`sk-learn`,
  short `SK123`) stay untouched.
- Parity ledger closed: every dsh-pi-owned oh-my-pi surface is shipped and
  tested; the remaining items are host-owned and documented with their
  equivalents. `pnpm check` also passes on Node 22.19 and 24.
- 129 unit/integration tests.

### Fixed

- Markdown memory import no longer treats a leading `[note]` as a timestamp and
  silently drops it; only valid dates are consumed.
- A malformed backend cost report renders `? ? · ?` in `/pi stats` instead of
  throwing.
- Keyword masking no longer degrades quadratically on pathological prompts:
  scans for an element close or an inline-code close share a per-pass budget
  (`max(100k, 4×length)` characters). 60 KB of unclosed `<a>` tags now masks in
  ~10 ms instead of ~5.7 s; normal prompts keep exact semantics.

## [0.8.0] — 2026-11-29

### Added

- `/pi skills` now lists the host's discovered skill catalog beside the four
  bundled skills: each row carries name, description, provider/source labels,
  and a `[bundled]` marker. The list is capped at 50 rows and names omissions.
- `/pi skills <name>` prints one skill's description, source, file path,
  invocation policy, and bundled marker, with close-match suggestions when the
  name is unknown.
- `/pi-agents show <name|id>` (alias `info`) prints one roster row in detail —
  id, path, name/label, mode, activity, depth and children — and
  disambiguates duplicate labels.
- The catalog is cached and refreshed on `skills/change` and when a `/pi`
  command reports a new session directory; `/pi doctor` reports the discovered
  count.
- Older hosts without `skills.list()` fall back to the bundled inventory with
  an explicit note.

### Changed

- 102 unit/integration tests.

## [0.7.0] — 2026-11-29

### Added

- Markdown prompt commands: `.dsh-pi/commands/*.md` (project) and
  `~/.dsh-pi/commands/*.md` (user) register as `/pi-<name>` commands at boot.
  Frontmatter `name`/`description` are honored; `$ARGUMENTS`, `{{args}}`,
  `{{arguments}}` and `$1`…`$9` expand from the command line, and unplaced
  arguments are appended as a trailing line.
- The handler queues the expanded template through `agent.followup`; it never
  executes code, so the normal tool surface and approval policy apply.
- Discovery caps: 32 commands, 64 KB per file, 32 KB of body text, 48-character
  names; malformed files are skipped with a warning. Project files shadow
  same-named user files.
- `commands`, `projectCommandsDir`, `userCommandsDir` config, a Prompt commands
  settings group, and a `/pi doctor` line reporting the registered count.

### Changed

- `/pi config` shows the command dirs and toggle.
- 100 unit/integration tests.

## [0.6.0] — 2026-11-29

### Added

- `/pi-agents` human subagent controls: `list` (recursive roster with
  activity, mode and depth), `send`/`steer` (resolve a name or id and deliver
  one text message), and `interrupt`/`kill` (exact ancestor authority), all
  backed by `ctx.subagents`.
- A composition without `ctx.subagents`, a missing Session id, name
  resolution failures and delivery failures return explicit command errors.

### Changed

- The `/pi` help lists the subagent controls; the bundled `pi-workflow` skill
  documents them.
- 95 unit/integration tests.

## [0.5.0] — 2026-11-29

### Added

- `/pi review [target]`, `/pi commit [--execute] [note]`, and
  `/pi handoff [note]`: structured prompts queued on the calling agent through
  `agent.followup`, so the normal tool surface and approval policy apply and
  the expanded instructions are visible in the transcript.
- `/pi` completion rows for the three workflows and the `--execute` flag.
- A missing `agent.followup` (read-only/headless clients) and a throwing inbox
  fail with a clear error instead of a silent no-op.

### Changed

- The `/pi` help and input hint list the workflow commands; the bundled
  `pi-workflow` skill documents them.
- Pi Hub footer and the `π` footer field detail report the curated memory count
  next to the rule count.
- 89 unit/integration tests.

## [0.4.0] — 2026-11-29

### Added

- Curated memory: project (`.dsh-pi/memory.jsonl`) and user
  (`~/.dsh-pi/memory.jsonl`) entries, injected as a `<dsh-pi-memory>` section
  newest first, capped at 100 entries / 12 KB.
- `pi_memory` tool (`add`, `list`, `search`, `remove`, `edit`, `clear`).
  Entries are one line, at most 1,000 characters; each file keeps at most 500
  entries and prunes the oldest. Common secrets are redacted before a write and
  when a hand-edited file is read.
- `/pi memory [status|list|add|search|remove|edit|clear]` with command-tree
  completion, a Memory group in `/settings`, and `projectMemoryPath` /
  `userMemoryPath` config.
- A memory prompt section after rules. It states that current repository state,
  user instructions and verified evidence win over memory.

### Changed

- Prompt sections are now three (persona, rules, memory); `/pi status`,
  `/pi config` and `/pi doctor` report memory counts, paths, tool registration
  and the prompt budget.
- 83 unit/integration tests.

## [0.3.0] — 2026-11-29

### Added

- `jevify` magic keyword: freeze a question and rubric, judge homogeneous
  items in one batch, then read only the flagged items. It is tool-gated on
  `run_code`, `subagent`, `subagent_fork` or `workflow`, matching oh-my-pi's
  "the contract needs batch tooling" rule.
- `magicKeywordsJevify`, its `/settings → dsh-pi` row, `/pi keywords` gating
  line, and notice summary.
- `docs/PARITY.md`: an itemized oh-my-pi parity ledger with shipped surfaces,
  the prioritized backlog, and host-owned features dsh-pi deliberately does not
  fork.

### Changed

- Magic-keyword matching now mirrors oh-my-pi's markdown-prose mask: fences of
  any length (backtick and tilde), matching-length inline backtick runs, and
  nested HTML/XML comments, tags and elements are all excluded; the mask keeps
  the original length so a match's index still addresses the prompt.
- Keyword boundaries are Unicode-aware (`\p{L}`/`\p{N}`), so a keyword glued
  to letters in any script stays part of that identifier; `foo::keyword`,
  `keyword()`, extensions and paths still do not trigger.
- `orchestrate` also fires when `subagent_fork` is visible.
- The Pi Hub shows dsh-TUI's live working-activity line (phase-toned), deriving
  it from `label`/`detail`/`phrase` when the host line is absent.
- 72 unit/integration tests.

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
