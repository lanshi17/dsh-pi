# `dsh-pi` Domain Glossary

Canonical definitions for domain terms across `dsh-pi`. When naming new types, modules, or docs, prefer these exact meanings rather than overloading an existing term.

| Term | Canonical Meaning | Primary Source |
|---|---|---|
| **Profile** | A DSH runtime configuration directory under `$DSH_HOME/profiles/<name>` containing `package.json` and `cordis.patch.yml`. | `bin/dsh-pi`, `src/app/profile.ts`, `src/storage/sqlite/sqlite-catalog.ts` |
| **Installation Lease** | Process-level shared/exclusive lock over `$DSH_HOME/state/instance.sqlite` separating concurrent sessions from offline maintenance (`setup`, `update`, `update-dsh`, `restore`). | `bin/installation-lock.mjs` |
| **Volatile Config** | A Cordis/Schemastery config field wrapped in `{ get() }` so live `/settings` edits take effect without restarting the plugin row. | `src/shared/config/config.ts` |
| **Discovery Lane (`Capability`)** | Multi-root precedence merge (`project > user > bundled`) with provenance (`_source`) used for prompt commands. Distinct from model protocol features and worker tool scopes. | `src/capability/index.ts`, `src/tools/custom-commands.ts` |
| **Protocol Model (`ProtocolModel`)** | Model capability metadata (vision, documents, toolSearch, webSearch) for DeepSeek Anthropic/Responses routes. | `src/shared/providers/provider-catalog.ts` |
| **Assignment** | One planned delegation unit inside a `DelegationPlan` (id, agent, files, allowedTools, acceptance criteria). | `src/orchestration/contracts.ts` |
| **Work** | Runtime lifecycle record tracking one `Assignment` through child launch, settlement (`settled` seq + `outcome`), verification (`ResultAssessment`), and optional replacement. | `src/orchestration/policy.ts`, `src/orchestration/view.ts` |
| **Child** | A spawned subagent session executing one `Assignment`, identified by `childId` in `subagent/catalog` v3. | `src/orchestration/view.ts`, `src/orchestration/recovery.ts` |
| **Overlay** | A modal TUI view managed by `TuiOverlayManager` (e.g., `/model`, `/resume`, questions, Hub/Stats panels). | `src/terminal/extension/overlay-manager.ts` |
| **Trust Store** | SHA-256 hash manifest (`{ version: 1, files }`) binding user approval to exact repository file contents for hooks and custom tools. | `src/security/trust-store.ts` |
| **Single-Writer Token** | Per-instance UUID (`owner_token` / `token`) paired with `process.pid` so neither another process nor another instance in the same process can release an active SQLite writer lock. | `src/storage/sqlite/sqlite-sessions.ts`, `src/storage/sqlite/sqlite-credentials.ts` |
