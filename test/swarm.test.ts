import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  Config,
  DEFAULT_SWARM_CONFIG,
  assertSwarmConfig,
  resolveConfig,
  swarmConfigIssues,
  type SwarmConfig,
} from '../src/shared/config/config.js'
import type { Assignment } from '../src/orchestration/contracts.js'
import { ArtifactStore, BoundedOutput, BufferBudget, OutputBudgetError } from '../src/orchestration/swarm/output.js'
import { ResourceGate, memoryAdmission, type PoolName } from '../src/orchestration/swarm/resources.js'
import { SwarmRuntime, taskLeaseId } from '../src/orchestration/swarm/runtime.js'
import { SwarmTaskGraph } from '../src/orchestration/swarm/tasks.js'

function swarm(overrides: Partial<SwarmConfig> = {}): SwarmConfig {
  return {
    ...DEFAULT_SWARM_CONFIG,
    ...overrides,
    pools: { ...DEFAULT_SWARM_CONFIG.pools, ...overrides.pools },
    buffers: { ...DEFAULT_SWARM_CONFIG.buffers, ...overrides.buffers },
  }
}

test('swarm config parses nested defaults, preserves requested values and validates cross-field invariants', () => {
  const defaults = resolveConfig({})
  assert.deepEqual(defaults.swarm, DEFAULT_SWARM_CONFIG)
  assert.equal(defaults.swarm.enabled, false)
  assert.equal(defaults.delegationBudget, 12)

  const configured = resolveConfig({
    delegationBudget: 100,
    swarm: {
      enabled: true,
      initialConcurrency: 2,
      maxActiveAgents: 3,
      pools: { searches: 2 },
      buffers: { previewKiB: 8 },
    },
  })
  assert.equal(configured.delegationBudget, 100)
  assert.equal(configured.swarm.enabled, true)
  assert.equal(configured.swarm.initialConcurrency, 2)
  assert.equal(configured.swarm.pools.searches, 2)
  assert.equal(configured.swarm.pools.fileReads, DEFAULT_SWARM_CONFIG.pools.fileReads)
  assert.equal(configured.swarm.buffers.previewKiB, 8)
  assert.equal(configured.swarm.buffers.sharedCacheMiB, DEFAULT_SWARM_CONFIG.buffers.sharedCacheMiB)

  const malformed = resolveConfig({
    delegationBudget: 10_000,
    swarm: { enabled: 'yes' as unknown as boolean, initialConcurrency: -3, maxActiveAgents: Number.NaN, pools: { fileReads: 'x' as unknown as number } },
  })
  assert.equal(malformed.delegationBudget, 256)
  assert.equal(malformed.swarm.enabled, false)
  assert.equal(malformed.swarm.initialConcurrency, 4)
  assert.equal(malformed.swarm.maxActiveAgents, 8)
  assert.equal(malformed.swarm.pools.fileReads, 12)

  const invalid = swarm({ initialConcurrency: 9, maxActiveAgents: 8, headroomMiB: 8_192 })
  const issues = swarmConfigIssues(invalid)
  assert.ok(issues.some(issue => issue.includes('swarm.initialConcurrency')))
  assert.ok(issues.some(issue => issue.includes('swarm.headroomMiB')))
  assert.throws(() => assertSwarmConfig(invalid), /Invalid swarm config/)
  assert.doesNotThrow(() => assertSwarmConfig(DEFAULT_SWARM_CONFIG))

  const standard = Config as unknown as { '~standard': { validate(input: unknown): { value: unknown } } }
  const validated = resolveConfig(standard['~standard'].validate({ swarm: { enabled: true, maxActiveAgents: 6 } }).value as Parameters<typeof resolveConfig>[0])
  assert.equal(validated.swarm.enabled, true)
  assert.equal(validated.swarm.maxActiveAgents, 6)
  assert.equal(validated.swarm.pools.modelRequests, DEFAULT_SWARM_CONFIG.pools.modelRequests)
})

test('memory admission follows the documented formula and never treats an unknown estimate as free', () => {
  const example = memoryAdmission({
    budgetMiB: 8_192,
    observedMiB: 5_120,
    reservedNotObservedMiB: 512,
    headroomMiB: 1_024,
    estimatedIncrementMiB: 640,
  })
  assert.equal(example.availableMiB, 1_536)
  assert.equal(example.admitted, 2)

  assert.equal(memoryAdmission({
    budgetMiB: 1_000,
    observedMiB: 0,
    reservedNotObservedMiB: 0,
    headroomMiB: 100,
    estimatedIncrementMiB: 0,
  }).admitted, 0)
  assert.equal(memoryAdmission({
    budgetMiB: 1_000,
    observedMiB: 950,
    reservedNotObservedMiB: 0,
    headroomMiB: 100,
    estimatedIncrementMiB: 10,
  }).reason, 'insufficient-memory')
})

