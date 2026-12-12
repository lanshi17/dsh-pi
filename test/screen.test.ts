/**
 * Screen ownership: a pseudo-fullscreen that clears the visible screen and then
 * leaves the alternate buffer, the mouse, the wheel and the scrollback to the
 * terminal. The controller only writes control sequences, so a fake terminal
 * pins the exact byte stream the real one needs. The config defaults are covered
 * here too: they are what makes the shipped behaviour what it is.
 *
 * @module dsh-pi/test/screen
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  CLEAR_SCREEN,
  ENTER_MOUSE_REPORTING,
  EXIT_MOUSE_REPORTING,
  MOUSE_REPORTING_REASSERT_MS,
  createScreenController,
  stripScrollbackClear,
} from '../src/terminal/screen.ts'
import { resolveTuiConfig } from '../src/terminal/config.ts'

const RESET = '\x1b[0m'

function fakeTerminal(): { writes: string[], write(data: string): void } {
  const writes: string[] = []
  return {
    writes,
    write(data: string): void {
      writes.push(data)
    },
  }
}

test('fullscreen is the default screen mode and never takes the mouse', () => {
  const resolved = resolveTuiConfig(undefined)
  assert.equal(resolved.fullscreen, true)
  assert.equal(resolved.fullscreenExitTranscript, true)
  assert.equal(resolved.mouseSelection, false)
  assert.equal(resolveTuiConfig({ fullscreen: false }).fullscreen, false)
  assert.equal(resolveTuiConfig({ fullscreenExitTranscript: false }).fullscreenExitTranscript, false)
  assert.equal(resolveTuiConfig({ mouseSelection: true }).mouseSelection, true)
})

test('enter clears the visible screen without taking the alternate buffer or the mouse', () => {
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: true, exitTranscript: true })
  assert.equal(screen.isActive(), false)
  screen.enter()
  screen.enter()
  assert.equal(screen.isActive(), true)
  assert.deepEqual(terminal.writes, [CLEAR_SCREEN])
  assert.ok(!terminal.writes[0]?.includes('\x1b[?1049h'), 'a pseudo-fullscreen never owns the alternate buffer')
  assert.ok(!terminal.writes[0]?.includes('\x1b[?1002h'), 'the terminal keeps its own selection')
})

test('the opt-in mouse channel is the only thing that takes the mouse', () => {
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: true, exitTranscript: true, mouseSelection: true })
  screen.enter()
  assert.deepEqual(terminal.writes, [`${CLEAR_SCREEN}${ENTER_MOUSE_REPORTING}`])
  screen.leave()
  assert.ok((terminal.writes[1] ?? '').startsWith(`${EXIT_MOUSE_REPORTING}${RESET}`))
})

test('leave writes the transcript into the scrollback as ordinary lines', () => {
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: true, exitTranscript: true })
  screen.enter()
  screen.leave(['first', '\x1b[32msecond\x1b[0m', '', '  '])
  assert.equal(screen.isActive(), false)
  assert.deepEqual(terminal.writes, [
    CLEAR_SCREEN,
    `${EXIT_MOUSE_REPORTING}${RESET}`,
    `${CLEAR_SCREEN}first${RESET}\n\x1b[32msecond\x1b[0m${RESET}\n`,
  ])
  // Idempotent: a second leave (dispose after exit) cannot restore twice.
  const settled = terminal.writes.length
  screen.leave(['again'])
  assert.equal(terminal.writes.length, settled)
})

test('a leave with nothing to replay still hands the shell a fresh line', () => {
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: true, exitTranscript: false })
  screen.enter()
  screen.leave(['hidden'])
  assert.deepEqual(terminal.writes, [CLEAR_SCREEN, `${EXIT_MOUSE_REPORTING}${RESET}`, '\r\n'])

  const absent = fakeTerminal()
  const noTranscript = createScreenController(absent, { fullscreen: true, exitTranscript: true })
  noTranscript.enter()
  noTranscript.leave()
  assert.deepEqual(absent.writes, [CLEAR_SCREEN, `${EXIT_MOUSE_REPORTING}${RESET}`, '\r\n'])

  const blank = fakeTerminal()
  const blankTranscript = createScreenController(blank, { fullscreen: true, exitTranscript: true })
  blankTranscript.enter()
  blankTranscript.leave(['   ', ''])
  assert.deepEqual(blank.writes, [CLEAR_SCREEN, `${EXIT_MOUSE_REPORTING}${RESET}`, '\r\n'])
})

test('inline mode never writes screen-control sequences', () => {
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: false, exitTranscript: true })
  screen.enter()
  assert.equal(screen.isActive(), false)
  screen.leave(['transcript'])
  assert.deepEqual(terminal.writes, [])
})

test('an opt-in mouse channel re-asserts the mode so a reattached client keeps dragging', t => {
  // A multiplexer that restores its own terminal around the client drops the
  // mode without telling the app: the drag never arrives, and Ctrl+C interrupts
  // instead of copying. The periodic re-assert is the only repair that does not
  // need an event.
  t.mock.timers.enable({ apis: ['setInterval'] })
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: true, exitTranscript: true, mouseSelection: true })
  screen.enter()
  assert.equal(terminal.writes.length, 1)

  t.mock.timers.tick(MOUSE_REPORTING_REASSERT_MS)
  assert.deepEqual(terminal.writes.slice(1), [ENTER_MOUSE_REPORTING])

  screen.leave()
  const settled = terminal.writes.length
  t.mock.timers.tick(MOUSE_REPORTING_REASSERT_MS * 3)
  assert.equal(terminal.writes.length, settled)

  // Re-entering owns the mouse again, so the timer starts over.
  screen.enter()
  t.mock.timers.tick(MOUSE_REPORTING_REASSERT_MS)
  assert.equal(terminal.writes.filter(write => write === ENTER_MOUSE_REPORTING).length, 2)
})

test('the default mouse channel never starts a timer', t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: true, exitTranscript: true })
  screen.enter()
  t.mock.timers.tick(MOUSE_REPORTING_REASSERT_MS * 5)
  assert.deepEqual(terminal.writes, [CLEAR_SCREEN])
})

test('stripScrollbackClear drops only the renderer scrollback clear', () => {
  assert.equal(stripScrollbackClear('\x1b[2J\x1b[H\x1b[3Jbody'), '\x1b[2J\x1b[Hbody')
  assert.equal(stripScrollbackClear('plain'), 'plain')
  assert.equal(stripScrollbackClear('\x1b[3J\x1b[3J'), '')
})
