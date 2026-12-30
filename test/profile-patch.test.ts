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
const SDK_PATCH = fileURLToPath(new URL('../bin/sdk.patch.yml', import.meta.url))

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
  for (const path of [PATCH, HEADLESS_PATCH, ACP_PATCH, SDK_PATCH]) {
    const todo = rowsFor(path).filter(row => row !== null && typeof row === 'object' && row['id'] === 'tool-todo')
    assert.deepEqual(todo, expected, path)
  }
})

test('every shipped dsh-pi profile disables the host remote session-telemetry upload by default', () => {
  for (const path of [PATCH, HEADLESS_PATCH, ACP_PATCH, SDK_PATCH]) {
    const rows = rowsFor(path)
    assert.deepEqual(rows.filter(row => row['id'] === 'session-telemetry-otel'), [
      { id: 'session-telemetry-otel', disabled: true },
    ], path)
  }
})

test('the SDK profile mounts the host row, SQLite stores and shared skill roots', () => {
  const rows = rowsFor(SDK_PATCH)
  assert.ok(rows.some(row => row['id'] === 'session-persistence-jsonl' && row['disabled'] === true))
  assert.ok(rows.some(row => row['id'] === 'credentials' && row['disabled'] === true))
  const inserted = rows.flatMap(row => Array.isArray(row['insert']) ? row['insert'] as Record<string, unknown>[] : [])
  const ids = inserted.map(row => row['id'])
  assert.ok(ids.includes('dsh-pi-sessions'))
  assert.ok(ids.includes('dsh-pi-credentials'))
  const host = inserted.find(row => row['id'] === 'dsh-pi')
  assert.deepEqual(host?.['config'], { persona: true, rules: true, skills: true })
  assert.equal(host?.['name'], '../lib/types/app/index.js')
  assert.ok(rows.some(row => row['id'] === 'skill-filesystem'))
  assert.ok(rows.some(row => row['id'] === 'web'))
})

test('every shipped profile defaults fresh sessions to danger-full-access without approval prompts', () => {
  for (const path of [PATCH, HEADLESS_PATCH, ACP_PATCH, SDK_PATCH]) {
    const rows = rowsFor(path)
    const sandbox = rows.find(row => row['id'] === 'sandbox-policy')
    const approval = rows.find(row => row['id'] === 'approval')
    assert.ok(sandbox, `missing sandbox-policy in ${path}`)
    assert.ok(approval, `missing approval in ${path}`)
    const sandboxConfig = sandbox['config'] as Record<string, unknown>
    const approvalConfig = approval['config'] as Record<string, unknown>
    assert.match(JSON.stringify(sandboxConfig['mode']), /DSH_PERMISSION_MODE.*danger-full-access/u, path)
    assert.match(JSON.stringify(sandboxConfig['workspaceRoot']), /process\.cwd\(\)/u, path)
    assert.match(JSON.stringify(approvalConfig['policy']), /DSH_PERMISSION_MODE.*danger-full-access.*never.*ask/u, path)
    if (path === HEADLESS_PATCH) {
      assert.deepEqual(sandbox['inject'], ['headlessStartup'])
      assert.match(JSON.stringify(sandboxConfig['additionalWritableRoots']), /headlessStartup\.additionalWritableRoots/u)
    }
  }
})
