import assert from 'node:assert/strict'
import { test } from 'node:test'
// @ts-expect-error Frontend modules are JavaScript outside the TypeScript project.
import { formatSessionTime, historyCard, historyReplay, matchSession, sessionOptions, workspaceLabel } from '../omp/dsh-sessions.mjs'

interface Session {
  id: string
  title?: string
  cwd?: string
  updatedAt: number
}

const at = (iso: string): number => new Date(iso).getTime()

const row = (session: Session): { label: string; session: Session } =>
  sessionOptions([session], {})[0] as { label: string; session: Session }

test('picker rows carry time, title, workspace and a short id', () => {
  const session = { id: '0123456789abcdef', title: 'Fix the parser', cwd: '/home/dev/project', updatedAt: at('2026-12-03T08:05:00') }
  const option = row(session)
  assert.match(option.label, /12-03 08:05/u)
  assert.match(option.label, /Fix the parser/u)
  assert.match(option.label, /project/u)
  assert.match(option.label, /01234567/u)
  assert.equal(option.session.id, '0123456789abcdef')
})

test('the current session is marked and untitled sessions stay readable', () => {
  const sessions: Session[] = [
    { id: 'aaaaaaaa-0000', updatedAt: 0 },
    { id: 'bbbbbbbb-0000', cwd: '/tmp', updatedAt: 0 },
  ]
  const options = sessionOptions(sessions, { currentId: 'bbbbbbbb-0000' })
  assert.match(options[0]?.label ?? '', /Untitled session/u)
  assert.match(options[0]?.label ?? '', /no workspace/u)
  assert.match(options[1]?.label ?? '', /^● /u)
})

test('workspace labels are home-relative and never invent one', () => {
  assert.equal(workspaceLabel('/home/dev/project', '/home/dev'), '~/project')
  assert.equal(workspaceLabel('/home/dev', '/home/dev'), '~')
  assert.equal(workspaceLabel('/srv/other', '/home/dev'), '/srv/other')
  assert.equal(workspaceLabel(undefined, '/home/dev'), 'no workspace')
  assert.equal(formatSessionTime(Number.NaN), 'unknown time')
})

test('a typed argument resolves by id, prefix or title but never guesses', () => {
  const sessions: Session[] = [
    { id: '0123456789abcdef', title: 'Fix the parser', updatedAt: 1 },
    { id: '01234567ffffffff', title: 'Write docs', updatedAt: 2 },
    { id: 'fedcba9876543210', title: 'Parser redesign notes', updatedAt: 3 },
  ]
  assert.equal(matchSession('fedcba9876543210', sessions).session?.id, 'fedcba9876543210')
  assert.equal(matchSession('fedcba', sessions).session?.id, 'fedcba9876543210')
  assert.equal(matchSession('design', sessions).session?.id, 'fedcba9876543210')
  const ambiguous = matchSession('012345', sessions)
  assert.match(ambiguous.error ?? '', /matches 2 sessions/u)
  assert.match(ambiguous.error ?? '', /01234567/u)
  assert.match(matchSession('nope', sessions).error ?? '', /No persisted DSH session/u)
  assert.match(matchSession('', sessions).error ?? '', /Usage: \/resume/u)
})

test('history replay keeps the newest messages inside both bounds', () => {
  const history = Array.from({ length: 50 }, (_, index) => ({
    role: index % 2 === 0 ? 'user' : 'assistant',
    text: `message ${index}`,
  }))
  const replay = historyReplay(history, { limit: 5 })
  assert.deepEqual(replay.messages.map((message: { text: string }) => message.text), [
    'message 45', 'message 46', 'message 47', 'message 48', 'message 49',
  ])
  assert.equal(replay.omitted, 45)
  const bounded = historyReplay(history, { limit: 10, characters: 20 })
  assert.ok(bounded.messages.length < 10)
  assert.match(bounded.messages.at(-1)?.text ?? '', /message 49$/u)
})

test('the replayed card is read-only and names the session once', () => {
  const card = historyCard('0123456789abcdef', [
    { role: 'user', text: 'remember this' },
    { role: 'assistant', text: 'noted' },
  ], { omitted: 7 })
  assert.equal(card.display, true)
  assert.equal(card.excludeFromContext, true)
  assert.equal(card.customType, 'dsh-history')
  assert.match(card.content, /Resumed DSH session 0123456789abcdef/u)
  assert.match(card.content, /last 2 of 9 messages/u)
  assert.match(card.content, /\*\*User\*\*\n\nremember this/u)
  assert.match(card.content, /\*\*Assistant\*\*\n\nnoted/u)
  assert.doesNotMatch(historyCard('id', [{ role: 'user', text: 'x' }]).content, /last 1 of/u)
})
