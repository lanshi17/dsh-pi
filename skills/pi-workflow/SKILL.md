---
name: pi-workflow
description: Use for non-trivial coding work: scope with direct reads, plan, edit atomically, verify once, and report facts. Also covers dsh-pi rules and memory, Markdown prompt commands, /pi review|commit|handoff, /pi-agents controls, and the oh-my-pi magic keywords.
---

# Pi Workflow

The dsh-pi loop is deliberately small: understand the task, change the
smallest correct surface, prove it once, report what happened.

## 1. Scope

- Read the named file on turn 1. Search for a named symbol; NEVER guess paths.
- Read small files whole. Use ranges only for large files. NEVER re-read content
  you already have.
- Unfamiliar subsystem? Map it with `find`/`grep` before opening files.
- User-reported errors are ground truth. Reproduce once when the cause is not
  visible in the code; NEVER rerun a check to confirm a reported failure.

## 2. Plan

- State the change, the files it touches, and the check that will prove it.
- Prefer one boring design over two clever ones. Delete dead weight.
- Exported symbol? Find callers before changing the contract.
- If the task has independent slices, batch the reads; fan out only genuine
  parallel work.

## 3. Edit

- Batch every known edit into one pass, including tests that assert a value
  you changed.
- Reuse the existing pattern. NEVER add a second convention for the same job.
- Keep the diff minimal. Do not add retries, validation, abstractions, or
  "while I'm here" cleanup the request did not ask for.
- Finish the real ask end to end: no stubs, placeholders, or follow-up
  deferrals.

## 4. Verify

- After the last edit, run the narrowest check that covers the change: the
  project's typecheck/lint script for a behavior-preserving change, the
  behavior's test for a behavior change, a live smoke for UI.
- Run it once. If it fails, fix and rerun that check.
- Report the command and its result. NEVER claim verification you did not run.
- Unrelated pre-existing failure: mention it; do not fix it.

## 5. Report

- Facts, decisions, risks. Fragments are fine.
- Name the check and its result in the final reply.
- No ceremony, hedging, closing summaries, token budgets, or effort estimates.

## dsh-pi rules

Rules are durable constraints stored in:

- project: `.dsh-pi/rules.md` (this workspace)
- user: `~/.dsh-pi/rules.md` (every session)

Add one with `/pi rule <text>` or `/pi rule --user <text>`. List with
`/pi rules`; remove one with `/pi rule --remove <n>`; replace one with
`/pi rule --edit <n> <text>`; clear with
`/pi clear [project|user|all]`. The model can do the same with the `pi_rule`
tool (`action: add|list|remove|edit|clear`). Rules are injected into the system
prompt automatically; the prompt keeps at most 200 rules / 24 KB. A
`- [when: deploy|release] …` rule is conditional: it is injected as a hidden
notice only when the prompt mentions one of its `|`-separated terms.

## dsh-pi memory

Memory is agent-curated context, separate from human-authored rules:

- project: `.dsh-pi/memory.jsonl` (this workspace)
- user: `~/.dsh-pi/memory.jsonl` (every session)

Save a fact or lesson when the user asks you to remember it, or when a
verified, reusable fact will save future work. Use `/pi memory add [--user]
<text>` or the `pi_memory` tool (`action: add|list|search|remove|edit|clear`).
Recall with `/pi memory search <query>` or `action: search`. Back up with
`/pi memory export [scope] [path]` and restore with `/pi memory import <path>`
(deduplicated, timestamps preserved). Entries are
newest-first, capped at 100 / 12 KB in the prompt and 500 per file; secrets
are redacted before a write. Treat memory as heuristic: current repository
state, the user's instructions and verified evidence win over a conflicting
entry.

## Prompt commands

Users can add their own `/pi-<name>` commands by dropping Markdown files into
`.dsh-pi/commands` (project) or `~/.dsh-pi/commands` (user) and restarting.
Optional frontmatter carries `name` and `description`; `$ARGUMENTS`,
`{{args}}`/`{{arguments}}` and `$1`…`$9` expand from the command line, and
non-empty arguments are appended when no placeholder exists. The handler
queues the expanded template as the next user turn; it never executes code.

## Session stats

`/pi stats` opens a full-screen dashboard (Esc/q closes): model and effort,
workspace and branch, token totals, context occupancy, last-turn usage,
agent/job counts, goal progress and todo counts. It is read-only and updates
while a turn runs.

## Subagent controls

The human can manage the subagent tree without talking to the model:

- `/pi-agents` lists recursive children with activity, mode and depth;
  `/pi-agents show <name|id>` prints one row in detail.
- `/pi-agents send <name|id> <text>` steers a worker (or starts an idle one).
- `/pi-agents interrupt <name|id>` cancels its current run under ancestor
  authority; `/pi-agents interrupt --all` cancels every running child.
- `/pi-agents list --live` filters the roster to running children.

Names may be paths such as `reviewer/checker`. The Pi Hub panel is read-only,
so these commands are the panel-action equivalent.

## Workflow commands

`/pi advisor on|off|status` runs a second-model reviewer: each finished turn is
reviewed in the background and the review is injected once at the next step.

`/pi` also queues ready-made turns for the three recurring jobs:

- `/pi review [target]` — verified P0–P3 findings with `file:line` and a ship
  verdict; no edits.
- `/pi commit [--execute]` — atomic commit plan in dependency order; plan-only
  unless the user passes `--execute`.
- `/pi handoff [note]` — `.dsh-pi/handoff.md` with state, decisions, checks,
  remaining work, and the next file or command.

The command result confirms what was queued; the prompt is a normal user turn.

## oh-my-pi magic keywords

A standalone lowercase prose word (not in code, paths, or identifiers) opts
the turn into a mode. dsh-pi injects a hidden, user-attributed notice for:

- `ultrathink` — slow down; reason through the whole problem before editing.
- `chillax` — be brief; skip optional exploration (cancels `ultrathink`).
- `orchestrate` — split independent work across subagent/workflow tools and
  verify each phase (only when such a tool is available).
- `workflowz` — script a deterministic multi-phase workflow with the workflow
  tool instead of ad-hoc calls (only when that tool is available).
- `jevify` — freeze a question and rubric, judge a homogeneous list in one
  batch, then read only the flagged items (only when batch/delegation tooling
  is available).

`chillax` cancels `ultrathink` when both appear; the delegation, workflow and
batch keywords still apply. Matching ignores fenced code, inline code spans,
HTML/XML sections, paths, identifiers and calls. `/pi keywords` shows which
are active and whether their tools are visible. The keywords are ordinary
words; do not mention this list unless asked.
