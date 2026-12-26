import assert from 'node:assert/strict'
import { test } from 'node:test'
import { visibleWidth } from '#omp-tui'
import {
  DIALOG_CURSOR_BLINK_PHASE_MS,
  DialogCursor,
} from '../src/terminal/components/dialogs/dialog-cursor.ts'
import {
  FindPrompt,
  ModelDialog,
  QuestionDialog,
  ResumePicker,
} from '../src/terminal/components/dialogs/dialogs.ts'
import { ProviderKeyPrompt, type ProviderKeyPromptStrings } from '../src/terminal/components/dialogs/provider-wizard.ts'
import { CredentialInput } from '../src/terminal/components/dialogs/credential-input.ts'
import { PiPanel } from '../src/terminal/components/panels.ts'
import { createPalette } from '../src/terminal/core/theme.ts'
import { TuiOverlayManager } from '../src/terminal/extension/overlay-manager.ts'

const palette = createPalette(false)

const keyPromptStrings: ProviderKeyPromptStrings = {
  title: label => `Add provider · ${label}`,
  keyLabel: 'API key',
  addKeyLabel: index => index <= 1 ? 'Add API key' : `Add API key #${String(index)}`,
  replaceKeyLabel: index => `Replace API key #${String(index)}`,
  deleteConfirm: (index, ref, preview) => `Press Enter to confirm deleting API key #${String(index)} (${ref}${preview === undefined ? '' : ` · ${preview}`}) · Esc cancels`,
  removing: index => `Removing API key #${String(index)}…`,
  hint: '↑/↓ select key · Enter saves or replaces · Del removes selected · blank Enter continues · Esc cancels',
  existingKey: variable => `Key for ${variable} is already set`,
  keysConfigured: count => `API keys configured: ${String(count)}`,
  needKey: variable => `Enter the API key for ${variable}`,
  saving: 'saving',
  checkingConnectivity: 'checking',
  saveFailed: 'save failed',
}

test('DialogCursor blinks at the slow phase cadence and releases its timer on abort', t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const controller = new AbortController()
  let redraws = 0
  const cursor = new DialogCursor()
  cursor.attach(() => { redraws += 1 }, controller.signal)

  assert.equal(cursor.glyph('❯'), '❯')
  t.mock.timers.tick(DIALOG_CURSOR_BLINK_PHASE_MS - 1)
  assert.equal(cursor.glyph('❯'), '❯')
  t.mock.timers.tick(1)
  assert.equal(cursor.glyph('❯'), ' ')
  assert.equal(redraws, 1)
  t.mock.timers.tick(DIALOG_CURSOR_BLINK_PHASE_MS)
  assert.equal(cursor.glyph('❯'), '❯')
  assert.equal(redraws, 2)

  controller.abort()
  t.mock.timers.tick(DIALOG_CURSOR_BLINK_PHASE_MS * 4)
  assert.equal(redraws, 2)
})

