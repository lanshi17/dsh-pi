/**
 * Compatibility primitives built on OMP 19 instead of the removed OMP 18
 * component root: text measurement, key/mouse decoding, keybindings, fuzzy
 * search, image headers, terminal capability reporting and rule rendering.
 */
import { decodeKey } from '@oh-my-pi/pi-tui/driver/input/keys'
import { writeTerminalSequence } from '@oh-my-pi/pi-tui/driver/session'
import * as session from '@oh-my-pi/pi-tui/driver/session'
import {
  Ellipsis,
  matchesKey as nativeMatchesKey,
  parseKey as nativeParseKey,
  parseKittySequence as nativeParseKittySequence,
  truncateToWidth as nativeTruncateToWidth,
  sliceWithWidth as nativeSliceWithWidth,
  wrapTextWithAnsi as nativeWrapTextWithAnsi,
} from '@oh-my-pi/pi-natives'
import {
  visibleWidth as ompVisibleWidth,
  sliceColumns,
  padTo,
  replaceTabs,
} from '@oh-my-pi/pi-tui/text/width'
import { DEFAULT_TAB_WIDTH } from '@oh-my-pi/pi-utils'
import type { TerminalCapabilities } from '@oh-my-pi/pi-tui/driver/contract'

export { Ellipsis, replaceTabs, padTo, sliceColumns, writeTerminalSequence, ompVisibleWidth as visibleWidth }

/** Zero-width IME/hardware-cursor marker the OMP 18 components emitted in rendered rows. */
export const CURSOR_MARKER = '\x1b_pi:c\x07'

const TAB_WIDTH = typeof DEFAULT_TAB_WIDTH === 'number' ? DEFAULT_TAB_WIDTH : 3

/** Exact cells `text` occupies at the OMP 18 tab width. */
function cellWidth(text: string): number {
  return ompVisibleWidth(text)
}

/** Truncate styled text, accepting the OMP 18 ellipsis argument shapes. */
export function truncateToWidth(
  text: string,
  maxWidth: number,
  ellipsisKind?: Ellipsis | '' | string | null,
  pad?: boolean,
): string {
  const width = Math.max(0, maxWidth | 0)
  const kind = typeof ellipsisKind === 'string' ? Ellipsis.Omit : (ellipsisKind ?? Ellipsis.Unicode)
  return nativeTruncateToWidth(text, width, kind, pad ?? false, TAB_WIDTH)
}

/** Word-wrap styled text without padding. */
export function wrapTextWithAnsi(text: string, width: number): string[] {
  return nativeWrapTextWithAnsi(text, width, TAB_WIDTH)
}

/** A styled slice `[startCol, startCol + length)` with the old strictness default. */
export function sliceWithWidth(line: string, startCol: number, length: number, strict?: boolean | null): { text: string; width: number } {
  return nativeSliceWithWidth(line, startCol, length, strict ?? null, TAB_WIDTH)
}

/** Extract a column range as text. */
export function sliceByColumn(line: string, startCol: number, length: number, strict = false): string {
  return sliceWithWidth(line, startCol, length, strict).text
}

/** Padding spaces, as the old `padding()` helper. */
export function padding(count: number): string {
  return ' '.repeat(Math.max(0, Math.trunc(count)))
}

/** Replace tabs and collapse newlines for one-line labels. */
export function sanitizeLine(text: string): string {
  return replaceTabs(text).replace(/[\r\n]+/gu, ' ')
}

// ─── Keys ───────────────────────────────────────────────────────────────────

export type KeyId = string

