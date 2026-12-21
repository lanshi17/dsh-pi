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

test('the shipped profile disables DSH HMR so edits and updates wait for a new session', () => {
  const doc = parseDocument(readFileSync(PATCH, 'utf8'), {
    prettyErrors: false,
    customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: (value: string) => ({ __jsExpr: value }) }],
  })
  assert.deepEqual(doc.errors, [])
  const rows = doc.toJS() as Array<Record<string, unknown>>
  const hmr = rows.filter(row => row !== null && typeof row === 'object' && row['id'] === 'hmr')
  assert.deepEqual(hmr, [{ id: 'hmr', disabled: true }])
})
