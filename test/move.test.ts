/**
 * `/move` target resolution: expansion, validation and same-directory refusal.
 * @module dsh-pi/test/move
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expandMoveHome, resolveMoveTarget, type MoveFs } from '../src/terminal/chat/workspace/move.ts'

function fsOf(entries: Record<string, 'dir' | 'file'>): MoveFs {
  return {
    exists: path => Object.hasOwn(entries, path),
    isDirectory: path => entries[path] === 'dir',
  }
}

const cwd = '/work/project'
const home = '/home/u'

test('expandMoveHome expands only a leading tilde', () => {
  assert.equal(expandMoveHome('~', home), home)
  assert.equal(expandMoveHome('~/src', home), '/home/u/src')
  assert.equal(expandMoveHome('/abs/~x', home), '/abs/~x')
  assert.equal(expandMoveHome('relative', home), 'relative')
})

test('a relative directory resolves against the workspace', () => {
  const fs = fsOf({ '/work/project/sub': 'dir', '/work/other': 'dir' })
  assert.deepEqual(resolveMoveTarget(cwd, 'sub', fs, home), { target: '/work/project/sub' })
  assert.deepEqual(resolveMoveTarget(cwd, '../other', fs, home), { target: '/work/other' })
  assert.deepEqual(resolveMoveTarget(cwd, '  sub  ', fs, home), { target: '/work/project/sub' })
})

test('absolute and home-relative directories stay as typed', () => {
  const fs = fsOf({ '/srv/repo': 'dir', '/home/u/work': 'dir' })
  assert.deepEqual(resolveMoveTarget(cwd, '/srv/repo', fs, home), { target: '/srv/repo' })
  assert.deepEqual(resolveMoveTarget(cwd, '~/work', fs, home), { target: '/home/u/work' })
  assert.deepEqual(resolveMoveTarget(cwd, '~', fsOf({ '/home/u': 'dir' }), home), { target: '/home/u' })
})

test('missing, non-directory and same-directory targets are refused', () => {
  const fs = fsOf({ '/work/project': 'dir', '/work/project/file.txt': 'file' })
  assert.match((resolveMoveTarget(cwd, '', fs, home) as { error: string }).error, /Usage: \/move <directory>/u)
  assert.match((resolveMoveTarget(cwd, 'missing', fs, home) as { error: string }).error, /does not exist/u)
  assert.match((resolveMoveTarget(cwd, 'file.txt', fs, home) as { error: string }).error, /Not a directory/u)
  assert.match((resolveMoveTarget(cwd, '.', fs, home) as { error: string }).error, /Already in/u)
  assert.match((resolveMoveTarget(cwd, cwd, fs, home) as { error: string }).error, /Already in/u)
})
