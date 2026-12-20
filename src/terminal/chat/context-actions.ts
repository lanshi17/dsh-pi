/** Model-surface cleanup and offline transcript export for the terminal. */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { createUserMessage, errorChain, type ContentBlock, type Message } from '@deepseek-ai/dsh-llm'
import type { Session, SessionEventInput, SessionSeq } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-reference'
import type {} from '@deepseek-ai/dsh-token-meter'
import { workspaceDataPath } from '../../data-paths.js'
import { displayInlineText } from '../components/text.ts'
import { getService } from '../../services.js'
import { appendShakeRecord, ensureShakeProjection } from '../../shake.js'
import {
  compactArgumentCompletions,
  findCompactMode,
  parseCompactArgs,
  parseShakeMode,
  shakeArgumentCompletions,
  COMPACT_MODES,
  SHAKE_MODES,
  type CompactMode,
  type CompactModeDef,
  type ShakeMode,
} from './compact-command.ts'
import { renderSessionHtml } from './session-html.ts'
import { formatCompactTokens, formatTokenArrow } from './tokens.ts'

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

/** Count the message blocks a projection mode would remove from the current surface. */
function countShakeBlocks(session: Session, mode: 'images' | 'thinking'): number {
  let count = 0
  for (const message of session.deriveMessages()) {
    for (const block of message.content) {
      if (mode === 'images' ? block.type === 'image' : block.type === 'reasoning') count += 1
    }
  }
  return count
}

/** Price the projected message list, which includes derived projection rewrites. */
function measureProjectedSurface(ctx: Context, session: Session): number {
  const meter = getService<{
    measure(session: Session): { surfaceTokens: number }
    estimateMessage?(message: Message): number
  }>(ctx, 'tokenMeter')
  if (meter?.estimateMessage === undefined) return meter?.measure(session).surfaceTokens ?? 0
  let total = 0
  for (const message of session.deriveMessages()) total += meter.estimateMessage(message)
  return total
}

/**
 * Plan replacement events for images in replaceable input nodes. Assistant
 * model output cannot be replaced through the surface contract, so any image
 * it carries is handled by the durable projection record instead.
 */
function planShakeImages(session: Session) {
  const events = session.snapshotEvents()
  const changes: SessionEventInput[] = []
  let images = 0
  let needsProjection = false
  for (const seq of session.surface.nodes) {
    const event = events[seq]!
    if (event.type !== 'user/message' && event.type !== 'tool/result' && event.type !== 'assistant/message') continue
    const message = session.deriveEventMessage(event)
    if (message === null) continue
    const found = message.content.filter(block => block.type === 'image').length
    if (found === 0) continue
    images += found
    if (event.type === 'assistant/message') {
      needsProjection = true
      continue
    }
    const kept = message.content.filter(block => block.type !== 'image')
    const content = kept.length > 0 ? kept : [{ type: 'text' as const, text: '[image removed]' }]
    const intent = { surfaceOp: { op: 'replace' as const, startSeq: seq, endSeq: seq }, sourceEventSeqs: [seq] }
    if (event.type === 'tool/result') {
      changes.push(['tool/result', { ...event.data, message: { ...event.data.message, content } }, intent])
    } else {
      changes.push(['user/message', createUserMessage({ source: event.data.source, content }), intent])
    }
  }
  return { changes, images, needsProjection }
}

/** Read the full routed context size (tool envelope included) when a meter is mounted. */
function measureContext(ctx: Context, session: Session): number {
  return getService<{ measure(session: Session): { totalTokens: number } }>(ctx, 'tokenMeter')
    ?.measure(session).totalTokens ?? 0
}

async function runShakeElide(ctx: Context, session: Session): Promise<CommandResult> {
  let report: string | undefined
  try {
    const { changes, tools, blocks } = planShake(session)
    if (!changes.length) return { kind: 'success', text: '上下文未变化。最近一轮之前没有需要精简的大块内容。' }
    const before = ctx.tokenMeter.measure(session).surfaceTokens
    session.append(changes)
    report = `已精简 ${tools} 条工具结果、${blocks} 个上下文块，保留最近一轮和原始会话日志。`
    const after = ctx.tokenMeter.measure(session).surfaceTokens
    report += ` ${formatTokenArrow(before, after)}（节省 ${formatCompactTokens(before - after)}）。`
    await ctx.sessions.flush(session)
    return { kind: 'success', text: report }
  } catch (error) {
    const detail = displayInlineText(errorChain(error))
    return { kind: 'error', text: report === undefined ? `上下文精简失败：${detail}` : `${report} 未能确认持久化：${detail}` }
  }
}

async function runShakeImages(ctx: Context, session: Session): Promise<CommandResult> {
  let report: string | undefined
  try {
    const { changes, images, needsProjection } = planShakeImages(session)
    if (images === 0) return { kind: 'success', text: '上下文未变化。没有图片块（No images in this session）。' }
    const before = measureProjectedSurface(ctx, session)
    if (changes.length > 0) session.append(changes)
    if (needsProjection) appendShakeRecord(session, 'images')
    const after = measureProjectedSurface(ctx, session)
    report = `已移除 ${String(images)} 个图片块（Dropped ${String(images)} image${images === 1 ? '' : 's'} from this session），保留原始会话日志。`
    report += ` ${formatTokenArrow(before, after)}（节省 ${formatCompactTokens(before - after)}）。`
    await ctx.sessions.flush(session)
    return { kind: 'success', text: report }
  } catch (error) {
    const detail = displayInlineText(errorChain(error))
    return { kind: 'error', text: report === undefined ? `上下文精简失败：${detail}` : `${report} 未能确认持久化：${detail}` }
  }
}

