# SPEC — UX audit fixes hardening (retroactive contract for the uncommitted diff)

- Tier: **2** (normal — bug fixes and small features in a terminal UI; no money/auth/data-loss surface)
- Scope: the uncommitted working-tree diff implementing the two-round UX audit —
  autocomplete Enter semantics, model-picker adaptive columns, resume-picker
  enabled-row selection/navigation, footer cwd shortening, context-card collapse,
  same-day timestamps, `!<cmd>` shell lines, `/help` skill-catalog exclusion.
- Setup plan:
  - Tools to install: **none** (Bun runs TypeScript directly; typescript is already in devDependencies; mutation is manual per gauntlet.md because no mutation tool is configured for this repo)
  - Git: repo exists. Checkpoint commits: **not authorized to commit** — the tree also carries the user's own uncommitted changes (mouse-selection deletion in `src/terminal/screen.ts`, `src/terminal/index.ts` partial, tests), so no commits will be made; mutant restores verified by re-running the suite + `git diff` inspection of the mutant hunks.
  - Files the gauntlet will add, by path:
    - `test/ux-regression.test.ts` (new — RED/GREEN behavioral tests)
    - `tools/mutants.mjs` (new — manual mutation runner, fail-closed, with negative control)
    - `tools/gauntlet.sh` (new — single entry point rerunning every layer)
  - New dependencies: **none**
- Isolation: no separate worktree — the diff under test IS this tree's working state; a fresh worktree would not contain it. Recorded as known limit.

## Scenarios

Feature: slash-command autocomplete never hijacks the typed command
  Scenario: unknown command with open completion menu submits verbatim
    Given the slash menu is open with a pre-highlighted first item
    When the user types `/usage` and presses Enter
    Then the literal text `/usage` is submitted (unknown-command notice) and no skill loads

  Scenario: exact-match completion still confirms
    Given the user typed `/model` in full
    When Enter lands while the menu shows `/model` highlighted
    Then the command runs exactly as typed (model picker opens)

  Scenario: Tab remains the explicit completion key
    Given the user typed `/mod`
    When Tab is pressed then Enter
    Then `/model` executes

Feature: model picker rows stay informative at any width
  Scenario: wide dialog shows full provider/model route
    Given a route of 51 columns `local-audit/gemini-4-argon-contributor-multilingual`
    When the picker renders at ≥100 columns inner width
    Then the full route is visible and selectable

  Scenario: narrow dialog keeps descriptions
    When the picker renders at ~50 columns inner width
    Then rows still carry description text and clipped ids end with `…`

  Scenario: resize across the width band rebuilds rows
    Given the picker is open
    When the terminal width changes across the band boundary (≥8 columns)
    Then rows re-render for the new width without a keystroke

Feature: resume picker never traps on the disabled current session
  Scenario: initial highlight lands on first resumable row
    Given the freshest row is the current session (disabled)
    When the scan completes
    Then the highlight is on the first row whose disabledReason is undefined

  Scenario: arrows skip disabled rows
    Given a disabled row above an enabled row
    When the user presses ↓ or ↑ repeatedly
    Then the selection never rests on a disabled row

  Scenario: Enter on the enabled row resumes it
    When Enter is pressed on an enabled row
    Then that session is adopted/resumed (test: FAKE REPLY 42 appears)

Feature: footer degrades informatively at narrow widths
  Scenario: mid-length budget elides middle path components
    Given cwd `/mnt/data/Projects/OpenSource/Admin/dsh-pi/.dsh-pi/e2e/uxws`
    When the budget forces shortening
    Then the result keeps the first component, `…`, and trailing components

  Scenario: tiny budget falls back to basename
    When the budget cannot fit head+tail form
    Then only the basename renders (`uxws…` not `…/u…`)

Feature: completion timestamps drop same-day dates
  Scenario: same-day completion renders clock only
    When a step completes today
    Then the footer reads `Completed HH:MM:SS` with no date
  Scenario: older completion keeps the full date
    When a step completed on another day
    Then the footer reads `Completed YYYY-MM-DD HH:MM:SS`

Feature: context cards collapse to one header line
  Scenario: collapsed card renders header with expand hint
    Given an injected context event with 400+ lines
    When toolsVisibility is collapsed
    Then exactly one line renders: `Context · <label> · Ctrl+O to expand`
  Scenario: expanded card renders full body
    When toolsVisibility is expanded
    Then the full body renders with reminder frame stripped

Feature: `!` shell lines execute in-session
  Scenario: bang command runs and shows output
    When the user submits `!echo hello && echo world`
    Then a transcript card shows `$ echo hello && echo world`, both output lines, and `exit 0`; no model turn starts

  Scenario: failing command reports its exit code
    When the user submits `!exit 3`
    Then the status line reads `exit 3`

  Scenario: long output folds tail-skewed
    When output exceeds 4× maxToolOutputLines
    Then the head is elided (`… +N earlier lines`) and the tail is preserved

  Scenario: empty bang is rejected with usage
    When the user submits `!` alone
    Then the input is restored and a usage warning appears

Feature: `/help` no longer floods the transcript with the skill catalog
  Scenario: bare /help lists grouped commands without skill rows
    When the user runs `/help`
    Then no `/skill:<name>` rows appear in the output
  Scenario: /help <text> still searches skills
    When the user runs `/help yaml`
    Then matching skills appear in the search results

