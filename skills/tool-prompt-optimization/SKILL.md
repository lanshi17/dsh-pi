---
name: tool-prompt-optimization
description: Audit and trim the description prompts an agent reads to learn its tools. Measure schema/prose overlap, keep defaults and failure modes, cut restatements. Use when writing, trimming, or reviewing tool docs.
---

# Tool Prompt Optimization

Prompt/schema overlap is a *prune candidate*, never an automatic delete. Probe
the overlap for evidence: predict the prompt body from `(name, JSON schema,
blank outline)`. Lines a model reliably recovers are candidates; lines no model
recovers are load-bearing — keep them.

## Probe before pruning

1. Capture the **wire schema** the model sees, not a hand sketch. Include
   `required` and `additionalProperties: false`; omitting them makes usage look
   looser than reality.
2. Blank every body but keep the section headings and one-line summary.
3. Ask a capable model (or several) to reconstruct the prompt from the schema,
   name, and outline alone.
4. Bucket each real line:
   - **Prune candidate:** stable across samples and models; restates parameter
     names/types, `required`, field-description examples, or clamp ranges.
   - **Keep:** no model recovers it — defaults and their direction, routing
     rules, exact output shape, truncation behavior, worked anti-patterns,
     type-invisible constraints, domain grammar.

One sample is noise. Stable cross-sample/model overlap is only a candidate;
history must clear it. MUST NOT delete on inferability alone.

## Caveats before every deletion

- **MUST `git blame` each cut line; read its commit or issue.** Many lines are
  incident scar tissue: a hallucinated flag, a shell-out, a repo-root scan, a
  fabricated anchor. Keep scar tissue.
- **Inferability is necessary, never sufficient.** Public repos may be training
  data; discount repo-specific recitation.
- **Outline leaks.** A summary and section names hint. For schema-alone
  inference, run a second pass with no summary and generic section tags.
  Content surviving only the summary is summary-inferable, not schema-inferable.

## Verdict

Predictions usually recover schema-covered parameter mechanics and generic
usage, not defaults, output shape, routing, anti-patterns, or domain grammar.
Prune the former only after per-line history; keep the latter. Self-documenting
flag tools prune heavily; DSL/capability tools barely.

## Tool-prompt authoring

Tool prompts are not API docs: teach when to choose a tool, input shape, and
agent-owned failures. Engine internals, recovery heuristics, fallback chains,
and performance tuning stay in code.

### Surface, not machinery

Agents choose from prose, not source: tell WHEN and WHY, NEVER internal HOW.

- `read.md`: every covered source — file, directory, archive, SQLite, PDF, URL —
  prevents `cat`/`curl`/`tar`; omit the chunker, sniffer, and cache layer.
- `lsp.md`: "You MUST use `lsp` whenever a language server is available — safer
  than text-based alternatives." Omit the wire protocol and server lifecycle.
- `ast_edit`: metavariable syntax and workflow. Omit the AST engine, query
  compilation, and grammar selection.
- A line-anchored edit tool: teach the patch grammar — anchors, ops, payloads,
  ranges — and successful edit shapes. NEVER expose recovery caches or fuzzy
  matching internals; the agent sees only "the tool resolved your typo" or
  "the anchor was stale, re-read".

If a detail cannot change an agent decision, it does not belong.

### Good anatomy

1. **One-line purpose** in agent vocabulary: "compact, line-anchored edit
   format", not "wraps libfoo with X".
2. **Input grammar / surface** — operators, parameters, selectors; verbatim
   emitted syntax.
3. **Worked examples** — 3–8 common shapes. The example IS the explanation; do
   not narrate twice.
4. **Agent-owned failure shapes** — input-fixable stale anchors, missing payload
   prefix, fabricated hash. Omit silently recovered failures.
5. **Anti-patterns** — real-failure WRONG/RIGHT pairs that cost retries; never
   imagined failures.
6. **`<critical>` recap** — 3–6 load-bearing lines for agents that skip the
   body.

### Exclude

- Implementation file and function names; module layout.
- Recovery, retry, normalization, caching, fuzzy matching.
- Performance characteristics such as "this is O(n)" unless strategy-changing.
- Telemetry, debug flags, and unsettable environment variables.
- Version history and deprecated parameters.
- Cross-tool plumbing ("this calls `read` under the hood") unless coordination
  is required.

### Examples drive the contract

Tool prompts rely on examples more than agent prompts:

- Mechanical syntax: one correct example beats three grammar paragraphs.
- Model anchors output format on the latest example: put the canonical shape
  last.
- Adjacent WRONG/RIGHT eliminates a retry class.

Examples MUST be runnable, not pseudo-code. JSON tool → JSON example; custom
grammar → real anchors, payload prefixes, and line numbers.

## Review checklist

- Every sentence changes an agent decision.
- Defaults, directions, units, and precedence survive.
- Failure shapes are input-fixable and named.
- No engine internals or recovery heuristics leak into the prompt.
- The `<critical>` recap matches the body.
- Schema and prose agree on names, required fields, and bounds.
