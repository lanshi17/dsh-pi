/**
 * Bounded output buffer for `!<command>` shell lines.
 *
 * A shell line streams whatever the command prints, and nothing bounds it: a
 * `!yes` or `!cat /dev/urandom` would otherwise grow one string until the
 * process dies and re-split that string on every chunk. The buffer keeps a
 * bounded tail, counts what it dropped, and the card's rows are folded
 * tail-first because a command's last lines carry its result.
 *
 * @module dsh-pi/terminal/chat/shell-line
 */

/**
 * Characters retained for rendering. The card folds to
 * `maxToolOutputLines * 4` rows long before this, so the cap only exists to
 * bound memory and per-frame work.
 */
export const SHELL_LINE_BUFFER_LIMIT = 256 * 1024

/** Minimum delay between two painted frames while the child streams. */
export const SHELL_LINE_PAINT_INTERVAL_MS = 50

/** Retained tail of a child's combined stdout/stderr. */
export interface ShellLineOutput {
  /** The retained text, always starting on a line boundary once it was cut. */
  readonly text: string
  /** Characters elided from the head of the stream. */
  readonly droppedChars: number
  /** Whole lines elided from the head of the stream. */
  readonly droppedLines: number
}

/** Nothing printed yet. */
export const EMPTY_SHELL_OUTPUT: ShellLineOutput = Object.freeze({ text: '', droppedChars: 0, droppedLines: 0 })

/** Number of newlines in `text`, i.e. the whole lines it contains. */
function countLines(text: string): number {
  let lines = 0
  for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) lines += 1
  return lines
}

/**
 * Append one chunk, keeping only a bounded tail.
 * @param current - Buffer so far.
 * @param chunk - Newly read stdout/stderr text.
 * @param limit - Maximum retained characters.
 * @returns The bounded buffer, with the dropped head counted.
 */
export function appendShellOutput(
  current: ShellLineOutput,
  chunk: string,
  limit: number = SHELL_LINE_BUFFER_LIMIT,
): ShellLineOutput {
  if (chunk === '') return current
  const joined = current.text + chunk
  const bounded = Math.max(1, limit)
  if (joined.length <= bounded) return { text: joined, droppedChars: current.droppedChars, droppedLines: current.droppedLines }
  const cut = joined.length - bounded
  const candidate = joined.slice(cut)
  // Cutting mid-line would paint a torn first row; move the cut to the next
  // newline so every retained row is whole. A single line longer than the
  // budget keeps the bare cut rather than dropping the whole stream.
  const newline = candidate.indexOf('\n')
  const align = newline === -1 ? 0 : newline + 1
  const dropped = joined.slice(0, cut + align)
  return {
    text: candidate.slice(align),
    droppedChars: current.droppedChars + dropped.length,
    droppedLines: current.droppedLines + countLines(dropped),
  }
}

/**
 * Rows for the shell card, tail-skewed and head-elided.
 * @param output - Bounded buffer for the line.
 * @param cap - Maximum rendered rows, including the elision marker.
 * @returns Rows, oldest first; an elision row leads when anything was dropped.
 */
export function shellOutputRows(output: ShellLineOutput, cap: number): string[] {
  const rows = output.text === '' ? [] : output.text.replace(/\n+$/u, '').split('\n')
  const budget = Math.max(1, cap)
  const elidedInWindow = Math.max(0, rows.length - budget)
  let visible = elidedInWindow === 0 ? rows : rows.slice(-budget)
  let elided = output.droppedLines + elidedInWindow
  if (elided === 0) return visible
  // The marker is a rendered row too, so the window yields one line to it.
  if (visible.length >= budget) {
    visible = visible.slice(1)
    elided += 1
  }
  return [`… +${String(elided)} earlier lines`, ...visible]
}
