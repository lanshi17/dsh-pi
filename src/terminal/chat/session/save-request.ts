/**
 * `/save` argument parsing: an optional `--turn <n>` scope followed by an
 * optional path. Kept pure so the command's flag grammar is testable without a
 * mounted terminal.
 * @module dsh-pi/terminal/chat/save-request
 */

/** Parsed `/save` arguments. */
export interface SaveRequest {
  /** Restrict the export to this turn. */
  readonly turn?: number
  /** Export the turn that was being viewed when the command was submitted. */
  readonly view?: true
  /** Raw JSONL or one JSON document instead of rendered Markdown. */
  readonly format?: 'jsonl' | 'json'
  /** Write a fenced code block instead of the transcript. */
  readonly code?: true
  /** Code selector: empty for newest, a 1-based index, or a language. */
  readonly codeSelector?: string
  /** Allow an explicit path to overwrite an existing file. */
  readonly force?: true
  /** Explicit path, or empty for the generated default. */
  readonly path: string
}

/** The single usage line shared by errors and `/help`. */
export const SAVE_USAGE = 'Usage: /save [--turn <n> | --view] [--json | --json-doc] [--code[:<n>|<lang>]] [--force] [path]'

/**
 * Parse `/save` input.
 * @param raw - text after the command name.
 * @returns the scope/path or an error message.
 */
export function parseSaveRequest(raw: string): SaveRequest | { readonly error: string } {
  let rest = raw.trim()
  let turn: number | undefined
  let view = false
  let format: 'jsonl' | 'json' | undefined
  let code = false
  let codeSelector = ''
  let force = false
  while (rest.startsWith('-')) {
    if (rest.startsWith('--turn')) {
      const match = /^--turn(?:\s+|$)(\S*)\s*(.*)$/u.exec(rest)
      /* v8 ignore next -- the startsWith guard guarantees the optional tail matches */
      if (match === null) return { error: SAVE_USAGE }
      const count = match[1] ?? ''
      const parsed = Number(count)
      if (view || turn !== undefined || !/^\d+$/u.test(count)
        || !Number.isSafeInteger(parsed) || parsed < 1) return { error: SAVE_USAGE }
      turn = parsed
      rest = (match[2] ?? '').trim()
      continue
    }
    if (rest === '--view' || rest.startsWith('--view ')) {
      if (view || turn !== undefined) return { error: SAVE_USAGE }
      view = true
      rest = rest.slice('--view'.length).trim()
      continue
    }
    const document = /^--json-(?:doc|object)(?:\s+|$)/u.exec(rest)
    if (document !== null) {
      if (format !== undefined) return { error: SAVE_USAGE }
      format = 'json'
      rest = rest.slice(document[0].length).trim()
      continue
    }
    const json = /^--jsonl?(?:\s+|$)/u.exec(rest)
    if (json !== null) {
      if (format !== undefined) return { error: SAVE_USAGE }
      format = 'jsonl'
      rest = rest.slice(json[0].length).trim()
      continue
    }
    const codeFlag = /^--code(?:(?::|=)(\S*))?(?:\s+|$)/u.exec(rest)
    if (codeFlag !== null) {
      if (code) return { error: SAVE_USAGE }
      code = true
      codeSelector = codeFlag[1] ?? ''
      if (/^\d+$/u.test(codeSelector)) {
        const position = Number(codeSelector)
        if (!Number.isSafeInteger(position) || position < 1) return { error: SAVE_USAGE }
      }
      rest = rest.slice(codeFlag[0].length).trim()
      continue
    }
    const overwrite = /^(?:--force|-f)(?:\s+|$)/u.exec(rest)
    if (overwrite !== null) {
      if (force) return { error: SAVE_USAGE }
      force = true
      rest = rest.slice(overwrite[0].length).trim()
      continue
    }
    break
  }
  if (code && (turn !== undefined || view || format !== undefined)) return { error: SAVE_USAGE }
  return {
    ...turn === undefined ? {} : { turn },
    ...view ? { view: true as const } : {},
    ...format === undefined ? {} : { format },
    ...code ? { code: true as const, codeSelector } : {},
    ...force ? { force: true as const } : {},
    path: rest,
  }
}
