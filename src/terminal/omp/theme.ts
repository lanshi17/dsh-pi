/**
 * Adapters from dsh-pi's EditorTheme callbacks to the OMP 19 Theme contract used
 * by paintField and the Markdown/Mermaid renderers.
 */
import { ThemeSymbols } from '@oh-my-pi/pi-tui/theme/symbols'
import type { Theme } from '@oh-my-pi/pi-tui/theme/contract'
import type { ColorDepth } from '@oh-my-pi/pi-tui/theme/color'
import type { EditorTheme, SelectListTheme, SymbolTheme } from './types.ts'

export const DEFAULT_SYMBOLS: SymbolTheme = {
  cursor: '>',
  inputCursor: '▏',
  boxRound: {
    topLeft: '╭', topRight: '╮', bottomLeft: '╰', bottomRight: '╯',
    horizontal: '─', vertical: '│',
  },
  boxSharp: {
    topLeft: '┌', topRight: '┐', bottomLeft: '└', bottomRight: '┘',
    horizontal: '─', vertical: '│', teeDown: '┬', teeUp: '┴',
    teeLeft: '┤', teeRight: '├', cross: '┼',
  },
  table: {
    topLeft: '┌', topRight: '┐', bottomLeft: '└', bottomRight: '┘',
    horizontal: '─', vertical: '│', teeDown: '┬', teeUp: '┴',
    teeLeft: '┤', teeRight: '├', cross: '┼',
  },
  quoteBorder: '│',
  hrChar: '─',
  spinnerFrames: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
}

const identity = (text: string): string => text

export const DEFAULT_EDITOR_THEME: EditorTheme = {
  symbols: DEFAULT_SYMBOLS,
  borderColor: identity,
}

export function normalizeEditorTheme(theme: EditorTheme | undefined): EditorTheme {
  const raw = theme ?? DEFAULT_EDITOR_THEME
  const symbols = raw.symbols ?? DEFAULT_SYMBOLS
  return {
    ...raw,
    symbols: {
      ...DEFAULT_SYMBOLS,
      ...symbols,
      boxRound: symbols.boxRound ?? DEFAULT_SYMBOLS.boxRound,
      boxSharp: symbols.boxSharp ?? DEFAULT_SYMBOLS.boxSharp,
      table: symbols.table ?? symbols.boxSharp ?? DEFAULT_SYMBOLS.table,
      spinnerFrames: symbols.spinnerFrames ?? DEFAULT_SYMBOLS.spinnerFrames,
    },
    borderColor: raw.borderColor ?? identity,
  }
}

export function defaultSelectTheme(editorTheme: EditorTheme): SelectListTheme {
  const symbols = normalizeEditorTheme(editorTheme).symbols!
  return {
    selectedPrefix: identity,
    selectedText: identity,
    description: identity,
    scrollInfo: identity,
    noMatch: identity,
    symbols,
  }
}

const BOLD = (text: string): string => (text === '' ? text : `\x1b[1m${text}\x1b[22m`)
const ITALIC = (text: string): string => (text === '' ? text : `\x1b[3m${text}\x1b[23m`)
const STRIKE = (text: string): string => (text === '' ? text : `\x1b[9m${text}\x1b[29m`)
const UNDERLINE = (text: string): string => (text === '' ? text : `\x1b[4m${text}\x1b[24m`)
const RED = (text: string): string => (text === '' ? text : `\x1b[31m${text}\x1b[39m`)
const GREEN = (text: string): string => (text === '' ? text : `\x1b[32m${text}\x1b[39m`)

function symbolsFor(old: SymbolTheme | undefined): ThemeSymbols {
  const overrides: Record<string, string> = {}
  if (old !== undefined) {
    overrides['md.quoteBorder'] = old.quoteBorder
    overrides['md.hrChar'] = old.hrChar
    if (old.colorSwatch !== undefined) overrides['md.colorSwatch'] = old.colorSwatch
    for (const key of ['topLeft', 'topRight', 'bottomLeft', 'bottomRight', 'horizontal', 'vertical'] as const) {
      overrides[`boxRound.${key}`] = old.boxRound[key]
    }
    for (const key of [
      'topLeft', 'topRight', 'bottomLeft', 'bottomRight', 'horizontal', 'vertical',
      'teeDown', 'teeUp', 'teeLeft', 'teeRight', 'cross',
    ] as const) {
      overrides[`boxSharp.${key}`] = (old.table ?? old.boxSharp)[key]
    }
  }
  return new ThemeSymbols({ preset: 'unicode', overrides })
}

export function editorThemeAdapter(rawTheme: EditorTheme): Theme {
  const editorTheme = normalizeEditorTheme(rawTheme)
  const colorOn = editorTheme.borderColor('x') !== 'x'
  const symbols = symbolsFor(editorTheme.symbols)
  const text = (value: string): string => editorTheme.textColor?.(value) ?? value
  const dim = (value: string): string => editorTheme.hintStyle?.(value) ?? editorTheme.borderColor(value)
  const fg = (color: string, value: string): string => {
    switch (color) {
      case 'text': return text(value)
      case 'dim':
      case 'muted':
      case 'border':
      case 'mdCodeBlockBorder': return dim(value)
      case 'accent':
      case 'mdHeading':
      case 'mdLink':
      case 'info': return editorTheme.accentColor?.(value) ?? (colorOn ? BOLD(value) : value)
      case 'success':
      case 'mdLinkUrl': return colorOn ? GREEN(value) : value
      case 'error':
      case 'warning': return colorOn ? RED(value) : value
      case 'mdCode':
      case 'code': return editorTheme.accentColor?.(value) ?? value
      default: return value
    }
  }
  const style = (tokens: string, value: string): string => {
    if (tokens === '') return value
    let out = value
    for (const token of tokens.split(' ')) {
      switch (token) {
        case 'hide': return ''
        case 'strong':
        case 'bold': out = colorOn ? BOLD(out) : out; break
        case 'em':
        case 'italic': out = colorOn ? ITALIC(out) : out; break
        case 'strike': out = STRIKE(out); break
        case 'underline': out = UNDERLINE(out); break
        case 'error':
        case 'del': out = colorOn ? RED(out) : out; break
        case 'success':
        case 'ins': out = colorOn ? GREEN(out) : out; break
        case 'dim':
        case 'faint':
        case 'muted':
        case 'border': out = dim(out); break
        case 'accent':
        case 'info':
        case 'link': out = editorTheme.accentColor?.(out) ?? out; break
        case 'code':
        case 'mdCode': out = editorTheme.accentColor?.(out) ?? out; break
        default:
          if (token.startsWith('md') || token.startsWith('status')) out = fg(token, out)
          break
      }
    }
    return out
  }
  return {
    name: 'dsh-pi-editor',
    dark: true,
    depth: '16' as ColorDepth,
    italics: true,
    style: (tokens, value) => style(tokens ?? '', value),
    fg: (color, value) => fg(color, value),
    fgResolved: (color, value) => fg(color, value),
    bg: (_color, value) => value,
    palette: (slot, value) => {
      if (!colorOn || slot < 0) return value
      if (slot < 8) return `\x1b[${30 + slot}m${value}\x1b[39m`
      if (slot < 16) return `\x1b[${90 + slot - 8}m${value}\x1b[39m`
      return value
    },
    has: color => colorOn && color !== 'text',
    fgSgr: () => '',
    hex: () => '#000000',
    symbols,
  }
}
