import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { resolveConfig } from '../src/shared/config/config.js'
import {
  CONDITIONAL_NOTICE_SOURCE,
  createConditionalNotice,
  matchConditionalRules,
  registerConditionalRules,
} from '../src/security/conditional-rules.js'
import type { PreStepDecisionLike } from '../src/shared/contracts/events.js'
import { apply } from '../src/app/index.js'
import { loadRules } from '../src/security/rules.js'
import { createFakeContext } from './helpers.js'

function fixture(): { root: string; config: ReturnType<typeof resolveConfig>; cleanup(): void } {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-conditional-'))
  const file = join(root, 'rules.md')
  writeFileSync(file, [
    '- [when: deploy|release] Run the release checklist.',
    '- [when: mutation] Add a property-based test.',
    '- Always run the focused test.',
  ].join('\n'), 'utf8')
  return {
    root,
    config: resolveConfig({ projectRulesPath: file, userRulesPath: join(root, 'user.md') }),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}

function user(text: string, kind = 'user'): { role: 'user'; content: { type: 'text'; text: string }[]; source: { kind: string } } {
  return { role: 'user', content: [{ type: 'text', text }], source: { kind } }
}

test('matches conditional terms case-insensitively and deduplicates', t => {
  const { root, config, cleanup } = fixture()
  t.after(cleanup)
  const set = loadRules(config, root)
  const matches = matchConditionalRules(set, 'Please DEPLOY the release and check mutation coverage')
  assert.deepEqual(matches.map(match => [match.rule.body, match.term]), [
    ['Run the release checklist.', 'deploy'],
    ['Add a property-based test.', 'mutation'],
  ])
  assert.equal(matchConditionalRules(set, 'unrelated work').length, 0)
  assert.equal(matchConditionalRules(set, '').length, 0)
})

test('a matched rule becomes one hidden user-attributed notice', t => {
  const { root, config, cleanup } = fixture()
  t.after(cleanup)
  const [match] = matchConditionalRules(loadRules(config, root), 'deploy it')
  assert.ok(match)
  const notice = createConditionalNotice(match)
  assert.equal(notice.role, 'user')
  assert.equal(notice.source.kind, CONDITIONAL_NOTICE_SOURCE)
  assert.equal(notice.source.form, 'notice')
  assert.deepEqual(notice.source.terms, ['deploy', 'release'])
  assert.match(notice.content[0]?.text ?? '', /Run the release checklist/u)
  assert.match(notice.content[0]?.text ?? '', /<system-reminder>/u)
})

test('the pre-step listener injects only when the admitted prompt matches', async t => {
  const { root, config, cleanup } = fixture()
  t.after(cleanup)
  const fake = createFakeContext()
  apply(fake.ctx, { magicKeywords: false, advisor: false, orchestration: false, projectRulesPath: config.projectRulesPath, userRulesPath: config.userRulesPath })
  const listeners = [...(fake.listeners.get('agent/pre-step') ?? [])]
  assert.equal(listeners.length, 1)
  const listener = listeners[0] as (
    payload: { messages: unknown[]; agent?: unknown },
    next: () => Promise<PreStepDecisionLike>,
  ) => Promise<PreStepDecisionLike>
  const payload = { messages: [user('deploy now')], agent: { session: { header: { cwd: root } } } }
  const decision = await listener(payload, async () => ({ kind: 'enter', messages: [user('deploy now')] }))
  assert.equal(decision.messages?.length, 2)
  assert.equal((decision.messages?.[1] as { source: { kind: string } }).source.kind, CONDITIONAL_NOTICE_SOURCE)

  const plain = await listener({ messages: [user('just work')], agent: { session: { header: { cwd: root } } } }, async () => ({
    kind: 'enter',
    messages: [user('just work')],
  }))
  assert.equal(plain.messages?.length, 1)

  const rejected = await listener(payload, async () => ({ kind: 'reject' }))
  assert.equal(rejected.kind, 'reject')
  assert.equal(rejected.messages, undefined)

  const agentMessage = await listener({ messages: [user('deploy now', 'model')], agent: { session: { header: { cwd: root } } } }, async () => ({
    kind: 'enter',
    messages: [user('deploy now', 'model')],
  }))
  assert.equal(agentMessage.messages?.length, 1)
})

test('rules=false registers no conditional listener', () => {
  const fake = createFakeContext()
  apply(fake.ctx, { magicKeywords: false, rules: false, advisor: false, orchestration: false })
  assert.equal(fake.listeners.get('agent/pre-step'), undefined)
})
