/** Read-only local documents and hit testing of the actual rendered transcript. */
import { constants } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CURSOR_MARKER, sliceByColumn, visibleWidth } from '#omp-tui'
import { prefixBytes } from '../../../shared/text/utils.ts'
import { displayInlineText, stripAnsi } from '../../core/text.ts'
import type { Palette } from '../../core/theme.ts'
import { messages } from '../../core/i18n.ts'

export interface FileLocation {
  readonly path: string
  readonly line?: number
}

export interface PreviewDocument {
  readonly lines: readonly string[]
  readonly truncated: boolean
  readonly stats?: { added: number, removed: number, firstLine?: number }
}

export const PREVIEW_BYTES = 256 * 1024
export const PREVIEW_LINES = 5000
const CONTROL = /[\x00-\x1f\x7f-\x9f]/u
const QUOTED = /^(["'\x60])(.+)\1$/u
const FILE_NAME = /[\\/]|\.[\p{L}\d_-]+$|^(?:[A-Z][A-Z_-]+|[A-Z]\w*file)$/u

/** Accept paths, local file URIs and the common path:line:column and #Lline forms. */
export function parseFileLocation(raw: string, link = false): FileLocation | undefined {
  if (raw.length > 4096 || CONTROL.test(raw)) return undefined
  let path = raw.trim().replace(/^@/u, '').replace(QUOTED, '$2')
  const suffix = /(?::(\d+)(?::\d+)?|#L(\d+)(?:C\d+)?(?:-L?\d+)?)$/iu.exec(path)
  if (suffix) path = path.slice(0, suffix.index).replace(QUOTED, '$2')
  try {
    if (/^file:\/\//iu.test(path)) {
      const url = new URL(path)
      if (url.hostname || url.search) return undefined
      path = fileURLToPath(url)
    } else if (link) {
      path = decodeURIComponent(path.split('#', 1)[0]!)
    }
  } catch {
    return undefined
  }
  if (!path || CONTROL.test(path) || /^[\\/]{2}/u.test(path)) return undefined
  if (/^[a-z][\w+.-]*:/iu.test(path) && !/^[a-z]:[\\/]/iu.test(path)) return undefined
  const line = Number(suffix?.[1] ?? suffix?.[2])
  return Number.isSafeInteger(line) && line > 0 ? { path, line } : { path }
}

/** Pi hard-wraps an oversized word onto rows of its own, reopening the
 * same foreground on every continuation. A wide glyph can leave one cell. */
function continuedWord(left: string | undefined, right: string | undefined, width: number): string | undefined {
  if (!left || !right) return undefined
  const match = /^(\x1b\[[\d;]+m)?([^\s\x1b]+) *$/u.exec(left)
  if (!match) return undefined
  const style = match[1] ?? ''
  const word = match[2]!
  if (!right.startsWith(style)) return undefined
  const next = right.slice(style.length)
  if (!/^[\p{L}\p{N}._:/\\#@+-]/u.test(next)) return undefined
  const gap = width - visibleWidth(word)
  if (gap !== 0 && !(gap === 1 && visibleWidth(String.fromCodePoint(next.codePointAt(0)!)) === 2)) return undefined
  return word
}

/** Rejoin only full, unbroken words in the visible frame, leaving other rows independent. */
export function pathAtPosition(
  rowAt: (index: number) => string | undefined, row: number, column: number, width: number, palette: Palette,
): FileLocation | undefined {
  const clicked = rowAt(row)
  if (!clicked || column < 0 || column >= visibleWidth(clicked.trimEnd())) return undefined
  let prefix = ''
  for (let i = row; prefix.length < 4096; i--) {
    const word = continuedWord(rowAt(i - 1), rowAt(i), width)
    if (!word) break
    prefix = word + prefix
    column += visibleWidth(word)
  }
  let tail = clicked
  for (let i = row; prefix.length < 4096; i++) {
    const next = rowAt(i + 1)
    const word = continuedWord(tail, next, width)
    if (!word) break
    prefix += word
    tail = next!
  }
  const text = prefix ? tail.replace(/^(?:\x1b\[[\d;]+m)?/u, match => match + prefix) : tail
  return pathAtColumn(text, column, palette)
}

/** Map cells before tokenization so ANSI, emoji and both halves of a wide glyph agree. */
export function pathAtColumn(rendered: string, column: number, palette?: Palette): FileLocation | undefined {
  const row = rendered.replaceAll(CURSOR_MARKER, '')
  const text = stripAnsi(row)
  if (column < 0 || column >= visibleWidth(text)) return undefined
  const index = sliceByColumn(text, 0, column, true).length
  // A Markdown label can hide the destination. Never reinterpret a web link's
  // label as a local path, even if it looks like a file name.
  let target = ''
  for (const match of row.matchAll(/\x1b\]8;[^;\x07\x1b]*;([^\x07\x1b]*)(?:\x07|\x1b\\)/gu)) {
    if (stripAnsi(row.slice(0, match.index)).length > index) break
    target = match[1]!
  }
  if (target) return parseFileLocation(target, true)
  // Pi renders a link as an underlined label followed by its destination
  // when OSC 8 is unavailable. Inline code loses its delimiting backticks.
  if (palette) {
    for (const span of row.matchAll(/\x1b\[[\d;]+m([^\x1b]+)\x1b\[[\d;]+m/gu)) {
      const start = stripAnsi(row.slice(0, span.index)).length
      if (start > index) break
      const value = span[1]!
      const after = text.slice(start + value.length)
      if (span[0] === palette.underline(value)) {
        const link = /^ \(([^)]+)\)/u.exec(after)
        if (link && index < start + value.length + link[0].length) return parseFileLocation(link[1]!, true)
      } else if (span[0] === palette.code(value) && !/^\S+\s+\S+[\\/]/u.test(value)) {
        const suffix = /^(?::\d+(?::\d+)?|#L\d+)/u.exec(after)?.[0] ?? ''
        const location = parseFileLocation(value + suffix)
        if (location && FILE_NAME.test(location.path) && index < start + value.length + suffix.length) return location
      }
    }
  }
  const tokens = /\[[^\]]*\]\(([^)]+)\)|@?(["'\x60])[^"'\x60]+\2(?::\d+(?::\d+)?)?|(?:\([^\s()]+\)(?=\/)|\[[^\s\]]+\]|[^\s"'‘’“”\x60()[\]{}<>│▏，。；：！？、（）【】,;])+/gu
  for (const token of text.matchAll(tokens)) {
    if (index < token.index || index >= token.index + token[0].length) continue
    if (token[1]) return parseFileLocation(token[1], true)
    const value = token[0].replace(/[.!?:]+$/u, '')
    if (index >= token.index + value.length) return undefined
    const location = parseFileLocation(value)
    if (location && (token[2] || value.startsWith('@') || FILE_NAME.test(location.path))) {
      return location
    }
  }
  return undefined
}

/** Bound line counts independently of byte size, and never replay file controls. */
export function previewText(text: string, truncated = false): PreviewDocument {
  const bounded = prefixBytes(text, PREVIEW_BYTES)
  const lines = bounded ? bounded.replace(/\r?\n$/u, '').split(/\r?\n/u, PREVIEW_LINES + 1) : []
  return {
    lines: lines.slice(0, PREVIEW_LINES).map(line => displayInlineText(line.replaceAll('\t', '    '))),
    truncated: truncated || bounded.length < text.length || lines.length > PREVIEW_LINES,
  }
}

/** Check the resolved path before opening. Never wait for a FIFO or load a whole large file. */
export async function readPreviewFile(root: string, path: string): Promise<PreviewDocument> {
  const t = messages().filePreview
  const unavailable = new Error(t.unavailable)
  const [base, file] = await Promise.all([realpath(root), realpath(resolve(root, path))]).catch(() => { throw unavailable })
  const rel = relative(base, file)
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) throw new Error(t.outside)
  const bytes = Buffer.alloc(PREVIEW_BYTES + 1)
  let length = 0
  try {
    if (!(await stat(file)).isFile()) throw unavailable
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      if (!(await handle.stat()).isFile()) throw unavailable
      while (length < bytes.length) {
        const { bytesRead } = await handle.read(bytes, length, bytes.length - length, null)
        if (!bytesRead) break
        length += bytesRead
      }
    } finally {
      await handle.close()
    }
  } catch {
    throw unavailable
  }
  const truncated = length > PREVIEW_BYTES
  const content = bytes.subarray(0, Math.min(length, PREVIEW_BYTES))
  if (content.includes(0)) throw new Error(t.binary)
  try {
    return previewText(new TextDecoder('utf-8', { fatal: true }).decode(content, { stream: truncated }), truncated)
  } catch {
    throw new Error(t.binary)
  }
}
