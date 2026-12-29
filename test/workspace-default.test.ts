/**
 * User-home, `/root`, and `/` launches pick `<dir>/tmp` as the fresh-session
 * workspace; project directories, including Git repository roots, keep theirs.
 * @module dsh-pi/test/workspace-default
 */

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  defaultSessionWorkspace,
  prepareSessionWorkspace,
  TMP_WORKSPACE_DIR,
  usesTmpWorkspace,
} from '../src/shared/config/workspace-default.ts'

test('the user directory defaults new sessions to its tmp directory', t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-workspace-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  assert.equal(usesTmpWorkspace(home, home), true)
  assert.equal(defaultSessionWorkspace(home, home), join(home, TMP_WORKSPACE_DIR))
  assert.equal(defaultSessionWorkspace(join(home, 'nested'), home), join(home, 'nested'))
})

test('POSIX root directories default new sessions to their tmp directory', () => {
  if (process.platform === 'win32') return
  const home = '/home/tester'
  assert.equal(defaultSessionWorkspace('/root', home), join('/root', TMP_WORKSPACE_DIR))
  assert.equal(defaultSessionWorkspace('/', home), join('/', TMP_WORKSPACE_DIR))
})

test('repository roots and ordinary directories keep their workspace', t => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-workspace-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const home = join(root, 'home')
  mkdirSync(home)
  const repo = join(root, 'repo')
  mkdirSync(join(repo, '.git'), { recursive: true })
  assert.equal(defaultSessionWorkspace(repo, home), repo)
  assert.equal(prepareSessionWorkspace(repo, home), repo)
  assert.equal(existsSync(join(repo, 'tmp')), false)

  const plain = join(root, 'plain')
  mkdirSync(plain)
  assert.equal(prepareSessionWorkspace(plain, home), plain)
  assert.equal(existsSync(join(plain, 'tmp')), false)
})

test('preparing a default workspace creates tmp at the user directory', t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-workspace-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  assert.equal(prepareSessionWorkspace(home, home), join(home, TMP_WORKSPACE_DIR))
  assert.equal(existsSync(join(home, 'tmp')), true)
})
