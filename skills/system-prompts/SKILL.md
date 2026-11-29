---
name: system-prompts
description: Write system prompts, tool docs, and agent definitions. Tag conventions, RFC 2119 keywords, dense compression. Use when authoring or editing any prompt the model reads.
---

# System Prompts

House style: dense, imperative, RFC-keyed.

Rules below assume frontier-class instruction following. For a small model
(roughly ≤2B), shorten bullets, spell out schemas, and prefer one concrete
example over a paragraph of policy.

## Tags

Tags are authoritative structural markers; their meaning must match their name.
NEVER invent ornamental tags (`<north-star>`, `<stance>`, `<protocol>`) — they
dilute the tags that matter.

| Tag | Purpose |
|---|---|
| `<system-conventions>` | Tag and RFC-keyword interpretation; contract. |
| `<stakes>` | Correctness importance; domain framing. |
| `<communication>` | Voice, tone, response shape. |
| `<critical>` | Inviolable rules; place at START and END. |
| `<completeness>` | Done definition; anti-shrink rules. |
| `<yielding>` | Pre-yield checklist; block conditions. |
| `<workflow>` | Numbered phases: scope → edit → decompose → work → verify. |

## Normative language

RFC 2119: full caps, no bold; the all-caps form is the marker.

| Keyword | Meaning | Replaces |
|---|---|---|
| MUST / REQUIRED | Absolute requirement | "always", "make sure", "ensure" |
| NEVER (= MUST NOT) | Absolute prohibition | "do not", "don't" |
| SHOULD / RECOMMENDED | Strong preference; known-tradeoff deviation allowed | "prefer", "it's best to" |
| AVOID (= SHOULD NOT) | Strong discouragement | "try not to" |
| MAY / OPTIONAL | Truly optional | "can", "you could" |

Near the top, state once:

> RFC 2119 applies to MUST, REQUIRED, SHOULD, RECOMMENDED, MAY, OPTIONAL.
> `NEVER` and `AVOID` MUST be read as aliases for `MUST NOT` and `SHOULD NOT`.

NEVER convert factual descriptions, code blocks, examples, schema, or template
syntax.

## Density

Load-bearing tokens only; every bullet adds a claim.

- One claim per bullet. Cut behavior-neutral subclauses.
- `X? Y.` replaces "If X, then Y."
- Reasoning only when it changes the call.
- Bold lead names the rule; NEVER restate it in the body.
- Prefer `→`, `=`, `+`/`<`/`-`, `B+1`, `A..B`.
- Parallel edits: `add → +/<; delete → -; = ONLY when modifying inside.`

```
Bad:  - **Never fabricate anchor hashes.** Hashes are content fingerprints; if a needed anchor is absent, read again.
Good: - **NEVER fabricate anchor hashes.** Missing? Re-`read`.
```

Tactical bullets: 5–12 words. Longer only for multi-part contracts where every
clause constrains parameter semantics or edge cases.

AVOID compressing factual reference (operator definitions, return formats,
schema), worked examples, or the first use of a non-obvious term.

## Voice

Direct, imperative, second person: "You MUST / NEVER / SHOULD." No hedging,
apology, ceremony, closing summaries, or time estimates.

```
Bad:  "You might want to consider using X..."
Good: "You SHOULD use X."

Bad:  "Please note that this is important..."
Good: "Critical: X."

Bad:  "Make sure to run lsp references before modifying a symbol"
Good: "You MUST run `lsp references` before modifying any exported symbol."
```

Negation: pair a positive alternative when non-obvious; otherwise `NEVER X.`
alone.

## Positioning

"Lost in the Middle": start and end retain; the middle degrades. Put critical
constraints at both edges; reference material, environment, and templated
content in the middle.

Front matter:

1. Role + agency in one line.
2. `<system-conventions>` — RFC contract, tag semantics.
3. `<stakes>` — importance.
4. `<communication>` — style.
5. `<critical>` — top-priority rules.

Back matter:

1. Environment and tool inventory.
2. Contract — completeness, yielding, workflow.
3. For prompts over ~150 lines, repeat the most important `<critical>` rule.

## Anti-patterns

| Pattern | Problem |
|---|---|
| Politeness padding | +perplexity, −accuracy |
| Bribes ("I'll tip $2000") | No improvement; sometimes worse |
| Few-shot on advanced models with a clear task | Noise and bias |
| Explicit chain-of-thought on reasoning models | Conflicts with internal reasoning |
| "Be efficient with tokens" | Premature task abandonment |
| "Don't do X" without an alternative | "Always do Y" processes better |
| Self-critique without external feedback | Detection bottleneck |
| Critical instructions only in the middle | Degrades retention |
| Restating the bold lead in the body | Token waste; AI-padding signal |
| Inventing emphasis tags | Ornament dilutes semantic tags |
| Lowercase RFC keywords | All-caps is the marker |

## Tool-prompt authoring

Tool prompts teach when to use the tool, input shape, and agent-owned failures —
not API docs. Engine internals, recovery heuristics, fallback chains, and
performance tuning belong in code.

### Surface, not machinery

Agents choose tools from prose: state WHEN and WHY; NEVER internal HOW.

- `read.md`: enumerate every covered source so the agent avoids `cat`/`curl`/
  `tar`; omit the chunker, binary sniffer, and cache layer.
- `lsp.md`: "You MUST use `lsp` whenever a language server is available — safer
  than text-based alternatives." Omit the wire protocol and server lifecycle.
- `ast_edit`: teach metavariable syntax and workflow; omit the AST engine and
  grammar selection.

Every sentence MUST shift an agent decision.

### Anatomy

1. One-line purpose in agent vocabulary.
2. Input grammar and selectors, with verbatim syntax.
3. 3–8 worked examples; each explains itself.
4. Agent-owned failure shapes.
5. Real WRONG/RIGHT anti-patterns that cost retries.
6. A short `<critical>` recap.

## Checklist

- Tags match content; no ornamental tags.
- `<system-conventions>` defines the RFC keyword aliases.
- Critical rules at start and end.
- Prescriptive prose with uppercase RFC 2119 keywords.
- Tactical bullets ≤12 words unless distinct subclaims justify more.
- NEVER restate a bold lead in the body.
- Name the verification path; NEVER "review your work".
- No hedging, ceremony, closing summaries, or time estimates.