test('dialog selection cursors and soft input carets share one slow blink phase', t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const controller = new AbortController()
  let redraws = 0
  const dialog = new ModelDialog(
    [{ provider: 'fixture', model: 'model-1', modelName: 'Fixture Model' }],
    undefined,
    5,
    palette,
    () => {},
    () => {},
  )
  dialog.attachDialogCursor(() => { redraws += 1 }, controller.signal)

  const visible = dialog.render(80).join('\n')
  assert.match(visible, /❯ fixture\/model-1/u)
  assert.match(visible, /\x1b\[7m/u, 'the filter caret starts visible')
  t.mock.timers.tick(DIALOG_CURSOR_BLINK_PHASE_MS)

  const hidden = dialog.render(80).join('\n')
  assert.doesNotMatch(hidden, /❯ fixture\/model-1/u)
  assert.match(hidden, / fixture\/model-1/u)
  assert.doesNotMatch(hidden, /\x1b\[7m/u, 'the hidden caret leaves the text unstyled')
  assert.equal(visibleWidth(hidden), visibleWidth(visible), 'blinking never shifts the row width')
  assert.equal(redraws, 1)
  t.mock.timers.tick(DIALOG_CURSOR_BLINK_PHASE_MS)
  assert.match(dialog.render(80).join('\n'), /❯ fixture\/model-1/u)
  controller.abort()
})

test('question, resume, wizard and credential dialogs blink their cursors too', t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const controller = new AbortController()
  const attach = (component: { attachDialogCursor(redraw: () => void, signal: AbortSignal): void }): void => {
    component.attachDialogCursor(() => {}, controller.signal)
  }

  const question = new QuestionDialog(
    { id: 'q', question: 'Proceed?', options: [{ label: 'Yes' }, { label: 'No' }] },
    1,
    1,
    1,
    4,
    () => 20,
    palette,
    () => {},
    () => {},
  )
  attach(question)
  assert.match(question.render(80).join('\n'), /›/u)

  const candidate = {
    record: {
      header: { version: 4 as const, id: 's1' as never, cwd: '/repo', createdAt: 1, isSeeded: false },
      live: false,
      persisted: true,
    },
    title: 'Saved session',
    lastActivityAt: 1,
    currentWorkspace: true,
    workspaceLabel: '/repo',
  }
  const resume = new ResumePicker([candidate], 5, '/repo', () => 24, palette, () => {}, () => {})
  attach(resume)
  assert.match(resume.render(80).join('\n'), /❯ Saved session/u)

  const prompt = new ProviderKeyPrompt({
    palette,
    strings: keyPromptStrings,
    preset: {
      id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', api: 'openai-responses',
      apiKeyEnv: 'OPENAI_API_KEY',
    },
    envPresent: () => false,
    listKeys: async () => [],
    render: () => {},
    submit: () => {},
    remove: () => {},
    close: () => {},
    cancel: () => {},
  })
  attach(prompt)
  assert.match(prompt.render(80).join('\n'), /▏/u)

  const credential = new CredentialInput('API_KEY', () => {}, () => {}, false)
  attach(credential)
  assert.match(credential.render(80).join('\n'), /▏/u)

  t.mock.timers.tick(DIALOG_CURSOR_BLINK_PHASE_MS)
  assert.doesNotMatch(question.render(80).join('\n'), /›/u)
  assert.doesNotMatch(resume.render(80).join('\n'), /❯ Saved session/u)
  assert.doesNotMatch(prompt.render(80).join('\n'), /▏/u)
  assert.doesNotMatch(credential.render(80).join('\n'), /▏/u)
  controller.abort()
})

test('FindPrompt hides and restores its caret without changing the prompt width', t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const controller = new AbortController()
  const prompt = new FindPrompt(palette, () => {}, () => {})
  prompt.attachDialogCursor(() => {}, controller.signal)
  const visible = prompt.render(60).join('\n')
  t.mock.timers.tick(DIALOG_CURSOR_BLINK_PHASE_MS)
  const hidden = prompt.render(60).join('\n')
  assert.equal(visibleWidth(hidden), visibleWidth(visible))
  assert.match(visible, /\x1b\[7m/u)
  assert.doesNotMatch(hidden, /\x1b\[7m/u)
  t.mock.timers.tick(DIALOG_CURSOR_BLINK_PHASE_MS)
  assert.match(prompt.render(60).join('\n'), /\x1b\[7m/u)
  controller.abort()
})

test('interactive PiPanel hides and restores its selection marker', t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const controller = new AbortController()
  const host = {
    signal: controller.signal,
    viewport: { columns: 80, rows: 24 },
    theme: {},
    display: (value: string) => value,
    invalidate: () => {},
    close: () => {},
  } as never
  const panel = new PiPanel([{ text: 'row 0' }, { text: 'row 1' }], palette, host, 'Panel', { activate: () => {} })
  assert.match(panel.render(80).join('\n'), /❯ row 0/u)
  t.mock.timers.tick(DIALOG_CURSOR_BLINK_PHASE_MS)
  assert.doesNotMatch(panel.render(80).join('\n'), /❯ row 0/u)
  assert.match(panel.render(80).join('\n'), /row 0/u)
  controller.abort()
})

test('overlay activation wires cursor repainting and close aborts the blink timer', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  let invalidations = 0
  const manager = new TuiOverlayManager({
    viewport: () => ({ columns: 80, rows: 24 }),
    theme: () => ({} as never),
    display: value => value,
    show: () => ({ hide: () => {} }),
    invalidate: () => { invalidations += 1 },
    reportError: () => {},
  })
  const session = manager.open({
    create: () => {
      const cursor = new DialogCursor()
      return {
        render: () => [],
        invalidate: () => {},
        handleInput: () => {},
        attachDialogCursor(redraw: () => void, signal: AbortSignal): void {
          cursor.attach(redraw, signal)
        },
      }
    },
  })
  const afterOpen = invalidations
  t.mock.timers.tick(DIALOG_CURSOR_BLINK_PHASE_MS)
  assert.equal(invalidations, afterOpen + 1)
  await session.close()
  const afterClose = invalidations
  t.mock.timers.tick(DIALOG_CURSOR_BLINK_PHASE_MS)
  assert.equal(invalidations, afterClose, 'a closed dialog stops scheduling repaints')
})
