/**
 * Terminal clipboard helpers for `/copy`: OSC 52 writes the last assistant
 * reply through the client terminal, so copying also works over SSH when the
 * terminal supports the sequence.
 * @module dsh-pi/terminal/chat/clipboard
 */

import type { ContentBlock } from '@deepseek-ai/dsh-llm'

/** Largest reply body sent through one OSC 52 sequence. */
export const MAX_CLIPBOARD_CHARS = 100_000
/** Assistant replies retained for `/copy n`. */
export const MAX_COPY_HISTORY = 20

/**
 * Build one OSC 52 clipboard sequence.
 * @param text - clipboard payload.
 * @returns the escape sequence, truncated to the size cap.
 */
export function osc52Sequence(text: string): string {
  const clipped = text.length > MAX_CLIPBOARD_CHARS ? text.slice(0, MAX_CLIPBOARD_CHARS) : text
  return `\x1b]52;c;${Buffer.from(clipped, 'utf8').toString('base64')}\x07`
}

/** Size facts for one clipboard write. */
export interface ClipboardFacts {
  /** Line count of the payload, 0 for empty text. */
  readonly lines: number
  /** UTF-8 byte size of the full payload. */
  readonly bytes: number
  /** Whether OSC 52 will send only the first {@link MAX_CLIPBOARD_CHARS} characters. */
  readonly truncated: boolean
}

/**
 * Measure one clipboard payload for the command's report.
 * @param text - payload before the OSC 52 size cap.
 * @returns line count, byte size and whether the write truncates.
 */
export function clipboardFacts(text: string): ClipboardFacts {
  return {
    lines: text === '' ? 0 : text.split('\n').length,
    bytes: Buffer.byteLength(text, 'utf8'),
    truncated: text.length > MAX_CLIPBOARD_CHARS,
  }
}

/**
 * Extract the assistant's visible answer, excluding reasoning and tool blocks.
 * @param content - assistant message content blocks.
 * @returns concatenated text blocks, trimmed at the caller.
 */
export function assistantAnswerText(content: readonly ContentBlock[]): string {
  const parts: string[] = []
  for (const block of content) {
    if (block.type === 'text') parts.push(block.text)
  }
  return parts.join('')
}

/**
 * Record one settled assistant answer, newest first.
 * @param history - current newest-first answers.
 * @param text - assistant answer text.
 * @param limit - maximum retained answers.
 * @returns a new history array; blank input is unchanged.
 */
export function recordAssistantAnswer(
  history: readonly string[],
  text: string,
  limit = MAX_COPY_HISTORY,
): string[] {
  if (text.trim() === '') return [...history]
  return [text, ...history.filter(entry => entry !== text)].slice(0, Math.max(1, limit))
}

/**
 * Select an answer by its 1-based newest-first position.
 * @param history - newest-first answers.
 * @param position - 1 for the latest reply.
 * @returns the answer, or `undefined` for an invalid/out-of-range position.
 */
export function assistantAnswerAt(history: readonly string[], position: number): string | undefined {
  if (!Number.isSafeInteger(position) || position < 1) return undefined
  return history[position - 1]
}

/** One complete fenced code block. */
export interface CodeBlock {
  /** Info-string language, lowercased; empty when absent. */
  readonly language: string
  /** Block body, without the fence rows. */
  readonly body: string
}

/**
 * Extract every complete fenced code block, in document order.
 * Backtick and tilde fences are supported; an unclosed trailing fence is
 * ignored.
 * @param answer - assistant answer text.
 * @returns the completed blocks with their info-string languages.
 */
