/**
 * Theme-agnostic ANSI palette and derived pi-tui themes for the terminal front
 * door. The palette is built from the standard 16-color ANSI set plus SGR
 * attributes so every terminal remaps it to its active color scheme.
 * @module dsh-pi/terminal/components/theme
 */

import { getMarkdownTheme } from '#omp-tui'
import { stripAnsi } from './text.ts'
import type {
  EditorTheme,
  MarkdownTheme,
  SelectListTheme,
  SymbolTheme,
  TerminalAppearance,
} from '#omp-tui'

/** Shared single-cell glyphs for editor chrome, selections and Markdown. */
const boxSharp = {
  topLeft: '┌', topRight: '┐', bottomLeft: '└', bottomRight: '┘',
  horizontal: '─', vertical: '│',
  teeDown: '┬', teeUp: '┴', teeLeft: '┤', teeRight: '├', cross: '┼',
}
const symbols: SymbolTheme = {
  cursor: '❯',
  inputCursor: '▏',
  boxRound: {
    topLeft: '╭', topRight: '╮', bottomLeft: '╰', bottomRight: '╯',
    horizontal: boxSharp.horizontal, vertical: boxSharp.vertical,
  },
  boxSharp,
  table: boxSharp,
  quoteBorder: boxSharp.vertical,
  hrChar: boxSharp.horizontal,
  spinnerFrames: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
}

/**
 * Text carrying exactly one palette color. Branded so the compiler rejects
 * wrapping it in a second color: SGR has no color stack, so an inner span's
 * close reverts to the default foreground rather than the outer color, which
 * silently drops the outer color for the remainder of the line.
 */
export type Colored = string & { readonly __coloredBy: unique symbol }

/**
 * Text a color may still be applied to: a bare string, or one already carrying
 * SGR attributes. Attributes (bold, italic, underline, strike, reverse) occupy
 * independent SGR groups from the foreground color, so they compose in either
 * order without either side clobbering the other.
 */
export type Colorable = string & { readonly __coloredBy?: undefined }

/** Applies one color role; rejects input that already carries a color. */
export type ColorRole = (text: Colorable) => Colored

/** Applies one SGR attribute; accepts colored or uncolored text and preserves its color. */
export type AttributeRole = <T extends string>(text: T) => T

/**
 * Theme-agnostic role colors and SGR attribute wrappers.
 *
 * One role per visual meaning: `dim` is the single recessed tone, `accent` the
 * single emphasis color, and `success`/`error` double as a diff's added/removed
 * pair. Roles that resolved to the same escape were merged rather than kept as
 * aliases, so a reader cannot pick a name that silently renders as another.
 *
 * Colors and attributes are separately typed: `bold(accent(x))` and
 * `accent(bold(x))` both compile, while `accent(error(x))` does not.
 */
export interface Palette {
  accent: ColorRole
  /** DeepSeek brand ink; exact gradient callers may override it on truecolor terminals. */
  brand: ColorRole
  /** The terminal's own default foreground; still a color, so it does not stack. */
  text: ColorRole
  /** The one recessed tone, below `text`: tool-card bodies, chrome, reasoning, footers. */
  dim: ColorRole
  success: ColorRole
  warning: ColorRole
  error: ColorRole
  code: ColorRole
  bold: AttributeRole
  italic: AttributeRole
  underline: AttributeRole
  strike: AttributeRole
  /** Reverse video for the active selection; swaps the theme's own fg/bg so it reads on any scheme. */
  selected: AttributeRole
}

/** Names of the palette's color roles, in the order `/palette` prints them. */
export const COLOR_ROLES = ['text', 'dim', 'accent', 'brand', 'code', 'success', 'warning', 'error'] as const

/** Names of the palette's attribute roles, in the order `/palette` prints them. */
export const ATTRIBUTE_ROLES = ['bold', 'italic', 'underline', 'strike', 'selected'] as const

/** One role's SGR parameters and the reason it carries them. */
export interface RoleSpec {
  /** SGR parameters that open the span, without the `ESC [` prefix or `m` suffix. */
  readonly open: string
  /** SGR parameters that close it; MUST reset every group `open` sets. */
  readonly close: string
  /** What the role means, shown by `/palette`. */
  readonly purpose: string
}