test('resource gate budgets pools, folds unobserved memory at the next sample and releases idempotently', () => {
  const config = swarm({ initialConcurrency: 4, maxActiveAgents: 8 })
  const gate = new ResourceGate(config)
  assert.equal(gate.acquire('normal', { pools: ['modelRequests'] }).ok, false)
  assert.equal(gate.observe({ observedMiB: 5_120 }), 'normal')

  assert.equal(gate.acquire('reserved-before', { memoryMiB: 512 }).ok, true)
  const first = gate.acquire('t1', { pools: ['modelRequests'], memoryMiB: 640 })
  const second = gate.acquire('t2', { pools: ['modelRequests'], memoryMiB: 640 })
  assert.equal(first.ok, true)
  assert.equal(second.ok, true)
  const denied = gate.acquire('t3', { pools: ['modelRequests'], memoryMiB: 640 })
  assert.equal(denied.ok, false)
  assert.equal(!denied.ok && denied.reason, 'memory')
  assert.equal(gate.reservedMemoryMiB, 512 + 640 + 640)
  assert.equal(gate.snapshot().pools.modelRequests.inUse, 2)

  // Replaying the same reservation is idempotent; reusing it for a different
  // request is rejected rather than double-charging the pool.
  const replay = gate.acquire('t1', { pools: ['modelRequests'], memoryMiB: 640 })
  assert.equal(replay.ok, true)
  assert.equal(replay.ok && replay.reused, true)
  const conflict = gate.acquire('t1', { pools: ['modelRequests'], memoryMiB: 1 })
  assert.equal(conflict.ok, false)
  assert.equal(!conflict.ok && conflict.reason, 'duplicate')

  assert.equal(gate.markActivated('t1'), true)
  assert.equal(gate.observe({ observedMiB: 5_120 }), 'normal')
  assert.equal(gate.reservedMemoryMiB, 512 + 640)
  assert.equal(gate.release('t1'), true)
  assert.equal(gate.release('t1'), false)
  // Observed memory remains in the sample; releasing an unobserved reservation
  // removes it from the reserve.
  assert.equal(gate.release('t2'), true)
  assert.equal(gate.reservedMemoryMiB, 512)
  assert.equal(gate.release('reserved-before'), true)
  assert.equal(gate.reservedMemoryMiB, 0)
  assert.equal(gate.snapshot().pools.modelRequests.inUse, 0)
})

test('heavy tools also require a shell slot and pool quotas reject excess leases', () => {
  const config = swarm({ pools: { ...DEFAULT_SWARM_CONFIG.pools, modelRequests: 1, shellProcesses: 1, heavyProcesses: 1 } })
  const gate = new ResourceGate(config)
  gate.observe({ observedMiB: 100 })
  const heavy = gate.acquire('heavy', { pools: ['heavyProcesses'] })
  assert.equal(heavy.ok, true)
  assert.deepEqual(heavy.ok && [...heavy.lease.pools], ['shellProcesses', 'heavyProcesses'])
  assert.equal(gate.snapshot().pools.shellProcesses.inUse, 1)
  assert.equal(gate.snapshot().pools.heavyProcesses.inUse, 1)
  const shell = gate.acquire('shell', { pools: ['shellProcesses'] })
  assert.equal(shell.ok, false)
  if (!shell.ok && shell.reason === 'pool') {
    assert.equal(shell.pool, 'shellProcesses' satisfies PoolName)
  } else {
    assert.fail(`expected pool denial, got ${JSON.stringify(shell)}`)
  }
  assert.equal(gate.acquire('model', { pools: ['modelRequests'] }).ok, true)
  assert.equal(gate.acquire('model2', { pools: ['modelRequests'] }).ok, false)
  gate.release('heavy')
  assert.equal(gate.snapshot().pools.shellProcesses.inUse, 0)
})

