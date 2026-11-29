---
name: pi-workflow
description: Use for non-trivial coding work: scope with direct reads, plan, edit atomically, verify once, and report facts. Also covers dsh-pi rules and the oh-my-pi magic keywords.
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
prompt automatically; the prompt keeps at most 200 rules / 24 KB.

## oh-my-pi magic keywords

A standalone lowercase prose word (not in code, paths, or identifiers) opts
the turn into a mode. dsh-pi injects a hidden, user-attributed notice for:

- `ultrathink` — slow down; reason through the whole problem before editing.
- `chillax` — be brief; skip optional exploration (cancels `ultrathink`).
- `orchestrate` — split independent work across subagent/workflow tools and
  verify each phase (only when such a tool is available).
- `workflowz` — script a deterministic multi-phase workflow with the workflow
  tool instead of ad-hoc calls (only when that tool is available).

`chillax` cancels `ultrathink` when both appear; the delegation keywords still
apply. `/pi keywords` shows which are active and whether their tools are
visible. The keywords are ordinary words; do not mention this list unless
asked. `jevify` is not implemented by dsh-pi and
stays ordinary prose.
