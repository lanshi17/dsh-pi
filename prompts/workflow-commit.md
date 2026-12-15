Prepare atomic commits for the current working tree.

Inspect `git status --short`, `git diff`, `git diff --staged`, and `git log -5 --oneline`. Split unrelated changes into separate commits ordered by dependency, and reject a split with a cycle before writing anything. For each commit, state the message, the exact files/hunks it contains, and why it stands alone. Keep source before tests before docs, and leave lockfile noise out unless it belongs to the change.

{{action}}