async function runShakeThinking(ctx: Context, session: Session): Promise<CommandResult> {
  let report: string | undefined
  try {
    const count = countShakeBlocks(session, 'thinking')
    if (count === 0) return { kind: 'success', text: '上下文未变化。没有思考块（No thinking blocks in this session）。' }
    const before = measureProjectedSurface(ctx, session)
    appendShakeRecord(session, 'thinking')
    const after = measureProjectedSurface(ctx, session)
    report = `已移除 ${String(count)} 个思考块（Dropped ${String(count)} thinking block${count === 1 ? '' : 's'} from this session），保留原始会话日志。`
    report += ` ${formatTokenArrow(before, after)}（节省 ${formatCompactTokens(before - after)}）。`
    await ctx.sessions.flush(session)
    return { kind: 'success', text: report }
  } catch (error) {
    const detail = displayInlineText(errorChain(error))
    return { kind: 'error', text: report === undefined ? `上下文精简失败：${detail}` : `${report} 未能确认持久化：${detail}` }
  }
}

/** Commit a single validated DSH batch so observers always see a complete request history. */
export async function runShake(ctx: Context, session: Session, rawInput: string): Promise<CommandResult> {
  const mode = parseShakeMode(rawInput)
  if (typeof mode !== 'string') return { kind: 'error', text: mode.error }
  ensureShakeProjection(ctx)
  if (mode === 'elide') return runShakeElide(ctx, session)
  return mode === 'images' ? runShakeImages(ctx, session) : runShakeThinking(ctx, session)
}

/** Compaction capabilities this terminal consumes without depending on the backend package. */
interface CompactionServiceLike {
  compactNow(agent: unknown, signal: AbortSignal, sourceCommandId?: string): Promise<{ summarySeq?: SessionSeq } | null>
}

/** Options a `/compact` invocation passes to the host compaction service. */
export interface CompactCommandOptions {
  readonly agent?: unknown
  readonly signal?: AbortSignal
  readonly commandId?: string
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

/** Translate expected host compaction failures into concise command outcomes. */
function compactFailure(error: unknown): string {
  const record = recordOf(error)
  if (record?.['name'] === 'ManualCompactionError' && record['code'] !== undefined) {
    switch (record['code']) {
      case 'busy':
        return 'Compaction is unavailable because this process has an active compaction, or the agent is not idle.'
      case 'cancelled':
        return 'Compaction cancelled.'
      case 'changed':
        return 'The history selected for compaction changed before it could be replaced. The attempt is recorded in the session log.'
      case 'summary':
        return 'Compaction could not produce a useful summary. The attempt is recorded in the session log.'
      case 'commit':
        return 'Compaction did not finish cleanly; some session history may have changed. Inspect the current session state before retrying.'
      case 'persistence':
        return 'Compaction finished, but the session could not be saved.'
    }
  }
  return `Compaction failed: ${displayInlineText(errorChain(error))}`
}

/**
 * Execute one `/compact [mode] [focus]` invocation.
 *
 * Modes DSH's compaction service can summarize share `compactNow`; server
 * compaction falls back to that local summary, and modes that produce no LLM
 * summary fall back to local elision when the host lacks their dedicated
 * backend. The outcome reports the direct before → after token arrow.
 */
export async function runCompact(
  ctx: Context,
  session: Session,
  rawInput: string,
  options: CompactCommandOptions = {},
): Promise<CommandResult> {
  const parsed = parseCompactArgs(rawInput)
  if ('error' in parsed) return { kind: 'error', text: parsed.error }
  const mode: CompactMode = parsed.mode ?? 'soft'
  if (mode === 'shake') return runShake(ctx, session, 'elide')
  if (mode === 'snapcompact') return runShake(ctx, session, 'elide')

  const engine = getService<CompactionServiceLike>(ctx, 'compaction')
  if (engine === undefined) {
    return { kind: 'error', text: 'Compaction is unavailable: this host does not expose the compaction service.' }
  }
  if (options.agent === undefined) return { kind: 'error', text: 'Compaction requires an active agent.' }
  const signal = options.signal ?? new AbortController().signal
  const before = measureContext(ctx, session)
  try {
    const result = await engine.compactNow(options.agent, signal, options.commandId)
    if (result === null) return { kind: 'success', text: '没有可压缩的历史 — No compactable history yet.' }
    const after = measureContext(ctx, session)
    return {
      kind: 'success',
      text: formatTokenArrow(before, after),
      ...result.summarySeq === undefined ? {} : { sourceEventSeq: result.summarySeq },
    }
  } catch (error) {
    if (signal.aborted) return { kind: 'error', text: 'Compaction cancelled.' }
    return { kind: 'error', text: compactFailure(error) }
  }
}

export {
  compactArgumentCompletions,
  findCompactMode,
  parseCompactArgs,
  parseShakeMode,
  shakeArgumentCompletions,
  COMPACT_MODES,
  SHAKE_MODES,
  formatCompactTokens,
  formatTokenArrow,
  type CompactMode,
  type CompactModeDef,
  type ShakeMode,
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
