import assert from 'node:assert/strict'
import test from 'node:test'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { parseProposal, parseAssessment, recognize, type Assignment, type ResultAssessment } from '../src/orchestration/contracts.js'
import { economicalRoute, ready, validatePlan, verify, workerDenial, type Limits, type Work } from '../src/orchestration/policy.js'
import { completionDenial, timeline } from '../src/orchestration/timeline.js'
import { DecisionView } from '../src/orchestration/view.js'

const limits: Limits = { cwd: process.cwd(), depth: 0, maxDepth: 1, budget: 3, agents: [{ tool: 'subagent', presets: ['reader'], modelSelection: false, description: 'independent' }], tools: new Set(['read', 'write', 'bash']) }
const task = (id: string, overrides: Partial<Assignment> = {}): Assignment => ({ id, agent: 'subagent', objective: `Inspect ${id}`, scope: 'workspace', restrictions: 'read only', context: ['#1'], artifacts: [], deliverables: ['report'], acceptance: ['checked'], requiredCapabilities: ['read'], allowedTools: ['read'], dependencies: [], files: [], priority: 'P1', ...overrides })
const valid: ResultAssessment = { id: 'a', complete: true, correct: true, status: 'verified', evidenceQuality: 'strong', acceptance: ['checked'], evidence: ['check'], conflicts: [], missing: [], blockers: [], conclusion: 'Evidence agrees' }
const intent = recognize('Research and implement a parser for `x` without adding dependencies')

test('intent handles direct conversation, CLI, coding, research, ambiguous and cross-capability requests', () => {
  assert.equal(recognize('What is a closure?').category, 'question')
  assert.equal(recognize('Implement the parser').category, 'coding')
  assert.equal(recognize('Research alternatives').category, 'research')
  assert.equal(recognize('that thing').category, 'unknown')
  assert.equal(recognize('/supervisor inspect #2').confidence, 1)
  assert.deepEqual(intent.entities, ['`x`'])
  assert.deepEqual(intent.constraints, ['without adding dependencies'])
  assert.deepEqual(intent.requiredCapabilities, ['coding', 'research'])
  assert.equal(intent.delegationUseful, true)
  assert.equal(parseProposal({ intent: recognize('Why?'), decision: { kind: 'respond' } }).decision.kind, 'respond')
  for (const decision of [{ kind: 'approval', reason: 'Confirm publication' }, { kind: 'clarify', question: 'Which project?' }, { kind: 'tool', tool: 'read', arguments: { file_path: 'x' } }]) assert.deepEqual(parseProposal({ intent, decision }).decision, decision)
})

test('malformed, ambiguous, low-confidence and unauthorized proposals cannot admit work', () => {
  for (const decision of [{ kind: 'other' }, { kind: 'respond', tool: 'write' }, { kind: 'tool', tool: 'read' }, { kind: 'clarify', question: ' ' }, { kind: 'delegate', plan: { tasks: [{}] } }]) assert.throws(() => parseProposal({ intent, decision }))
  for (const confidence of [0.1, -1, 2, NaN]) assert.throws(() => parseProposal({ intent: { ...intent, confidence }, decision: { kind: 'tool', tool: 'write', arguments: {} } }))
  for (const overrides of [{ agent: 'uninstalled' }, { preset: 'missing' }, { model: 'unavailable' }, { allowedTools: ['read', 'bash'] }, { allowedTools: [] }, { dependencies: ['a'] }, { dependencies: ['missing'] }]) assert.throws(() => validatePlan({ tasks: [task('a', overrides)] }, new Map(), limits))
  validatePlan({ tasks: [task('a', { allowedTools: ['read', 'skill'] })] }, new Map(), { ...limits, tools: new Set(['skill', 'bash', 'read']) })
  for (const restrictions of [[], ['read only', '  '], ' ']) assert.throws(() => validatePlan({ tasks: [task('a', { restrictions })] }, new Map(), limits), /Incomplete/)
  assert.throws(() => validatePlan({ tasks: [task('a')] }, new Map(), { ...limits, depth: 1 }), /depth/)
  assert.throws(() => validatePlan({ tasks: [task('a')] }, new Map(), { ...limits, budget: 0 }), /budget/)
})

