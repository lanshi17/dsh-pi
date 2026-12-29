/**
 * Fullscreen pins the prompt independently of opt-in mouse tracking.
 *
 * @module dsh-pi/test/screen
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ENTER_ALT_SCREEN,
  EXIT_ALT_SCREEN,
  ScrollbackSafeTerminal,
  createScreenController,
  isDetachedTtyError,
  stripScrollbackClear,
} from '../src/terminal/core/screen.ts'
import { resolveTuiConfig } from '../src/terminal/core/config.ts'

const RESET = '\x1b[0m'
const CLEAR_SCREEN = '\x1b[2J\x1b[H'
const ENTER_SCREEN = `${ENTER_ALT_SCREEN}${CLEAR_SCREEN}`
const LEAVE_SCREEN = `${RESET}${EXIT_ALT_SCREEN}`
const TRACK = '\x1b[?1006h\x1b[?1002h'
const RELEASE = '\x1b[?1002l\x1b[?1006l'

function fakeTerminal(): { writes: string[], write(data: string): void } {
  const writes: string[] = []
  return {
    writes,
    write(data: string): void {
      writes.push(data)
    },
  }
}

test('native scrollback is the default and fullscreen remains available', () => {
  assert.equal(resolveTuiConfig({ fullscreen: true }).fullscreen, true)
  const resolved = resolveTuiConfig(undefined)
  assert.equal(resolved.fullscreen, false)
  assert.equal(resolved.autoPreview, true)
  assert.equal(resolved.fullscreenExitTranscript, true)
  assert.equal(resolveTuiConfig({ fullscreenExitTranscript: false }).fullscreenExitTranscript, false)
  assert.equal(resolveTuiConfig({ autoPreview: false }).autoPreview, false)
})

test('fullscreen leaves the mouse with the terminal across redraw and resume by default', () => {
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: true, exitTranscript: true })
  assert.equal(screen.isActive(), false)
  screen.enter()
  screen.enter()
  screen.refreshPointer()
  assert.equal(screen.isActive(), true)
  assert.deepEqual(terminal.writes, [ENTER_SCREEN])
  screen.leave()
  screen.enter()
  screen.refreshPointer()
  screen.leave()
  assert.deepEqual(terminal.writes, [ENTER_SCREEN, LEAVE_SCREEN, ENTER_SCREEN, LEAVE_SCREEN])
})

test('reattaching a client restores mouse modes without clearing the display or entering twice', () => {
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: true, mouseTracking: true, exitTranscript: false })
  screen.refreshPointer()
  screen.enter()
  screen.refreshPointer()
  screen.leave()
  screen.refreshPointer()
  assert.deepEqual(terminal.writes, [ENTER_SCREEN + TRACK, TRACK, RELEASE + LEAVE_SCREEN])
})

test('leave restores the normal screen and replays the transcript above the prompt', () => {
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: true, exitTranscript: true })
  screen.enter()
  screen.leave(['first', '\x1b[32msecond\x1b[0m', '', '  '])
  assert.equal(screen.isActive(), false)
  assert.deepEqual(terminal.writes, [
    ENTER_SCREEN,
    LEAVE_SCREEN,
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
  assert.deepEqual(disabled.writes, [ENTER_SCREEN, LEAVE_SCREEN])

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

test('inline clears visible cells and saved lines on startup but not on resume', () => {
  const terminal = fakeTerminal()
  const screen = createScreenController(terminal, { fullscreen: false, mouseTracking: true, exitTranscript: true })
  screen.enter()
  screen.refreshPointer()
  assert.equal(screen.isActive(), false)
  screen.leave(['transcript'])
  screen.enter()
  screen.leave()
  assert.deepEqual(terminal.writes, [CLEAR_SCREEN + '\x1b[3J'])
})

test('stripScrollbackClear drops only the renderer scrollback clear', () => {
  assert.equal(stripScrollbackClear('\x1b[2J\x1b[H\x1b[3Jbody'), '\x1b[2J\x1b[Hbody')
  assert.equal(stripScrollbackClear('plain'), 'plain')
  assert.equal(stripScrollbackClear('\x1b[3J\x1b[3J'), '')
})

test('teardown tolerates detached TTY EIO/EPIPE errors without crashing', () => {
  const eio = Object.assign(new Error('setRawMode EIO'), { code: 'EIO' })
  assert.equal(isDetachedTtyError(eio), true)
  assert.equal(isDetachedTtyError(Object.assign(new Error('closed'), { code: 'EPIPE' })), true)
  assert.equal(isDetachedTtyError(new Error('other')), false)

  let writes = 0
  const failingTerminal = {
    write(): void {
      writes += 1
      if (writes > 1) throw eio
    },
  }
  const screen = createScreenController(failingTerminal, { fullscreen: true, exitTranscript: true })
  screen.enter()
  assert.doesNotThrow(() => { screen.leave(['line']) })
  assert.equal(screen.isActive(), false)

  const terminal = new ScrollbackSafeTerminal()
  const original = process.stdin.setRawMode
  Object.defineProperty(process.stdin, 'setRawMode', {
    configurable: true,
    writable: true,
    value: () => { throw eio },
  })
  try {
    assert.doesNotThrow(() => { terminal.stop() })
  } finally {
    if (original === undefined) Reflect.deleteProperty(process.stdin, 'setRawMode')
    else Object.defineProperty(process.stdin, 'setRawMode', { configurable: true, writable: true, value: original })
  }
})
