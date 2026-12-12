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
/** Multiplexer layer a clipboard sequence has to travel through to reach the client. */
export type ClipboardMultiplexer = 'tmux' | 'screen' | 'zellij' | null

/**
 * Build one OSC 52 clipboard sequence.
 * @param text - clipboard payload.
 * @returns the escape sequence, truncated to the size cap.
 */
export function osc52Sequence(text: string): string {
  const clipped = text.length > MAX_CLIPBOARD_CHARS ? text.slice(0, MAX_CLIPBOARD_CHARS) : text
  return `\x1b]52;c;${Buffer.from(clipped, 'utf8').toString('base64')}\x07`
}

/**
 * Classify the multiplexer layer from the environment. Session markers win over
 * `TERM`, which survives `sudo`/`su` and env-sanitizing launchers that strip
 * them; a direct terminal classifies as `null`.
 * @param env - environment to read (defaults to the process).
 * @returns the layer that must forward escape sequences, or `null`.
 */
export function classifyMultiplexer(env: Readonly<Record<string, string | undefined>> = process.env): ClipboardMultiplexer {
  if (env.TMUX !== undefined && env.TMUX !== '') return 'tmux'
  if (env.STY !== undefined && env.STY !== '') return 'screen'
  if (env.ZELLIJ !== undefined && env.ZELLIJ !== '') return 'zellij'
  const term = (env.TERM ?? '').toLowerCase()
  if (term.startsWith('tmux')) return 'tmux'
  if (term.startsWith('screen')) return 'screen'
  return null
}

/**
 * Whether the terminal is on the other side of an SSH hop, where the host's own
 * clipboard belongs to the server rather than to the person typing.
 * @param env - environment to read (defaults to the process).
 * @returns whether this is a remote session.
 */
export function isRemoteSession(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return Boolean(env.SSH_CONNECTION ?? env.SSH_TTY ?? env.SSH_CLIENT)
}

/**
 * Wrap a sequence in tmux's DCS passthrough envelope: tmux strips one ESC level
 * and types the payload into the attached client's terminal.
 * @param sequence - bytes to forward unchanged.
 * @returns the envelope with every ESC of the payload doubled.
 */
export function wrapTmuxPassthrough(sequence: string): string {
  return `\x1bPtmux;${sequence.replaceAll('\x1b', '\x1b\x1b')}\x1b\\`
}

/** GNU screen caps one DCS string, so a payload rides in chunks of this many characters. */
export const SCREEN_PASSTHROUGH_CHUNK = 768

/**
 * Wrap a sequence in GNU screen's DCS passthrough, chunked under screen's own
 * string limit. Screen forwards each chunk verbatim, so the client reassembles
 * the sequence from consecutive writes.
 * @param sequence - bytes to forward unchanged.
 * @returns one or more DCS envelopes.
 */
export function wrapScreenPassthrough(sequence: string): string {
  let wrapped = ''
  for (let index = 0; index < sequence.length; index += SCREEN_PASSTHROUGH_CHUNK) {
    wrapped += `\x1bP${sequence.slice(index, index + SCREEN_PASSTHROUGH_CHUNK)}\x1b\\`
  }
  return wrapped
}

/**
 * Everything one clipboard write sends to the terminal.
 *
 * tmux gets the plain sequence *and* the envelope: with `allow-passthrough off`
 * (the 3.3 default) it drops the envelope but may still keep the plain write in
 * its own paste buffer. screen drops an unforwarded OSC, so it gets the envelope
 * alone. A direct terminal and zellij take the plain sequence.
 * @param text - clipboard payload.
 * @param multiplexer - layer hosting the process.
 * @returns the bytes to write in one terminal write.
 */
export function clipboardSequences(text: string, multiplexer: ClipboardMultiplexer = null): string {
  const plain = osc52Sequence(text)
  if (multiplexer === 'tmux') return plain + wrapTmuxPassthrough(plain)
  if (multiplexer === 'screen') return wrapScreenPassthrough(plain)
  return plain
}

/** A host clipboard writer: reads the payload from stdin. */
export interface NativeClipboardCommand {
  readonly command: string
  readonly args: readonly string[]
  /** Extra environment for the child, when locale would corrupt the payload. */
  readonly env?: Readonly<Record<string, string>>
}

/**
 * The host's own clipboard writer for a local session. Over SSH the host
 * clipboard is the server's, so callers skip this entirely.
 * @param platform - `process.platform`.
 * @param env - environment to read (defaults to the process).
 * @returns the command to run, or `undefined` when the session has no clipboard.
 */
export function nativeClipboardCommand(
  platform: NodeJS.Platform = process.platform,
  env: Readonly<Record<string, string | undefined>> = process.env,
): NativeClipboardCommand | undefined {
  if (env.TERMUX_VERSION !== undefined && env.TERMUX_VERSION !== '') {
    return { command: 'termux-clipboard-set', args: [] }
  }
  if (platform === 'darwin') {
    // pbcopy decodes stdin per LANG and defaults to ASCII, which mangles a
    // non-ASCII payload under `LANG=C` or a minimal launchd environment.
    return { command: 'pbcopy', args: [], env: { LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' } }
  }
  if (platform === 'win32') return { command: 'clip', args: [] }
  if (env.WSL_DISTRO_NAME !== undefined && env.WSL_DISTRO_NAME !== '') return { command: 'clip.exe', args: [] }
  if (platform !== 'linux') return undefined
  if ((env.WAYLAND_DISPLAY ?? '') !== '') return { command: 'wl-copy', args: [] }
  if ((env.DISPLAY ?? '') !== '') return { command: 'xclip', args: ['-selection', 'clipboard'] }
  return undefined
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
