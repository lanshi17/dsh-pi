import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SceneChannelLike, SceneDescriptorLike } from '../src/contracts.js'
import { buildStatsLines, formatTokens, registerStatsScene, SCENE_ID } from '../src/tui/stats.js'

function channel(overrides: Partial<SceneChannelLike> = {}): SceneChannelLike {
  return {
    version: 3,
    subscribe: () => () => {},
    cwd: '/work/repo',
    displayCwd: '/work/repo',
    gitBranch: 'main',
    working: true,
    modelDisplay: 'deepseek/deepseek-v4',
    reasoningEffort: 'high',
    tokens: { input: 12_300, output: 4_500, cacheRead: 8_100, cacheWrite: 2_000 },
    contextOccupancy: { usedTokens: 46_800, contextWindow: 200_000 },
    activeToolCount: 2,
    tps: 12.34,
    subagents: [{ status: 'running' }, { status: 'completed' }],
    backgroundJobs: [{ status: 'running' }, { status: 'completed' }],
    goal: { objective: 'Ship the Pi dashboard', phase: 'active', roundsStarted: 3, maxGoalRounds: 8, budget: { tokensUsed: 12_000, tokenBudget: 100_000, timeUsedSeconds: 90 } },
    mode: { id: 'default', label: 'Standard', plan: true, sandbox: 'workspace-write', approval: 'ask' },
    compaction: { phase: 'summary', outputChars: 2_400, startedAt: 1 },
    contextBreakdown: { systemTokens: 12_000, toolsTokens: 8_000, messageTokens: 26_800 },
    todos: [{ status: 'completed' }, { status: 'pending' }],
    lastUsage: { input: 1_200, output: 400, cacheRead: 800, cacheWrite: 0, at: 1 },
    costReport: { currency: 'USD', amount: 0.1234, source: 'backend' },
    turnOutcome: 'completed',
    turnUsage: { input: 1_200, output: 400, cacheRead: 800, cacheWrite: 0, retries: 1, durationMs: 2_300, model: 'deepseek-v4' },
    ...overrides,
  }
}

test('formats tokens compactly', () => {
  assert.equal(formatTokens(0), '0')
  assert.equal(formatTokens(999), '999')
  assert.equal(formatTokens(1_500), '1.5k')
  assert.equal(formatTokens(2_500_000), '2.5M')
})

test('builds the live session dashboard', () => {
  const lines = buildStatsLines(channel(), 100)
  const text = lines.map(line => line.text).join('\n')
  assert.match(text, /π Pi Session/u)
  assert.match(text, /working · 2 tools · 12\.3 tps/u)
  assert.match(text, /deepseek\/deepseek-v4 · effort high/u)
  assert.match(text, /\/work\/repo · main/u)
  assert.match(text, /in 12\.3k · out 4\.5k · cache 8\.1kr\/2\.0kw/u)
  assert.match(text, /46\.8k \/ 200\.0k \(23\.4%\)/u)
  assert.match(text, /in 1\.2k · out 400 · cache 800r\/0w · 2s · 1 retries · deepseek-v4/u)
  assert.match(text, /0\.1234 USD · backend/u)
  assert.match(text, /outcome completed/u)
  assert.match(text, /agents 2 \(1 live\) · jobs 2 \(1 live\)/u)
  assert.match(text, /mode Standard · plan · workspace-write · approval ask/u)
  assert.match(text, /compacting summary · 2\.4k chars/u)
  assert.match(text, /system 12\.0k · tools 8\.0k · messages 26\.8k/u)
  assert.match(text, /goal active · 3\/8/u)
  assert.match(text, /budget 12\.0k\/100\.0k tokens · 90s/u)
  assert.match(text, /Ship the Pi dashboard/u)
  assert.match(text, /todos 1\/2 done/u)
  assert.match(text, /Esc \/ q close/u)
})

test('handles a sparse or idle session and truncates to the terminal', () => {
  const lines = buildStatsLines(channel({
    working: false,
    modelDisplay: undefined,
    reasoningEffort: undefined,
    activeToolCount: 0,
    tps: undefined,
    tokens: undefined,
    contextOccupancy: undefined,
    lastUsage: undefined,
    costReport: undefined,
    turnOutcome: undefined,
    turnUsage: undefined,
    subagents: [],
    backgroundJobs: [],
    goal: undefined,
    mode: undefined,
    compaction: undefined,
    contextBreakdown: undefined,
    todos: [],
  }), 40)
  const text = lines.map(line => line.text).join('\n')
  assert.match(text, /idle/u)
  assert.match(text, /\(default route\)/u)
  assert.doesNotMatch(text, /Tokens/u)
  assert.doesNotMatch(text, /Context/u)
  assert.doesNotMatch(text, /Cost/u)
  assert.doesNotMatch(text, /Last turn/u)
  assert.doesNotMatch(text, /compacting/u)
  assert.doesNotMatch(text, /mode /u)
  assert.match(text, /agents 0 · jobs 0/u)
  for (const line of lines) assert.ok(line.text.length <= 38, `line is too wide: ${line.text}`)

  const empty = buildStatsLines({ version: 0, subscribe: () => () => {} }, 80)
  const emptyText = empty.map(line => line.text).join('\n')
  assert.match(emptyText, /\(default route\)/u)
  assert.match(emptyText, /Workspace\n  \(unknown\)/u)
})

test('registers and opens the stats scene with one disposable handle', () => {
  const descriptors: SceneDescriptorLike[] = []
  const opened: string[] = []
  const service = {
    register(descriptor: SceneDescriptorLike) {
      descriptors.push(descriptor)
      return () => {
        const index = descriptors.indexOf(descriptor)
        if (index !== -1) descriptors.splice(index, 1)
      }
    },
    open(id: string) {
      opened.push(id)
      return true
    },
  }
  const handle = registerStatsScene(service, {})
  assert.ok(handle)
  assert.equal(descriptors.length, 1)
  assert.equal(descriptors[0]?.id, SCENE_ID)
  assert.equal(descriptors[0]?.title, 'Pi Session')
  assert.equal(handle.open(), true)
  assert.deepEqual(opened, [SCENE_ID])
  handle.dispose()
  assert.equal(descriptors.length, 0)
  assert.equal(handle.open(), false)

  const refused = registerStatsScene({
    register() {
      throw new Error('scene registry closed')
    },
    open: () => false,
  }, {})
  assert.equal(refused, undefined)
})

test('malformed cost fields render as placeholders instead of throwing', () => {
  const lines = buildStatsLines(channel({
    costReport: { currency: undefined, amount: Number.NaN, source: undefined } as unknown as { currency: string; amount: number; source: string },
  }), 80)
  const text = lines.map(line => line.text).join('\n')
  assert.match(text, /\? \? · \?/u)
})
