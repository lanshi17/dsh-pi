/**
 * Alternate-screen ownership: entry, restore and the exit replay are pure
 * terminal writes, so a fake terminal pins the exact byte stream the real one
 * needs. The config defaults are covered here too: they are what makes
 * fullscreen the shipped behaviour.
 *
 * @module dsh-pi/test/screen
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ENTER_ALT_SCREEN,
  ENTER_MOUSE_REPORTING,
  EXIT_ALT_SCREEN,
  EXIT_MOUSE_REPORTING,
  HOME_ALT_SCREEN,
  createScreenController,
} from '../src/terminal/screen.ts'
import { resolveTuiConfig } from '../src/terminal/config.ts'

function fakeTerminal(): { writes: string[], write(data: string): void } {
  const writes: string[] = []
  return {
    writes,
    write(data: string): void {
      writes.push(data)
    },
  }
}

test('fullscreen is the default screen mode', () => {
  const resolved = resolveTuiConfig(undefined)
  assert.equal(resolved.fullscreen, true)
  assert.equal(resolved.fullscreenExitTranscript, true)
  assert.equal(resolveTuiConfig({ fullscreen: false }).fullscreen, false)
  assert.equal(resolveTuiConfig({ fullscreenExitTranscript: false }).fullscreenExitTranscript, false)
})

test('enter owns the alternate screen exactly once', () => {
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: true, exitTranscript: true })
  assert.equal(screen.isActive(), false)
  screen.enter()
  screen.enter()
  assert.equal(screen.isActive(), true)
  assert.deepEqual(terminal.writes, [`${ENTER_ALT_SCREEN}${HOME_ALT_SCREEN}${ENTER_MOUSE_REPORTING}`])
})

test('leave restores the normal screen and replays the transcript above the prompt', () => {
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: true, exitTranscript: true })
  screen.enter()
  screen.leave(['first', '\x1b[32msecond\x1b[0m', '', '  '])
  assert.equal(screen.isActive(), false)
  assert.deepEqual(terminal.writes, [
    `${ENTER_ALT_SCREEN}${HOME_ALT_SCREEN}${ENTER_MOUSE_REPORTING}`,
    `${EXIT_MOUSE_REPORTING}${EXIT_ALT_SCREEN}`,
    'first\x1b[0m\n\x1b[32msecond\x1b[0m\x1b[0m\n',
  ])
  // Idempotent: a second leave (dispose after exit) cannot restore twice.
  screen.leave(['again'])
  assert.equal(terminal.writes.length, 3)
})

test('exitTranscript off, no transcript, or an empty one leaves the shell untouched', () => {
  const off = fakeTerminal()
  const silent = createScreenController(off, { fullscreen: true, exitTranscript: false })
  silent.enter()
  silent.leave(['hidden'])
  assert.deepEqual(off.writes, [`${ENTER_ALT_SCREEN}${HOME_ALT_SCREEN}${ENTER_MOUSE_REPORTING}`, `${EXIT_MOUSE_REPORTING}${EXIT_ALT_SCREEN}`])

  const absent = fakeTerminal()
  const noTranscript = createScreenController(absent, { fullscreen: true, exitTranscript: true })
  noTranscript.enter()
  noTranscript.leave()
  assert.deepEqual(absent.writes, [`${ENTER_ALT_SCREEN}${HOME_ALT_SCREEN}${ENTER_MOUSE_REPORTING}`, `${EXIT_MOUSE_REPORTING}${EXIT_ALT_SCREEN}`])

  const blank = fakeTerminal()
  const blankTranscript = createScreenController(blank, { fullscreen: true, exitTranscript: true })
  blankTranscript.enter()
  blankTranscript.leave(['   ', ''])
  assert.deepEqual(blank.writes, [`${ENTER_ALT_SCREEN}${HOME_ALT_SCREEN}${ENTER_MOUSE_REPORTING}`, `${EXIT_MOUSE_REPORTING}${EXIT_ALT_SCREEN}`])
})

test('inline mode never writes screen-control sequences', () => {
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: false, exitTranscript: true })
  screen.enter()
  assert.equal(screen.isActive(), false)
  screen.leave(['transcript'])
  assert.deepEqual(terminal.writes, [])
})

test('mouse reporting rides with the alternate screen only', () => {
  const fullscreen = fakeTerminal()
  const screen = createScreenController(fullscreen, { fullscreen: true, exitTranscript: true })
  screen.enter()
  assert.match(fullscreen.writes[0] ?? '', /\x1b\[\?1000h\x1b\[\?1002h\x1b\[\?1006h/u, 'wheel and drag reports reach the app')
  screen.leave()
  assert.match(fullscreen.writes[1] ?? '', /\x1b\[\?1006l\x1b\[\?1002l\x1b\[\?1000l/u, 'the shell gets its wheel and selection back')

  // Inline mode keeps the terminal's own scrollback and selection untouched.
  const inline = fakeTerminal()
  const noScreen = createScreenController(inline, { fullscreen: false, exitTranscript: true })
  noScreen.enter()
  assert.deepEqual(inline.writes, [])
})
