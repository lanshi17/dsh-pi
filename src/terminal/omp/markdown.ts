/**
 * Markdown rendering over OMP 19's renderer. dsh-pi's palette-driven
 * MarkdownTheme callbacks are adapted into OMP 19's Theme contract so every
 * row (streaming, replay, preview, transcript) shares one renderer.
 */
import { renderMarkdown } from '@oh-my-pi/pi-tui/text/markdown/render'
import { mermaidRows } from '@oh-my-pi/pi-tui/text/markdown/mermaid'
import { ThemeSymbols } from '@oh-my-pi/pi-tui/theme/symbols'
import type { Theme } from '@oh-my-pi/pi-tui/theme/contract'
import type { ColorDepth } from '@oh-my-pi/pi-tui/theme/color'
import type { DefaultTextStyle, MarkdownTheme, SymbolTheme } from './types.ts'

const BOLD = (text: string): string => (text === '' ? text : `\x1b[1m${text}\x1b[22m`)
const ITALIC = (text: string): string => (text === '' ? text : `\x1b[3m${text}\x1b[23m`)
const UNDERLINE = (text: string): string => (text === '' ? text : `\x1b[4m${text}\x1b[24m`)
const STRIKE = (text: string): string => (text === '' ? text : `\x1b[9m${text}\x1b[29m`)
const INVERSE = (text: string): string => (text === '' ? text : `\x1b[7m${text}\x1b[27m`)
const FAINT = (text: string): string => (text === '' ? text : `\x1b[2m${text}\x1b[22m`)

function compatSymbols(symbols: SymbolTheme | undefined): ThemeSymbols {
  const overrides: Record<string, string> = {}
  if (symbols !== undefined) {
    overrides['md.quoteBorder'] = symbols.quoteBorder
    overrides['md.hrChar'] = symbols.hrChar
    if (symbols.colorSwatch !== undefined) overrides['md.colorSwatch'] = symbols.colorSwatch
    for (const key of ['topLeft', 'topRight', 'bottomLeft', 'bottomRight', 'horizontal', 'vertical'] as const) {
      overrides[`boxRound.${key}`] = symbols.boxRound[key]
    }
    const sharp = symbols.table ?? symbols.boxSharp
    for (const key of [
      'topLeft', 'topRight', 'bottomLeft', 'bottomRight', 'horizontal', 'vertical',
      'teeDown', 'teeUp', 'teeLeft', 'teeRight', 'cross',
    ] as const) {
      overrides[`boxSharp.${key}`] = sharp[key]
    }
  }
  return new ThemeSymbols({ preset: 'unicode', overrides })
}

function hasPaletteColor(mdTheme: MarkdownTheme): boolean {
  try {
    return mdTheme.heading('x', 1) !== 'x'
      || mdTheme.bold('x') !== 'x'
      || mdTheme.link('x') !== 'x'
      || mdTheme.code('x') !== 'x'
  } catch {
    return false
  }
}

const envFlag = (name: string): boolean => process.env[name] === '1' || process.env[name] === 'true'

function markdownAdapter(mdTheme: MarkdownTheme, defaultStyle?: DefaultTextStyle): Theme {
  const colorOn = hasPaletteColor(mdTheme)
  const symbols = compatSymbols(mdTheme.symbols)
  const plainText = (text: string): string => defaultStyle?.color?.(text) ?? text

  const fg = (color: string, text: string): string => {
    switch (color) {
      case 'mdHeading': return mdTheme.heading(text, 1)
      case 'mdCode': return mdTheme.code(text)
      case 'mdLink':
      case 'link': return mdTheme.link(text)
      case 'mdExtensionLink': return (mdTheme.extensionLink ?? mdTheme.link)(text)
      case 'mdLinkUrl': return mdTheme.linkUrl(text)
      case 'mdCodeBlock': return mdTheme.codeBlock(text)
      case 'mdCodeBlockBorder': return mdTheme.codeBlockBorder(text)
      case 'mdQuote': return mdTheme.quote(text)
      case 'mdQuoteBorder': return mdTheme.quoteBorder(text)
      case 'mdHr': return mdTheme.hr(text)
      case 'mdListBullet': return mdTheme.listBullet(text)
      case 'text': return plainText(text)
      case 'dim':
      case 'muted':
      case 'border':
      case 'pending':
      case 'disabled': return mdTheme.codeBlockBorder(text)
      case 'accent':
      case 'info':
      case 'user':
      case 'customMessageLabel': return mdTheme.link(text)
      case 'success': return text
      case 'warning': return colorOn ? `\x1b[33m${text}\x1b[39m` : text
      case 'error': return colorOn ? `\x1b[31m${text}\x1b[39m` : text
      case 'code': return mdTheme.code(text)
      case 'path': return mdTheme.link(text)
      default: return text
    }
  }

  const applyStyle = (tokens: readonly string[], text: string): string => {
    let out = text
    if (tokens.includes('hide')) return ''
    for (const token of tokens) {
      switch (token) {
        case 'strong':
        case 'bold':
          out = (mdTheme.strong ?? mdTheme.bold)(out)
          break
        case 'em':
        case 'italic':
          out = (mdTheme.emphasis ?? mdTheme.italic)(out)
          break
        case 'strike':
          out = mdTheme.strikethrough(out)
          break
        case 'underline':
          out = mdTheme.underline(out)
          break
        case 'faint':
          out = colorOn ? FAINT(out) : out
          break
        case 'inverse':
          out = INVERSE(out)
          break
        case 'success':
        case 'ins':
          out = colorOn ? `\x1b[32m${out}\x1b[39m` : out
          break
        case 'error':
        case 'del':
          out = colorOn ? `\x1b[31m${out}\x1b[39m` : out
          break
        case 'warning':
          out = colorOn ? `\x1b[33m${out}\x1b[39m` : out
          break
        case 'accent':
        case 'info':
        case 'link':
          out = mdTheme.link(out)
          break
        case 'code':
          out = mdTheme.code(out)
          break
        case 'path':
          out = mdTheme.link(out)
          break
        case 'muted':
        case 'dim':
        case 'neutral':
        case 'pending':
        case 'user':
        case 'customMessageLabel':
        case 'border':
        case 'selectedBg':
        case 'num':
        case 'mark':
        case 'typo':
        case 'hide':
        case 'toolTitle':
        case 'tool':
          break
        default: {
          if (token.startsWith('md') || token.startsWith('status')) out = fg(token, out)
          break
        }
      }
    }
    return out
  }

  const palette = (slot: number, text: string): string => {
    if (!colorOn || slot < 0) return text
    if (slot < 8) return `\x1b[${30 + slot}m${text}\x1b[39m`
    if (slot < 16) return `\x1b[${90 + slot - 8}m${text}\x1b[39m`
    return text
  }

  return {
    name: 'dsh-pi-markdown',
    dark: true,
    depth: 'truecolor' as ColorDepth,
    italics: true,
    style: (tokens, text) => {
      if (tokens === undefined || tokens === '') return plainText(text)
      const list = tokens.split(' ').filter(token => token !== '')
      return applyStyle(list, text)
    },
    fg: (color, text) => fg(color, text),
    fgResolved: (color, text) => fg(color, text),
    bg: (_color, text) => text,
    palette: (slot, text) => palette(slot, text),
    has: color => colorOn && !['text', 'dim', 'muted', 'border'].includes(color),
    fgSgr: color => color === 'text' ? '' : colorOn ? '\x1b[39m' : '',
    hex: () => '#000000',
    symbols,
  }
}

