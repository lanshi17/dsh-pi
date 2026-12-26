/**
 * Chinese rendering for the model picker, find prompt and question dialog.
 * @module dsh-pi/test/dialog-i18n
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FindPrompt, ModelDialog, QuestionDialog, ResumePicker, summarizeResumeCandidate } from '../src/terminal/components/dialogs/dialogs.ts'
import { ProviderModelPicker } from '../src/terminal/components/dialogs/provider-wizard.ts'
import { createPalette } from '../src/terminal/core/theme.ts'
import { messages, setLocale } from '../src/terminal/core/i18n.ts'

test('the model picker, find prompt and question dialog render in Chinese', () => {
  const palette = createPalette(false)
  try {
    setLocale('zh')
    const model = new ModelDialog(
      [{ provider: 'p', model: 'm', modelName: 'Model M' }],
      undefined,
      5,
      palette,
      () => {},
      () => {},
    )
    let text = model.render(80).join('\n')
    assert.match(text, /切换模型/u)
    assert.match(text, /Shift\+Tab 推理档位/u)
    model.handleInput('zzz')
    text = model.render(80).join('\n')
    assert.match(text, /没有匹配的模型/u)

    const current = new ModelDialog(
      [{ provider: 'p', model: 'm', modelName: 'Model M' }],
      { provider: 'p', model: 'm' },
      5,
      palette,
      () => {},
      () => {},
    )
    const currentText = current.render(80).join('\n')
    assert.match(currentText, /Model M · 当前/u)
    assert.doesNotMatch(currentText, / — /u)

    const providerModel = new ProviderModelPicker({
      palette,
      strings: messages().notices.providerModelPicker,
      providerLabel: 'OpenAI',
      models: [{ id: 'gpt-6' }],
      choose: () => {},
      cancel: () => {},
    })
    const providerModelText = providerModel.render(80).join('\n')
    assert.match(providerModelText, /选择默认模型 · OpenAI/u)
    assert.match(providerModelText, /Esc 跳过/u)

    const find = new FindPrompt(palette, () => {}, () => {})
    text = find.render(80).join('\n')
    assert.match(text, /搜索会话/u)
    assert.match(text, /Enter 搜索 · Esc 关闭/u)
    find.handleInput('\r')
    text = find.render(80).join('\n')
    assert.match(text, /输入要搜索的文字/u)

    const question = new QuestionDialog(
      { id: 'q', question: 'Proceed?', options: [{ label: 'Yes' }, { label: 'No' }] },
      1,
      2,
      1,
      5,
      () => 20,
      palette,
      () => {},
      () => {},
    )
    text = question.render(80).join('\n')
    assert.match(text, /问题 1\/2（1 个未回答）/u)
    assert.match(text, /Tab 自定义回答/u)
    assert.match(text, /Enter 提交/u)
    assert.match(text, /Esc 中断/u)
    const dismissible = new QuestionDialog(
      { id: 'q', question: 'Proceed?', options: [{ label: 'Yes' }, { label: 'No' }] },
      1,
      1,
      1,
      5,
      () => 20,
      palette,
      () => {},
      () => {},
      undefined,
      undefined,
      true,
    )
    assert.match(dismissible.render(80).join('\n'), /Esc 收起/u)

    const candidate = summarizeResumeCandidate(
      { header: { id: 's1', cwd: '/repo', createdAt: 1 }, live: false, persisted: true } as never,
      undefined,
      1,
      'other' as never,
      '/repo',
      cwd => cwd ?? '',
    )
    assert.equal(candidate.title, '未命名会话')
    const resume = new ResumePicker([candidate], 5, '/repo', () => 24, palette, () => {}, () => {})
    const resumeText = resume.render(90).join('\n')
    assert.match(resumeText, /当前工作区 \/repo/u)
    assert.match(resumeText, /全部工作区 \(1\)/u)
    assert.match(resumeText, /已保存/u)
    assert.doesNotMatch(resumeText, /persisted/u)
  } finally {
    setLocale('en')
  }
})

test('masked custom answers keep the caret and undo across renders', () => {
  const palette = createPalette(false)
  const dialog = new QuestionDialog(
    { id: 'q', question: 'Enter value', options: [] },
    1,
    1,
    1,
    5,
    () => 20,
    palette,
    () => {},
    () => {},
  )
  dialog.focused = true
  for (const char of 'token=abc') dialog.handleInput(char)
  for (let index = 0; index < 3; index += 1) dialog.handleInput('\x1b[D')
  const input = (dialog as unknown as {
    input: {
      model: { cursor: number; canUndo(): boolean }
      handleInput(data: string): void
      getValue(): string
    }
  }).input
  dialog.render(80)
  assert.equal(input.model.cursor, 6)
  assert.equal(input.model.canUndo(), true)
  input.handleInput('X')
  assert.equal(input.getValue(), 'token=Xabc')
})

test('Ctrl+C in a custom question answer cancels the question', () => {
  let cancelled = 0
  const dialog = new QuestionDialog(
    { id: 'q', question: 'Proceed?', options: [{ label: 'Yes' }] },
    1,
    1,
    1,
    5,
    () => 20,
    createPalette(false),
    () => assert.fail('must not submit'),
    () => { cancelled += 1 },
  )
  dialog.focused = true
  dialog.handleInput('\t')
  dialog.handleInput('\x03')
  assert.equal(cancelled, 1)
})

test('view, find and compact question notices localize', () => {
  const palette = createPalette(false)
  try {
    setLocale('zh')
    assert.match(messages().notices.viewingTurn(2), /正在查看第 2 轮/u)
    assert.match(messages().notices.noTranscriptMatch('foo', 'tool'), /没有匹配“foo”的会话记录/u)
    const dialog = new QuestionDialog(
      { id: 'q', question: 'Proceed?', detail: 'detail '.repeat(40), options: [{ label: 'Yes' }] },
      1,
      1,
      1,
      5,
      () => 6,
      palette,
      () => {},
      () => {},
    )
    const text = dialog.render(80).join('\n')
    assert.match(text, /Tab 自定义回答/u)
    assert.doesNotMatch(text, /Tab custom|Esc interrupt/u)
  } finally {
    setLocale('en')
  }
})
