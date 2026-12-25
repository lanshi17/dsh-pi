/**
 * `/theme`: palette flavor picker and session-only theme switching.
 *
 * @module dsh-pi/terminal/chat/theme-command
 */

import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { visibleWidth } from '#omp-tui'
import { closestMatches } from '../../../shared/text/suggest.js'
import { normalizePaletteFlavor, PALETTE_FLAVORS, type PaletteFlavor } from '../../core/theme.ts'
import { currentLocale, messages, panelName } from '../../core/i18n.ts'
import { FULL_PAGE_OVERLAY, openRowsPanel, type PanelRow, type PiPanelDeps } from '../../components/panels.ts'

/** Collaborators the theme command needs from the mounted terminal. */
export interface ThemeCommandsDeps {
  readonly piPanelDeps: PiPanelDeps
  /** Whether the profile enables colored output. */
  readonly colorEnabled: boolean
  readonly currentFlavor: () => PaletteFlavor
  readonly applyThemeFlavor: (flavor: PaletteFlavor) => void
  readonly appendNotice: (text: string, tone?: 'info' | 'warning' | 'error') => void
}

/** Theme command entry points. */
export interface ThemeCommands {
  openThemePicker(): void
  runTheme(rawInput: string): CommandResult
}

const FLAVOR_DESCRIPTIONS: Record<PaletteFlavor, { readonly en: string; readonly zh: string }> = {
  violet: { en: 'dsh-pi violet accent/status hues', zh: 'dsh-pi 紫罗兰主色与状态配色' },
  ansi: { en: "the terminal's 16 colors", zh: '跟随终端原生 16 色主题' },
  nord: { en: 'Nord frost/aurora hues', zh: 'Nord 极地冷色调配色' },
  solarized: { en: 'Solarized accent set', zh: 'Solarized 经典低对比配色' },
  gruvbox: { en: 'Gruvbox warm hues', zh: 'Gruvbox 复古暖色调配色' },
}

/**
 * Build the theme command handlers for one mounted terminal.
 * @param deps - palette state and notice sink.
 */
export function createThemeCommands(deps: ThemeCommandsDeps): ThemeCommands {
  const { piPanelDeps, colorEnabled, currentFlavor, applyThemeFlavor, appendNotice } = deps

  const openThemePicker = (): void => {
    const zh = currentLocale() === 'zh'
    const active = currentFlavor()
    const options: { id: PaletteFlavor; label: string; description: string }[] = PALETTE_FLAVORS.map(id => ({
      id,
      label: id,
      description: zh ? FLAVOR_DESCRIPTIONS[id].zh : FLAVOR_DESCRIPTIONS[id].en,
    }))
    const nameWidth = Math.max(...options.map(option => visibleWidth(option.label)))
    const rows: PanelRow[] = options.map(option => {
      const pad = ' '.repeat(Math.max(0, nameWidth - visibleWidth(option.label)) + 2)
      return {
        text: `${active === option.id ? '●' : '○'} ${option.label}${pad}${option.description}`,
        ...active === option.id ? { tone: 'accent' as const } : {},
      }
    })
    if (!colorEnabled) {
      rows.push(
        { text: '' },
        {
          text: zh
            ? '当前配置已关闭颜色输出，切换主题不会产生视觉变化'
            : 'color is off in this profile; switching has no visible effect',
          tone: 'dim',
        },
      )
    }
    openRowsPanel(
      piPanelDeps,
      `⬢ ${panelName('theme')} · ${active}`,
      rows, FULL_PAGE_OVERLAY,
      {
        actionLabel: 'apply',
        initialIndex: Math.max(0, options.findIndex(option => option.id === active)),
        activate: (controller) => {
          const option = options[controller.index]
          controller.close()
          if (option === undefined) {
            appendNotice(messages().notices.themeInvisible)
            return
          }
          applyThemeFlavor(option.id)
          appendNotice(messages().notices.themeSession(option.id))
        },
      },
    )
  }

  const runTheme = (rawInput: string): CommandResult => {
    const argument = rawInput.trim().toLowerCase()
    if (argument === '') {
      openThemePicker()
      return { kind: 'success' }
    }
    const flavor = normalizePaletteFlavor(argument)
    if (flavor === undefined) {
      const suggestions = closestMatches(argument, [...PALETTE_FLAVORS])
      const hint = suggestions.length === 0 ? '' : ` Did you mean "${suggestions[0]!}"?`
      return { kind: 'error', text: `Unknown theme "${rawInput.trim()}".${hint} Usage: /theme [${PALETTE_FLAVORS.join('|')}]` }
    }
    applyThemeFlavor(flavor)
    appendNotice([
      messages().notices.themeSession(flavor),
      ...(colorEnabled ? [] : [messages().notices.themeInvisible]),
    ].join(' '))
    return { kind: 'success' }
  }

  return { openThemePicker, runTheme }
}
