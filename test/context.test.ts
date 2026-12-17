/**
 * `/context` panel rows: occupancy math, surface composition and the heaviest
 * messages, including the unknown-capacity and empty-session paths.
 * @module dsh-pi/test/context
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { visibleWidth } from '@earendil-works/pi-tui'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { TokenMeasurement } from '@deepseek-ai/dsh-token-meter'
import {
  CONTEXT_DETAIL_ROWS,
  CONTEXT_PREVIEW_CHARS,
  contextRows,
  contextTitle,
  type ContextReport,
} from '../src/terminal/chat/context.ts'
import { setLocale } from '../src/terminal/i18n.ts'

function event(seq: number, type: string, data: Record<string, unknown> = {}): SessionEvent {
  return { seq, type, data, time: 0 } as unknown as SessionEvent
}

type SurfaceNode = TokenMeasurement['nodes'][number]

function node(seq: number, tokens: number): SurfaceNode {
  return { seq, tokens, heuristicTokens: tokens } as unknown as SurfaceNode
}

function measurement(nodes: readonly SurfaceNode[], totalTokens = 42_000): TokenMeasurement {
  return {
    logRevision: 3,
    baseline: { kind: 'usage', tokens: totalTokens, usage: { inputTokens: 20_000, outputTokens: 5_000 } },
    surfaceDeltaTokens: 0,
    totalTokens,
    surfaceTokens: nodes.reduce((sum, node) => sum + node.tokens, 0),
    nodes,
  } as unknown as TokenMeasurement
}

const nodes = [node(1, 10_000), node(2, 12_000), node(3, 18_000)]

function report(overrides: Partial<ContextReport> = {}): ContextReport {
  return {
    measurement: measurement(nodes),
    events: [
      event(1, 'system/message', { message: { content: [{ type: 'text', text: 'You are dsh-pi.' }] } }),
      event(2, 'user/message', { content: [{ type: 'text', text: 'Fix the footer' }] }),
      event(3, 'assistant/message', { turn: 2, message: { content: [{ type: 'text', text: 'The footer now shows tokens' }] } }),
    ],
    window: 100_000,
    tokens: { input: 20_000, output: 5_000, reasoning: 0, cacheRead: 30_000, cacheWrite: 0, webSearch: 0, webFetch: 0, imageSearch: 0, byStep: new Map() },
    model: 'deepseek/deepseek-chat',
    effort: 'high',
    ...overrides,
  }
}

function texts(rows: ReturnType<typeof contextRows>): string[] {
  return rows.map(row => row.text)
}

test('the title reports occupancy, or an explicit unknown window', () => {
  assert.equal(contextTitle(report()), '⬢ Context · 42% used')
  assert.equal(contextTitle(report({ window: undefined })), '⬢ Context · window unknown')
  assert.equal(contextTitle(report({ window: 0 })), '⬢ Context · window unknown')
})

test('the summary rows cover window, composition, cache and route', () => {
  const rows = texts(contextRows(report()))
  assert.match(rows.join('\n'), /^Window\s+100k tokens$/mu)
  assert.match(rows.join('\n'), /^Used\s+42k \(42%\)$/mu)
  assert.match(rows.join('\n'), /^Remaining\s+58k tokens$/mu)
  assert.match(rows.join('\n'), /^Surface\s+40k tokens · 3 messages$/mu)
  assert.match(rows.join('\n'), /^Source\s+provider usage \(reported by the route\)$/mu)
  assert.match(rows.join('\n'), /^System\s+10k · 25%$/mu)
  assert.match(rows.join('\n'), /^Conversation\s+30k · 75%$/mu)
  assert.match(rows.join('\n'), /^Cache\s+60% hit \(30k read · 0 write\)$/mu)
  assert.match(rows.join('\n'), /^Session\s+input 20k · output 5.0k$/mu)
  assert.match(rows.join('\n'), /^Model\s+deepseek\/deepseek-chat \(effort high\)$/mu)
})

test('an unknown window keeps the used total and drops remaining', () => {
  const rows = texts(contextRows(report({ window: undefined })))
  assert.match(rows.join('\n'), /^Window\s+unknown \(the route reports no capacity\)$/mu)
  assert.match(rows.join('\n'), /^Used\s+42k$/mu)
  assert.match(rows.join('\n'), /^Remaining\s+unknown$/mu)
})

test('the heaviest section orders by price and names each message', () => {
  const rows = contextRows(report())
  const start = rows.findIndex(row => row.text.startsWith('Heaviest messages'))
  assert.equal(rows[start]?.text, `Heaviest messages · 3 of 3`)
  const detail = rows.slice(start + 1).map(row => row.text)
  assert.deepEqual(detail, [
    'assistant · turn 2 · 18k tokens · The footer now shows tokens',
    'user · 12k tokens · Fix the footer',
    'system · 10k tokens · You are dsh-pi.',
  ])
  assert.ok(rows.slice(start + 1).every(row => row.selectable === false))
})

test('the detail list caps at the documented row count', () => {
  const many = Array.from({ length: CONTEXT_DETAIL_ROWS + 4 }, (_, index) => node(index + 1, 1_000 + index))
  const rows = contextRows(report({
    measurement: measurement(many),
    events: many.map(node => event(node.seq, 'assistant/message', {
      turn: 1,
      message: { content: [{ type: 'text', text: `message ${String(node.seq)}` }] },
    })),
  }))
  const start = rows.findIndex(row => row.text.startsWith('Heaviest messages'))
  assert.equal(rows[start]?.text, `Heaviest messages · ${String(CONTEXT_DETAIL_ROWS)} of ${String(many.length)}`)
  assert.equal(rows.length - start - 1, CONTEXT_DETAIL_ROWS)
})

test('previews collapse whitespace, escape controls and truncate by character', () => {
  const long = 'x'.repeat(CONTEXT_PREVIEW_CHARS * 3)
  const rows = contextRows(report({
    measurement: measurement([node(1, 100)]),
    events: [event(1, 'user/message', {
      content: [{ type: 'text', text: `line one\nline\ttwo \u001B[31mred\u001B[0m ${long}` }],
    })],
  }))
  const detail = rows.at(-1)?.text ?? ''
  assert.match(detail, /^user · 100 tokens · line one line two \\x1b\[31mred\\x1b\[0m x+…$/u)
  const preview = detail.slice(detail.indexOf(' · line one') + 3)
  assert.equal([...preview].length, CONTEXT_PREVIEW_CHARS)
  assert.ok(!detail.includes('\u001B'))
})

test('an empty surface states it instead of listing nothing', () => {
  const rows = contextRows(report({ measurement: measurement([]), events: [], window: 100_000 }))
  assert.equal(rows.at(-1)?.text, 'No messages on the surface yet.')
  assert.equal(rows.find(row => row.text.startsWith('Heaviest messages'))?.text, 'Heaviest messages · 0 of 0')
})

test('the estimated and empty baselines are named', () => {
  const estimated = measurement(nodes)
  const estimatedRows = texts(contextRows(report({
    measurement: { ...estimated, baseline: { kind: 'estimated', tokens: 42_000 } } as unknown as TokenMeasurement,
  })))
  assert.match(estimatedRows.join('\n'), /^Source\s+heuristic estimate \(no provider usage yet\)$/mu)
  const none = texts(contextRows(report({
    measurement: { ...estimated, baseline: { kind: 'none', tokens: 0 } } as unknown as TokenMeasurement,
  })))
  assert.match(none.join('\n'), /^Source\s+no baseline yet$/mu)
})

test('a single surface message is not pluralized', () => {
  const rows = texts(contextRows(report({
    measurement: measurement([node(1, 100)]),
    events: [event(1, 'user/message', { content: [{ type: 'text', text: 'hello' }] })],
  })))
  assert.match(rows.join('\n'), /^Surface\s+100 tokens · 1 message$/mu)
})

test('Chinese locale localizes title, summary rows, and aligns CJK labels by display width', () => {
  setLocale('zh')
  try {
    assert.equal(contextTitle(report()), '⬢ 上下文 · 已用 42%')
    assert.equal(contextTitle(report({ window: undefined })), '⬢ 上下文 · 窗口未知')
    const rows = texts(contextRows(report()))
    const windowRow = rows.find(line => line.startsWith('窗口容量')) ?? ''
    const modelRow = rows.find(line => line.startsWith('模型')) ?? ''
    assert.ok(windowRow.includes('100k tokens'))
    assert.ok(modelRow.includes('deepseek/deepseek-chat（推理档位 high）'))
    assert.equal(
      visibleWidth(windowRow.slice(0, windowRow.indexOf('100k'))),
      visibleWidth(modelRow.slice(0, modelRow.indexOf('deepseek'))),
    )
    assert.ok(rows.includes('最重消息 · 前 3 / 共 3 条'))
    const emptyRows = texts(contextRows(report({ measurement: measurement([]), events: [] })))
    assert.equal(emptyRows.at(-1), '当前暂无表面消息。')
  } finally {
    setLocale('en')
  }
})
