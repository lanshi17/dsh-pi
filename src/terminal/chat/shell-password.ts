import { stripAnsi } from '../components/text.ts'

const PASSWORD_KEYWORD = /(?:password|passwd|passphrase|\bpin\b|密码|口令)/iu

/** Normalize line endings from a PTY or pipe before buffering shell output. */
export function normalizeShellChunk(chunk: string): string {
  return chunk.replace(/\r\n?/gu, '\n')
}

/**
 * Detect a trailing password prompt in script output. Only the last non-empty
 * line is considered and it must end in a colon, so ordinary prose and logs
 * mentioning passwords do not trigger the prompt.
 * @param text - Buffered output, including an incomplete trailing prompt.
 * @returns The sanitized prompt line, or `undefined` when no prompt is waiting.
 */
export function detectShellPasswordPrompt(text: string): string | undefined {
  const clean = stripAnsi(text).replace(/\r\n?/gu, '\n')
  const lines = clean.split('\n')
  let index = lines.length - 1
  while (index >= 0 && lines[index]!.trim() === '') index -= 1
  if (index < 0) return undefined
  const line = lines[index]!.trim()
  if (line === '' || line.length > 200) return undefined
  if (!PASSWORD_KEYWORD.test(line) || !/[:：]\s*$/u.test(line)) return undefined
  return line
}
