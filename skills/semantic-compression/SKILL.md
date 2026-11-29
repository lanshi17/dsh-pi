---
name: semantic-compression
description: Re-encode verbose prose into a dense telegraphic register without losing normativity or precision. Use when compressing prompts, tool descriptions, skill bodies, or agent instructions; reducing token count or context bloat.
---

# Semantic Compression

Compression is **re-encoding, not word deletion**. Filtering function words out
of an English sentence leaves a damaged English sentence. Re-frame each claim in
a register whose grammar is punctuation and layout; the function words then have
no work and drop out on their own.

Target texts are load-bearing: tool descriptions, system prompts, skills. A
model executes them cold, with no author present to disambiguate. Compression
that forces a guess is a bug, not a saving.

## Procedure

0. **Density gate.** Are articles and copulas already near-absent? Compress one
   representative section and measure the delta. Under ~10%? STOP; report that
   it is already dense and keep the original. On already-dense text the
   remaining words are the payload.
1. **Split** the source into atomic claims: one definition, obligation, default,
   or fact each.
2. **Inventory the payload first.** List every load-bearing token: identifiers,
   error names, throw conditions, defaults with units, bounds, and every
   MUST/NEVER/PREFER line. Anything you then drop is a declared loss.
3. **Cut what the model already knows.** Keep only what is specific to this
   tool, repo, or domain.
4. **Cut restatements.** Merge duplicates into one canonical line where it is
   needed. Two statements of one rule with different scope are not duplicates.
5. **Frame each claim** — definition, obligation, default,
   condition→consequence, enumeration, verdict.
6. **Hoist repeated qualifiers** into one scope line: "All paths repo-relative."
   once, up top.
7. **Re-encode**, then run Verification.

## Frames

| Frame | English | Compressed |
|---|---|---|
| definition | "The `name` field is the stable launch identifier." | `name: stable launch id.` |
| obligation | "You must call open before you can run code." | `MUST open before run.` |
| default | "If no value is given, the timeout defaults to 30 seconds." | `Default 30s.` |
| condition→consequence | "Navigation re-renders the page, so refs become stale; snapshot again." | `Navigation invalidates refs → re-snapshot.` |
| property chain | "z' is an integer because z divides x²+y², and positive because x²+y²>0." | `z' integer since z divides x²+y²; positive since x²+y²>0.` |
| enumeration | "The action may be open, close, or run." | `action: open, close, run.` |
| exclusion | "any triple neither (1,1,1) nor (1,1,2)" | `triple ≠ (1,1,1),(1,1,2)` |
| verdict | "Claim A is true; claim B is false as stated." | `A true; B false as stated.` |
| precondition | "This requires that the branch is already checked out." | `Requires prior checkout.` |

Constructions behind them:

- **Verbless assertion** — `X true` / `X required` / `X unsupported`.
- **Label frame** — `X: value`. One colon per line; never nested.
- **Subject elision across a run** — name the subject once, chain predicates.
- **Asyndeton** — parallel items, no conjunction.
- **Scope declaration** — one line retypes everything after it.
- **Lazy specification** — state only enough to decide.
- **Metonymy** — only where exactly one reading exists.

## Operators

Punctuation carries the connective:

- `:` — announce, name, define.
- `→` — yields, produces, becomes.
- `⇒` — therefore.
- `—` — gloss, or "therefore".
- `/` — equivalently, i.e.
- `;` — next step, same topic.
- `,` — inference chain.
- `≠` — neither/nor, distributed over a list.
- `✓` — verified, obligation discharged.
- `>` — precedence (`arg > env > default`).
- `|` — alternatives within an enum (`open | close | run`).

Ambiguity is the only disqualifier, never unfamiliarity. Where a glyph takes a
second reading in its slot, write the word instead.

**Symbols do not save tokens; structure does.** A one-for-one word→glyph swap
saves nothing and costs clarity. Substitute a glyph only where it eats a
multi-word phrase.

## Deletion

**Always delete:** articles; copulas (is/are/was/be/been); expletive there/it;
complementizer `that`; relative pronouns; intensifiers; filler ("in order to"→to,
"due to the fact that"→because, "it is important to note that"→∅); politeness;
hedged framing.

**Delete unless load-bearing:** auxiliaries; pronouns with an obvious referent;
prepositions of/for/to/in/on/at/by; conjunctions where the list is obvious;
adverbs already implied by the verb.

**Never delete — this is the payload:**

- Normative modals: MUST, NEVER, SHOULD, MAY.
- Negation and exception: not, no, never, without, none, except, unless.
- Numbers, units, bounds, quantifiers.
- Conditionals and causality: if, unless, because, since, so.
- True hedges: approximately, usually, appears.
- Exact strings: identifiers, API names, flags, paths, regexes, format literals,
  error text.
- Examples that demonstrate a shape.
- Prepositions where the relation flips meaning.
- Throw/failure conditions and silent-failure warnings.
- Scar tissue: a line that exists because someone already made that mistake.

## Private register — never ship

Scratchpad style works only while writer and reader are the same person, minutes
apart. Strip it:

- **External deixis** — `A`, `B`, "the claim above". Shipped text is
  self-contained: name the thing.
- **Scratchpad residue** — `Hmm`, `Actually`, `Wait`, `just`, abandoned
  clauses.
- **Layered corrections** — a wrong value left beside its fix.
- **Dead branches** — an abandoned approach left beside the chosen one.
- **Ambiguous `...` and `?`** — drop both.
- **Nested colons** — one colon per line.
- **Unmarked instruction vs data** — keep instructions in a marked channel.
- **Revisiting instead of rewriting** — one canonical statement per rule.

## Tool and skill descriptions

The body compresses hard. The trigger does not.

- A tool's or skill's `description` is **retrieval surface**, not documentation:
  keep natural, keyword-redundant alternatives. Compress the body; NEVER
  compress the trigger.
- Params — drop type/enum/default from prose only when the wire schema exposes
  it and a probe shows the model recovers it. Defaults are the trap: schemas
  often omit the default or its direction.
- Imperative for actions (`open before run`); label frames for facts
  (`Default 30s.`).
- This skill owns re-encoding mechanics. What belongs in a tool prompt at all
  belongs to `tool-prompt-optimization`; house style belongs to
  `system-prompts`.

## Verification

1. **Declare every loss.** Name each dropped claim, qualifier, default, example,
   or exact string, and why the text is still correct without it.
2. **Ambiguity scan.** For every `:`, `→`, `—`, `/`, ask whether a reader can
   assign a second reading. Fix it. Watch for a dropped receiver, a silently
   pluralized noun, or a lost condition.
3. **Measure the pair with the target tokenizer.** Word counts do not predict
   token savings. Under ~10% is the signal to stop, revert, and keep the
   original.
4. **Stop rule.** Stop deleting when the next deletion makes the reader guess.
   Correctness beats ratio.