## Must NOT
- M1: existing test suite stays green — zero new failures (baseline: 736/736 green before hardening)
- M2: public API shapes unchanged — `ContextCardComponent` constructor loses the `maxOutputLines` parameter ONLY (internal, all callers migrated); no other exported signature changes
- M3: Esc in overlays still cancels the overlay, never clears input behind it
- M4: shell output never enters the model conversation
- M5: no new runtime dependencies
- M6: vim mode input handling unchanged (vim path bypasses the new autocomplete logic)
- M7: pi-tui upstream is not forked or patched in node_modules

## Revisions
- (append-only; none yet — this SPEC is written retroactively over an existing diff, so the implementation pre-exists the contract. Recorded here as a confidence downgrade per skill rules: spec approval not obtained, autonomous run.)

### Revision 1 — proposed for explicit approval; supersedes the original setup and shell scenarios

The first draft and some exploratory test and picker edits preceded approval. They are not an approved baseline, and the earlier 736-test result is not evidence for the current diff. Approval here authorizes the next hardening pass only; it cannot authorize earlier work retroactively.

**Tier 3 for withdrawing the unguarded shell path; Tier 2 for the UI regressions.** The current `!` handler starts `sh -c` outside DSH's permission path, buffers stdout/stderr without a byte bound, and is also reachable through the launcher’s initial-prompt path. A screenshot of `echo` and a zero exit status cannot establish safety for that execution path. The proposed release does not ship the new shell shortcut. Existing, opt-in `/bg` stays unchanged.

| Acceptance ID | Given / When / Then | Evidence |
|---|---|---|
| SHELL-1 | On the default profile, submit `!touch sentinel` by keyboard and as a launcher initial prompt. The app shows a local notice that `!` execution is unavailable; no `sentinel` file is created and the fixture provider receives zero requests. A bare `!` also gets a local notice. | Real launcher/PTY with a temporary workspace and counting local provider; negative control must detect both shell execution and accidental model submission. |
| SHELL-2 | Boot on a date that selects the former shell tip. No boot tip or README promises that `!` runs a shell; the existing `/bg` authorization setting and execution behavior are unchanged. | Banner test with a controlled clock, existing `/bg` caller tests, and documentation review. |
| EDIT-1 | With a real completion menu showing an unrelated skill, Enter on `/usage` submits exactly `/usage` without loading the skill. Enter on `/model` runs `/model`; `/mod`, Tab, Enter also runs `/model`. Escape dismisses an overlay without losing the draft. | Real input and provider fixtures; no overriding private editor methods. |
| PICK-1 | On the first render at 54 columns, a long model route shows both its truncated id with `…` and its description. At 110 columns the route is complete. Resize in either direction and confirm the same highlighted model. | Component input/render tests and real terminal PNGs. |
| RESUME-1 | With an unavailable current row followed by a resumable session, open `/resume`, press ↑ and ↓, then Enter. The unavailable row never becomes the highlight when a resumable row exists, and the previous reply reappears after Enter. | Component navigation test and real launcher/PTY test. |
| VIEW-1 | Existing cwd, context, and timestamp scenarios remain covered, including wide and narrow footer budgets, same-day and older timestamps, and collapsed versus expanded context. Bare `/help` omits the fixture skill entry; `/help` with that skill's search term finds it. | Existing component tests, new deterministic cases, and a command test with a real registered fixture skill. |

**Isolation and setup:** create a disposable Git worktree outside the current checkout, apply an explicit snapshot of relevant source/test files (including existing unrelated edits where required for baseline parity), and use the lockfile to restore dependencies there if needed. Do not edit or merge into the current checkout, create checkpoint commits, install global tools, use real credentials, or change runtime dependencies. Record any ignored inputs excluded from the snapshot. Planned files in the isolated tree: `SPEC.md`, `EVIDENCE.md`, `test/ux-regression.test.ts`, `test/app-boot.test.ts`, `scripts/ux-gauntlet.mjs`, and `scripts/ux-terminal-audit.py`. Store PNGs outside tracked source under `.dsh-pi/e2e/ux-assurance/` in the isolated tree. Use the existing Node test runner, TypeScript, Python stdlib, and available PTY/X11 tools; no new package dependencies.

**Verification:** baseline the affected tests before editing. Observe new behavioral tests go red before the next fix, or prove an already-present behavior with an isolated mutant. Run build, production and test type checks, the relevant component and caller tests in repeatable shuffled order where supported, a changed-executable-line coverage gate, and 3–5 isolated mutants. The reproducible entry point is `bun scripts/ux-gauntlet.mjs`; coverage/mutation checker crashes and skipped mutants count as failures. Capture real-terminal PNGs after the last implementation edit. `EVIDENCE.md` will map scenarios and invariants to observed results and name any unavailable or substituted layer; a scoped run will not be reported as whole-suite verification. Independent verification is not planned; document that downgrade.

**Approval status: pending.** No new implementation is authorized by this draft.

### Revision 2 — current-worktree integration

User decision: “保留交互式 !，禁止启动参数执行，继续合并并验证”. This supersedes Revision 1's shell withdrawal and isolated-only delivery. Interactive `!` execution and the user's bounded output implementation stay intact. A launcher-seeded `!touch sentinel` must leave the file absent and send no model POST until the user presses Enter; that deliberate Enter runs the shell line but still sends no model POST. Keep `/bg` unchanged. The Revision 1 isolated gauntlet and screenshots are historical, not acceptance evidence for this merged state.
