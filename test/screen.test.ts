/**
 * Screen ownership: fullscreen takes the alternate buffer and reports the wheel,
 * and nothing else. The controller only writes control sequences, so a fake
 * terminal pins the exact byte stream the real one needs: the alternate buffer
 * so the shell's screen and scrollback come back untouched, DEC 1002/1006 for
 * the wheel and the drags the in-app selection reads (never 1003 hover), and the paired
 * restores on every exit path. The config defaults are covered here too: they
 * are what makes the shipped behaviour what it is.
 *
 * @module dsh-pi/test/screen
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DISABLE_ALTERNATE_SCROLL,
  ENTER_ALT_SCREEN,
  ENTER_MOUSE_REPORTING,
  EXIT_ALT_SCREEN,
  EXIT_MOUSE_REPORTING,
  HOME_ALT_SCREEN,
  MOUSE_REPORTING_REASSERT_MS,
  RESTORE_ALTERNATE_SCROLL,
  createScreenController,
  stripScrollbackClear,
} from '../src/terminal/screen.ts'
import { resolveTuiConfig } from '../src/terminal/config.ts'

const RESET = '\x1b[0m'
const ENTER_SCREEN = `${ENTER_ALT_SCREEN}${HOME_ALT_SCREEN}`

function fakeTerminal(): { writes: string[], write(data: string): void } {
  const writes: string[] = []
  return {
    writes,
    write(data: string): void {
      writes.push(data)
    },
  }
}

test('fullscreen and a reported wheel are the defaults', () => {
  const resolved = resolveTuiConfig(undefined)
  assert.equal(resolved.fullscreen, true)
  assert.equal(resolved.fullscreenExitTranscript, true)
  assert.equal(resolved.mouseWheel, true)
  assert.equal(resolveTuiConfig({ fullscreen: false }).fullscreen, false)
  assert.equal(resolveTuiConfig({ fullscreenExitTranscript: false }).fullscreenExitTranscript, false)
  assert.equal(resolveTuiConfig({ mouseWheel: false }).mouseWheel, false)
})

test('enter takes the alternate buffer and reports button-drag tracking', () => {
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: true, exitTranscript: true })
  assert.equal(screen.isActive(), false)
  screen.enter()
  screen.enter()
  assert.equal(screen.isActive(), true)
  assert.deepEqual(terminal.writes, [`${ENTER_SCREEN}${ENTER_MOUSE_REPORTING}`])
  // Every notch of the wheel, and nothing that would report a drag or a hover:
  // 1002 feeds the in-app drag selection; hover (1003) is never requested.
  assert.equal(ENTER_MOUSE_REPORTING, '\x1b[?1002h\x1b[?1006h')
  assert.ok(!terminal.writes[0]?.includes('?1003h'))
  assert.ok(!terminal.writes[0]?.includes('?1003h'))
})

test('mouseWheel off leaves the wheel to the terminal and stops alternate scroll', () => {
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: true, exitTranscript: true, mouseWheel: false })
  screen.enter()
  // Without reporting, the terminal's alternate-scroll mode would turn a notch
  // into an arrow key, which the editor would read as command history.
  assert.deepEqual(terminal.writes, [`${ENTER_SCREEN}${DISABLE_ALTERNATE_SCROLL}`])
  screen.leave()
  assert.equal(terminal.writes[1], `${EXIT_MOUSE_REPORTING}${RESET}${RESTORE_ALTERNATE_SCROLL}${EXIT_ALT_SCREEN}`)
})

test('leave restores the normal screen and replays the transcript above the prompt', () => {
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: true, exitTranscript: true })
  screen.enter()
  screen.leave(['first', '\x1b[32msecond\x1b[0m', '', '  '])
  assert.equal(screen.isActive(), false)
  assert.deepEqual(terminal.writes, [
    `${ENTER_SCREEN}${ENTER_MOUSE_REPORTING}`,
    `${EXIT_MOUSE_REPORTING}${RESET}${EXIT_ALT_SCREEN}`,
    `first${RESET}\n\x1b[32msecond\x1b[0m${RESET}\n`,
  ])
  // Idempotent: a second leave (dispose after exit) cannot restore twice.
  const settled = terminal.writes.length
  screen.leave(['again'])
  assert.equal(terminal.writes.length, settled)
})

test('a leave with nothing to replay leaves the restored screen untouched', () => {
  const disabled = fakeTerminal()
  const quiet = createScreenController(disabled, { fullscreen: true, exitTranscript: false })
  quiet.enter()
  quiet.leave(['hidden'])
  assert.deepEqual(disabled.writes, [
    `${ENTER_SCREEN}${ENTER_MOUSE_REPORTING}`,
    `${EXIT_MOUSE_REPORTING}${RESET}${EXIT_ALT_SCREEN}`,
  ])

  const blank = fakeTerminal()
  const blankTranscript = createScreenController(blank, { fullscreen: true, exitTranscript: true })
  blankTranscript.enter()
  blankTranscript.leave(['   ', ''])
  assert.equal(blank.writes.length, 2)

  const absent = fakeTerminal()
  const noTranscript = createScreenController(absent, { fullscreen: true, exitTranscript: true })
  noTranscript.enter()
  noTranscript.leave()
  assert.equal(absent.writes.length, 2)
})

test('inline mode never writes screen-control sequences', () => {
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: false, exitTranscript: true })
  screen.enter()
  assert.equal(screen.isActive(), false)
  screen.leave(['transcript'])
  assert.deepEqual(terminal.writes, [])
})

test('the reported wheel re-asserts the mode so a reattached client keeps scrolling', t => {
  // A multiplexer that restores its own terminal around the client drops the
  // mode without telling the app: the wheel then walks command history (the
  // terminal's alternate-scroll fallback) instead of the transcript.
  t.mock.timers.enable({ apis: ['setInterval'] })
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: true, exitTranscript: true })
  screen.enter()
  assert.equal(terminal.writes.length, 1)

  t.mock.timers.tick(MOUSE_REPORTING_REASSERT_MS)
  assert.deepEqual(terminal.writes.slice(1), [ENTER_MOUSE_REPORTING])

  screen.leave()
  const settled = terminal.writes.length
  t.mock.timers.tick(MOUSE_REPORTING_REASSERT_MS * 3)
  assert.equal(terminal.writes.length, settled)

  // Re-entering owns the wheel again, so the timer starts over.
  screen.enter()
  t.mock.timers.tick(MOUSE_REPORTING_REASSERT_MS)
  assert.equal(terminal.writes.filter(write => write === ENTER_MOUSE_REPORTING).length, 2)
})

test('a channel that does not report the wheel never starts a timer', t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: true, exitTranscript: true, mouseWheel: false })
  screen.enter()
  t.mock.timers.tick(MOUSE_REPORTING_REASSERT_MS * 5)
  assert.deepEqual(terminal.writes, [`${ENTER_SCREEN}${DISABLE_ALTERNATE_SCROLL}`])
})

test('stripScrollbackClear drops only the renderer scrollback clear', () => {
  assert.equal(stripScrollbackClear('\x1b[2J\x1b[H\x1b[3Jbody'), '\x1b[2J\x1b[Hbody')
  assert.equal(stripScrollbackClear('plain'), 'plain')
  assert.equal(stripScrollbackClear('\x1b[3J\x1b[3J'), '')
})
