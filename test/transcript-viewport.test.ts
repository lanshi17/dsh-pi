import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createTranscriptScrollState,
  ScrollIndicator,
  TranscriptViewport,
  underlineTextInStyledLine,
} from '../src/terminal/components/transcript/transcript-viewport.ts'
import { createPalette } from '../src/terminal/core/theme.ts'
import { CURSOR_MARKER, TUI, type Component, type Terminal } from '#omp-tui'
import { CommandKey, pointerReport } from '../src/terminal/core/mouse.ts'
import { InlineFrames } from '../src/terminal/components/transcript/inline-frames.ts'
import { FullscreenLayout } from '../src/terminal/components/layout/fullscreen-layout.ts'
import { stripAnsi } from '../src/terminal/core/text.ts'

class Source implements Component {
  lines: string[] = []
  invalidate(): void {}
  render(): string[] { return this.lines }
}

function viewport(count: number, budget = 4): { component: TranscriptViewport; source: Source } {
  const source = new Source()
  source.lines = Array.from({ length: count }, (_, index) => `line ${String(index)}`)
  const component = new TranscriptViewport(source, () => budget, createTranscriptScrollState())
  return { component, source }
}

test('inline pins the prompt below short output and preserves long output for native scrollback', () => {
  const { component } = viewport(10)
  assert.deepEqual(component.render(80), [
    'line 0', 'line 1', 'line 2', 'line 3', 'line 4', 'line 5', 'line 6', 'line 7', 'line 8', 'line 9',
  ])
  const short = viewport(2)
  assert.deepEqual(short.component.render(80), ['line 0', 'line 1', '', ''])
  assert.deepEqual(short.source.lines, ['line 0', 'line 1'])
  assert.deepEqual(short.component.renderWindow(80, 3), ['line 0', 'line 1', ''])
  assert.deepEqual(viewport(0).component.render(80), ['', '', '', ''])
})

test('terminal input distinguishes history arrows, wheel notches and left drags', () => {
  assert.equal(pointerReport('\x1b[A'), undefined)
  assert.equal(pointerReport('\x1b[B'), undefined)
  assert.equal(pointerReport('\x1b[<64;1;2m')?.action, 'other')
  assert.equal(pointerReport('\x1b[<66;1;2M')?.action, 'other')
  assert.equal(pointerReport('\x1b[<67;1;2M')?.action, 'other')
  assert.equal(pointerReport('\x1b[<96;1;2M')?.action, 'up')
  assert.equal(pointerReport('\x1b[<97;1;2M')?.action, 'down')
  assert.equal(pointerReport('\x1b[<69;10;5M')?.action, 'down')
  assert.equal(pointerReport('\x1b[Ma!!')?.action, 'down')
  assert.equal(pointerReport('\x1b[M`!!')?.action, 'up')
  assert.deepEqual(pointerReport('\x1b[<32;10;5M'), { action: 'drag', row: 4, column: 9 })
})

test('only modified left presses request a preview, including Command reported separately from the mouse', () => {
  const key = new CommandKey(() => false)
  assert.equal(key.observe('\x1b[57444;9u'), true)
  assert.deepEqual(pointerReport('\x1b[<0;10;5M', key), { action: 'press', row: 4, column: 9, modifier: 'super' })
  assert.equal(key.observe('\x1b[57444;1:3u'), true)
  assert.equal(pointerReport('\x1b[<0;10;5M', key)?.modifier, undefined)
  key.observe('\x1b[57450;9u')
  key.observe('\x1b[57450;9:3u')
  assert.equal(pointerReport('\x1b[<0;10;5M', key)?.modifier, undefined)
  key.observe('\x1b[57444;9u')
  assert.equal(key.observe('a'), false)
  assert.equal(pointerReport('\x1b[<0;10;5M', key)?.modifier, undefined)
  key.observe('\x1b[57450;9u')
  key.observe('\x1b[O')
  assert.equal(pointerReport('\x1b[<0;10;5M', key)?.modifier, undefined)
  assert.equal(pointerReport('\x1b[<0;10;5M', new CommandKey(() => true))?.modifier, 'super')
  assert.equal(pointerReport('\x1b[<8;10;5M')?.modifier, 'meta')
  assert.equal(pointerReport('\x1b[<16;10;5M')?.modifier, 'ctrl')
  assert.equal(pointerReport('\x1b[M0!!')?.modifier, 'ctrl')
  for (const data of ['\x1b[<16;2;3m', '\x1b[<48;2;3M', '\x1b[<18;2;3M', '\x1b[<4;2;3M', '\x1b[<80;2;3M']) {
    assert.equal(pointerReport(data, key)?.modifier, undefined)
  }
})

