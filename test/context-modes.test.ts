import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { createAssistantMessage, createSystemMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
import { checkSessionLog, SessionId, type Session } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import { PersistedSessionDataService } from '@deepseek-ai/dsh-session-data-persisted'
import { SessionProjectionRegistry } from '@deepseek-ai/dsh-session-projection'
import { Session as SessionClass, SessionStore } from '@deepseek-ai/dsh-session-store'
import { TokenMeter } from '@deepseek-ai/dsh-token-meter'
import {
  compactArgumentCompletions,
  findCompactMode,
  formatCompactTokens,
  formatTokenArrow,
  parseCompactArgs,
  runCompact,
  runShake,
  shakeArgumentCompletions,
} from '../src/terminal/chat/context-actions.ts'
import { createFakeContext } from './helpers.js'

async function liveContext(t: { after(fn: () => Promise<void> | void): void }): Promise<Context> {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(TokenMeter, {})
  return ctx
}

async function liveSession(ctx: Context, id: SessionId): Promise<Session> {
  const data = await ctx.sessionData.create(id)
  const session = ctx.sessions.prepare(data, { mode: 'create' })
  await data.flush()
  ctx.sessions.enter(session)
  ctx.sessions.announce(session)
  return session
}

test('/compact and /shake mode parsing and completions match the advertised surface', () => {
  assert.deepEqual(parseCompactArgs(''), {})
  assert.deepEqual(parseCompactArgs(' soft focus words '), { mode: 'soft', instructions: 'focus words' })
  assert.deepEqual(parseCompactArgs('just focus words'), { instructions: 'just focus words' })
  assert.match((parseCompactArgs('snapcompact extra') as { error: string }).error, /does not take focus/u)
  assert.match((parseCompactArgs('shake extra') as { error: string }).error, /does not take focus/u)
  assert.equal(findCompactMode('remote')?.name, 'remote')
  assert.equal(findCompactMode('missing'), undefined)
  assert.deepEqual(compactArgumentCompletions('').map(item => item.label), [
    'remote', 'snapcompact', 'handoff', 'shake', 'smolscan', 'soft',
  ])
  assert.equal(compactArgumentCompletions('')[0]?.value, 'remote ')
  assert.equal(compactArgumentCompletions('')[1]?.value, 'snapcompact')
  assert.deepEqual(compactArgumentCompletions('remote '), [])
  assert.deepEqual(shakeArgumentCompletions('').map(item => item.label), ['elide', 'images', 'thinking'])
  assert.match(shakeArgumentCompletions('')[1]?.description ?? '', /Strip image blocks/u)
})

test('compaction token notices use a compact arrow', () => {
  assert.equal(formatCompactTokens(999), '999')
  assert.equal(formatCompactTokens(9_500), '9.5K')
  assert.equal(formatCompactTokens(284_000), '284K')
  assert.equal(formatCompactTokens(375_016), '375K')
  assert.equal(formatCompactTokens(1_200_000), '1.2M')
  assert.equal(formatTokenArrow(284_000, 224_000), '284K → 224K tokens')
})

test('/compact dispatches modes to the host compaction service and reports the token arrow', async () => {
  const calls: string[][] = []
  let measure = 500
  const fake = createFakeContext({
    tokenMeter: { measure: () => ({ totalTokens: measure, surfaceTokens: measure }) },
    compaction: {
      compactNow: async (agent: unknown, signal: AbortSignal, commandId?: string) => {
        calls.push([String(agent), String(signal.aborted), commandId ?? ''])
        measure = 120
        return { summarySeq: 7 }
      },
    },
  })
  const session = {} as Session
  const result = await runCompact(fake.ctx, session, 'remote focus on parser', {
    agent: 'agent-1', commandId: 'cmd-1',
  })
  assert.equal(result.kind, 'success')
  assert.equal(result.kind === 'success' ? result.text : '', '500 → 120 tokens')
  assert.equal(result.kind === 'success' ? result.sourceEventSeq : undefined, 7)
  assert.deepEqual(calls, [['agent-1', 'false', 'cmd-1']])
  const bare = createFakeContext({ tokenMeter: { measure: () => ({ totalTokens: 10, surfaceTokens: 10 }) } })
  const missing = await runCompact(bare.ctx, session, 'soft', { agent: 'agent-1' })
  assert.equal(missing.kind, 'error')
  assert.match(missing.kind === 'error' ? missing.text : '', /compaction service/u)
})

test('/shake images and thinking rewrite the derived model history durably', async t => {
  const ctx = await liveContext(t)
  const session = await liveSession(ctx, SessionId('shake-modes'))
  const append = { surfaceOp: 'append' } as const
  const step = { turn: 1, step: 1 }
  const image = {
    type: 'image' as const,
    attachment: {
      attachmentId: 'img-1',
      mediaType: 'image/png' as const,
      bytes: 1,
      width: 1,
      height: 1,
    },
  }
  const imageRef = { ...image, attachment: { ...image.attachment, attachmentId: image.attachment.attachmentId as never } }
  session.append('turn/start', { turn: 1 })
  session.append('step/start', step)
  session.append('system/message', { ...step, message: createSystemMessage('system') }, append)
  session.append('user/message', createUserMessage({
    source: { kind: 'user' }, content: [{ type: 'text', text: 'look' }, imageRef],
  }), append)
  session.append('assistant/message', {
    ...step,
    message: createAssistantMessage({
      source: { provider: 'test', model: 'test' },
      content: [{ type: 'reasoning', text: 'secret reasoning' }, { type: 'text', text: 'answer' }],
    }),
    stream: [],
  }, { surfaceOp: 'append' })
  session.append('step/end', step)
  session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  const beforeImages = ctx.tokenMeter.measure(session).surfaceTokens
  assert.equal((await runShake(ctx, session, 'images')).kind, 'success')
  assert.equal(session.deriveMessages().some(message => message.content.some(block => block.type === 'image')), false)
  assert.ok(ctx.tokenMeter.measure(session).surfaceTokens < beforeImages)
  assert.equal((await runShake(ctx, session, 'images')).kind, 'success')
  assert.match(JSON.stringify(session.deriveMessages()), /secret reasoning/u)
  assert.equal((await runShake(ctx, session, 'thinking')).kind, 'success')
  assert.equal(session.deriveMessages().some(message => message.content.some(block => block.type === 'reasoning')), false)
  let persisted: Session | undefined
  ctx.on('session/flush', live => {
    const data = new ArraySessionData(checkSessionLog(
      live.id, live.header, live.snapshotEvents(), live.inheritedEventCount, 'snapshot',
    ), ctx.sessionData)
    persisted = SessionClass.fromData(data, { mode: 'create', projections: ctx.sessions.messageProjections })
  })
  await ctx.sessions.flush(session)
  assert.ok(persisted)
  assert.equal(persisted.deriveMessages().some(message => message.content.some(block =>
    block.type === 'image' || block.type === 'reasoning')), false)
})
