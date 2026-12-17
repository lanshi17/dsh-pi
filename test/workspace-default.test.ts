/**
 * Repository-root launches pick `<root>/tmp` as the fresh-session workspace;
 * explicit workspaces and ordinary directories keep their directory.
 * @module dsh-pi/test/workspace-default
 */

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  defaultSessionWorkspace,
  isRepositoryRoot,
  prepareSessionWorkspace,
  REPOSITORY_TMP_DIR,
} from '../src/workspace-default.ts'

test('a repository root defaults new sessions to its tmp directory', t => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-workspace-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, '.git'))
  assert.equal(isRepositoryRoot(root), true)
  assert.equal(defaultSessionWorkspace(root), join(root, REPOSITORY_TMP_DIR))
  assert.equal(defaultSessionWorkspace(join(root, 'nested')), join(root, 'nested'))
})

test('a worktree .git file still marks a repository root', t => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-workspace-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  writeFileSync(join(root, '.git'), 'gitdir: ../main/.git/worktrees/w\n')
  assert.equal(isRepositoryRoot(root), true)
  assert.equal(defaultSessionWorkspace(root), join(root, REPOSITORY_TMP_DIR))
})

test('preparing a default workspace creates tmp only at a repository root', t => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-workspace-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const plain = join(root, 'plain')
  mkdirSync(plain)
  assert.equal(prepareSessionWorkspace(plain), plain)
  assert.equal(existsSync(join(plain, 'tmp')), false)

  mkdirSync(join(root, 'repo'))
  mkdirSync(join(root, 'repo', '.git'))
  assert.equal(prepareSessionWorkspace(join(root, 'repo')), join(root, 'repo', 'tmp'))
  assert.equal(existsSync(join(root, 'repo', 'tmp')), true)
})