/**
 * Every SGR code the TUI is allowed to emit, keyed by role. This table is the
 * single source: {@link createPalette} derives the wrappers from it and
 * `/palette` prints it, so a role cannot exist in one and not the other, and no
 * component hand-writes an escape.
 *
 * Only the standard 16-color set and SGR attributes appear here. Terminals remap
 * those to the user's active theme, so the TUI stays legible on any background;
 * a fixed 24-bit color would not. The startup gradient and exact official mark
 * color are the two deliberate brand exceptions ({@link gradientText},
 * {@link brandText}).
 *
 * @param scheme - Active terminal color scheme; only `code` differs between them.
 * @returns The SGR spec for every color and attribute role.
 */
/** Every palette flavor: the terminal's own colors, dsh-pi's violet hues, and three named palettes. */
export const PALETTE_FLAVORS = ['violet', 'ansi', 'nord', 'solarized', 'gruvbox'] as const

/** One palette flavor. */
export type PaletteFlavor = (typeof PALETTE_FLAVORS)[number]

/**
 * Normalize a user-typed or settings-persisted flavor.
 */
export function normalizePaletteFlavor(value: string): PaletteFlavor | undefined {
  return (PALETTE_FLAVORS as readonly string[]).includes(value) ? value as PaletteFlavor : undefined
}

/** Named palette roles per scheme (accent, code, success, warning, error). */
const NAMED_PALETTES: Readonly<Record<'nord' | 'solarized' | 'gruvbox', { readonly dark: Record<string, string>, readonly light: Record<string, string> }>> = Object.freeze({
  nord: {
    dark: { accent: '#88c0d0', code: '#81a1c1', success: '#a3be8c', warning: '#ebcb8b', error: '#bf616a' },
    light: { accent: '#5e81ac', code: '#4c6a92', success: '#4f7a4f', warning: '#8a6d1f', error: '#a34a4f' },
  },
  solarized: {
    dark: { accent: '#b58900', code: '#268bd2', success: '#859900', warning: '#cb4b16', error: '#dc322f' },
    light: { accent: '#b58900', code: '#1f6fb2', success: '#6f8f00', warning: '#b3500f', error: '#c22d2a' },
  },
  gruvbox: {
    dark: { accent: '#d79921', code: '#83a598', success: '#b8bb26', warning: '#fabd2f', error: '#fb4934' },
    light: { accent: '#b57614', code: '#076678', success: '#79740e', warning: '#b57614', error: '#9d0006' },
  },
})

/** The violet flavor's dark roles (adapted from oh-my-pi's accent/status hues). */
const VIOLET_DARK = {
  accent: '#a798d7',
  code: '#69add0',
  success: '#68b78d',
  warning: '#cd9a22',
  error: '#ea7f81',
} as const

/** The violet flavor's light roles, darkened for 4.5:1 on paper. */
const VIOLET_LIGHT = {
  accent: '#4f7070',
  code: '#466a91',
  success: '#4e744e',
  warning: '#86631f',
  error: '#aa5555',
} as const

/** 24-bit SGR foreground open code for one `#rrggbb` color. */
function truecolorOpen(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16)
  return `38;2;${(value >> 16) & 0xff};${(value >> 8) & 0xff};${value & 0xff}`
}

/**
 * Color roles for one palette flavor.
 * @param scheme - active terminal color scheme.
 * @param flavor - `ansi` follows the terminal's 16 colors; `violet` pins dsh-pi's hues.
 */