/** Rows of one Markdown document at `width` under a dsh-pi MarkdownTheme. */
export function renderMarkdownRows(
  source: string,
  width: number,
  theme: MarkdownTheme,
  options: {
    readonly paddingX?: number
    readonly paddingY?: number
    readonly defaultTextStyle?: DefaultTextStyle
    readonly codeIndent?: number
  } = {},
): string[] {
  if (source.trim() === '') return []
  const adapter = markdownAdapter(theme, options.defaultTextStyle)
  const rows = renderMarkdown(source, Math.max(1, width), {
    theme: adapter,
    colorful: false,
    mermaid: theme.resolveMermaidAscii !== undefined || envFlag('DSH_PI_MERMAID_DEFAULT_ON'),
    linkUrls: true,
    hyperlinks: false,
    paddingX: options.paddingX ?? 0,
    paddingY: options.paddingY ?? 0,
    codeIndent: options.codeIndent ?? 2,
    codeFrame: false,
  })
  const color = options.defaultTextStyle?.color
  if (color === undefined) return rows
  return rows.map(row => row.trim() === '' ? row : color(row))
}

/** Markdown component matching the OMP 18 constructor and mutators. */
export class Markdown {
  private text: string
  private readonly paddingX: number
  private readonly paddingY: number
  private readonly theme: MarkdownTheme
  private readonly defaultTextStyle: DefaultTextStyle | undefined
  private readonly codeIndent: number

  constructor(
    text = '',
    paddingX = 0,
    paddingY = 0,
    theme: MarkdownTheme,
    defaultTextStyle?: DefaultTextStyle,
    codeBlockIndent = 2,
  ) {
    this.text = text
    this.paddingX = paddingX
    this.paddingY = paddingY
    this.theme = theme
    this.defaultTextStyle = defaultTextStyle
    this.codeIndent = Math.max(0, Math.floor(codeBlockIndent))
  }

  getText(): string {
    return this.text
  }

  setText(text: string): boolean {
    if (text === this.text) return false
    this.text = text
    return true
  }

  invalidate(): void {}

  render(width: number): string[] {
    return renderMarkdownRows(this.text, width, this.theme, {
      paddingX: this.paddingX,
      paddingY: this.paddingY,
      defaultTextStyle: this.defaultTextStyle,
      codeIndent: this.codeIndent,
    })
  }
}

const PLAIN_MD_THEME: MarkdownTheme = {
  heading: text => text,
  link: text => text,
  linkUrl: text => text,
  code: text => text,
  codeBlock: text => text,
  codeBlockBorder: text => text,
  quote: text => text,
  quoteBorder: text => text,
  hr: text => text,
  listBullet: text => text,
  bold: text => text,
  italic: text => text,
  strikethrough: text => text,
  underline: text => text,
}

const plainAdapter = markdownAdapter(PLAIN_MD_THEME)

/** Host Mermaid resolver used by dsh-pi's theme helper; returns plain ASCII rows. */
export function getMarkdownTheme(): Pick<MarkdownTheme, 'resolveMermaidAscii'> {
  return {
    resolveMermaidAscii(source: string, maxWidth?: number): string | null {
      const rows = mermaidRows(source, Math.max(1, maxWidth ?? 80), plainAdapter)
      return rows === undefined || rows.length === 0 ? null : rows.join('\n')
    },
  }
}
