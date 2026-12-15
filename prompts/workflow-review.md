Run a prioritized code review.

Review {{scope}}. Start from git: `git status --short`, `git diff`, `git diff --staged`; scope the diff to the target when one was given. Read the touched files for context instead of reviewing the diff alone.

Report only findings you verified in the code, ordered by severity:
- P0: breaks correctness, data, security, or the build for users.
- P1: likely bug or regression that must be fixed before shipping.
- P2: maintainability or performance risk worth fixing soon.
- P3: polish only.

For each finding: severity, `file:line`, what is wrong, why it matters, and your confidence. Do not pad the list; an empty finding list is a valid result.

End with a verdict: `ship`, `ship after P0/P1 fixes`, or `do not ship`. If a subagent tool is visible, you may fan out independent reviewers and merge their findings; otherwise review directly. Do not edit files.