function colorSpecs(scheme: TerminalAppearance, flavor: PaletteFlavor): Readonly<Record<typeof COLOR_ROLES[number], RoleSpec>> {
  const named = flavor === 'nord' || flavor === 'solarized' || flavor === 'gruvbox'
    ? NAMED_PALETTES[flavor][scheme === 'light' ? 'light' : 'dark']
    : flavor === 'violet' ? (scheme === 'light' ? VIOLET_LIGHT : VIOLET_DARK) : undefined
  if (named !== undefined) {
    const fg = (hex: string): RoleSpec => ({
      open: truecolorOpen(hex),
      close: '39',
      purpose: `${flavor} ${scheme} ${hex}`,
    })
    return {
      text: { open: '', close: '', purpose: 'Body text, the terminal default foreground' },
      dim: { open: '2;39', close: '22;39', purpose: 'The one recessed tone: tool bodies, chrome, footers' },
      accent: fg(named['accent'] as string),
      brand: { open: '34', close: '39', purpose: 'DeepSeek brand art when truecolor is unavailable' },
      code: fg(named['code'] as string),
      success: fg(named['success'] as string),
      warning: fg(named['warning'] as string),
      error: fg(named['error'] as string),
    }
  }
  return {
    text: { open: '', close: '', purpose: 'Body text, the terminal default foreground' },
    dim: { open: '2;39', close: '22;39', purpose: 'The one recessed tone: tool bodies, chrome, footers' },
    accent: { open: '95', close: '39', purpose: 'The one emphasis color: role headers, prompt, borders' },
    brand: { open: '34', close: '39', purpose: 'DeepSeek brand art when truecolor is unavailable' },
    code: scheme === 'light'
      ? { open: '34', close: '39', purpose: 'Inline code and code blocks in prose' }
      : { open: '36', close: '39', purpose: 'Inline code and code blocks in prose' },
    success: { open: '32', close: '39', purpose: 'Succeeded calls, and a diff\'s added lines' },
    warning: { open: '33', close: '39', purpose: 'Pending calls and warnings' },
    error: { open: '31', close: '39', purpose: 'Failures, signals, and a diff\'s removed lines' },
  }
}

export function paletteSpec(scheme: TerminalAppearance, flavor: PaletteFlavor = 'ansi'): {
  readonly colors: Readonly<Record<typeof COLOR_ROLES[number], RoleSpec>>
  readonly attributes: Readonly<Record<typeof ATTRIBUTE_ROLES[number], RoleSpec>>
} {
  return {
    colors: colorSpecs(scheme, flavor),
    attributes: {
      bold: { open: '1', close: '22', purpose: 'Emphasis; composes with any color' },
      italic: { open: '3', close: '23', purpose: 'Reasoning text' },
      underline: { open: '4', close: '24', purpose: 'Role-header banding' },
      strike: { open: '9', close: '29', purpose: 'Struck-through Markdown' },
      selected: { open: '7', close: '27', purpose: 'Reverse video for the active selection' },
    },
  }
}

/**
 * Wrap text in an SGR pair, or pass it through when color is disabled.
 * An empty `open` emits nothing, so the `text` role costs no escape.
 */
function ansi(spec: RoleSpec, enabled: boolean): (text: string) => string {
  if (!enabled || spec.open === '') return text => text
  return text => `\x1b[${spec.open}m${text}\x1b[${spec.close}m`
}

/** Session-only accent override (`/color #rrggbb`), read at paint time. */
let accentHex: string | undefined

/**
 * Parse one `#rrggbb` accent color.
 * @param value - typed color, with or without the leading `#`.
 * @returns the normalized `#rrggbb` value, or undefined when invalid.
 */
export function parseHexColor(value: string): string | undefined {
  const match = /^#?([0-9a-f]{6})$/iu.exec(value.trim())
  return match === null ? undefined : `#${match[1]!.toLowerCase()}`
}

/**
 * Set or clear the session accent override.
 * @param hex - `#rrggbb`, or undefined to fall back to the flavor.
 */
export function setAccentOverride(hex: string | undefined): void {
  accentHex = hex === undefined ? undefined : parseHexColor(hex)
}

/** The active accent override, if any. */
export function accentOverride(): string | undefined {
  return accentHex
}

/**
 * Theme-agnostic palette derived from {@link paletteSpec}. Body `text` stays the
 * terminal's default foreground so it reads on light and dark backgrounds alike;
 * grouping uses foreground-only bold, underlined role headers and reverse video
 * rather than fixed background fills or per-line prefixes, so a transcript
 * drag-select copies message text without stray glyphs.
 *
 * @param enabled - Whether ANSI is emitted at all.
 * @param scheme - Active terminal color scheme; adjusts the code role.
 * @returns The role palette for the given scheme.
 */