test('a rejected review lists missing fields and suggests only usable worker tools', () => {
  const partial: Partial<Assignment> = task('review')
  const omitted = ['dependencies', 'allowedTools', 'restrictions', 'files', 'priority'] as const
  for (const field of omitted) delete partial[field]
  assert.throws(() => parseProposal({ intent, decision: { kind: 'delegate', plan: { tasks: [task('first'), partial] } } }), error => {
    assert.ok(error instanceof Error)
    for (const field of omitted) assert.ok(error.message.includes(`decision.plan.tasks[1].${field}`), error.message)
    return true
  })
  for (const tool of ['bash', 'skill', 'write']) {
    const review = task('review', { requiredCapabilities: [tool], allowedTools: [tool] })
    assert.throws(() => validatePlan({ tasks: [review] }, new Map(), limits), error => {
      assert.ok(error instanceof Error)
      assert.ok(error.message.includes(`${tool} in review`))
      assert.match(error.message, /Use only read in requiredCapabilities and allowedTools.*exact files.*write.*Main Agent/u)
      return true
    })
  }
})

test('native receipts, parallel capacity, verification and dependency order are distinct', () => {
  const state = new DecisionView()
  let seq = 0
  const emit = (type: string, data: unknown) => state.apply({ type, data, seq: seq++ } as SessionEvent)
  const call = (name: string, args: unknown, callId = name, isError = false) => {
    emit('tool/call', { name, arguments: JSON.stringify(args), callId })
    emit('tool/result', { message: { toolCallId: callId, isError, content: [{ type: 'text', text: isError ? 'Error: denied' : 'accepted' }] } })
  }
  const plan = { tasks: [task('a', { restrictions: ['Read only', 'Stay within package A'] }), task('b', { priority: 'P0' }), task('c', { dependencies: ['a'] })] }
  validatePlan(plan, state.work, limits)
  const proposal = { intent, decision: { kind: 'delegate', plan } }
  call('dsh_decide', proposal, 'deny', true)
  assert.equal(state.work.size, 0)
  call('dsh_decide', proposal)
  assert.deepEqual(ready(state.work, 1).map(t => t.id), ['b'])
  assert.deepEqual(ready(state.work, 3).map(t => t.id), ['b', 'a'])
  for (const name of ['a', 'b']) emit('subagent/catalog', { name, version: 3, childId: `${name}-id` })
  const a = state.work.get('a')!
  assert.throws(() => verify(a, valid, state.evidence, limits.cwd), /settlement/)
  assert.deepEqual(ready(state.work, 3), [])
  const settled = (name: string, stopReason: string) => emit('user/message', { source: { kind: 'subagent-settled', senderSessionId: `${name}-id`, stopReason } })
  settled('b', 'error')
  settled('a', 'completed')
  assert.match(completionDenial(state.work, { tasks: [{ id: 'a', done: [1, 1] }] })!, /dsh_assess/u)
  assert.throws(() => verify(a, valid, state.evidence, limits.cwd), /independent/)
  call('read', { file_path: 'result' }, 'check')
  assert.throws(() => verify(state.work.get('b'), valid, state.evidence, limits.cwd), /Unresolved/)
  for (const bad of [{ conflicts: ['contradiction'] }, { acceptance: [] }, { missing: ['artifact'] }, { blockers: ['timeout'] }, { correct: false }, { evidenceQuality: 'weak' as const }]) assert.throws(() => verify(a, { ...valid, ...bad }, state.evidence, limits.cwd))
  assert.throws(() => verify(a, { ...valid, acceptance: ['checked?'] }, state.evidence, limits.cwd), /missing acceptance criterion "checked"/u)
  assert.throws(() => verify(a, { ...valid, evidence: [] }, state.evidence, limits.cwd), /Unresolved criteria, evidence or blockers/u)
  assert.throws(() => verify(a, { ...valid, evidence: ['not-a-call'] }, state.evidence, limits.cwd), /Missing independent evidence: not-a-call/u)
  verify(a, parseAssessment(valid), state.evidence, limits.cwd)
  call('dsh_assess', valid)
  assert.equal(completionDenial(state.work, { tasks: [{ id: 'a', status: 'done' }] }), undefined)
  assert.deepEqual(ready(state.work, 1).map(t => t.id), ['c'])
  assert.throws(() => validatePlan({ tasks: [task('d', { replaces: 'b' })] }, state.work, limits), /Retry/)
  validatePlan({ tasks: [task('d', { replaces: 'b', retryReason: 'temporary outage resolved' })] }, state.work, limits)
  const replacement = task('d', { replaces: 'b', retryReason: 'temporary outage resolved' })
  call('dsh_decide', { intent, decision: { kind: 'delegate', plan: { tasks: [replacement, task('e', { dependencies: ['b'] })] } } }, 'retry')
  assert.deepEqual(ready(state.work, 3).map(t => t.id), ['c', 'd'])
  emit('subagent/catalog', { name: 'd', version: 3, childId: 'd-id' })
  settled('d', 'completed')
  call('read', { file_path: 'result' }, 'recheck')
  const verified = { ...valid, id: 'd', evidence: ['recheck'] }
  verify(state.work.get('d'), verified, state.evidence, limits.cwd)
  call('dsh_assess', verified, 'verified-retry')
  assert.deepEqual(ready(state.work, 3).map(t => t.id), ['c', 'e'])
  assert.throws(() => validatePlan({ tasks: [task('again', { replaces: 'b', retryReason: 'repeat' })] }, state.work, limits), /Retry/)
})