export const Key = {
  escape: 'escape',
  esc: 'esc',
  enter: 'enter',
  return: 'return',
  tab: 'tab',
  space: 'space',
  backspace: 'backspace',
  delete: 'delete',
  insert: 'insert',
  clear: 'clear',
  home: 'home',
  end: 'end',
  pageUp: 'pageUp',
  pageDown: 'pageDown',
  up: 'up',
  down: 'down',
  left: 'left',
  right: 'right',
  f1: 'f1', f2: 'f2', f3: 'f3', f4: 'f4', f5: 'f5', f6: 'f6',
  f7: 'f7', f8: 'f8', f9: 'f9', f10: 'f10', f11: 'f11', f12: 'f12',
  backtick: '`', hyphen: '-', equals: '=', leftbracket: '[', rightbracket: ']',
  backslash: '\\', semicolon: ';', quote: "'", comma: ',', period: '.', slash: '/',
  exclamation: '!', at: '@', hash: '#', dollar: '$', percent: '%', caret: '^',
  ampersand: '&', asterisk: '*', leftparen: '(', rightparen: ')', underscore: '_',
  plus: '+', pipe: '|', tilde: '~', leftbrace: '{', rightbrace: '}', colon: ':',
  lessthan: '<', greaterthan: '>', question: '?',
  ctrl: (key: KeyId): KeyId => `ctrl+${key}`,
  shift: (key: KeyId): KeyId => `shift+${key}`,
  alt: (key: KeyId): KeyId => `alt+${key}`,
  super: (key: KeyId): KeyId => `super+${key}`,
  ctrlShift: (key: KeyId): KeyId => `ctrl+shift+${key}`,
  shiftCtrl: (key: KeyId): KeyId => `shift+ctrl+${key}`,
  ctrlAlt: (key: KeyId): KeyId => `ctrl+alt+${key}`,
  altCtrl: (key: KeyId): KeyId => `alt+ctrl+${key}`,
  shiftAlt: (key: KeyId): KeyId => `shift+alt+${key}`,
  altShift: (key: KeyId): KeyId => `alt+shift+${key}`,
  ctrlSuper: (key: KeyId): KeyId => `ctrl+super+${key}`,
  superCtrl: (key: KeyId): KeyId => `super+ctrl+${key}`,
  shiftSuper: (key: KeyId): KeyId => `shift+super+${key}`,
  superShift: (key: KeyId): KeyId => `super+shift+${key}`,
  altSuper: (key: KeyId): KeyId => `alt+super+${key}`,
  superAlt: (key: KeyId): KeyId => `super+alt+${key}`,
  ctrlShiftAlt: (key: KeyId): KeyId => `ctrl+shift+alt+${key}`,
  ctrlShiftSuper: (key: KeyId): KeyId => `ctrl+shift+super+${key}`,
} as const

let kittyProtocolActive = false
export function setKittyProtocolActive(active: boolean): void {
  kittyProtocolActive = active
}
export function isKittyProtocolActive(): boolean {
  return kittyProtocolActive
}

const MODIFIER_ORDER = ['ctrl', 'alt', 'shift', 'super'] as const

function normalizeKeyId(id: string): string {
  const parts = id.split('+')
  if (parts.length < 2) return id
  const last = parts.pop() ?? ''
  const modifiers = parts
    .map(part => part.toLowerCase())
    .sort((a, b) => MODIFIER_ORDER.indexOf(a as typeof MODIFIER_ORDER[number]) - MODIFIER_ORDER.indexOf(b as typeof MODIFIER_ORDER[number]))
  return `${modifiers.join('+')}+${last}`
}

/** Match raw input against a canonical key identifier. */
export function matchesKey(data: string, keyId: KeyId): boolean {
  if (data.length === 1) {
    const code = data.charCodeAt(0)
    if (code >= 0x20 && code !== 0x7f) {
      const normalized = normalizeKeyId(keyId)
      return normalized === data || (data === ' ' && normalized === 'space')
    }
  }
  if (data === '\x08') {
    const expected = normalizeKeyId(keyId)
    if (expected === 'ctrl+backspace' && process.env.PI_TUI_RAW_BACKSPACE_IS_CTRL === '1') return true
    if (expected === 'backspace' && process.env.PI_TUI_RAW_BACKSPACE_IS_CTRL !== '1') return true
  }
  return nativeMatchesKey(data, normalizeKeyId(keyId), kittyProtocolActive)
}

/** Parse raw input into a canonical key identifier. */
export function parseKey(data: string): string | null {
  if (data === '\x08' && process.env.PI_TUI_RAW_BACKSPACE_IS_CTRL !== '1') return 'backspace'
  return nativeParseKey(data, kittyProtocolActive)
}

export interface ParsedKittySequence {
  codepoint: number
  shiftedKey?: number
  baseLayoutKey?: number
  modifier: number
  eventType?: number
}

export function parseKittySequence(data: string): ParsedKittySequence | null {
  const parsed = nativeParseKittySequence(data)
  if (parsed === null) return null
  return {
    codepoint: parsed.codepoint,
    ...(parsed.shiftedKey === undefined || parsed.shiftedKey === null ? {} : { shiftedKey: parsed.shiftedKey }),
    ...(parsed.baseLayoutKey === undefined || parsed.baseLayoutKey === null ? {} : { baseLayoutKey: parsed.baseLayoutKey }),
    modifier: parsed.modifier,
    ...(parsed.eventType === undefined || parsed.eventType === null ? {} : { eventType: parsed.eventType }),
  }
}