test('pressure state machine grows one slot per round, half-consumes paused capacity and needs three calm samples', () => {
  const config = swarm({ initialConcurrency: 4, maxActiveAgents: 6, memoryBudgetMiB: 1_000, headroomMiB: 100 })
  let now = 1
  const gate = new ResourceGate(config, { now: () => now++ })
  gate.observe({ observedMiB: 100 })
  assert.equal(gate.tick(true), 5)
  assert.equal(gate.tick(true), 6)
  assert.equal(gate.tick(true), 6)
  assert.equal(gate.tick(false), 6)

  assert.equal(gate.observe({ observedMiB: 700 }), 'tight')
  assert.equal(gate.tick(true), 6)
  assert.equal(gate.acquire('tight-task', { memoryMiB: 100 }).ok, true)
  gate.release('tight-task')

  assert.equal(gate.observe({ observedMiB: 850 }), 'paused')
  assert.equal(gate.targetConcurrency, 3)
  assert.equal(gate.tick(true), 3)
  const paused = gate.acquire('paused-task', { memoryMiB: 100 })
  assert.equal(paused.ok, false)
  assert.equal(!paused.ok && paused.reason, 'pressure')

  // One or two calm windows do not step down; the third moves paused -> tight only.
  assert.equal(gate.observe({ observedMiB: 700 }), 'paused')
  assert.equal(gate.observe({ observedMiB: 700 }), 'paused')
  assert.equal(gate.observe({ observedMiB: 700 }), 'tight')
  assert.equal(gate.targetConcurrency, 3)

  assert.equal(gate.observe({ observedMiB: 550 }), 'tight')
  assert.equal(gate.observe({ observedMiB: 550 }), 'tight')
  assert.equal(gate.observe({ observedMiB: 550 }), 'normal')
  assert.equal(gate.tick(true), 4)

  assert.equal(gate.observe({ observedMiB: 950 }), 'emergency')
  assert.equal(gate.observe({ observedMiB: 100 }), 'emergency')
  assert.equal(gate.acquire('emergency-task', { memoryMiB: 10 }).ok, false)
  assert.equal(gate.acknowledgeEmergency(), true)
  assert.equal(gate.pressure, 'paused')
  assert.equal(gate.observe({ observedMiB: 100 }), 'paused')
  assert.equal(gate.observe({ observedMiB: 100 }), 'paused')
  assert.equal(gate.observe({ observedMiB: 100 }), 'tight')
  assert.equal(gate.observe({ observedMiB: 100 }), 'tight')
  assert.equal(gate.observe({ observedMiB: 100 }), 'tight')
  assert.equal(gate.observe({ observedMiB: 100 }), 'normal')

  assert.equal(gate.observe({ observedMiB: Number.NaN }), 'normal')
  assert.equal(gate.samplingValid, false)
  assert.equal(gate.tick(true), 2)
  const stale = gate.acquire('stale-task', { memoryMiB: 10 })
  assert.equal(stale.ok, false)
  assert.equal(!stale.ok && stale.reason, 'sampling')
  assert.equal(gate.acknowledgeEmergency(), false)
})

test('task graph validates plans atomically, bounds the ready index and round-robins lanes', () => {
  const graph = new SwarmTaskGraph({ readyQueueSize: 2 })
  assert.throws(() => graph.addPlan([]), /Empty plan/)
  assert.throws(() => graph.addPlan([{ id: 'x', dependencies: ['missing'] }]), /Unknown dependency/)
  assert.throws(() => graph.addPlan([{ id: 'a', dependencies: ['b'] }, { id: 'b', dependencies: ['a'] }]), /Cyclic dependency/)
  assert.equal(graph.all().length, 0)

  graph.addPlan([
    { id: 'a1', lane: 'A', priority: 'P1' },
    { id: 'a2', lane: 'A', priority: 'P0' },
    { id: 'b1', lane: 'B', priority: 'P2' },
  ])
  assert.deepEqual(graph.readyTasks(5).map(task => task.id), ['a2', 'b1'])
  graph.advanceLane()
  assert.deepEqual(graph.readyTasks(2).map(task => task.id), ['b1', 'a2'])
  assert.equal(graph.indexedReadyIds().length, 2)

  // A dependency stays pending until its predecessor is verified.
  graph.addPlan([{ id: 'c', dependencies: ['a2'], lane: 'C' }])
  assert.equal(graph.get('c')?.state, 'pending')
  const attempt = graph.reserve('a2')
  assert.equal(attempt?.id, 'a2-1')
  assert.equal(graph.reserve('a2'), undefined)
  assert.equal(graph.activate('a2', 'a2-1', { childId: 'child-a2' }), true)
  assert.equal(graph.activate('a2', 'a2-1', { childId: 'child-a2' }), true)
  assert.equal(graph.activate('a2', 'a2-1', { childId: 'other' }), false)
  assert.equal(graph.settle('a2', 'a2-1', 'completed'), true)
  assert.equal(graph.settle('a2', 'a2-1', 'completed'), true)
  assert.equal(graph.assess('a2', { status: 'verified', conclusion: 'ok' }, 'wrong-attempt'), false)
  assert.equal(graph.assess('a2', { status: 'verified', conclusion: 'ok' }, 'a2-1'), true)
  assert.equal(graph.get('c')?.state, 'ready')
})

