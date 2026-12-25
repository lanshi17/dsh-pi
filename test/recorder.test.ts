/**
 * `/record`: asciinema v2 header and event writing.
 * @module dsh-pi/test/recorder
 */

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { ScreenRecorder, castEvent, castHeader } from '../src/terminal/chat/automation/recorder.ts'

test('castHeader and castEvent match the v2 wire format', () => {
  const header = JSON.parse(castHeader(80, 24, '/bin/sh', 'xterm-256color', 1_700_000_000_000)) as Record<string, unknown>
  assert.equal(header['version'], 2)
  assert.equal(header['width'], 80)
  assert.equal(header['height'], 24)
  assert.equal(header['timestamp'], 1_700_000_000)
  assert.deepEqual(header['env'], { SHELL: '/bin/sh', TERM: 'xterm-256color' })
  assert.equal(castEvent(1.5, 'hi'), '[1.5,"o","hi"]\n')
})

test('a recording writes the header, output events and stops idempotently', t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-cast-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  let clock = 1_000
  const recorder = ScreenRecorder.start({ dir, columns: 100, rows: 30, now: () => clock, shell: '/bin/sh', term: 'xterm' })
  assert.match(recorder.path, /\.cast$/u)
  recorder.write('hello')
  clock = 3_500
  recorder.write('world')
  recorder.stop()
  recorder.write('ignored')
  recorder.stop()
  const lines = readFileSync(recorder.path, 'utf8').trim().split('\n')
  assert.equal(lines.length, 3)
  const header = JSON.parse(lines[0]!) as Record<string, unknown>
  assert.equal(header['width'], 100)
  assert.equal(header['height'], 30)
  assert.deepEqual(JSON.parse(lines[1]!), [0, 'o', 'hello'])
  assert.deepEqual(JSON.parse(lines[2]!), [2.5, 'o', 'world'])
})