function fullscreen(lines: string[], height = 4) {
  const source = new Source()
  source.lines = lines
  const copies: string[] = []
  const view = new TranscriptViewport(source, () => height, createTranscriptScrollState(), undefined, {
    top: () => 1,
    render: () => {},
    copy: text => copies.push(text),
  })
  const send = (data: string, modal = false) => view.selection!.handle(pointerReport(data)!, modal)
  const render = () => view.selection!.compose(['Title', ...view.render(40), 'Input'], 40, height + 2)
  render()
  return { view, source, copies, send, render, selection: view.selection! }
}

test('a modified click uses the painted frame, including pinned rows, scrolling and clipping', () => {
  const { selection, send, render } = fullscreen(['a.ts', 'b.ts', 'c.ts'], 2)
  assert.equal(selection.rowAt(1), 'b.ts')
  send('\x1b[<64;4;2M')
  assert.equal(selection.rowAt(1), 'b.ts')
  render()
  assert.equal(selection.rowAt(1), 'a.ts')
  selection.compose(['hidden', 'alpha', 'beta'], 20, 2)
  assert.equal(selection.rowAt(0), 'alpha')
  assert.equal(selection.rowAt(2), undefined)
  assert.equal(selection.rowAt(-1), undefined)
  selection.invalidateScreen()
  assert.equal(selection.rowAt(0), undefined)
})

test('fullscreen routes pointer events in overlay coordinates only inside the painted panel', () => {
  const { selection } = fullscreen([])
  const layout = new FullscreenLayout({
    terminal: { rows: 12 }, setFocus() {}, getFocused: () => null,
  }, selection)
  const received: unknown[] = []
  const handle = layout.showOverlay({
    render: () => ['a', 'b', 'c'], invalidate() {},
    handlePointer(event) { received.push(event); return true },
  }, { width: 10, anchor: 'bottom-right', margin: 1, maxHeight: 2 })
  const mouse = { action: 'press', row: 9, column: 20, modifier: 'ctrl' } as const
  assert.equal(layout.routePointer(mouse), false)
  layout.render(30)
  assert.equal(layout.routePointer({ ...mouse, row: 8 }), false)
  assert.equal(layout.routePointer(mouse), true)
  assert.deepEqual(received, [{ ...mouse, row: 1, column: 1 }])
  handle.hide()
  assert.equal(layout.routePointer(mouse), false)
  const closing = layout.showOverlay({
    render() { closing.hide(); return [] }, invalidate() {},
  })
  assert.doesNotThrow(() => layout.render(30))
  assert.equal(layout.routePointer(mouse), false)
})

test('fullscreen reserves a stable area above the prompt and follows the newest rows', () => {
  const { view, source, send } = fullscreen(['first'])
  const indicator = new ScrollIndicator(view, createPalette(false))
  assert.deepEqual(view.render(40), ['first', '', '', ''])
  assert.deepEqual(indicator.render(40), [''])
  source.lines.push('second', 'third', 'fourth', 'fifth')
  assert.deepEqual(view.render(40), ['second', 'third', 'fourth', 'fifth'])
  send('\x1b[<64;4;7M')
  source.lines.push('sixth')
  assert.deepEqual(view.render(40), ['first', 'second', 'third', 'fourth'])
  assert.match(indicator.render(80)[0]!, /2 more lines/u)
  send('\x1b[<65;4;7M')
  assert.deepEqual(view.render(40), ['third', 'fourth', 'fifth', 'sixth'])
})

