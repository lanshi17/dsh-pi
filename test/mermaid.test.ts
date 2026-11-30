/**
 * Mermaid parsing and text rendering: linear chains become boxes and arrows,
 * branches become a node/edge list, unknown directives stay visible.
 * @module dsh-pi/test/mermaid
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { markdownSegments, parseMermaid, renderMermaid } from '../src/terminal/chat/mermaid.ts'

test('a flowchart parses nodes, labels, direction and edges', () => {
  const graph = parseMermaid('graph LR\n  A[Start] --> B{Check}\n  B -->|yes| C[Done]\n')
  assert.equal(graph.direction, 'right')
  assert.deepEqual(graph.nodes, [
    { id: 'A', label: 'Start' },
    { id: 'B', label: 'Check' },
    { id: 'C', label: 'Done' },
  ])
  assert.deepEqual(graph.edges, [
    { from: 'A', to: 'B', arrow: '-->' },
    { from: 'B', to: 'C', label: 'yes', arrow: '-->' },
  ])
})

test('a linear chain renders as boxes with arrows', () => {
  const lines = renderMermaid('flowchart TD\n  A[Start] --> B[Plan]\n  B --> C[Ship]\n')
  assert.ok(lines[0]?.startsWith('┌'))
  assert.ok(lines.some(line => line.includes('Start')))
  assert.ok(lines.some(line => line === '   ↓'))
  assert.ok(lines.some(line => line.includes('Ship')))
})

test('a branch renders as a structured node and edge list', () => {
  const lines = renderMermaid('graph TD\n A[Start] --> B[Left]\n A --> C[Right]\n')
  assert.equal(lines[0], 'nodes:')
  assert.ok(lines.includes('  ● Start (A)'))
  assert.ok(lines.includes('edges:'))
  assert.ok(lines.some(line => line.includes('Start ──▶ Left')))
})

test('unknown directives are preserved as notes', () => {
  const lines = renderMermaid('graph TD\n A --> B\n  plate of shrimp\n')
  assert.ok(lines.some(line => line === '  ? plate of shrimp'))
})

test('markdown segments keep other fences intact', () => {
  const segments = markdownSegments('before\n```mermaid\ngraph TD\nA --> B\n```\nafter\n```js\ncode\n```')
  assert.deepEqual(segments.map(segment => segment.kind), ['markdown', 'mermaid', 'markdown'])
  assert.match(segments[2]?.text ?? '', /```js\ncode\n```/u)
})