test('historical decisions, dispatch failures and assessments restore dependency readiness', () => {
  const state = new DecisionView()
  let seq = 0
  const emit = (type: string, data: unknown) => state.apply({ type, data, seq: seq++ } as SessionEvent)
  const replay = (name: string, args: unknown, meta?: unknown) => {
    emit('tool/call', { name, arguments: JSON.stringify(args), callId: name })
    emit('tool/result', { message: { toolCallId: name, isError: false, content: [] }, meta })
  }
  const plan = { tasks: [task('a'), task('b'), task('c', { dependencies: ['a'] })] }
  replay('pi_decide', { intent, decision: { kind: 'delegate', plan } })
  replay('pi_dispatch', {}, { failed: ['b'] })
  emit('subagent/catalog', { name: 'a', version: 3, childId: 'child' })
  emit('user/message', { source: { kind: 'subagent-settled', senderSessionId: 'child', stopReason: 'completed' } })
  replay('pi_assess', valid)
  assert.equal(state.work.get('b')?.outcome, 'activation failed')
  assert.deepEqual(ready(state.work, 3).map(t => t.id), ['c'])
})

test('workers cannot share write paths, escape ownership, use shell or certify missing artifacts', () => {
  const a = task('a', { files: ['a.ts'], allowedTools: ['write', 'read'] })
  const b = task('b', { files: ['src/../a.ts'] })
  assert.throws(() => validatePlan({ tasks: [a, b] }, new Map(), limits), /ownership/)
  validatePlan({ tasks: [a, { ...b, dependencies: ['a'] }] }, new Map(), limits)
  assert.throws(() => validatePlan({ tasks: [task('x', { files: ['../x'] })] }, new Map(), limits), /Outside/)
  assert.equal(workerDenial(a, limits.cwd, 'write', { file_path: 'a.ts' }), undefined)
  assert.ok(workerDenial(a, limits.cwd, 'write', { file_path: 'b.ts' }))
  assert.ok(workerDenial(a, limits.cwd, 'bash', {}))
  const work: Work = { task: a, outcome: 'completed', settled: 2 }
  assert.throws(() => verify(work, valid, new Map([['check', { tool: 'read', args: { file_path: 'b.ts' }, success: true, seq: 3 }]]), limits.cwd), /Inspect/)
  const checks = new Map([
    ['check', { tool: 'read', args: { file_path: 'a.ts' }, success: true, seq: 3 }],
    ['diff', { tool: 'bash', args: {}, success: true, seq: 4 }],
    ['tests', { tool: 'bash', args: {}, success: false, seq: 5 }],
  ])
  const report = { ...valid, evidence: ['check', 'diff', 'tests'], diffEvidence: 'diff', testEvidence: 'tests' }
  assert.throws(() => verify(work, report, checks, limits.cwd), /independent/)
  checks.get('tests')!.success = true
  assert.throws(() => verify(work, { ...report, testEvidence: 'diff' }, checks, limits.cwd), /separate/)
  verify(work, report, checks, limits.cwd)
})

