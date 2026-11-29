import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PanelSnapshotLike } from '../src/contracts.js'
import {
  buildHubLines,
  compactHubLabel,
  formatDuration,
  statusGlyph,
  statusTone,
  truncate,
} from '../src/tui/panel.js'

const NOW = 1_000_000

function snapshot(): PanelSnapshotLike {
  return {
    sessionId: 's-1',
    cwd: '/work',
    lang: 'en',
    working: true,
    spinnerMode: 'working',
    version: 3,
    todos: [],
    backgroundJobs: [
      { id: 'bg-1', kind: 'bash', label: 'bun test', status: 'running', progress: '70%', startedAt: NOW - 65_000 },
      { id: 'bg-2', kind: 'bash', label: 'lint', status: 'completed', startedAt: NOW - 10_000 },
    ],
    subagents: [
      { agentId: 'agent-1', description: 'Map the auth flow', status: 'running', mode: 'scout', model: 'deepseek-v4', startedAt: NOW - 12_000 },
      { agentId: 'agent-2', description: 'Write the migration', status: 'completed', startedAt: NOW - 90_000, completedAt: NOW - 30_000 },
    ],
    attention: { approvals: 1, questions: 0 },
  }
}

test('Hub lines include the header, attention, agents, jobs and footer', () => {
  const text = buildHubLines(snapshot(), NOW, 80, () => 3).map(line => line.text).join('\n')
  assert.match(text, /π Pi Hub/u)
  assert.match(text, /working · 2 agents \(1 live\) · 2 jobs/u)
  assert.match(text, /1 item waiting for you/u)
  assert.match(text, /Agents \(2\)/u)
  assert.match(text, /● Map the auth flow · deepseek-v4 · 12s/u)
  assert.match(text, /✓ Write the migration · 1m/u)
  assert.match(text, /Jobs \(2\)/u)
  assert.match(text, /● bg-1 bun test · 70% · 1m/u)
  assert.match(text, /✓ bg-2 lint · 10s/u)
  assert.match(text, /rules 3 · \/pi rules · \/pi help/u)
})

test('Hub handles an empty session and compact labels', () => {
  const empty = { ...snapshot(), working: false, subagents: [], backgroundJobs: [], attention: { approvals: 0, questions: 0 } }
  const text = buildHubLines(empty, NOW, 80, () => 0).map(line => line.text).join('\n')
  assert.match(text, /No subagents or background jobs/u)
  assert.match(text, /idle · 0 agents · 0 jobs/u)
  assert.equal(compactHubLabel(snapshot(), () => 3), 'π 2 live · 3r')
})

test('durations, glyphs and truncation are stable', () => {
  assert.equal(formatDuration(60_000), '1m')
  assert.equal(formatDuration(-1), '0s')
  assert.equal(statusGlyph('running'), '●')
  assert.equal(statusGlyph('completed'), '✓')
  assert.equal(statusGlyph('failed'), '✗')
  assert.equal(statusTone('running'), 'warning')
  assert.equal(statusTone('completed'), 'success')
  assert.equal(statusTone('failed'), 'error')
  assert.equal(truncate('abcdef', 4), 'abc…')
  assert.equal(truncate('你好世界', 5), '你好…')
})
