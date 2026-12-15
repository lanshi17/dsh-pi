/** Model-surface cleanup and offline transcript export for the terminal. */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { createUserMessage, errorChain, type ContentBlock } from '@deepseek-ai/dsh-llm'
import type { Session, SessionEventInput } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-reference'
import type {} from '@deepseek-ai/dsh-token-meter'
import { workspaceDataPath } from '../../data-paths.js'
import { displayInlineText } from '../components/text.ts'
import { renderSessionHtml } from './session-html.ts'

const TOOL_LIMIT = 2_048
const CONTEXT_LIMIT = 8_192
const ATTACHMENT = /^<attachment id="\d+" type="(?:paste|image|code|file)"(?:\s|>)/u

const EDGE = 384
const OMISSION = '\n[… /shake 已省略中段，原文保留在会话日志中 …]\n'

/** Clip one logical output, even if streamed into many small text blocks. Never join its omitted middle. */
function shortenTool(content: readonly ContentBlock[]): ContentBlock[] | undefined {
  let size = 0
  for (const part of content) if (part.type === 'text') size += part.text.length
  if (size <= TOOL_LIMIT) return undefined
  const kept: ContentBlock[] = []
  let offset = 0
  for (const part of content) {
    if (part.type !== 'text') {
      kept.push(part)
      continue
    }
    const end = offset + part.text.length
    if (end <= EDGE || offset >= size - EDGE) {
      kept.push(part)
    } else {
      let text = ''
      if (offset <= EDGE) text = part.text.slice(0, EDGE - offset).replace(/[\uD800-\uDBFF]$/u, '') + OMISSION
      if (end > size - EDGE) text += part.text.slice(size - EDGE - offset).replace(/^[\uDC00-\uDFFF]/u, '')
      if (text) kept.push({ type: 'text', text })
    }
    offset = end
  }
  return kept
}

/** Only the current surface is eligible. Replacing a shadowed node would resurrect stale history. */
function planShake(session: Session) {
  const events = session.snapshotEvents()
  const latest = events.findLast(event => event.type === 'turn/start')
    ?? events.findLast(event => event.type === 'user/message' && event.surfaceOp === 'append' && event.data.source.kind === 'user')
  const changes: SessionEventInput[] = []
  let tools = 0
  let blocks = 0
  if (!latest) return { changes, tools, blocks }
  for (const seq of session.surface.nodes) {
    if (seq >= latest.seq) continue
    const event = events[seq]!
    if (event.type !== 'tool/result' && event.type !== 'user/message') continue
    // Read DSH's projected content so a previously offloaded image stays offloaded.
    const message = session.deriveEventMessage(event)
    if (message === null) continue
    let content: ContentBlock[] | undefined
    if (event.type === 'tool/result') {
      content = shortenTool(message.content)
      if (!content) continue
      tools++
    } else {
      const source = message.source
      const recall = String(source.kind) === 'session-reference'
      for (const [index, part] of message.content.entries()) {
        if (part.type !== 'text' || part.text.length <= CONTEXT_LIMIT) continue
        // The user's actual prompt, however long, is not an attachment.
        if (!recall && !(source.kind === 'user' && index > 0 && ATTACHMENT.test(part.text))) continue
        content ??= message.content.slice()
        const head = part.text.slice(0, EDGE).replace(/[\uD800-\uDBFF]$/u, '')
        const tail = part.text.slice(-EDGE).replace(/^[\uDC00-\uDFFF]/u, '')
        content[index] = { type: 'text', text: head + OMISSION + tail }
        blocks++
      }
    }
    if (content === undefined) continue
    const intent = { surfaceOp: { op: 'replace' as const, startSeq: seq, endSeq: seq }, sourceEventSeqs: [seq] }
    if (event.type === 'tool/result') {
      changes.push(['tool/result', { ...event.data, message: { ...event.data.message, content } }, intent])
    } else {
      changes.push(['user/message', createUserMessage({ source: event.data.source, content }), intent])
    }
  }
  return { changes, tools, blocks }
}

/** Commit a single validated DSH batch so observers always see a complete request history. */
export async function runShake(ctx: Context, session: Session, rawInput: string): Promise<CommandResult> {
  if (rawInput.trim()) return { kind: 'error', text: '用法：/shake' }
  let report: string | undefined
  try {
    const { changes, tools, blocks } = planShake(session)
    if (!changes.length) return { kind: 'success', text: '上下文未变化。最近一轮之前没有需要精简的大块内容。' }
    const before = ctx.tokenMeter.measure(session).surfaceTokens
    session.append(changes)
    report = `已精简 ${tools} 条工具结果、${blocks} 个上下文块，保留最近一轮和原始会话日志。`
    const after = ctx.tokenMeter.measure(session).surfaceTokens
    report += ` 预计节省 ${Math.round(before - after)} tokens（${Math.round(before)} → ${Math.round(after)}）。`
    await ctx.sessions.flush(session)
    return { kind: 'success', text: report }
  } catch (error) {
    const detail = displayInlineText(errorChain(error))
    return { kind: 'error', text: report === undefined ? `上下文精简失败：${detail}` : `${report} 未能确认持久化：${detail}` }
  }
}

interface ExportOptions {
  readonly cwd: string
  readonly title: string
  readonly exportedAt: number
}

/** Explicit paths never overwrite. A concurrent default export wins its own numbered file. */
export async function runExport(session: Session, rawInput: string, options: ExportOptions): Promise<CommandResult> {
  const path = rawInput.trim()
  if (path.startsWith('-')) return { kind: 'error', text: '用法：/export [路径]' }
  try {
    const html = renderSessionHtml(session.snapshotEvents(), {
      ...options, sessionId: session.id, createdAt: session.header.createdAt,
    })
    const stamp = new Date(options.exportedAt).toISOString().replace(/[-:]/gu, '').replace(/\..+$/u, '').replace('T', '-')
    const slug = session.id.replace(/[^a-zA-Z0-9._-]/gu, '_')
    const base = join('exports', `${slug}-${stamp}`)
    let target = workspaceDataPath(options.cwd, path || `${base}.html`)
    await mkdir(dirname(target), { recursive: true, mode: 0o700 })
    for (let suffix = 1; ; suffix++) {
      try {
        await writeFile(target, html, { flag: 'wx', mode: 0o600 })
        return { kind: 'success', text: `已导出离线 HTML 会话：${displayInlineText(target)}` }
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
        if (path) return { kind: 'error', text: `路径已存在，未覆盖：${displayInlineText(target)}` }
        target = workspaceDataPath(options.cwd, `${base}-${suffix}.html`)
      }
    }
  } catch (error) {
    return { kind: 'error', text: `导出 HTML 失败：${displayInlineText(errorChain(error))}` }
  }
}
