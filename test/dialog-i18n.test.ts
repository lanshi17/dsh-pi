/**
 * Chinese rendering for the model picker, find prompt and question dialog.
 * @module dsh-pi/test/dialog-i18n
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FindPrompt, ModelDialog, QuestionDialog } from '../src/terminal/components/dialogs.ts'
import { createPalette } from '../src/terminal/components/theme.ts'
import { setLocale } from '../src/terminal/i18n.ts'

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
    assert.match(text, /选择模型/u)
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
    assert.match(current.render(80).join('\n'), /当前/u)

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
  } finally {
    setLocale('en')
  }
})