/** Decode the printable text a Kitty CSI-u or xterm modifyOtherKeys sequence produces. */
export function decodePrintableKey(data: string): string | undefined {
  if (!data.includes('\x1b')) return undefined
  const key = decodeKey(data, { kitty: true, backspaceIsCtrl: false })
  if (key === null || key.kind === 'release' || key.text === undefined || key.text === '') return undefined
  if (/(?:^|\+)(?:ctrl|alt|super)\+/.test(key.id)) return undefined
  return key.text
}

/** Extract printable text from one raw input chunk, including plain characters. */
export function extractPrintableText(data: string): string | undefined {
  const decoded = decodePrintableKey(data)
  if (decoded !== undefined) return decoded
  if (data === '' || /[\x00-\x1f\x7f-\x9f]/u.test(data)) return undefined
  return data
}

export interface RawKeyEvent {
  id: string
  raw: string
  text?: string
  kind: 'press' | 'repeat' | 'release'
}

/** Decode raw input into OMP 19's canonical KeyEvent, when it names one key. */
export function decodeRawKey(data: string): RawKeyEvent | null {
  const event = decodeKey(data, { kitty: kittyProtocolActive, backspaceIsCtrl: false })
  if (event !== null) {
    return {
      id: event.id,
      raw: event.raw,
      ...(event.text === undefined ? {} : { text: event.text }),
      kind: event.kind,
    }
  }
  if (data === '\x08' && process.env.PI_TUI_RAW_BACKSPACE_IS_CTRL !== '1') {
    return { id: 'backspace', raw: data, kind: 'press' }
  }
  return null
}

// ─── Mouse ──────────────────────────────────────────────────────────────────

export interface SgrMouseEvent {
  button: number
  col: number
  row: number
  release: boolean
  wheel: -1 | 1 | null
  motion: boolean
  leftClick: boolean
}

export function parseSgrMouse(data: string): SgrMouseEvent | null {
  let button: number
  let col: number
  let row: number
  let release: boolean
  const sgr = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/.exec(data)
  if (sgr !== null) {
    button = Number(sgr[1])
    col = Number(sgr[2]) - 1
    row = Number(sgr[3]) - 1
    release = sgr[4] === 'm'
  } else if (data.length === 6 && data.startsWith('\x1b[M')) {
    button = data.charCodeAt(3) - 32
    col = data.charCodeAt(4) - 33
    row = data.charCodeAt(5) - 33
    release = (button & 3) === 3 && (button & 96) === 0
  } else {
    return null
  }
  const wheel = (button & 64) !== 0 && (button & 2) === 0 ? ((button & 1) !== 0 ? 1 as const : -1 as const) : null
  const motion = (button & 32) !== 0 && wheel === null
  const leftClick = !release && wheel === null && !motion && (button & 3) === 0
  return { button, col, row, release, wheel, motion, leftClick }
}

// ─── Keybindings ────────────────────────────────────────────────────────────

type KeybindingDefinition = readonly string[]
const TUI_KEYBINDINGS: Readonly<Record<string, KeybindingDefinition>> = {
  'tui.editor.cursorUp': ['up'],
  'tui.editor.cursorDown': ['down'],
  'tui.editor.cursorLeft': ['left', 'ctrl+b'],
  'tui.editor.cursorRight': ['right', 'ctrl+f'],
  'tui.editor.cursorWordLeft': ['alt+left', 'ctrl+left', 'alt+b'],
  'tui.editor.cursorWordRight': ['alt+right', 'ctrl+right', 'alt+f'],
  'tui.editor.cursorLineStart': ['home', 'ctrl+a'],
  'tui.editor.cursorLineEnd': ['end', 'ctrl+e'],
  'tui.editor.jumpForward': ['ctrl+]'],
  'tui.editor.jumpBackward': ['ctrl+alt+]'],
  'tui.editor.pageUp': ['pageUp'],
  'tui.editor.pageDown': ['pageDown'],
  'tui.editor.deleteCharBackward': ['backspace'],
  'tui.editor.deleteCharForward': ['delete', 'ctrl+d'],
  'tui.editor.deleteWordBackward': ['ctrl+w', 'alt+backspace', 'ctrl+backspace', 'super+alt+backspace'],
  'tui.editor.deleteWordForward': ['alt+delete', 'alt+d', 'ctrl+delete', 'super+alt+delete', 'super+alt+d'],
  'tui.editor.deleteToLineStart': ['ctrl+u'],
  'tui.editor.deleteToLineEnd': ['ctrl+k'],
  'tui.editor.yank': ['ctrl+y'],
  'tui.editor.yankPop': ['alt+y'],
  'tui.editor.undo': ['ctrl+-', 'ctrl+_'],
  'tui.editor.spellingSuggestions': ['ctrl+.'],
  'tui.input.newLine': ['shift+enter', 'ctrl+j'],
  'tui.input.submit': ['enter'],
  'tui.input.tab': ['tab'],
  'tui.input.copy': ['ctrl+c'],
  'tui.select.up': ['up'],
  'tui.select.down': ['down'],
  'tui.select.pageUp': ['pageUp'],
  'tui.select.pageDown': ['pageDown'],
  'tui.select.confirm': ['enter'],
  'tui.select.cancel': ['escape', 'ctrl+c'],
}

