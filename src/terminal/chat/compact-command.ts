/**
 * `/compact` and `/shake` subcommand metadata, parsing, and argument
 * completions shared by the terminal command surface and the
 * context-action handlers.
 *
 * Kept dependency-free so slash-command help and autocomplete can read the
 * tables without loading session or LLM code.
 * @module dsh-pi/terminal/chat/compact-command
 */
import type { ArgumentSuggestion } from './slash.ts'

/** One manual `/compact` mode. */
export type CompactMode = 'remote' | 'snapcompact' | 'handoff' | 'shake' | 'smolscan' | 'soft'

/** Static metadata for one `/compact` mode. */
export interface CompactModeDef {
  readonly name: CompactMode
  /** One-line description surfaced in completion and `/help`. */
  readonly description: string
  /** Whether trailing focus instructions are rejected for this mode. */
  readonly rejectsFocus?: boolean
  /** Prepare the summary without holding the live turn. */
  readonly background?: boolean
}

/** Modes accepted by `/compact`, in advertised order. */
export const COMPACT_MODES: readonly CompactModeDef[] = [
  {
    name: 'remote',
    description: 'Summarize via OpenAI-compatible or Anthropic server compaction, then fall back to a local summary',
  },
  {
    name: 'snapcompact',
    description: 'Archive history onto dense bitmap images the model reads back (no LLM call)',
    rejectsFocus: true,
  },
  {
    name: 'handoff',
    description: 'Generate a handoff summary in the background and compact in place',
    background: true,
  },
  {
    name: 'shake',
    description: 'Progressively compact and elide heavy tool results, arguments, and blocks in place (no LLM call)',
    rejectsFocus: true,
  },
  {
    name: 'smolscan',
    description: 'Use @smol to extract and mark key turns verbatim tailored to a followup query',
  },
  {
    name: 'soft',
    description: 'Summarize locally with the active model (skip server compaction)',
  },
]

/** Resolve a `/compact` mode token (case-insensitive). */
export function findCompactMode(name: string): CompactModeDef | undefined {
  const key = name.trim().toLowerCase()
  return COMPACT_MODES.find(mode => mode.name === key)
}

/** Parsed `/compact` invocation. */
export interface ParsedCompactArgs {
  mode?: CompactMode
  instructions?: string
}

/**
 * Split `/compact` arguments into a leading mode plus optional focus text.
 * An unrecognized first token is focus text, matching the historical
 * argument-free command's free-text treatment.
 */
export function parseCompactArgs(args: string): ParsedCompactArgs | { error: string } {
  const trimmed = args.trim()
  if (trimmed === '') return {}
  const space = trimmed.search(/\s/u)
  const first = space === -1 ? trimmed : trimmed.slice(0, space)
  const mode = findCompactMode(first)
  if (mode === undefined) return { instructions: trimmed }
  const focus = space === -1 ? '' : trimmed.slice(space + 1).trim()
  if (mode.rejectsFocus === true && focus !== '') {
    return {
      error: `/compact ${mode.name} does not take focus instructions (it archives history without an LLM summary).`,
    }
  }
  return { mode: mode.name, ...(focus === '' ? {} : { instructions: focus }) }
}

/** One `/shake` mode. */
export type ShakeMode = 'elide' | 'images' | 'thinking'

/** Static metadata for one `/shake` mode. */
export interface ShakeModeDef {
  readonly name: ShakeMode
  readonly description: string
}

/** Modes accepted by `/shake`, in advertised order. */
export const SHAKE_MODES: readonly ShakeModeDef[] = [
  { name: 'elide', description: 'Strip tool results + large blocks (default)' },
  { name: 'images', description: 'Strip image blocks' },
  { name: 'thinking', description: 'Drop all thinking blocks' },
]

/** Parse the `/shake` subcommand; empty selects `elide`. */
export function parseShakeMode(args: string): ShakeMode | { error: string } {
  const verb = args.trim().toLowerCase()
  if (verb === '' || verb === 'elide') return 'elide'
  if (verb === 'images') return 'images'
  if (verb === 'thinking') return 'thinking'
  return { error: `Unknown /shake mode "${verb}". Use elide, images, or thinking.` }
}

/** Build first-token mode completions from a metadata table. */
function modeCompletions(
  modes: readonly (CompactModeDef | ShakeModeDef)[],
  prefix: string,
): ArgumentSuggestion[] {
  // Only the first token is a mode; anything after whitespace is free text.
  if (/\s/u.test(prefix)) return []
  const needle = prefix.trim().toLowerCase()
  return modes.flatMap(mode => {
    if (needle !== '' && !mode.name.startsWith(needle)) return []
    const acceptsTail = modes === COMPACT_MODES && (mode as CompactModeDef).rejectsFocus !== true
    return [{
      value: acceptsTail ? `${mode.name} ` : mode.name,
      label: mode.name,
      description: mode.description,
    }]
  })
}

/** Mode completions for `/compact`. */
export function compactArgumentCompletions(prefix: string): ArgumentSuggestion[] {
  return modeCompletions(COMPACT_MODES, prefix)
}

/** Mode completions for `/shake`. */
export function shakeArgumentCompletions(prefix: string): ArgumentSuggestion[] {
  return modeCompletions(SHAKE_MODES, prefix)
}