test('attempt generations isolate late receipts and cancellation propagates to dependents', () => {
  const graph = new SwarmTaskGraph({ readyQueueSize: 8 })
  graph.addPlan([
    { id: 'first', lane: 'main' },
    { id: 'second', dependencies: ['first'] },
    { id: 'third', dependencies: ['second'] },
    { id: 'independent' },
  ])
  const run = graph.reserve('first')
  assert.ok(run)
  graph.activate('first', run.id)
  const changes = graph.cancelBranch('first')
  assert.deepEqual(changes.map(change => [change.taskId, change.to]), [
    ['first', 'cancelling'], ['second', 'cancelled'], ['third', 'cancelled'],
  ])
  assert.equal(graph.get('independent')?.state, 'ready')
  assert.equal(graph.confirmStopped('first', run.id, { unknown: true }), true)
  assert.equal(graph.get('first')?.state, 'blocked')
  // A late settlement cannot overwrite the terminal cancelled/blocked state.
  assert.equal(graph.settle('first', run.id, 'completed'), false)
  assert.equal(graph.reconcileReady('first'), true)
  assert.equal(graph.get('first')?.state, 'ready')
  const fresh = graph.reserve('first')
  assert.equal(fresh?.generation, 2)
  assert.equal(graph.settle('first', run.id, 'completed'), false)
  assert.equal(graph.activate('first', fresh!.id), true)
  assert.equal(graph.suspend('first', fresh!.id), true)
  assert.equal(graph.get('first')?.state, 'suspended')
  assert.equal(graph.wake('first', 'dependency changed'), true)
  assert.equal(graph.get('first')?.state, 'ready')
})

test('suspend is a safe-point transition and startup reconciliation never relaunches uncertain children', () => {
  const graph = new SwarmTaskGraph({ readyQueueSize: 8 })
  graph.addPlan([{ id: 'safe' }, { id: 'waiting' }, { id: 'done' }, { id: 'lost' }, { id: 'never' }])
  const safe = graph.reserve('safe')!
  graph.activate('safe', safe.id)
  graph.markWaiting('safe', safe.id)
  assert.equal(graph.suspend('safe', safe.id), false)
  assert.equal(graph.resume('safe', safe.id), true)
  assert.equal(graph.suspend('safe', safe.id), true)
  assert.equal(graph.get('safe')?.state, 'suspended')

  const waiting = graph.reserve('waiting')!
  graph.activate('waiting', waiting.id)
  assert.equal(graph.markWaiting('waiting', waiting.id), true)
  const done = graph.reserve('done')!
  graph.activate('done', done.id)
  const lost = graph.reserve('lost')!
  graph.activate('lost', lost.id)
  const never = graph.reserve('never')!

  const changes = graph.reconcileStartup({
    waiting: { status: 'running' },
    done: { status: 'completed', outcome: 'completed' },
    lost: { status: 'missing' },
    never: { status: 'notStarted' },
  })
  assert.equal(changes.length, 3)
  assert.equal(graph.get('waiting')?.state, 'waiting')
  assert.equal(graph.get('done')?.state, 'settled')
  assert.equal(graph.get('lost')?.state, 'blocked')
  assert.equal(graph.get('never')?.state, 'ready')

  const snapshot = graph.snapshot()
  const restored = SwarmTaskGraph.fromSnapshot(snapshot)
  assert.deepEqual(restored.all().map(task => [task.id, task.state]), graph.all().map(task => [task.id, task.state]))
  assert.equal(restored.get('lost')?.blockedReason, 'child outcome unknown')
  assert.equal(restored.reconcileSettled('lost', 'completed'), true)
  assert.equal(restored.get('lost')?.state, 'settled')
})

