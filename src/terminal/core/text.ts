/**
 * Terminal text sanitization shared across the pi-tui front door. External text
 * (model output, tool results, clipboard) is escaped or stripped of C0/C1
 * controls before the TUI adds its own application-owned ANSI.
 * @module dsh-pi/terminal/core/text
 */

export { displayInlineText, displayText, sanitizePastedText, stripAnsi } from '../../shared/text/text-sanitize.js'

/** Bracketed-paste start marker emitted by terminals around pasted content. */
export const BRACKETED_PASTE_START = '\u001B[200~'
/** Bracketed-paste end marker emitted by terminals around pasted content. */
export const BRACKETED_PASTE_END = '\u001B[201~'

const ANSI_AT_START = /^(?:(?:\u001B\[|\u009B)[0-?]*[ -/]*[@-~]|(?:\u001B\]|\u009D)(?:(?!\u0007|\u001B\\)[\s\S])*(?:\u0007|\u001B\\))/u

/**
 * Advance past one OSC/CSI sequence starting at `index`, or past a stray
 * escape byte so a scanner always makes progress.
 * @param line - One rendered row.
 * @param index - Offset of an escape byte.
 * @returns The offset after the sequence.
 */
export function skipAnsiSequence(line: string, index: number): number {
  const token = ANSI_AT_START.exec(line.slice(index))
  return token === null ? index + 1 : index + token[0].length
}
