import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createTranscriptScrollState,
  ScrollIndicator,
  TranscriptViewport,
  underlineTextInStyledLine,
} from '../src/terminal/components/transcript-viewport.ts'
import { createPalette } from '../src/terminal/components/theme.ts'
import type { Component } from '@earendil-works/pi-tui'
import { pointerReport } from '../src/terminal/chat/mouse.ts'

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

test('TranscriptViewport leaves following output untouched for native scrollback', () => {
  const { component } = viewport(10)
  assert.deepEqual(component.render(80), [
    'line 0', 'line 1', 'line 2', 'line 3', 'line 4', 'line 5', 'line 6', 'line 7', 'line 8', 'line 9',
  ])
  const short = viewport(2)
  assert.deepEqual(short.component.render(80), ['line 0', 'line 1'])
})

test('terminal input distinguishes history arrows, wheel notches and left drags', () => {
  assert.equal(pointerReport('\x1b[A'), undefined)
  assert.equal(pointerReport('\x1b[B'), undefined)
  assert.equal(pointerReport('\x1b[<64;1;2m')?.action, 'other')
  assert.equal(pointerReport('\x1b[<66;1;2M')?.action, 'other')
  assert.equal(pointerReport('\x1b[<69;10;5M')?.action, 'down')
  assert.equal(pointerReport('\x1b[Ma!!')?.action, 'down')
  assert.equal(pointerReport('\x1b[M`!!')?.action, 'up')
  assert.deepEqual(pointerReport('\x1b[<32;10;5M'), { action: 'drag', row: 4, column: 9 })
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
  return { view, source, copies, send, render }
}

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
  assert.deepEqual(copies, [lines.slice(6).join('\n')])
  assert.equal(view.render(40)[1], 'line 5')
  send('\x1b[<0;1;2M')
  send('\x1b[<65;7;5M')
  send('\x1b[<65;7;5M')
  send('\x1b[<0;7;5m')
  assert.equal(copies[1], lines.slice(4, 14).join('\n'))
})

test('selection keeps entire styled wide glyphs and ignores clicks and resize', () => {
  const { view, copies, send } = fullscreen(['A\x1b[31m中文\x1b[0mZ'])
  send('\x1b[<0;3;2M')
  send('\x1b[<32;4;2M')
  assert.match(view.render(40)[0]!, /\x1b\[0;7m中文\x1b\[0m/u)
  send('\x1b[<0;4;2m')
  send('\x1b[<0;1;2M')
  send('\x1b[<0;1;2m')
  send('\x1b[<0;1;2M')
  view.render(20)
  send('\x1b[<0;5;2m')
  assert.deepEqual(copies, ['中文'])
})

test('fullscreen drag can cross the title, visible history and input in either direction', () => {
  const { send, copies, render } = fullscreen(['hidden', 'first', 'last'], 2)
  send('\x1b[<0;1;1M')
  send('\x1b[<32;3;4M')
  assert.match(render()[3]!, /\x1b\[0;7mInp\x1b\[0mut/u)
  send('\x1b[<0;3;4m')
  send('\x1b[<0;3;3M')
  send('\x1b[<32;2;1M')
  send('\x1b[<0;2;1m')
  send('\x1b[<0;5;4M')
  send('\x1b[<0;1;4m')
  assert.deepEqual(copies, ['Title\nfirst\nlast\nInp', 'itle\nfirst\nlas', 'Input'])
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
  assert.deepEqual(copies, [lines.slice(4).join('\n')])
  t.mock.timers.tick(600)
  assert.equal(view.linesBelow(), 6)
  send('\x1b[<0;1;2M')
  send('\x1b[<32;5;5M')
  t.mock.timers.tick(180)
  view.selection!.clear()
  t.mock.timers.tick(600)
  assert.equal(view.linesBelow(), 3)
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
  const plain = (lines: string[]): string[] => lines.map(line => line.replace(/\x1b\[[0-9;]*m/gu, ''))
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
  assert.deepEqual(component.render(80), ['only', 'two'])
  assert.equal(component.scrolled, false)
})
