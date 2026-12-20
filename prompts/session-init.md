Initialize this workspace as a BTAE project. Follow the BTAE Coding Agent protocol (the `btae-coding-agent` skill when it is installed or loaded with this turn), and treat this `/init` request as the explicit bootstrap request.

Read the repository first: `git rev-parse --show-toplevel`, `git status --short`, the manifest (`package.json` or equivalent), the directory layout, existing authority docs (`AGENTS.md`, `CLAUDE.md`, `SPEC.md`, `docs/`, `plans/`, `engineering/`), CI config, and the build/test scripts. Verify every command by reading the manifest, not by guessing.

1. Probe for the EPE CLI this workspace already ships (`epe` on PATH, `.venv/bin/epe`, or the repository's documented source form) and run `epe init` when present. It creates missing governance files and a root `AGENTS.md` draft, skips existing files, and reports conflicts as `blocked`. Never overwrite existing files, and do not claim EPE is installed when it is absent.
2. Create or complete the minimal BTAE authority set at tracked repository paths:
   - `AGENTS.md`: project scope, precedence, repository map, authoritative commands, boundaries and protected paths, workflow and evidence rules, conventions. If `AGENTS.md` already exists, merge into it instead of overwriting; keep it under 120 lines and do not paste large file listings.
   - `SPEC.md`, or the repository's existing spec location: intent, observable behavior, contracts, acceptance conditions, out of scope, open questions.
   - Task-record and ADR templates: keep the ones `epe init` created under `engineering/templates/`; otherwise reuse the repository's existing plans/docs location, or create `docs/plans/task-record.md` and `docs/plans/ADR.md` when no location exists. Do not create empty scaffold directories or one document per source file.
   - Before creating each authority file, run `git check-ignore -v <path>`; if it is ignored, choose a tracked path or report it instead of writing an invisible document.
3. Keep BTAE states honest: never write `approved` or sign an approval on the user's behalf, and leave design, verification, and evidence states at `draft` or `unknown` unless a recorded command supports them.
4. Do not modify source code or unrelated files, and do not invent commands, entity IDs, or evidence.

Finish by printing every created, merged, or skipped path and a five-line summary of the initialized BTAE state.
