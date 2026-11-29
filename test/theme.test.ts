import assert from 'node:assert/strict'
import { test } from 'node:test'
import { THEMES } from '../src/tui/theme.js'

/**
 * The semantic keys dsh-TUI 0.20.x resolves from `Theme`. A palette that
 * omits one silently falls back to the mist/claude base, which breaks the Pi
 * identity on that surface.
 */
const REQUIRED_THEME_KEYS = [
  'autoAccept',
  'bashBorder',
  'accent',
  'toolNameMutate',
  'toolNameExec',
  'accentShimmer',
  'activity',
  'activityShimmer',
  'permission',
  'permissionShimmer',
  'planMode',
  'ide',
  'promptBorder',
  'promptBorderShimmer',
  'text',
  'inverseText',
  'inactive',
  'inactiveShimmer',
  'subtle',
  'suggestion',
  'remember',
  'background',
  'success',
  'error',
  'warning',
  'merged',
  'warningShimmer',
  'diffAdded',
  'diffRemoved',
  'diffAddedDimmed',
  'diffRemovedDimmed',
  'diffAddedWord',
  'diffRemovedWord',
  'toolCardBackground',
  'toolCardBackgroundDim',
  'presentCardWarm',
  'presentCardTint',
  'toolDotExec',
  'toolDotRead',
  'toolDotWrite',
  'toolDotWeb',
  'toolDotTask',
  'syntaxKeyword',
  'syntaxString',
  'syntaxComment',
  'syntaxNumber',
  'syntaxFunction',
  'syntaxType',
  'syntaxVariable',
  'syntaxOperator',
  'syntaxPunctuation',
  'syntaxConstant',
  'professionalBlue',
  'chromeYellow',
  'contextBarSystem',
  'contextBarPrompt',
  'contextBarAssistant',
  'contextBarThinking',
  'contextBarTools',
  'ignition',
  'ignitionDim',
  'cursor',
  'mascotBody',
  'inputBackground',
  'userMessageBackground',
  'userMessageBackgroundHover',
  'messageActionsBackground',
  'selectionBg',
  'bashMessageBackgroundColor',
  'memoryBackgroundColor',
  'rate_limit_fill',
  'rate_limit_empty',
  'fastMode',
  'fastModeShimmer',
  'userPromptLabel',
  'subagentBullet',
  'subagentDescription',
  'subagentModel',
  'subagentElapsed',
  'subagentToolName',
  'subagentStatusRunning',
  'subagentStatusCompleted',
  'subagentStatusFailed',
] as const

test('every dsh-pi palette covers every semantic theme key', () => {
  assert.deepEqual(THEMES.map(theme => theme.name), ['omp', 'omp-paper', 'pi', 'pi-paper', 'pi-contrast', 'pi-paper-contrast'])
  assert.deepEqual(THEMES.map(theme => theme.base), ['dark', 'light', 'dark', 'light', 'dark', 'light'])
  for (const theme of THEMES) {
    const colors = theme.colors ?? {}
    const missing = REQUIRED_THEME_KEYS.filter(key => typeof colors[key] !== 'string' || colors[key] === '')
    assert.deepEqual(missing, [], `${theme.name} is missing theme keys`)
    for (const [key, value] of Object.entries(colors)) {
      assert.match(value, /^#[0-9a-f]{6}$/u, `${theme.name}.${key} is not a truecolor hex`)
    }
  }
})

/** Relative luminance per WCAG 2.x. */
function luminance(hex: string): number {
  const channels = [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16) / 255)
    .map(value => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
  return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0)
}

function contrast(foreground: string, background: string): number {
  const a = luminance(foreground)
  const b = luminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

const READABLE_KEYS = [
  'text',
  'subtle',
  'accent',
  'success',
  'error',
  'warning',
  'activity',
  'ide',
  'permission',
  'toolNameExec',
  'toolNameMutate',
  'remember',
  'suggestion',
  'toolDotExec',
  'toolDotRead',
  'toolDotWrite',
  'toolDotTask',
  'syntaxKeyword',
  'syntaxString',
  'syntaxComment',
  'syntaxNumber',
  'syntaxFunction',
  'syntaxType',
  'syntaxVariable',
  'contextBarSystem',
  'contextBarPrompt',
  'contextBarAssistant',
  'contextBarThinking',
  'contextBarTools',
  'subagentStatusRunning',
  'subagentStatusCompleted',
  'subagentStatusFailed',
] as const

test('every palette keeps readable contrast on its page background', () => {
  for (const theme of THEMES) {
    const colors = theme.colors ?? {}
    assert.ok(contrast(colors['text'] ?? '', colors['background'] ?? '') >= 7, `${theme.name} body text is below 7:1`)
    for (const key of READABLE_KEYS) {
      const ratio = contrast(colors[key] ?? '', colors['background'] ?? '')
      assert.ok(ratio >= 4.5, `${theme.name}.${key} is ${ratio.toFixed(2)}:1, below 4.5:1`)
    }
  }
})
