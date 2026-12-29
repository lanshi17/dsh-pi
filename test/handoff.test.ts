/**
 * The launcher handoff file is the only contract between the app and
 * `bin/dsh-pi`; these pin both request shapes and the env read.
 * @module dsh-pi/test/handoff
 */

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { handoffFileFromEnv, writeNewSessionHandoff, writeResumeHandoff, writeUpdateHandoff } from '../src/terminal/chat/session/handoff.ts'

test('a resume request carries the session and its workspace', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-handoff-'))
  try {
    const file = join(dir, 'state', 'handoff.json')
    writeResumeHandoff(file, { id: 'main-session-1' as never, cwd: '/work' })
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
      kind: 'resume',
      id: 'main-session-1',
      cwd: '/work',
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a new-session request carries only the workspace', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-handoff-'))
  try {
    const file = join(dir, 'handoff.json')
    writeNewSessionHandoff(file, '/work')
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { kind: 'new', cwd: '/work' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an update request carries the session, workspace and checked version', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-handoff-'))
  try {
    const file = join(dir, 'handoff.json')
    writeUpdateHandoff(file, { id: 'main-session-1' as never, cwd: '/work', target: '0.18.0-rc.1' })
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
      kind: 'update',
      id: 'main-session-1',
      cwd: '/work',
      target: '0.18.0-rc.1',
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the request-file path is read from the launcher environment only', () => {
  assert.equal(handoffFileFromEnv({}), undefined)
  assert.equal(handoffFileFromEnv({ DSH_PI_HANDOFF_FILE: '  ' }), undefined)
  assert.equal(handoffFileFromEnv({ DSH_PI_HANDOFF_FILE: '/tmp/handoff.json' }), '/tmp/handoff.json')
})