export class KeybindingsManager {
  private readonly bindings = new Map<string, Set<string>>()

  constructor(
    definitions: Readonly<Record<string, KeybindingDefinition>>,
    userBindings: Readonly<Record<string, string | readonly string[] | undefined>> = {},
  ) {
    for (const [action, defaults] of Object.entries(definitions)) {
      const configured = userBindings[action]
      const keys = configured === undefined
        ? defaults
        : typeof configured === 'string' ? [configured] : configured
      this.bindings.set(action, new Set(keys.map(key => normalizeKeyId(key))))
    }
  }

  matches(data: string, action: string): boolean {
    const parsed = parseKey(data)
    return parsed === null ? false : this.matchesCanonical(normalizeKeyId(parsed), action)
  }

  matchesCanonical(canonical: string | undefined, action: string): boolean {
    if (canonical === undefined) return false
    return this.bindings.get(action)?.has(normalizeKeyId(canonical)) ?? false
  }

  getKeys(action: string): string[] {
    return [...this.bindings.get(action) ?? []]
  }
}

let globalKeybindings: KeybindingsManager | null = null

export function setKeybindings(manager: KeybindingsManager | null): void {
  globalKeybindings = manager
}

export function getKeybindings(): KeybindingsManager {
  globalKeybindings ??= new KeybindingsManager(TUI_KEYBINDINGS)
  return globalKeybindings
}

// ─── Fuzzy match ────────────────────────────────────────────────────────────

export interface FuzzyMatch {
  matches: boolean
  score: number
}

function normalizeSearch(value: string): string {
  return value
    .replace(/([A-Z]+)([A-Z][a-z])/gu, '$1 $2')
    .replace(/([a-z0-9])([A-Z])/gu, '$1 $2')
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Mark}\p{Number}]+/gu, ' ')
    .trim()
    .replace(/\s+/gu, ' ')
}

function characterScore(query: string, text: string): { score: number; span: number } | null {
  if (query.length === 0) return { score: 0, span: 0 }
  if (query.length > text.length) return null
  let qi = 0
  let score = 0
  let first = -1
  let last = -1
  let consecutive = 0
  for (let i = 0; i < text.length && qi < query.length; i++) {
    if (text[i] !== query[qi]) continue
    if (first < 0) first = i
    if (last === i - 1) {
      consecutive++
      score -= consecutive * 5
    } else {
      consecutive = 0
      if (last >= 0) score += (i - last - 1) * 2
    }
    score += i * 0.1
    last = i
    qi++
  }
  if (qi < query.length) return null
  return { score, span: last - first + 1 }
}

interface SearchIndex {
  normalized: string
  compact: string
  compactStarts: Set<number>
  words: { text: string; index: number }[]
}

function searchIndex(text: string): SearchIndex {
  const normalized = normalizeSearch(text)
  const words: { text: string; index: number }[] = []
  const compactStarts = new Set<number>()
  let index = 0
  let compact = 0
  if (normalized !== '') {
    for (const word of normalized.split(' ')) {
      words.push({ text: word, index })
      compactStarts.add(compact)
      index += word.length + 1
      compact += word.length
    }
  }
  return { normalized, compact: normalized.replaceAll(' ', ''), compactStarts, words }
}

