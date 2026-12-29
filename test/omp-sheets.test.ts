import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { visibleWidth } from '#omp-tui'
import { ModelDialog } from '../src/terminal/components/dialogs/dialogs.ts'
import { ProviderSheet, type ProviderSheetItem } from '../src/terminal/components/dialogs/provider-sheet.ts'
import { SettingsPrefsDialog, type SettingsPrefsEntry } from '../src/terminal/components/dialogs/settings-prefs.ts'
import { setLocale } from '../src/terminal/core/i18n.ts'
import { createPalette } from '../src/terminal/core/theme.ts'

const palette = createPalette(false)

test('ModelDialog scopes providers with Tab and cycles reasoning with arrows', () => {
  setLocale('en')
  const picked: string[] = []
  const low = 'low' as ReasoningEffortId
  const high = 'high' as ReasoningEffortId
  const dialog = new ModelDialog(
    [
      { provider: 'alpha', model: 'one', modelName: 'Alpha One', contextWindow: 128000 },
      { provider: 'beta', model: 'two', modelName: 'Beta Two', reasoning: { efforts: [{ id: low, name: 'Low' }, { id: high, name: 'High' }] } },
    ],
    undefined,
    8,
    palette,
    selection => { picked.push(`${selection.choice.provider}/${selection.choice.model}:${selection.reasoningEffort ?? 'default'}`) },
    () => {},
    () => 20,
  )
  let text = dialog.render(96).join('\n')
  assert.match(text, /alpha\/one/)
  assert.match(text, /beta\/two/)
  dialog.handleInput('\t')
  text = dialog.render(96).join('\n')
  assert.match(text, /provider alpha/)
  assert.doesNotMatch(text, /beta\/two/)
  dialog.handleInput('\t')
  dialog.handleInput('\x1b[C')
  text = dialog.render(96).join('\n')
  assert.match(text, /provider beta/)
  assert.match(text, /\[Low\]/)
  dialog.handleInput('\r')
  assert.deepEqual(picked, ['beta/two:low'])
})

test('ProviderSheet searches, selects, clears and fits its row budget', () => {
  setLocale('en')
  const selected: string[] = []
  let cancelled = 0
  const items: ProviderSheetItem[] = [
    { id: 'add', section: 'Model providers', label: '＋ Add model provider…', detail: 'configure', tone: 'accent', activate: () => { selected.push('add') } },
    { id: 'fake', section: 'Model providers', label: 'Fake Provider', detail: 'fake · ● current · 1 model', tone: 'success', activate: () => { selected.push('fake') } },
    { id: 'ocr', section: 'OCR providers', label: 'OCR service', detail: 'auto', tone: 'accent', activate: () => { selected.push('ocr') } },
  ]
  const sheet = new ProviderSheet({
    palette,
    strings: {
      title: 'Providers',
      searchHint: 'Type to search providers…',
      searchLabel: 'Search: ',
      noMatch: 'No providers match.',
      footer: '↑/↓ choose · Enter open · Type to search · Esc close',
    },
    items,
    choose: item => item.activate?.(),
    cancel: () => { cancelled += 1 },
    availableRows: () => 12,
  })
  let text = sheet.render(70)
  assert.ok(text.length <= 12)
  assert.ok(text.every(line => visibleWidth(line) <= 70))
  assert.match(text.join('\n'), /Fake Provider/)
  for (const char of 'ocr') sheet.handleInput(char)
  assert.match(sheet.render(70).join('\n'), /OCR service/)
  assert.doesNotMatch(sheet.render(70).join('\n'), /Fake Provider/)
  sheet.handleInput('\r')
  assert.deepEqual(selected, ['ocr'])
  sheet.handleInput('\x1b')
  assert.equal(cancelled, 0)
  sheet.handleInput('\x1b')
  assert.equal(cancelled, 1)
})

test('SettingsPrefsDialog renders OMP sections, activates rows, searches and closes', () => {
  setLocale('en')
  let closed = 0
  const actions: string[] = []
  const entries = (value: string): SettingsPrefsEntry[] => [
    { id: 'fullscreen', section: 'Appearance', label: 'Full screen (alternate buffer)', value, hint: 'Use the alternate screen buffer (next launch).', activate: () => { actions.push('fullscreen') } },
    { id: 'lang', section: 'Appearance', label: 'Language', value: 'English', hint: 'Interface language.', activate: () => { actions.push('lang') } },
    { id: 'typesafe', section: 'Host settings', label: 'TypeSafe', value: 'off', hint: 'Open TypeSafe settings.', activate: () => { actions.push('typesafe') } },
  ]
  let dialog: SettingsPrefsDialog | undefined
  dialog = new SettingsPrefsDialog({
    palette,
    strings: {
      title: '⬢ Settings',
      searchPlaceholder: 'Search settings…',
      count: (shown, total) => `${String(shown)} of ${String(total)} settings`,
      noMatch: 'No matching settings',
      footer: '↑/↓ select · Enter change · Tab section · / search · Esc close',
      footerSearch: 'Enter change · Esc clear search · Esc close',
    },
    entries: entries('off'),
    activate: (entry) => {
      entry.activate()
      if (entry.id === 'fullscreen') dialog?.setEntries(entries('on'))
    },
    cancel: () => { closed += 1 },
    availableRows: () => 16,
  })
  const lines = dialog.render(100)
  assert.equal(lines.length, 16)
  for (const line of lines) assert.equal(visibleWidth(line), 100)
  const text = lines.join('\n')
  assert.match(text, /⬢ Settings/)
  assert.match(text, /Appearance/)
  assert.match(text, /Host settings/)
  assert.match(text, /Full screen \(alternate buffer\)/)
  assert.match(text, /Esc close/)

  dialog.handleInput('\r')
  assert.deepEqual(actions, ['fullscreen'])
  assert.match(dialog.render(100).join('\n'), /Full screen \(alternate buffer\)\s+on/)
  dialog.handleInput('/')
  for (const char of 'type') dialog.handleInput(char)
  assert.match(dialog.render(100).join('\n'), /TypeSafe/)
  assert.doesNotMatch(dialog.render(100).join('\n'), /Language/)
  dialog.handleInput('\x1b')
  assert.equal(closed, 0)
  dialog.handleInput('q')
  assert.equal(closed, 1)
})
