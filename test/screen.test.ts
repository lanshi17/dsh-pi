/**
 * Screen ownership: fullscreen takes only the alternate buffer and never
 * requests mouse reporting, so selection, copy/paste and wheel behavior stay
 * with the terminal, tmux or shpool. The controller only writes control
 * sequences, so a fake terminal pins the exact byte stream the real one needs:
 * the alternate buffer so the shell's screen and scrollback come back
 * untouched, and the paired restore on every exit path.
 *
 * @module dsh-pi/test/screen
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ENTER_ALT_SCREEN,
  EXIT_ALT_SCREEN,
  HOME_ALT_SCREEN,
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

test('inline sessions leave scrollback live and fullscreen can opt into exit replay', () => {
  assert.equal(resolveTuiConfig(undefined).fullscreen, false)
  const resolved = resolveTuiConfig({ fullscreen: true })
  assert.equal(resolved.fullscreen, true)
  assert.equal(resolved.fullscreenExitTranscript, true)
  assert.equal(resolveTuiConfig({ fullscreenExitTranscript: false }).fullscreenExitTranscript, false)
})

test('enter takes only the alternate buffer and never requests mouse reporting', () => {
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: true, exitTranscript: true })
  assert.equal(screen.isActive(), false)
  screen.enter()
  screen.enter()
  assert.equal(screen.isActive(), true)
  assert.deepEqual(terminal.writes, [ENTER_SCREEN])
  const entered = terminal.writes[0] ?? ''
  for (const mode of ['?1000h', '?1002h', '?1003h', '?1006h', '?1007l']) {
    assert.equal(entered.includes(mode), false, `${mode} must never be written`)
  }
})

test('leave restores the normal screen and replays the transcript above the prompt', () => {
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: true, exitTranscript: true })
  screen.enter()
  screen.leave(['first', '\x1b[32msecond\x1b[0m', '', '  '])
  assert.equal(screen.isActive(), false)
  assert.deepEqual(terminal.writes, [
    ENTER_SCREEN,
    `${RESET}${EXIT_ALT_SCREEN}`,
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
  assert.deepEqual(disabled.writes, [ENTER_SCREEN, `${RESET}${EXIT_ALT_SCREEN}`])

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

test('stripScrollbackClear drops only the renderer scrollback clear', () => {
  assert.equal(stripScrollbackClear('\x1b[2J\x1b[H\x1b[3Jbody'), '\x1b[2J\x1b[Hbody')
  assert.equal(stripScrollbackClear('plain'), 'plain')
  assert.equal(stripScrollbackClear('\x1b[3J\x1b[3J'), '')
})