test('held wheel drag includes off-screen rows across batched input and new output', () => {
  const lines = Array.from({ length: 15 }, (_, i) => `line ${i}`)
  const { view, source, copies, send } = fullscreen(lines)
  send('\x1b[<0;7;5M')
  send('\x1b[<64;1;3M')
  send('\x1b[<64;1;3M')
  source.lines = ['changed', ...lines]
  assert.match(view.render(40)[1]!, /\x1b\[0;7mline 6/u)
  send('\x1b[<0;1;3m')
  assert.deepEqual(copies, [])
  assert.match(view.render(40)[1]!, /\x1b\[0;7mline 6/u)
  view.selection!.copy()
  assert.deepEqual(copies, [lines.slice(6).join('\n')])
  assert.equal(view.render(40)[1], 'line 5')
  send('\x1b[<0;1;2M')
  send('\x1b[<65;7;5M')
  send('\x1b[<65;7;5M')
  send('\x1b[<0;7;5m')
  view.selection!.copy()
  assert.equal(copies[1], lines.slice(4, 14).join('\n'))
})

test('selection keeps entire styled wide glyphs and ignores clicks and resize', () => {
  const { view, copies, send } = fullscreen(['A\x1b[31m中文\x1b[0mZ'])
  send('\x1b[<0;3;2M')
  send('\x1b[<32;4;2M')
  assert.match(view.render(40)[0]!, /\x1b\[0;7m中文\x1b\[0m/u)
  send('\x1b[<0;4;2m')
  view.selection!.copy()
  send('\x1b[<0;1;2M')
  send('\x1b[<0;1;2m')
  assert.equal(view.selection!.copy(), false)
  send('\x1b[<0;1;2M')
  view.render(20)
  send('\x1b[<0;5;2m')
  assert.equal(view.selection!.copy(), false)
  assert.deepEqual(copies, ['中文'])
})

test('fullscreen drag can cross the title, visible history and input in either direction', () => {
  const { send, copies, render, selection } = fullscreen(['hidden', 'first', 'last'], 2)
  send('\x1b[<0;1;1M')
  send('\x1b[<32;3;4M')
  assert.match(render()[3]!, /\x1b\[0;7mInp\x1b\[0mut/u)
  send('\x1b[<0;3;4m')
  selection.copy()
  send('\x1b[<0;3;3M')
  send('\x1b[<32;2;1M')
  send('\x1b[<0;2;1m')
  selection.copy()
  send('\x1b[<0;5;4M')
  send('\x1b[<0;1;4m')
  selection.copy()
  assert.deepEqual(copies, ['Title\nfirst\nlast\nInp', 'itle\nfirst\nlas', 'Input'])
})

test('released highlight fills short and blank rows, without adding clipboard padding', () => {
  const { send, render, selection, copies } = fullscreen(['中', '', 'end'], 3)
  send('\x1b[<0;3;1M')
  send('\x1b[<32;6;4M')
  send('\x1b[<0;6;4m')
  assert.deepEqual(render(), [
    `Ti\x1b[0;7mtle${' '.repeat(35)}\x1b[0m`,
    `\x1b[0;7m中${' '.repeat(38)}\x1b[0m`,
    `\x1b[0;7m${' '.repeat(40)}\x1b[0m`,
    '\x1b[0;7mend   \x1b[0m',
    'Input',
  ])
  assert.deepEqual(copies, [])
  assert.equal(selection.copy(), true)
  assert.deepEqual(copies, ['tle\n中\n\nend'])
  assert.equal(selection.copy(), false)
  assert.deepEqual(render(), ['Title', '中', '', 'end', 'Input'])
})

test('copy while dragging finishes the gesture and a blank selection consumes Ctrl+C', () => {
  const { send, selection, copies, render } = fullscreen(['abc'])
  send('\x1b[<0;1;2M')
  send('\x1b[<32;2;2M')
  assert.equal(selection.copy(), true)
  send('\x1b[<0;3;2m')
  assert.equal(selection.active, false)
  send('\x1b[<0;6;2M')
  send('\x1b[<0;8;2m')
  assert.equal(render()[1], 'abc  \x1b[0;7m   \x1b[0m')
  assert.equal(selection.copy(), true)
  assert.deepEqual(copies, ['ab'])
})

test('modal drags use only visible cells, freeze on updates and never scroll the background', () => {
  const { view, send, copies } = fullscreen(['hidden', 'covered', 'tail'], 2)
  const selection = view.selection!
  const modal = ['Title', '\x1b[31m设置\x1b[0m', 'tail', 'Input']
  selection.compose(modal, 40, 4)
  send('\x1b[<0;2;2M', true)
  send('\x1b[<64;1;2M', true)
  send('\x1b[<32;3;2M', true)
  assert.match(selection.compose(['Title', 'updated', 'tail', 'Input'], 40, 4)[1]!, /\x1b\[0;7m设置/u)
  send('\x1b[<0;3;2m', true)
  assert.equal(view.linesBelow(), 0)
  selection.copy()
  send('\x1b[<0;1;2M', true)
  selection.invalidateScreen()
  send('\x1b[<0;4;2m')
  assert.deepEqual(copies, ['设置'])
})

test('short terminals select from the visible bottom of an oversized dialog', () => {
  const { view, send, copies } = fullscreen(['behind'])
  view.selection!.compose(['clipped', 'dialog', 'input'], 40, 2)
  send('\x1b[<0;1;1M', true)
  send('\x1b[<0;6;1m', true)
  view.selection!.copy()
  assert.deepEqual(copies, ['dialog'])
})

test('dragging at either edge scrolls until release or cancellation', t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const lines = Array.from({ length: 14 }, (_, i) => `row${i}`)
  const { view, copies, send } = fullscreen(lines)
  send('\x1b[<0;5;5M')
  send('\x1b[<32;1;2M')
  t.mock.timers.tick(360)
  send('\x1b[<0;1;2m')
  t.mock.timers.tick(600)
  view.selection!.copy()
  assert.deepEqual(copies, [lines.slice(4).join('\n')])
  assert.equal(view.linesBelow(), 6)
  send('\x1b[<0;1;2M')
  send('\x1b[<32;5;5M')
  t.mock.timers.tick(180)
  view.selection!.clear()
  t.mock.timers.tick(600)
  assert.equal(view.linesBelow(), 3)
})

test('a drag that skips the first transcript row can still scroll past the title', t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const lines = Array.from({ length: 20 }, (_, i) => 'row-' + i)
  const { send, render, view, selection, copies } = fullscreen(lines)
  send('\x1b[<0;6;5M')
  send('\x1b[<32;1;1M')
  t.mock.timers.tick(600)
  assert.equal(view.linesBelow(), 10)
  assert.match(render()[1]!, /row-6/u)
  send('\x1b[<0;1;1m')
  t.mock.timers.tick(600)
  assert.equal(view.linesBelow(), 10)
  assert.equal(selection.copy(), true)
  assert.deepEqual(copies, [lines.slice(6).join('\n')])
})

test('scrolling after crossing into pinned rows keeps the original history anchor both ways', () => {
  const lines = Array.from({ length: 20 }, (_, i) => 'row-' + i)
  const { send, render, selection, copies } = fullscreen(lines)
  send('\x1b[<0;6;5M')
  send('\x1b[<32;1;1M')
  render()
  for (let i = 0; i < 4; i++) send('\x1b[<64;1;1M')
  send('\x1b[<0;1;1m')
  selection.copy()
  render()
  send('\x1b[<0;1;2M')
  send('\x1b[<32;8;6M')
  for (let i = 0; i < 4; i++) send('\x1b[<65;8;6M')
  send('\x1b[<0;8;6m')
  selection.copy()
  assert.deepEqual(copies, [lines.slice(4).join('\n'), lines.slice(4).join('\n')])
})

test('a slow drag can return from the title to the transcript before a wheel event', () => {
  const lines = Array.from({ length: 18 }, (_, i) => 'row-' + i)
  const { send, render, selection, copies } = fullscreen(lines)
  send('\x1b[<0;6;5M')
  send('\x1b[<32;2;1M')
  send('\x1b[<32;1;3M')
  send('\x1b[<64;1;3M')
  send('\x1b[<64;1;3M')
  render()
  send('\x1b[<0;1;3m')
  selection.copy()
  assert.deepEqual(copies, [lines.slice(9).join('\n')])
})

test('screen highlights never alter a cached pi-tui frame or copy the cursor marker', () => {
  const { selection, send, copies } = fullscreen(['text'])
  const frame = Object.freeze(['Title', 'text', '', '', '', 'In\x1b_pi:c\x07put'])
  selection.compose(frame, 40, 6)
  send('\x1b[<0;1;6M')
  send('\x1b[<0;5;6m')
  assert.match(selection.compose(frame, 40, 6)[5]!, /Input/u)
  selection.copy()
  assert.deepEqual(copies, ['Input'])
  assert.equal(frame[5], 'In\x1b_pi:c\x07put')
})

test('mounted fullscreen selection paints and clears a cached input row before the TUI extracts its cursor', () => {
  const { selection, send, copies } = fullscreen([])
  const ui = new TUI({ columns: 10, rows: 2 } as Terminal, false)
  const layout = new FullscreenLayout(ui, selection)
  const rows = Object.freeze(['Title', `In${CURSOR_MARKER}put`])
  layout.addChild({ render: () => rows })
  ui.addChild(layout)
  assert.deepEqual(ui.render(10), rows)
  send('\x1b[<0;1;2M')
  send('\x1b[<0;5;2m')
  assert.equal(ui.render(10)[1], '\x1b[0;7mInput\x1b[0m')
  selection.copy()
  assert.deepEqual(copies, ['Input'])
  assert.deepEqual(ui.render(10), rows)
})

test('fullscreen uses the same visible rows for overlay rendering, focus and selection', () => {
  const { selection, send, copies } = fullscreen(['behind'])
  const editor = new Source()
  editor.lines = ['Heading', '0123456789', 'abcdefghij', 'Input']
  let focused: Component | null = editor
  const layout = new FullscreenLayout({
    terminal: { rows: 4 },
    getFocused: () => focused,
    setFocus: next => { focused = next },
  }, selection)
  layout.addChild(editor)
  const dialog = new Source()
  dialog.lines = ['a', '设置', 'b']
  const handle = layout.showOverlay(dialog, { width: '40%', maxHeight: 2, anchor: 'bottom-right', margin: { right: 1, bottom: 1 } })
  assert.equal(focused, dialog)
  assert.deepEqual(layout.render(10).map(stripAnsi), ['Heading', '01234设置9', 'abcdeb   j', 'Input'])
  send('\x1b[<0;1;1M', true)
  send('\x1b[<0;10;4m', true)
  assert.match(layout.render(10)[1]!, /\x1b\[0;7m01234设置9/u)
  selection.copy()
  assert.deepEqual(copies, ['Heading\n01234设置9\nabcdeb   j\nInput'])
  handle.hide()
  assert.equal(focused, editor)
  assert.deepEqual(layout.render(10), editor.lines)
})

test('TranscriptViewport scrolls by page, top and bottom', () => {
  const { component } = viewport(20)
  component.render(80)
  assert.equal(component.pageSize(), 3)
  assert.equal(component.scrollBy(-3), true)
  assert.deepEqual(component.render(80), ['line 13', 'line 14', 'line 15', 'line 16'])
  assert.equal(component.scrolled, true)
  assert.equal(component.scrollToTop(), true)
  assert.deepEqual(component.render(80), ['line 0', 'line 1', 'line 2', 'line 3'])
  assert.equal(component.scrollToBottom(), true)
  assert.equal(component.render(80).length, 20, 'following renders the whole transcript again')
  assert.equal(component.scrolled, false)
  assert.equal(component.scrollToBottom(), false)
})

test('TranscriptViewport keeps a scrolled window anchored as output grows', () => {
  const { component, source } = viewport(10)
  component.render(80)
  component.scrollBy(-3)
  const window = component.render(80)
  assert.deepEqual(window, ['line 3', 'line 4', 'line 5', 'line 6'])
  source.lines.push('line 10', 'line 11', 'line 12')
  assert.deepEqual(component.render(80), window, 'new lines land below the window')
  assert.equal(component.scrolled, true)
})

test('TranscriptViewport reports the rows below a scrolled window', () => {
  const { component } = viewport(20)
  component.render(80)
  assert.equal(component.linesBelow(), 0)
  component.scrollBy(-3)
  component.render(80)
  assert.equal(component.linesBelow(), 3)
  component.scrollToTop()
  component.render(80)
  assert.equal(component.linesBelow(), 16)
})

test('ScrollIndicator is hidden at the bottom and counts rows while scrolled', () => {
  const { component } = viewport(20)
  const indicator = new ScrollIndicator(component, createPalette(false))
  component.render(80)
  assert.deepEqual(indicator.render(80), [])
  component.scrollBy(-1)
  component.render(80)
  assert.match(indicator.render(80)[0] ?? '', /scrolled back.*1 more line.*Ctrl\+End/u)
  assert.match(indicator.render(20)[0] ?? '', /Ctrl\+End/u)
  component.scrollToTop()
  component.render(80)
  assert.match(indicator.render(80)[0] ?? '', /16 more lines/u)
})

test('TranscriptViewport scrolls to a text fragment across styling and wraps', () => {
  const source = new Source()
  source.lines = [
    'header',
    '\x1b[1malpha\x1b[22m',
    'the TARGET phrase is',
    'split across rows',
    'footer',
  ]
  const plain = (lines: readonly string[]): string[] => lines.map(stripAnsi)
  const component = new TranscriptViewport(source, () => 2, createTranscriptScrollState())
  component.render(80)
  assert.equal(component.scrollToText('target'), true)
  assert.deepEqual(plain(component.render(80)), ['the TARGET phrase is', 'split across rows'])
  assert.equal(component.scrollToText('TARGET PHRASE IS split'), true, 'spaces match across a row boundary')
  assert.deepEqual(plain(component.render(80)), ['the TARGET phrase is', 'split across rows'])
  assert.equal(component.scrollToText('absent'), false)
  assert.deepEqual(plain(component.render(80)), ['the TARGET phrase is', 'split across rows'])
})

test('TranscriptViewport marks the line containing a scroll target', () => {
  const source = new Source()
  source.lines = ['header', 'alpha', 'the TARGET phrase is', 'split across rows', 'footer']
  const marked: string[] = []
  const component = new TranscriptViewport(
    source,
    () => 2,
    createTranscriptScrollState(),
    (line) => { marked.push(line); return `*${line}*` },
  )
  component.render(80)
  assert.equal(marked.length, 0)
  assert.equal(component.scrollToText('target'), true)
  const lines = component.render(80)
  assert.ok(lines.some(line => line.startsWith('*') && line.includes('TARGET')))
  assert.deepEqual(marked, ['the TARGET phrase is'])
  component.clearFocus()
  assert.equal(component.render(80).some(line => line.startsWith('*')), false)
})

test('underlineTextInStyledLine marks only the hit and keeps surrounding color', () => {
  const underline = (text: string): string => `*${text}*`
  assert.equal(
    underlineTextInStyledLine('\x1b[31mfoo TARGET bar\x1b[39m', 'target', underline),
    '\x1b[31mfoo *TARGET* bar\x1b[39m',
  )
  assert.equal(
    underlineTextInStyledLine('foo \x1b[1mTARGET\x1b[22m bar', 'target', underline),
    'foo \x1b[1m*TARGET*\x1b[22m bar',
  )
  assert.equal(
    underlineTextInStyledLine('TARGET and TARGET', 'target', underline),
    '*TARGET* and *TARGET*',
  )
  assert.equal(
    underlineTextInStyledLine('TARGET and TARGET', 'target', underline, 1),
    'TARGET and *TARGET*',
  )
  assert.equal(underlineTextInStyledLine('TARGET', 'target', underline, 3), 'TARGET')
  assert.equal(underlineTextInStyledLine('nothing here', 'target', underline), '*nothing here*')
  assert.equal(underlineTextInStyledLine('anything', '', underline), '*anything*')
})

test('TranscriptViewport passes the highlight needle to the marker', () => {
  const source = new Source()
  source.lines = ['before', 'the TARGET phrase', 'after']
  const seen: { line: string; needle: string }[] = []
  const component = new TranscriptViewport(
    source,
    () => 2,
    createTranscriptScrollState(),
    (line, needle) => { seen.push({ line, needle }); return line },
  )
  component.render(80)
  component.scrollToText('target phrase', 'TARGET')
  component.render(80)
  assert.deepEqual(seen.at(-1), { line: 'the TARGET phrase', needle: 'TARGET' })
})

test('TranscriptViewport findNext walks occurrences and lines with wraparound', () => {
  const source = new Source()
  source.lines = ['one token', 'two', 'token three', 'four']
  const component = new TranscriptViewport(source, () => 2, createTranscriptScrollState())
  component.render(80)
  assert.equal(component.scrollToText('token'), true)
  assert.equal(component.findNext('token', 1), true, 'first press highlights the current line occurrence')
  assert.equal(component.findNext('token', 1), true, 'second press moves to the next line')
  assert.ok(component.render(80).join('\n').includes('token three'))
  assert.equal(component.findNext('token', 1), true, 'wraps to the first match')
  assert.deepEqual(
    component.render(80).slice(0, 2).map(line => line.replace(/\x1b\[[0-9;]*m/gu, '')),
    ['one token', 'two'],
  )
  assert.equal(component.findNext('token', -1), true, 'wraps backward to the last match')
  assert.ok(component.render(80).join('\n').includes('token three'))
  assert.equal(component.findNext('missing', 1), false)
})

test('TranscriptViewport findNext matches phrases wrapped across rows', () => {
  const source = new Source()
  source.lines = ['alpha', 'the TARGET phrase is', 'split across rows', 'omega']
  const component = new TranscriptViewport(source, () => 2, createTranscriptScrollState())
  component.render(80)
  assert.equal(component.scrollToText('TARGET PHRASE IS split', 'TARGET'), true)
  assert.equal(component.findNext('TARGET PHRASE IS split', 1), true)
  assert.equal(component.findNext('TARGET PHRASE IS split', -1), true)
})

test('TranscriptViewport advances through occurrences on one line', () => {
  const source = new Source()
  source.lines = ['token token', 'next token']
  const seen: (number | undefined)[] = []
  const component = new TranscriptViewport(source, () => 2, createTranscriptScrollState(), (_line, _needle, occurrence) => {
    seen.push(occurrence)
    return 'marked'
  })
  component.render(80)
  component.scrollToText('token')
  component.render(80)
  assert.deepEqual(seen.splice(0), [undefined], 'initial hit marks every occurrence')
  component.findNext('token', 1)
  component.render(80)
  assert.deepEqual(seen.splice(0), [0])
  component.findNext('token', 1)
  component.render(80)
  assert.deepEqual(seen.splice(0), [1])
  component.findNext('token', 1)
  component.render(80)
  assert.deepEqual(seen.splice(0), [0], 'the next line starts at occurrence zero')
})

test('TranscriptViewport ignores an empty scroll target', () => {
  const { component } = viewport(10)
  component.render(80)
  assert.equal(component.scrollToText('   '), false)
})

test('TranscriptViewport clamps when the transcript shrinks', () => {
  const { component, source } = viewport(20)
  component.render(80)
  component.scrollToTop()
  component.render(80)
  source.lines = ['only', 'two']
  assert.deepEqual(component.render(80), ['only', 'two', '', ''])
  assert.equal(component.scrolled, false)
})

test('inline scrollback advances only after OMP acknowledges a batch and can replay at a new width', () => {
  const lines = ['first', 'second', 'third', 'prompt']
  const frames = new InlineFrames({ render: () => lines })
  const size = { columns: 80, rows: 2 }
  const first = frames.renderFrame(size)
  assert.deepEqual(first.viewport, ['third', 'prompt'])
  assert.deepEqual(first.history?.rows, ['first', 'second'])
  frames.acknowledgeHistory(0)
  assert.equal(frames.renderFrame(size).history, first.history)
  frames.acknowledgeHistory(first.history!.id)
  assert.equal(frames.renderFrame(size).history, undefined)
  lines.splice(3, 0, 'fourth')
  const next = frames.renderFrame(size)
  assert.deepEqual(next.history?.rows, ['third'])
  frames.beginHistoryReplay()
  frames.acknowledgeHistory(next.history!.id)
  const replay = frames.renderFrame({ ...size, columns: 60 })
  assert.deepEqual(replay.history?.rows, ['first', 'second', 'third'])
  assert.ok(replay.history!.id > next.history!.id)
})