function wordStartIndex(index: SearchIndex, needle: string): number {
  if (needle === '' || index.compact.length === 0) return -1
  const first = index.compact.indexOf(needle)
  if (first < 0) return -1
  if (index.compactStarts.has(first)) return first
  if (needle.length < 3) return -1
  for (let at = index.compact.indexOf(needle, first + 1); at >= 0; at = index.compact.indexOf(needle, at + 1)) {
    if (index.compactStarts.has(at)) return at
  }
  return -1
}

function scoreToken(token: string, index: SearchIndex): FuzzyMatch | null {
  if (token === '') return { matches: true, score: 0 }
  if (index.words.length === 0) return null
  let best: FuzzyMatch | null = null
  const at = wordStartIndex(index, token)
  if (at >= 0) best = { matches: true, score: -140 + at * 0.01 }
  for (const word of index.words) {
    let candidate: FuzzyMatch | null = null
    if (word.text === token) candidate = { matches: true, score: -200 + word.index * 0.01 }
    else if (word.text.startsWith(token)) {
      candidate = { matches: true, score: -170 + (word.text.length - token.length) * 0.5 + word.index * 0.01 }
    } else if (token.startsWith(word.text) && token.length - word.text.length <= 2) {
      candidate = { matches: true, score: -150 + token.length - word.text.length + word.index * 0.01 }
    } else {
      const pos = word.text.indexOf(token)
      if (pos >= 0) {
        candidate = { matches: true, score: -20 + pos + word.index * 0.01 }
      } else {
        const chars = characterScore(token, word.text)
        if (chars !== null) {
          const maxSpan = Math.max(token.length + 2, Math.ceil(token.length * 1.8))
          if (chars.span <= maxSpan) candidate = { matches: true, score: -40 + chars.score + word.index * 0.01 }
        }
      }
    }
    if (candidate !== null && (best === null || candidate.score < best.score)) best = candidate
  }
  if (best !== null) return best
  if (token.length >= 2 && token.length <= 4) {
    let qi = 0
    let firstIndex = -1
    for (const word of index.words) {
      if (word.text[0] !== token[qi]) continue
      if (firstIndex < 0) firstIndex = word.index
      qi++
      if (qi === token.length) return { matches: true, score: -30 + qi * 4 - token.length * 2 + firstIndex * 0.01 }
    }
  }
  return null
}

function swapVariants(token: string): string[] {
  const out: string[] = []
  for (let i = 0; i + 1 < token.length; i++) {
    const a = token[i]!
    const b = token[i + 1]!
    if ((/[a-z]/u.test(a) && /\d/u.test(b)) || (/\d/u.test(a) && /[a-z]/u.test(b))) {
      out.push(`${token.slice(0, i)}${b}${a}${token.slice(i + 2)}`)
    }
  }
  return out
}

/** Word-local fuzzy matcher with the old `lower is better` score convention. */
export function fuzzyMatch(query: string, text: string): FuzzyMatch {
  const normalizedQuery = normalizeSearch(query)
  if (normalizedQuery === '') return { matches: true, score: 0 }
  const index = searchIndex(text)
  if (index.words.length === 0) return { matches: false, score: 0 }
  const tokens = normalizedQuery.split(' ')
  let score = 0
  const phrase = index.normalized.indexOf(normalizedQuery)
  if (phrase >= 0 && (phrase === 0 || index.normalized[phrase - 1] === ' ')) score -= 1000 + phrase * 0.01
  const compactQuery = normalizedQuery.replaceAll(' ', '')
  const compactAt = wordStartIndex(index, compactQuery)
  if (compactAt >= 0) score -= 1200 + compactAt * 0.01
  for (const token of tokens) {
    let match = scoreToken(token, index)
    for (const variant of swapVariants(token)) {
      const swapped = scoreToken(variant, index)
      if (swapped !== null && (match === null || swapped.score + 5 < match.score)) {
        match = { matches: true, score: swapped.score + 5 }
      }
    }
    if (match === null || !match.matches) return { matches: false, score: 0 }
    score += match.score
  }
  return { matches: true, score }
}

// ─── Images ─────────────────────────────────────────────────────────────────

export interface ImageDimensions {
  widthPx: number
  heightPx: number
}