test('background bash settlement records call and job evidence and errors name missing fields', () => {
  const state = new DecisionView()
  let seq = 0
  const emit = (type: string, data: unknown) => state.apply({ type, data, seq: seq++ } as SessionEvent)
  const plan = { tasks: [task('reviewer')] }
  emit('tool/call', { name: 'dsh_decide', arguments: JSON.stringify({ intent, decision: { kind: 'delegate', plan } }), callId: 'decide' })
  emit('tool/result', { message: { toolCallId: 'decide', isError: false, content: [{ type: 'text', text: 'ok' }] }, meta: {} })
  emit('subagent/catalog', { name: 'reviewer', version: 3, childId: 'child' })
  emit('user/message', { source: { kind: 'subagent-settled', senderSessionId: 'child', stopReason: 'completed' } })
  emit('tool/call', { name: 'bash', arguments: '{"command":"pnpm run check","run_in_background":true}', callId: 'call-bg' })
  emit('tool/result', { message: { toolCallId: 'call-bg', isError: false, content: [{ type: 'text', text: 'started background job bash-job' }] }, meta: {} })
  emit('job/settled', { jobId: 'bash-job', kind: 'bash', status: 'completed', cause: 'producer', producerReported: true, detail: 'exit code: 0', toolCall: { callId: 'call-bg', rootCallId: 'call-bg' } })
  const work = state.work.get('reviewer')!
  const report = { ...valid, id: 'reviewer', acceptance: ['checked'], evidence: ['bash-job'] }
  verify(work, report, state.evidence, limits.cwd)
  assert.equal(state.evidence.get('call-bg')?.success, true)
  assert.throws(() => verify(work, { ...report, evidence: ['call-bg'], blockers: ['open'] }, state.evidence, limits.cwd), /Unresolved criteria, evidence or blockers: blockers: open/u)
  assert.throws(() => verify(work, { ...report, acceptance: ['wrong'] }, state.evidence, limits.cwd), /missing acceptance criterion "checked"/u)
  assert.doesNotThrow(() => verify(work, { ...report, evidence: ['call-bg'], status: 'blocked' }, state.evidence, limits.cwd))
})

test('only equally suitable routes with strictly better known prices replace the primary', () => {
  const choice = task('a', { provider: 'p', model: 'primary', alternatives: [{ provider: 'p', model: 'other' }] })
  const prices = { 'p/primary': { input: 2, output: 3 }, 'p/other': { input: 1, output: 4 } }
  assert.equal(economicalRoute(choice, {})?.model, 'primary')
  assert.equal(economicalRoute(choice, prices)?.model, 'primary')
  prices['p/other'].output = 3
  assert.equal(economicalRoute(choice, prices)?.model, 'other')
  assert.equal(economicalRoute(task('b'), prices), undefined)
})
test('Timeline availability follows the scoped registry and active projection', () => {
  const entry = { id: 'a', priority: 'P0', status: 'blocked', note: 'needs input' }
  const agent = (enabled: boolean) => ({ ctx: { get: (name: string) => name === 'tools' ? { get: () => enabled } : ({ getProjections: () => ({ values: { timeline: { activeTreeId: 'selected', trees: [{ id: 'selected', tasks: [entry] }] } } }) }) } }) as unknown as Parameters<typeof timeline>[0]
  assert.equal(timeline(agent(false)), undefined)
  assert.equal(timeline(agent(true))?.tasks[0]?.priority, 'P0')
  entry.priority = 'P2'
  assert.equal(timeline(agent(true))?.tasks[0]?.priority, 'P2')
  assert.equal(timeline(agent(true))?.tasks[0]?.note, 'needs input')
})

test('DecisionView.apply is idempotent when committed events are replayed by seq', () => {
  const state = new DecisionView()
  const make = (type: string, seq: number, data: unknown) => ({ type, seq, data } as SessionEvent)
  const plan = { tasks: [task('reviewer')] }
  const callEvent = make('tool/call', 1, { name: 'dsh_decide', arguments: JSON.stringify({ intent, decision: { kind: 'delegate', plan } }), callId: 'decide' })
  const resultEvent = make('tool/result', 2, { message: { toolCallId: 'decide', isError: false, content: [{ type: 'text', text: 'ok' }] }, meta: {} })
  const catalogEvent = make('subagent/catalog', 3, { name: 'reviewer', version: 3, childId: 'child' })
  const settledEvent = make('user/message', 4, { source: { kind: 'subagent-settled', senderSessionId: 'child', stopReason: 'completed' }, content: [] })
  const assessCall = make('tool/call', 5, { name: 'dsh_assess', arguments: JSON.stringify({ ...valid, id: 'reviewer', acceptance: ['checked'], evidence: [] }), callId: 'assess' })
  const assessResult = make('tool/result', 6, { message: { toolCallId: 'assess', isError: false, content: [{ type: 'text', text: 'ok' }] }, meta: {} })

  for (const event of [callEvent, resultEvent, catalogEvent, settledEvent, assessCall, assessResult]) state.apply(event)
  assert.equal(state.spent, 1)
  assert.equal(state.work.get('reviewer')?.assessment?.status, 'verified')

  // Replaying earlier events must be a no-op (no double-spent, no cleared assessment).
  for (const event of [callEvent, resultEvent, settledEvent]) state.apply(event)
  assert.equal(state.spent, 1)
  assert.equal(state.work.get('reviewer')?.assessment?.status, 'verified')
})