export function parseCodeBlocks(answer: string): CodeBlock[] {
  const blocks: CodeBlock[] = []
  let fence: string | undefined
  let language = ''
  let body: string[] = []
  for (const line of answer.split('\n')) {
    if (fence === undefined) {
      const opening = /^\s{0,3}(`{3,}|~{3,})\s*(.*)$/u.exec(line)
      if (opening !== null) {
        fence = opening[1]!
        language = (opening[2] ?? '').trim().split(/\s+/u)[0]?.toLowerCase() ?? ''
        body = []
      }
      continue
    }
    const closing = /^\s{0,3}(`{3,}|~{3,})\s*$/u.exec(line)
    if (closing !== null && closing[1]![0] === fence[0] && closing[1]!.length >= fence.length) {
      blocks.push({ language, body: body.join('\n') })
      fence = undefined
      language = ''
      body = []
      continue
    }
    body.push(line)
  }
  return blocks
}

/**
 * Extract every complete block body, in document order.
 * @param answer - assistant answer text.
 * @returns block bodies only.
 */
export function codeBlocks(answer: string): string[] {
  return parseCodeBlocks(answer).map(block => block.body)
}

/**
 * Extract the last complete fenced code block.
 * @param answer - assistant answer text.
 * @returns the last complete block's body, or `undefined` when none closes.
 */
export function lastCodeBlock(answer: string): string | undefined {
  return codeBlocks(answer).at(-1)
}

/** Common fence-language aliases collapsed to one selector. */
const LANGUAGE_ALIASES: Readonly<Record<string, string>> = {
  js: 'javascript',
  ts: 'typescript',
  py: 'python',
  rb: 'ruby',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  yml: 'yaml',
  md: 'markdown',
}

/** A selected code block plus a short label for notices. */
export interface SelectedCodeBlock {
  readonly block: CodeBlock
  /** `last`, `#2`, or the normalized language. */
  readonly label: string
}

/**
 * Select the newest matching code block from newest-first answers.
 * @param answers - retained assistant answers, newest first.
 * @param selector - empty for the newest block, a 1-based index, or a language.
 * @returns the block and label, or `undefined` when nothing matches.
 */
export function selectCodeBlock(
  answers: readonly string[],
  selector: string,
): SelectedCodeBlock | undefined {
  const blocks = answers.flatMap(answer => parseCodeBlocks(answer).reverse())
  if (blocks.length === 0) return undefined
  const trimmed = selector.trim()
  if (trimmed === '') return { block: blocks[0]!, label: 'last' }
  if (/^\d+$/u.test(trimmed)) {
    const position = Number(trimmed)
    if (!Number.isSafeInteger(position) || position < 1) return undefined
    const block = blocks[position - 1]
    return block === undefined ? undefined : { block, label: `#${String(position)}` }
  }
  const language = normalizeLanguage(trimmed)
  const block = blocks.find(candidate => normalizeLanguage(candidate.language) === language)
  return block === undefined ? undefined : { block, label: language }
}

/**
 * Distinct normalized languages across retained answers, in newest-first order.
 * @param answers - retained assistant answers.
 * @returns non-empty language names.
 */
export function codeLanguages(answers: readonly string[]): string[] {
  const seen = new Set<string>()
  for (const answer of answers) {
    for (const block of parseCodeBlocks(answer)) {
      const language = normalizeLanguage(block.language)
      if (language !== '') seen.add(language)
    }
  }
  return [...seen]
}

/** Default file extension for a fence language. */
const CODE_EXTENSIONS: Readonly<Record<string, string>> = {
  javascript: 'js',
  typescript: 'ts',
  python: 'py',
  shell: 'sh',
  json: 'json',
  yaml: 'yml',
  markdown: 'md',
  rust: 'rs',
  go: 'go',
  java: 'java',
  kotlin: 'kt',
  ruby: 'rb',
  php: 'php',
  c: 'c',
  cpp: 'cpp',
  csharp: 'cs',
  html: 'html',
  css: 'css',
  scss: 'scss',
  sql: 'sql',
  swift: 'swift',
  scala: 'scala',
  lua: 'lua',
  r: 'r',
  dart: 'dart',
  elixir: 'ex',
  haskell: 'hs',
  tex: 'tex',
}

/**
 * Default extension for a code block's language.
 * @param language - info-string language.
 * @returns a bare extension without the dot (fallback `txt`).
 */
export function codeExtension(language: string): string {
  return CODE_EXTENSIONS[normalizeLanguage(language)] ?? 'txt'
}

/**
 * Normalize a fence language for `/copy code <lang>` matching.
 * @param value - info-string language.
 * @returns the canonical lowercase language.
 */
export function normalizeLanguage(value: string): string {
  const key = value.trim().toLowerCase()
  return LANGUAGE_ALIASES[key] ?? key
}