/** Read PNG/JPEG/GIF/WebP intrinsic dimensions from base64 bytes. */
export function getImageDimensions(base64Data: string, mimeType: string): ImageDimensions | null {
  let bytes: Buffer
  try {
    bytes = Buffer.from(base64Data, 'base64')
  } catch {
    return null
  }
  try {
    if (mimeType === 'image/png') {
      if (bytes.length < 24 || bytes.readUInt32BE(0) !== 0x89504e47 || bytes.toString('ascii', 12, 16) !== 'IHDR') return null
      return { widthPx: bytes.readUInt32BE(16), heightPx: bytes.readUInt32BE(20) }
    }
    if (mimeType === 'image/gif') {
      if (bytes.length < 10 || bytes.toString('ascii', 0, 3) !== 'GIF') return null
      return { widthPx: bytes.readUInt16LE(6), heightPx: bytes.readUInt16LE(8) }
    }
    if (mimeType === 'image/jpeg') {
      if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
      let offset = 2
      while (offset + 8 < bytes.length) {
        if (bytes[offset] !== 0xff) { offset++; continue }
        const marker = bytes[offset + 1]!
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue }
        const size = bytes.readUInt16BE(offset + 2)
        if (size < 2) return null
        if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)
          || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
          if (offset + 9 > bytes.length) return null
          return { widthPx: bytes.readUInt16BE(offset + 7), heightPx: bytes.readUInt16BE(offset + 5) }
        }
        offset += 2 + size
      }
      return null
    }
    if (mimeType === 'image/webp') {
      if (bytes.length < 30 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') return null
      const chunk = bytes.toString('ascii', 12, 16)
      if (chunk === 'VP8 ') return { widthPx: bytes.readUInt16LE(26) & 0x3fff, heightPx: bytes.readUInt16LE(28) & 0x3fff }
      if (chunk === 'VP8L') {
        const bits = bytes.readUInt32LE(21)
        return { widthPx: (bits & 0x3fff) + 1, heightPx: ((bits >> 14) & 0x3fff) + 1 }
      }
      if (chunk === 'VP8X') {
        return {
          widthPx: (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16)) + 1,
          heightPx: (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16)) + 1,
        }
      }
      return null
    }
    return null
  } catch {
    return null
  }
}

// ─── Terminal capabilities / rule rendering ─────────────────────────────────

export enum ImageProtocol {
  Kitty = '\x1b_G',
  Iterm2 = '\x1b]1337;File=',
  Sixel = '\x1bPq',
}

export interface RuntimeTerminalInfo {
  readonly imageProtocol: ImageProtocol | null
  readonly trueColor: boolean
  readonly hyperlinks: boolean
  isImageLine(line: string): boolean
}

function currentCapabilities(): TerminalCapabilities | undefined {
  try {
    return session.terminalCapabilities()
  } catch {
    return undefined
  }
}

/** Live terminal capability view read from OMP 19's running driver. */
export const TERMINAL: RuntimeTerminalInfo = {
  get imageProtocol(): ImageProtocol | null {
    const protocol = currentCapabilities()?.images
    if (protocol === 'kitty') return ImageProtocol.Kitty
    if (protocol === 'iterm') return ImageProtocol.Iterm2
    if (protocol === 'sixel') return ImageProtocol.Sixel
    return null
  },
  get trueColor(): boolean {
    return currentCapabilities()?.truecolor === true
  },
  get hyperlinks(): boolean {
    return currentCapabilities()?.hyperlinks === true
  },
  isImageLine(line: string): boolean {
    if (line.includes('\u{10EEEE}')) return true
    const protocol = this.imageProtocol
    if (protocol === null) return false
    if (protocol === ImageProtocol.Sixel) return line.includes('\x1bP')
    if (protocol === ImageProtocol.Iterm2) return line.includes('\x1b]1337;File=')
    return line.includes('\x1b_G')
  },
}

export interface TopRuleContext {
  readonly width: number
  readonly paddingX?: number
  readonly box: { readonly horizontal: string }
  readonly borderColor: (text: string) => string
  readonly accentColor?: (text: string) => string
  readonly surfaceColor?: (text: string) => string
  readonly topBorder?: { readonly content: string; readonly width: number }
}

/** The OMP 18 `renderTopRule` shape still used by dsh-pi's composer divider. */
export function renderTopRule(ctx: TopRuleContext): string {
  const { width, box, borderColor, topBorder } = ctx
  if (topBorder !== undefined && topBorder.width > 0 && width > 2) {
    let content = topBorder.content
    let chipWidth = topBorder.width
    if (chipWidth > width - 2) {
      content = truncateToWidth(content, width - 2)
      chipWidth = cellWidth(content)
    }
    const leftFill = Math.max(0, width - chipWidth - 1)
    return borderColor(box.horizontal.repeat(leftFill)) + content + borderColor(box.horizontal)
  }
  return borderColor(box.horizontal.repeat(width))
}
