# Decisions

## ADR-001: Allow `src/shared/diff/lines.ts` a larger port
Status: accepted (2026-12-27)
Context: the Rust port of `src/shared/diff/lines.ts` needs more than 3 times the original's lines, plus the fixed allowance
Decision: allow up to 20 times the original's lines, because The 17-line TypeScript adapter wraps the npm diff package; exact jsdiff diffLines Myers tie-breaking and maxEditLength cut-off semantics require the full line-diff algorithm in port.rs, as approved by the user.
Consequences: `gate` accepts the unit's `size` check only while the port stays within this limit; a larger port still fails