export function createPalette(enabled: boolean, scheme: TerminalAppearance = 'dark', flavor: PaletteFlavor = 'ansi'): Palette {
  const spec = paletteSpec(scheme, flavor)
  const roles = {} as Record<string, unknown>
  for (const name of COLOR_ROLES) {
    // The accent reads the override at paint time, so `/color` needs only a
    // repaint, not a palette rebuild.
    roles[name] = name === 'accent' && enabled
      ? (text: string) => {
          const override = accentHex
          return override === undefined ? ansi(spec.colors.accent, enabled)(text) : `\x1b[${truecolorOpen(override)}m${text}\x1b[39m`
        }
      : ansi(spec.colors[name], enabled)
  }
  for (const name of ATTRIBUTE_ROLES) roles[name] = ansi(spec.attributes[name], enabled)
  return roles as unknown as Palette
}

/**
 * DeepSeek brand gradient stops (indigo → light blue) taken from the
 * deepseek.com logo, painted across the startup banner's product name on
 * truecolor terminals. Fixed brand identity, deliberately outside the
 * theme-adaptive {@link Palette}.
 */
const BRAND_GRADIENT = [
  [77, 107, 254], // #4D6BFE
  [57, 130, 255], // #3982FF
  [36, 152, 255], // #2498FF
] as const

/** Official DeepSeek icon ink from the shipped 24x24 SVG. */
const DEEPSEEK_BRAND_RGB = BRAND_GRADIENT[0]

/**
 * Paint trusted static DeepSeek brand art with the official `#4D6BFE` ink.
 * @param text - Static brand text or raster cells.
 * @returns text wrapped in the official truecolor foreground and a foreground reset.
 */
export function brandText(text: string): string {
  const [r, g, b] = DEEPSEEK_BRAND_RGB
  return `\x1b[38;2;${r};${g};${b}m${text}\x1b[39m`
}

/**
 * Sample {@link BRAND_GRADIENT} at fraction `t` via piecewise-linear
 * interpolation across its stops.
 *
 * @param t - Position along the gradient; clamped to [0, 1].
 * @returns The interpolated `[r, g, b]` channels, each rounded to 0–255.
 */
function brandColorAt(t: number): readonly [number, number, number] {
  const span = Math.min(Math.max(t, 0), 1) * (BRAND_GRADIENT.length - 1)
  const index = Math.min(Math.floor(span), BRAND_GRADIENT.length - 2)
  const local = span - index
  // `index` is clamped to a valid adjacent pair, so both lookups are in-bounds.
  const from = BRAND_GRADIENT[index] as readonly [number, number, number]
  const to = BRAND_GRADIENT[index + 1] as readonly [number, number, number]
  return [
    Math.round(from[0] + (to[0] - from[0]) * local),
    Math.round(from[1] + (to[1] - from[1]) * local),
    Math.round(from[2] + (to[2] - from[2]) * local),
  ]
}

/**
 * Paint `text` left-to-right in the DeepSeek brand gradient with per-character
 * 24-bit foreground codes, resetting to the default foreground at the end.
 * Foreground-only, so it stays legible on any terminal background; the caller
 * gates it on truecolor support and wraps it in bold.
 *
 * @param text - Text to colorize; sampled once per character.
 * @returns `text` wrapped in truecolor SGR foreground codes.
 */
export function gradientText(text: string): string {
  const glyphs = Array.from(text)
  const last = Math.max(1, glyphs.length - 1)
  let painted = ''
  for (let index = 0; index < glyphs.length; index += 1) {
    const [r, g, b] = brandColorAt(index / last)
    painted += `\x1b[38;2;${r};${g};${b}m${glyphs[index]}`
  }
  return `${painted}\x1b[39m`
}

/**
 * Derive the pi-tui Markdown theme from a role palette.
 * @param palette - Active role palette.
 * @returns The Markdown theme wired to palette roles.
 */
export function markdownTheme(palette: Palette): MarkdownTheme {
  return {
    symbols,
    resolveMermaidAscii(source, width) {
      const drawing = getMarkdownTheme().resolveMermaidAscii?.(source, width)
      return drawing ? stripAnsi(drawing) : null
    },
    heading: text => palette.accent(text),
    link: text => palette.accent(text),
    linkUrl: text => palette.dim(text),
    code: text => palette.code(text),
    codeBlock: text => palette.code(text),
    // pi-tui presents both fence rows through this callback. Keep the opening
    // language label, but hide Markdown syntax and the otherwise-empty close.
    codeBlockBorder: text => palette.dim(text.slice(3)),
    quote: text => palette.dim(text),
    quoteBorder: text => palette.accent(text),
    hr: text => palette.dim(text),
    listBullet: text => palette.accent(text),
    bold: text => palette.bold(text),
    italic: text => palette.italic(text),
    strikethrough: text => palette.strike(text),
    underline: text => palette.underline(text),
  }
}

