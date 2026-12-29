/** Self-contained UTF-8 transcript. No scripts, remote resources or trusted message markup. */
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { isReplacementSurfaceEvent, type SessionEvent } from '@deepseek-ai/dsh-session'
import { stripAnsi } from '../../core/text.ts'
import { toolCallLabel } from '../../components/transcript/tool-label.ts'
import { withoutAttachmentContext } from '../../components/transcript/content.ts'
import { COMPACTION_MARKER, transcriptToolCallIdsFrom } from '../../core/helpers.ts'
import type { SessionMarkdownMeta } from './session-markdown.ts'

const STYLE = `
:root { color-scheme: light dark; --paper: #fff; --ink: #1e2e39; --sub: #526370; --line: #d7e0e3; --accent: #006958; --user: #ecf7f4; --code: #f4f6f8; --bad: #ac321a }
@media (prefers-color-scheme: dark) {
  :root { --paper: #13191d; --ink: #e1e9ee; --sub: #a7b9c4; --line: #37444c; --accent: #7addc4; --user: #17312d; --code: #1a2329; --bad: #ffac9b }
}
body { max-width: 52rem; margin: auto; padding: 2rem clamp(1rem, 4vw, 3rem) 5rem; background: var(--paper); color: var(--ink); font: 1rem/1.7 system-ui, sans-serif; overflow-wrap: anywhere }
header, h2 { border-bottom: 1px solid var(--line); padding-bottom: .8rem; color: var(--sub); font-size: .875rem }
h1 { font-size: 1.7rem; line-height: 1.3; margin: .4rem 0 1rem; color: var(--ink) }
h2 { margin: 2rem 0 1rem }
article { padding: .9rem 1rem; margin: .6rem 0; border-radius: .7rem }
.user { background: var(--user) }
strong { font-size: .9rem; color: var(--accent) }
pre { margin: .5rem 0 0; font: inherit; white-space: pre-wrap; tab-size: 4 }
details { margin: .5rem 0; background: var(--code); border: 1px solid var(--line); border-radius: .55rem; padding: .6rem 1rem }
summary { cursor: pointer; color: var(--sub); font-size: .875rem; font-weight: 600 }
summary:hover, summary:focus-visible { color: var(--accent) }
.failed { border-color: var(--bad) }
.failed summary { color: var(--bad) }
details pre { font: .87rem/1.55 ui-monospace, monospace; max-height: 65vh; overflow: auto }
@media print { details pre { max-height: none; overflow: visible } }
`

function escape(text: string): string {
  return stripAnsi(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

function time(value: number): string {
  return new Date(value).toISOString().replace('T', ' ').replace(/\.\d+Z$/u, ' UTC')
}

/** Never dereference attachment paths or embed provider-private replay data. */
function visibleText(content: readonly ContentBlock[]): string {
  const parts: string[] = []
  for (const block of content) {
    if (block.type === 'text') parts.push(block.text)
    else if (block.type === 'image') {
      const { name, mediaType, width, height } = block.attachment
      parts.push(`[图片 · ${name ?? mediaType} · ${width} × ${height}]`)
    } else if (block.type === 'file') {
      parts.push(`[文件 · ${block.attachment.name} · ${block.attachment.bytes} 字节]`)
    }
  }
  return parts.join('\n')
}

function tool(label: string, text: string, failed = false): string {
  return `<details${failed ? ' class="failed" open' : ''}><summary>${escape(label)}</summary><pre>${escape(text)}</pre></details>`
}

/** Read append-origin events even when later compaction has shadowed their entire turn. */
export function renderSessionHtml(events: readonly SessionEvent[], meta: SessionMarkdownMeta): string {
  const title = escape(meta.title.trim() || `会话 ${meta.sessionId}`)
  const html = [`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${STYLE}</style>
</head>
<body>
<header>dsh-pi · 会话记录
<h1>${title}</h1>
工作目录 · ${escape(meta.cwd)}<br>
会话 · ${escape(meta.sessionId)}<br>
创建于 ${time(meta.createdAt)} · 导出于 ${time(meta.exportedAt)}
</header>
<main>`]
  const calls = new Map<string, string>()
  const transcriptCalls = transcriptToolCallIdsFrom(events)
  for (const event of events) {
    if (isReplacementSurfaceEvent(event)) {
      if (event.type === 'user/message') html.push(`<p class="muted">${escape(COMPACTION_MARKER)}</p>`)
      continue
    }
    switch (event.type) {
      case 'turn/start':
        html.push(`<h2>第 ${escape(String(event.data.turn))} 轮 · ${time(event.time)}</h2>`)
        break
      case 'user/message': {
        if (event.data.source.kind !== 'user') break
        const text = visibleText(withoutAttachmentContext(event.data.content))
        if (text) html.push(`<article class="user"><strong>用户</strong><pre>${escape(text)}</pre></article>`)
        break
      }
      case 'assistant/message': {
        const { message, interrupted } = event.data
        const text = visibleText(message.content)
        if (text) html.push(`<article><strong>助手${interrupted ? ' · 已中断' : ''}</strong><pre>${escape(text)}</pre></article>`)
        // The assistant block also covers a call whose execution never started.
        for (const block of message.content) {
          if (block.type !== 'tool-call') continue
          calls.set(block.id, block.name)
          html.push(tool(`工具调用 · ${toolCallLabel(block.name)} · ${block.id}`, block.arguments))
        }
        break
      }
      case 'tool/call': {
        const { callId, name, arguments: args } = event.data
        if (!transcriptCalls.has(callId)) break
        if (!calls.has(callId)) html.push(tool(`工具调用 · ${toolCallLabel(name)} · ${callId}`, args))
        calls.set(callId, name)
        break
      }
      case 'tool/result': {
        const { error, message } = event.data
        const id = message.toolCallId
        const name = calls.get(id)
        calls.delete(id)
        const failed = message.isError === true
        const label = [failed ? '工具失败' : '工具结果', name === undefined ? undefined : toolCallLabel(name), id].filter(Boolean).join(' · ')
        const detail = error ? `${[error.name, error.code, error.reason].filter(Boolean).join(' · ')}\n` : ''
        html.push(tool(label, detail + (visibleText(message.content) || '（无文本输出）'), failed))
        break
      }
    }
  }
  if (html.length === 1) html.push('<p>暂无对话记录。</p>')
  html.push('</main>\n</body>\n</html>\n')
  return html.join('\n')
}
