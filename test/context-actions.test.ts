import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { createAssistantMessage, createSystemMessage, createToolResultMessage, createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { checkSessionLog, SessionId, type Session } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import { PersistedSessionDataService } from '@deepseek-ai/dsh-session-data-persisted'
import { SessionProjectionRegistry } from '@deepseek-ai/dsh-session-projection'
import { Session as SessionClass, SessionStore } from '@deepseek-ai/dsh-session-store'
import { TokenMeter } from '@deepseek-ai/dsh-token-meter'
import { runExport, runShake } from '../src/terminal/chat/session/context-actions.ts'
import { renderSessionHtml } from '../src/terminal/chat/session/session-html.ts'
import { renderSessionMarkdown } from '../src/terminal/chat/session/session-markdown.ts'

const attachment = `<attachment id="1" type="paste" size="many">\n${'原文'.repeat(5000)}\n</attachment>`
const prompt = '请保留整个问题 [paste #1] ' + '问题'.repeat(5000)
const output = `开头${'行'.repeat(2048)}隐藏在中间的诊断${'列'.repeat(2048)}结尾`
const append = { surfaceOp: 'append' } as const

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

function turn(session: Session, turn: number): void {
  const step = { turn, step: 1 }
  session.append('turn/start', { turn })
  session.append('step/start', step)
  if (turn === 1) session.append('system/message', { ...step, message: createSystemMessage('系统说明，不应导出') }, append)
  session.append('user/message', createUserMessage({
    source: { kind: 'user' },
    content: [{ type: 'text', text: prompt }, { type: 'text', text: attachment }],
  }), append)
  const callId = ToolCallId(`调用-${turn}`)
  const name = 'read<file>'
  const args = '{"path":"</pre><script>oops</script>"}'
  const message = createAssistantMessage({
    source: { provider: 'test', model: 'test', replayState: '不导出的内部信息' },
    content: [
      { type: 'text', text: '先看文件 & 再回答。' },
      { type: 'tool-call', name, arguments: args, id: callId },
    ],
  })
  session.append('assistant/message', { ...step, message, stream: [] }, append)
  session.append('tool/call', { ...step, callId, name, arguments: args })
  session.append('tool/result', {
    ...step,
    message: createToolResultMessage({
      callId, content: [{ type: 'text', text: output }, { type: 'text', text: '错误详情' }], isError: true,
    }),
    error: { name: 'IO', code: 'BAD_INPUT', reason: '无法读取 <tag>' },
  }, append)
  session.append('step/end', step)
  session.append('turn/end', { turn, reason: { kind: 'completed' } })
}

test('/shake shortens the actual DSH request, survives replay and keeps the append-origin transcript', async t => {
  const ctx = await liveContext(t)
  const session = await liveSession(ctx, SessionId('shake'))
  let persisted: Session | undefined
  ctx.on('session/flush', live => {
    const data = new ArraySessionData(checkSessionLog(
      live.id, live.header, live.snapshotEvents(), live.inheritedEventCount, 'snapshot',
    ), ctx.sessionData)
    persisted = SessionClass.fromData(data, { mode: 'create' })
  })
  turn(session, 1)
  const recent = session.deriveMessages()
  assert.match((await runShake(ctx, session, '')).text ?? '', /未变化/u)
  assert.deepEqual(session.deriveMessages(), recent)
  turn(session, 2)
  const before = session.deriveMessages()
  const tokens = ctx.tokenMeter.measure(session).surfaceTokens
  const response = await runShake(ctx, session, '')
  assert.equal(response.kind, 'success', response.text)
  assert.match(response.text ?? '', /1 条工具结果、1 个上下文块/u)
  const after = session.deriveMessages()
  assert.ok(ctx.tokenMeter.measure(session).surfaceTokens < tokens)
  assert.deepEqual(after.map(message => message.role), before.map(message => message.role))
  assert.deepEqual(after[0], before[0])
  assert.deepEqual(after[1]?.content[0], { type: 'text', text: prompt })
  assert.match(JSON.stringify(after[1]?.content[1]), /\/shake/u)
  assert.deepEqual(after[2], before[2])
  const result = after[3]
  assert.ok(result?.role === 'tool')
  assert.equal(result.toolCallId, '调用-1')
  assert.equal(result.source.callId, result.toolCallId)
  assert.equal(result.isError, true)
  assert.match(JSON.stringify(result.content), /开头.*\/shake.*错误详情/u)
  assert.doesNotMatch(JSON.stringify(result.content), /隐藏在中间的诊断/u)
  assert.deepEqual(after.slice(4), before.slice(4))
  assert.deepEqual(persisted?.deriveMessages(), after)
  assert.match((await runShake(ctx, session, '')).text ?? '', /未变化/u)
  assert.deepEqual(session.deriveMessages(), after)

  const meta = { cwd: '/a&b', title: `标题 </title>'`, sessionId: session.id, createdAt: 1, exportedAt: 2 }
  const markdown = renderSessionMarkdown(session.snapshotEvents(), meta)
  assert.equal(markdown.match(/请保留整个问题/gu)?.length, 2)
  assert.equal(markdown.match(/隐藏在中间的诊断/gu)?.length, 2)
  assert.doesNotMatch(markdown, /\/shake/u)
  const html = renderSessionHtml(session.snapshotEvents(), meta)
  assert.match(html, /<html lang="zh-CN">/u)
  assert.match(html, /标题 &lt;\/title&gt;&#39;/u)
  assert.match(html, /先看文件 &amp; 再回答/u)
  assert.match(html, /工具调用 · Read&lt;file&gt; · 调用-1/u)
  assert.match(html, /工具失败 · Read&lt;file&gt; · 调用-1/u)
  assert.match(html, /无法读取 &lt;tag&gt;/u)
  assert.match(html, /&lt;script&gt;oops&lt;\/script&gt;/u)
  assert.equal(html.match(/隐藏在中间的诊断/gu)?.length, 2)
  assert.equal(html.match(/工具调用/gu)?.length, 2)
  assert.doesNotMatch(html, /<script|系统说明|内部信息|\/shake|\bsrc=|\bhref=/iu)
})

test('/export never overwrites a named transcript and concurrent automatic paths are distinct', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'dsh-pi-export-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  const ctx = await liveContext(t)
  const options = { title: '原始标题', cwd, exportedAt: 1_700_000_000_000 }
  const session = await liveSession(ctx, SessionId('a/b'))
  turn(session, 1)
  const path = '目录/有 空格.html'
  assert.equal((await runExport(session, path, options)).kind, 'success')
  const collision = await runExport(session, path, { ...options, title: '覆盖标题' })
  assert.equal(collision.kind, 'error')
  assert.match(collision.text ?? '', /未覆盖/u)
  assert.match(await readFile(join(cwd, '.dsh-pi', path), 'utf8'), /<title>原始标题<\/title>/u)
  const automatic = await Promise.all([runExport(session, '', options), runExport(session, '', options)])
  assert.ok(automatic.every(result => result.kind === 'success'))
  const files = await readdir(join(cwd, '.dsh-pi', 'exports'))
  assert.equal(files.length, 2)
  assert.ok(files.every(file => file.startsWith('a_b-') && file.endsWith('.html')))
})
