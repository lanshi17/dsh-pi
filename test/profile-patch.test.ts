/**
 * Regression: profile and package changes must never hot-replace a running
 * dsh-pi terminal. The shipped bundle patch disables DSH profile HMR; only a
 * new session reads changed profile configuration or linked package files.
 * @module dsh-pi/test/profile-patch
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { parseDocument } from 'yaml'

const PATCH = fileURLToPath(new URL('../cordis.patch.yml', import.meta.url))
const HEADLESS_PATCH = fileURLToPath(new URL('../bin/headless.patch.yml', import.meta.url))
const ACP_PATCH = fileURLToPath(new URL('../bin/acp.patch.yml', import.meta.url))

function rowsFor(path: string): Array<Record<string, unknown>> {
  const doc = parseDocument(readFileSync(path, 'utf8'), {
    prettyErrors: false,
    customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: (value: string) => ({ __jsExpr: value }) }],
  })
  assert.deepEqual(doc.errors, [])
  return doc.toJS() as Array<Record<string, unknown>>
}

test('the shipped profile disables DSH HMR so edits and updates wait for a new session', () => {
  const rows = rowsFor(PATCH)
  const hmr = rows.filter(row => row !== null && typeof row === 'object' && row['id'] === 'hmr')
  assert.deepEqual(hmr, [{ id: 'hmr', disabled: true }])
})

test('every dsh-pi surface reuses the host stale-todo reminder to sync plan progress', () => {
  const expected = [{
    id: 'tool-todo',
    config: {
      allowParallelInProgress: true,
      reminder: { enabled: true, intervalSteps: 24 },
    },
  }]
  for (const path of [PATCH, HEADLESS_PATCH, ACP_PATCH]) {
    const todo = rowsFor(path).filter(row => row !== null && typeof row === 'object' && row['id'] === 'tool-todo')
    assert.deepEqual(todo, expected, path)
  }
})