/**
 * Derive the pi-tui select-list theme from a role palette.
 * @param palette - Active role palette.
 * @returns The select-list theme wired to palette roles.
 */
export function selectTheme(palette: Palette): SelectListTheme {
  // Autocomplete keeps this theme across palette changes. Resolve each role at paint time.
  return {
    symbols,
    selectedPrefix: text => palette.accent(text),
    selectedText: text => palette.bold(palette.accent(text)),
    description: text => palette.dim(text),
    scrollInfo: text => palette.dim(text),
    noMatch: text => palette.warning(text),
  }
}

/** Derive the editor and its autocomplete list from the same live palette. */
export function editorTheme(palette: Palette): EditorTheme {
  return {
    symbols,
    borderColor: text => palette.dim(text),
    selectList: selectTheme(palette),
  }
}

/**
 * Derive the reverse-video dialog select-list theme from a role palette.
 * @param palette - Active role palette.
 * @param cursor - Live selection-cursor glyph; omitted keeps the static symbol.
 * @returns The dialog select-list theme with a reverse-video selection.
 */
export function dialogSelectTheme(palette: Palette, cursor?: () => string): SelectListTheme {
  return {
    ...selectTheme(palette),
    symbols: cursor === undefined
      ? symbols
      : {
          ...symbols,
          get cursor(): string {
            return cursor()
          },
        },
    selectedText: text => palette.selected(palette.accent(text)),
  }
}

/** Sample text every `/palette` row renders, long enough to judge a tone against its neighbours. */
const PALETTE_SAMPLE = 'The quick brown fox 0123'

/**
 * Render every palette role as a labelled sample row, each painted by the role
 * it names, so a reader compares the actual tones their terminal produces rather
 * than reading SGR numbers. Colors print first and attributes second because the
 * two groups compose in that order; every row shows its SGR pair so a mismatch
 * between the table and the screen is visible.
 *
 * @param palette - Active role palette, used to paint each sample.
 * @param scheme - Active color scheme, reported in the heading and selecting the spec.
 * @param colorEnabled - Whether ANSI is emitted; reported so an unstyled listing is not confusing.
 * @param flavor - Active palette flavor; reported beside the scheme.
 * @returns The rendered rows, without a trailing blank.
 */
export function renderPalette(
  palette: Palette,
  scheme: TerminalAppearance,
  colorEnabled: boolean,
  flavor: PaletteFlavor = 'ansi',
): string[] {
  const spec = paletteSpec(scheme, flavor)
  const width = Math.max(...[...COLOR_ROLES, ...ATTRIBUTE_ROLES].map(name => name.length))
  // Two rows per role: the painted sample beside its name and SGR pair, then the
  // purpose indented under it. Splitting the purpose onto its own row keeps every
  // sample on one visual line at the narrow widths a side-by-side pane gives.
  const head = (name: string, role: RoleSpec, sample: string): string => {
    const pair = role.open === '' ? 'no escape' : `ESC[${role.open}m ESC[${role.close}m`
    return `  ${sample}  ${palette.dim(`${name.padEnd(width)} ${pair}`)}`
  }
  const purpose = (role: RoleSpec): string => `  ${palette.dim(`    ${role.purpose}`)}`
  const rows = [
    palette.bold(palette.accent('Palette')),
    palette.dim(`${scheme} scheme · ${flavor} flavor · color ${colorEnabled ? 'on' : 'off'}`),
    '',
    palette.dim('Colors — exactly one per span; they never nest inside each other.'),
  ]
  for (const name of COLOR_ROLES) {
    rows.push(head(name, spec.colors[name], palette[name](PALETTE_SAMPLE)), purpose(spec.colors[name]))
  }
  rows.push('', palette.dim('Attributes — compose with any color, in either order.'))
  for (const name of ATTRIBUTE_ROLES) {
    rows.push(head(name, spec.attributes[name], palette[name](PALETTE_SAMPLE)), purpose(spec.attributes[name]))
  }
  return rows
}