test('bounded output decodes incremental UTF-8, caps previews without corrupting characters and releases budgets', () => {
  const budget = new BufferBudget(6)
  const full = Buffer.from('a😀b', 'utf8')
  const output = new BoundedOutput({ previewBytes: 6, budget })
  output.write(full.subarray(0, 2))
  output.write(full.subarray(2, 3))
  output.write(full.subarray(3))
  const summary = output.finish()
  assert.equal(summary.preview, 'a😀b')
  assert.equal(summary.previewTruncated, false)
  assert.equal(summary.byteLength, full.byteLength)
  assert.equal(summary.sha256, createHash('sha256').update(full).digest('hex'))
  assert.equal(summary.complete, true)
  assert.equal(budget.usedBytes, 0)

  assert.throws(() => new BoundedOutput({ previewBytes: 7, budget }), OutputBudgetError)
  assert.equal(budget.usedBytes, 0)

  const truncated = new BoundedOutput({ previewBytes: 8 })
  truncated.write('abcdefghijk')
  const clipped = truncated.finish()
  assert.equal(clipped.previewTruncated, true)
  assert.equal(clipped.preview, 'abcde…ijk')
  assert.equal(clipped.byteLength, 11)
  assert.equal(clipped.preview.includes('defgh'), false)

  const failing = new BoundedOutput({
    previewBytes: 4,
    budget,
    onRawBytes: () => { throw new Error('capture failed') },
  })
  assert.throws(() => failing.write('abc'), /capture failed/)
  const failed = failing.finish()
  assert.equal(failed.complete, false)
  assert.equal(failed.error, 'capture failed')
  assert.equal(budget.usedBytes, 0)
})

test('artifact store validates ids, spills raw bytes and publishes only on commit', async t => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-swarm-artifacts-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = new ArtifactStore(root)
  assert.throws(() => store.begin('../escape'), /Invalid artifact id/)
  assert.throws(() => store.begin('a/b'), /Invalid artifact id/)

  const bytes = [Buffer.from('hé'), Buffer.from('llo')]
  const artifact = await store.commitBytes('review-037-log', bytes)
  assert.equal(artifact.complete, true)
  assert.equal(artifact.byteLength, Buffer.concat(bytes).byteLength)
  assert.equal(artifact.sha256, createHash('sha256').update(Buffer.concat(bytes)).digest('hex'))
  assert.deepEqual(readFileSync(artifact.path), Buffer.concat(bytes))

  const aborted = store.begin('partial-artifact')
  const chunk = Buffer.from('kept for inspection')
  await aborted.write(chunk)
  await aborted.abort()
  assert.equal(existsSync(aborted.finalPath), false)
  assert.deepEqual(readFileSync(aborted.tempPath), chunk)
  await assert.rejects(() => aborted.commit(), /aborted/)

  await assert.rejects(() => store.begin('review-037-log').commit(), /already exists/)
})

test('swarm runtime admits bounded waves, releases failed activations and reports waiting without failing', () => {
  const config = swarm({
    enabled: true,
    initialConcurrency: 2,
    maxActiveAgents: 4,
    readyQueueSize: 3,
    memoryBudgetMiB: 8_192,
    headroomMiB: 1_024,
    pools: { ...DEFAULT_SWARM_CONFIG.pools, modelRequests: 2 },
  })
  const runtime = new SwarmRuntime(config, { estimateIncrementMiB: 100 })
  runtime.sampleProcessMemory(100)
  const tasks = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id }) as Assignment)
  const first = runtime.admitWave(tasks, { activeCount: 0, nativeRemaining: 10, backlog: true })
  assert.equal(runtime.gate.targetConcurrency, 3)
  assert.deepEqual(first.admitted.map(task => task.id), ['a', 'b'])
  assert.match(first.waitingReason ?? '', /modelRequests/u)
  assert.equal(runtime.gate.poolInUse('modelRequests'), 2)
  assert.equal(runtime.markActivated('a'), true)
  assert.equal(runtime.releaseTask('a'), true)
  assert.equal(runtime.releaseTask('a'), false)
  assert.equal(runtime.releaseTask('b'), true)

  const noNative = runtime.admitWave(tasks, { activeCount: 0, nativeRemaining: 0 })
  assert.deepEqual(noNative.admitted, [])
  assert.match(noNative.waitingReason ?? '', /native/u)

  runtime.gate.observe({ observedMiB: 7_000 })
  const paused = runtime.admitWave(tasks, { activeCount: 0, nativeRemaining: 10 })
  assert.deepEqual(paused.admitted, [])
  assert.match(paused.waitingReason ?? '', /paused/u)
  const status = runtime.status()
  assert.equal(status.enabled, true)
  assert.equal(status.incrementMiB, 100)
  assert.equal(taskLeaseId('a'), 'swarm-task:a')
})
