/**
 * Model-generated prompt prediction and composer ghost-text acceptance:
 * sanitization, prefix narrowing, debounced draft continuation, abort safety,
 * and HintEditor Tab / Right-Arrow / Esc interaction.
 * @module dsh-pi/test/prompt-prediction
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { visibleWidth } from '@earendil-works/pi-tui'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { HintEditor } from '../src/terminal/chat/helpers.ts'
import {
  ghostSuffix,
  predictNextPrompt,
  PromptPredictor,
  sanitizePrediction,
} from '../src/terminal/chat/prompt-prediction.ts'
import type { SideQuestionStreamer } from '../src/terminal/chat/side-question.ts'

function makeEvent(type: 'user/message' | 'assistant/message', text: string): SessionEvent {
  if (type === 'user/message') {
    return {
      seq: 1,
      time: 0,
      type,
      data: { source: { kind: 'user' }, content: [{ type: 'text', text }] },
    } as unknown as SessionEvent
  }
  return {
    seq: 2,
    time: 0,
    type,
    data: { message: { content: [{ type: 'text', text }] } },
  } as unknown as SessionEvent
}

function makeEditor(): HintEditor {
  const tui = { terminal: { rows: 24, cols: 80 } } as never
  const theme = {
    borderColor: (text: string) => text,
    selectList: {
      selectedPrefix: (text: string) => text,
      selectedText: (text: string) => text,
      description: (text: string) => text,
      scrollInfo: (text: string) => text,
      noMatch: (text: string) => text,
    },
  } as never
  const editor = new HintEditor(tui, theme, {
    frame: 'none',
    prompt: { first: 'dsh > ', continuation: '      ' },
  })
  editor.focused = true
  return editor
}

function fakeStreamer(handler: (options: GenerateOptions) => AsyncIterable<StreamChunk>): SideQuestionStreamer {
  return { stream: handler }
}

test('sanitizePrediction strips quotes, labels, bullets, multiline commentary and slash commands', () => {
  assert.equal(sanitizePrediction('"运行全量测试并查看结果"'), '运行全量测试并查看结果')
  assert.equal(sanitizePrediction('User: - Check git diff\nExplanation: because you edited files'), 'Check git diff')
  assert.equal(sanitizePrediction('/status'), '')
  assert.equal(sanitizePrediction('!ls'), '')
  assert.equal(sanitizePrediction('一下全量测试', '帮我运行'), '帮我运行一下全量测试')
  assert.equal(sanitizePrediction('帮我运行一下全量测试', '帮我运行'), '帮我运行一下全量测试')
  assert.equal(sanitizePrediction('tests now', 'run'), 'run tests now')
  assert.equal(sanitizePrediction('x'.repeat(200)), '')
})

test('ghostSuffix narrows smoothly as the user types the predicted prefix', () => {
  assert.equal(ghostSuffix('运行全量测试并检查结果', ''), '运行全量测试并检查结果')
  assert.equal(ghostSuffix('运行全量测试并检查结果', '运行'), '全量测试并检查结果')
  assert.equal(ghostSuffix('Run full test suite', 'run '), 'full test suite')
  assert.equal(ghostSuffix('运行全量测试并检查结果', '查看'), undefined)
  assert.equal(ghostSuffix('运行全量测试并检查结果', '运行全量测试并检查结果'), undefined)
  assert.equal(ghostSuffix('运行全量测试并检查结果', '/status'), undefined)
  assert.equal(ghostSuffix('运行全量测试并检查结果', '运行\n第二行'), undefined)
})

test('predictNextPrompt collects model text deltas and fails silently on stream errors', async () => {
  const seen: GenerateOptions[] = []
  const ok = fakeStreamer(async function* (options) {
    seen.push(options)
    yield { type: 'text-delta', text: '“检查一下' } as StreamChunk
    yield { type: 'text-delta', text: '测试覆盖率”' } as StreamChunk
  })
  const predicted = await predictNextPrompt(ok, { provider: 'fake', model: 'fake-model' }, {
    conversation: 'You: 修复一下分页\nAssistant: 已修复分页并补齐单测。',
    sessionId: 'sess-1' as GenerateOptions['sessionId'],
  })
  assert.equal(predicted, '检查一下测试覆盖率')
  assert.equal(seen[0]?.maxTokens, 512)
  assert.equal(seen[0]?.sessionId, 'sess-1')

  const failing = fakeStreamer(async function* () {
    yield { type: 'finish', reason: { kind: 'error', failure: { message: 'network down' } } } as unknown as StreamChunk
  })
  assert.equal(await predictNextPrompt(failing, { provider: 'fake', model: 'fake-model' }, {
    conversation: 'You: hi\nAssistant: hello',
  }), undefined)
})

test('PromptPredictor schedules after turns, narrows on matching draft, and debounces divergent drafts', async () => {
  let draft = ''
  let updates = 0
  let calls = 0
  const events = [
    makeEvent('user/message', '修复一下侧边栏对齐'),
    makeEvent('assistant/message', '已完成侧边栏对齐并跑通单测。'),
  ]
  const streamer = fakeStreamer(async function* (options) {
    calls += 1
    const prompt = JSON.stringify(options.messages)
    if (prompt.includes('推送')) {
      yield { type: 'text-delta', text: '推送代码并发布新版本' } as StreamChunk
      return
    }
    yield { type: 'text-delta', text: '运行全量检查并提交' } as StreamChunk
  })
  const predictor = new PromptPredictor({
    streamer,
    route: () => ({ provider: 'fake', model: 'fake-model' }),
    events: () => events,
    draft: () => draft,
    isBusy: () => false,
    onUpdate: () => { updates += 1 },
    debounceMs: 25,
  }, true)

  predictor.scheduleAfterTurn()
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(calls, 1)
  assert.equal(predictor.current(''), '运行全量检查并提交')
  assert.equal(predictor.current('运行'), '全量检查并提交')
  assert.ok(updates >= 1)

  // Typing a matching prefix does not trigger a new request.
  draft = '运行'
  predictor.onDraftChanged(draft)
  await new Promise(resolve => setTimeout(resolve, 45))
  assert.equal(calls, 1)
  assert.equal(predictor.current(draft), '全量检查并提交')

  // Diverging draft drops old ghost and triggers debounced prefix continuation.
  draft = '推送'
  predictor.onDraftChanged(draft)
  assert.equal(predictor.current(draft), undefined)
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(calls, 2)
  assert.equal(predictor.current(draft), '代码并发布新版本')

  // Disabling clears immediately.
  predictor.setEnabled(false)
  assert.equal(predictor.current(draft), undefined)
  predictor.dispose()
})

test('HintEditor renders ghost text within width and accepts via Tab or Right Arrow at end of line', () => {
  const editor = makeEditor()
  let ghost: string | undefined = '运行全量测试并查看结果'
  let accepted = 0
  let dismissed = 0
  editor.ghostText = () => ghost
  editor.ghostBadge = () => 'Tab 填充'
  editor.onAcceptGhost = () => {
    accepted += 1
    ghost = undefined
  }
  editor.onDismissGhost = () => {
    dismissed += 1
    ghost = undefined
    return true
  }

  // Empty prompt shows ghost text + badge within exact width.
  const emptyRows = editor.render(60)
  assert.equal(emptyRows.length, 1)
  assert.equal(visibleWidth(emptyRows[0]!), 60)
  assert.match(emptyRows[0]!, /运行全量测试并查看结果/u)
  assert.match(emptyRows[0]!, /Tab 填充/u)

  // Tab accepts full prediction.
  editor.handleInput('\t')
  assert.equal(editor.getText(), '运行全量测试并查看结果')
  assert.equal(accepted, 1)

  // Inline continuation: cursor at end accepts via Right Arrow (\x1b[C).
  editor.setText('检查')
  ghost = '构建产物'
  const inlineRows = editor.render(60)
  assert.equal(visibleWidth(inlineRows[0]!), 60)
  assert.match(inlineRows[0]!, /检查.*构.*建产物/u)

  // Moving cursor left disables ghost acceptance until back at end of line.
  editor.handleInput('\x1b[D')
  editor.handleInput('\x1b[C') // moves cursor back to end (does NOT accept while mid-line!)
  assert.equal(editor.getText(), '检查')
  // Now at end of line: Right Arrow accepts the ghost suffix!
  editor.handleInput('\x1b[C')
  assert.equal(editor.getText(), '检查构建产物')
  assert.equal(accepted, 2)

  // Esc dismisses ghost on empty prompt.
  editor.setText('')
  ghost = '继续优化性能'
  editor.handleInput('\x1b')
  assert.equal(dismissed, 1)
  assert.equal(editor.getText(), '')
})

test('HintEditor never lets ghost text override an open autocomplete menu or Vim normal mode', () => {
  const editor = makeEditor()
  let accepted = 0
  editor.ghostText = () => 'predicted text'
  editor.onAcceptGhost = () => { accepted += 1 }

  // Vim normal mode must not accept ghost on Tab or Right Arrow.
  editor.setVimEnabled(true)
  editor.handleInput('\t')
  editor.handleInput('\x1b[C')
  assert.equal(editor.getText(), '')
  assert.equal(accepted, 0)

  // Slash command prefix must never accept ghost text.
  editor.setVimEnabled(false)
  editor.setText('/st')
  editor.handleInput('\x1b[C')
  assert.equal(editor.getText(), '/st')
  assert.equal(accepted, 0)
})
