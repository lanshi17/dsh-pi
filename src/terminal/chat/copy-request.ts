/**
 * `/copy` argument grammar: answer index, `code [n|lang]`, or `test`.
 * @module dsh-pi/terminal/chat/copy-request
 */

/** Parsed `/copy` request. */
export type CopyRequest =
  | { readonly kind: 'answer'; readonly position: number }
  | { readonly kind: 'code'; readonly selector: string }
  | { readonly kind: 'test' }

/** Usage line shared by errors and docs. */
export const COPY_USAGE = 'Usage: /copy [n|code [n|lang]|test]'

/**
 * Parse `/copy` input.
 * @param raw - text after the command name.
 * @returns the answer/code request or an error message.
 */
export function parseCopyRequest(raw: string): CopyRequest | { readonly error: string } {
  const trimmed = raw.trim()
  if (trimmed === '') return { kind: 'answer', position: 1 }
  if (trimmed.toLowerCase() === 'test') return { kind: 'test' }
  const code = /^code(?:[ \t]+(\S+))?$/iu.exec(trimmed)
  if (code !== null) {
    const selector = (code[1] ?? '').trim()
    if (selector !== '' && /^\d+$/u.test(selector) && Number(selector) < 1) {
      return { error: COPY_USAGE }
    }
    return { kind: 'code', selector }
  }
  if (/^\d+$/u.test(trimmed)) {
    const position = Number(trimmed)
    if (!Number.isSafeInteger(position) || position < 1) return { error: COPY_USAGE }
    return { kind: 'answer', position }
  }
  return { error: COPY_USAGE }
}
