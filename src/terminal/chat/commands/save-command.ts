/**
 * `/save` command execution extracted from the interactive terminal controller.
 *
 * Exports a session transcript (Markdown/JSON/JSONL) or an assistant code block
 * into the workspace's private data directory with collision-safe auto-naming
 * and overwrite confirmation.
 * @module dsh-pi/terminal/chat/save-command
 */

import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { errorChain } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { workspaceDataPath, writeAtomic } from '../../../shared/config/data-paths.js'
import { displayText } from '../../core/text.ts'
import { messages } from '../../core/i18n.ts'
import { codeExtension, codeLanguages, normalizeLanguage, selectCodeBlock, type CodeBlock } from '../../core/clipboard.ts'
import type { SaveRequest } from '../session/save-request.ts'
import { turnViewRange, withinTurnView, type TurnViewRange } from '../session/turn-view.ts'

type SaveFormat = 'markdown' | 'json' | 'jsonl'

export interface SaveCommandDeps {
  readonly cwd: string
  readonly sessionId: string
  readonly sessionTitle: string | undefined
  readonly createdAt: number
  readonly assistantAnswers: readonly string[]
  readonly submittedViewRange: TurnViewRange | undefined
  readonly snapshotEvents: () => readonly SessionEvent[]
  readonly now: () => number
  readonly parseSaveRequest: (raw: string) => Promise<SaveRequest | { readonly error: string }>
  readonly renderMarkdown: (events: readonly SessionEvent[], meta: SaveExportMeta) => Promise<string>
  readonly renderJson: (events: readonly SessionEvent[], meta: SaveExportMeta) => Promise<string>
  readonly renderJsonl: (events: readonly SessionEvent[]) => Promise<string>
  readonly openConfirm: (title: string, detail: string, onConfirm: () => void, onCancel: () => void) => void
  readonly appendNotice: (text: string, tone?: 'info' | 'warning' | 'error') => void
}

export interface SaveExportMeta {
  readonly sessionId: string
  readonly title: string
  readonly cwd: string
  readonly createdAt: number
  readonly exportedAt: number
}

interface ResolvedScope {
  readonly events: readonly SessionEvent[]
  readonly title: string
  readonly scope: string
  readonly range: TurnViewRange | undefined
}

function resolveSaveScope(
  request: SaveRequest,
  snapshot: readonly SessionEvent[],
  sessionId: string,
  sessionTitle: string | undefined,
  submittedViewRange: TurnViewRange | undefined,
): ResolvedScope | { readonly error: string } {
  const range = request.turn !== undefined
    ? turnViewRange(snapshot, request.turn)
    : request.view === true ? submittedViewRange : undefined
  if (request.turn !== undefined && range === undefined) {
    return { error: `No turn ${String(request.turn)} in this session.` }
  }
  if (request.view === true && range === undefined) {
    return { error: 'No single-turn view is active; /view <turn> first or use --turn <n>.' }
  }
  if (range === undefined) {
    return { events: snapshot, title: sessionTitle ?? '', scope: '', range: undefined }
  }
  const baseTitle = sessionTitle === undefined || sessionTitle === '' ? `Session ${sessionId}` : sessionTitle
  return {
    events: snapshot.filter(event => withinTurnView(event, range)),
    title: `${baseTitle} · turn ${String(range.turn)}`,
    scope: `-turn-${String(range.turn)}`,
    range,
  }
}

function resolveSaveTargetPath(
  cwd: string,
  sessionId: string,
  request: SaveRequest,
  codeBlock: CodeBlock | undefined,
  scope: string,
  format: SaveFormat,
  timestamp: number,
): string | { readonly error: string } {
  const extension = request.code === true && codeBlock !== undefined
    ? `.${codeExtension(codeBlock.language)}`
    : format === 'jsonl' ? '.jsonl' : format === 'json' ? '.json' : '.md'
  const stamp = new Date(timestamp).toISOString().replace(/[-:]/gu, '').replace(/\..+$/u, '').replace('T', '-')
  const sessionSlug = sessionId.replace(/[^a-zA-Z0-9._-]/gu, '_')
  const codeLanguage = request.code === true && codeBlock !== undefined
    ? normalizeLanguage(codeBlock.language) || 'txt'
    : ''
  const label = request.code === true ? `-code-${codeLanguage.replace(/[^a-zA-Z0-9._-]/gu, '_')}` : scope
  const base = join('exports', `${sessionSlug}${label}-${stamp}`)
  try {
    let target = workspaceDataPath(cwd, request.path || `${base}${extension}`)
    if (!request.path) {
      for (let suffix = 1; existsSync(target); suffix += 1) {
        target = workspaceDataPath(cwd, `${base}-${String(suffix)}${extension}`)
      }
    }
    return target
  } catch (error) {
    return { error: errorChain(error) }
  }
}

async function renderSaveBody(
  request: SaveRequest,
  codeBlock: CodeBlock | undefined,
  format: SaveFormat,
  events: readonly SessionEvent[],
  meta: SaveExportMeta,
  deps: SaveCommandDeps,
): Promise<string> {
  if (request.code === true && codeBlock !== undefined) return `${codeBlock.body}\n`
  if (format === 'jsonl') return deps.renderJsonl(events)
  if (format === 'json') return deps.renderJson(events, meta)
  return deps.renderMarkdown(events, meta)
}

function writeSaveFile(cwd: string, target: string, body: string, overwrite: boolean): void {
  workspaceDataPath(cwd, target)
  if (overwrite) {
    writeAtomic(target, body)
    return
  }
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
  writeFileSync(target, body, { flag: 'wx', mode: 0o600, flush: true })
}

/** Execute `/save` using injected session/UI collaborators. */
export async function executeSaveCommand(rawInput: string, deps: SaveCommandDeps): Promise<CommandResult> {
  const request = await deps.parseSaveRequest(rawInput)
  if ('error' in request) return { kind: 'error', text: request.error }

  const selectedCode = request.code === true
    ? selectCodeBlock(deps.assistantAnswers, request.codeSelector ?? '')
    : undefined
  const codeBlock = selectedCode?.block
  if (request.code === true && codeBlock === undefined) {
    const languages = codeLanguages(deps.assistantAnswers)
    const selector = request.codeSelector ?? ''
    return {
      kind: 'error',
      text: `No ${selector === '' ? 'code' : selector} code block to save${languages.length === 0 ? '' : ` (have ${languages.join(', ')})`}.`,
    }
  }

  const scoped = resolveSaveScope(request, deps.snapshotEvents(), deps.sessionId, deps.sessionTitle, deps.submittedViewRange)
  if ('error' in scoped) return { kind: 'error', text: scoped.error }

  const format: SaveFormat = request.format ?? 'markdown'
  const targetOrError = resolveSaveTargetPath(deps.cwd, deps.sessionId, request, codeBlock, scoped.scope, format, deps.now())
  if (typeof targetOrError !== 'string') return { kind: 'error', text: targetOrError.error }
  const target = targetOrError

  const existed = existsSync(target)
  if (request.path !== '' && existed) {
    if (statSync(target, { throwIfNoEntry: false })?.isDirectory() === true) {
      return { kind: 'error', text: `${displayText(target)} is a directory; include a file name.` }
    }
    if (request.force !== true) {
      deps.openConfirm(
        'Overwrite existing file?',
        displayText(target),
        () => {
          void executeSaveCommand(`--force ${rawInput}`, deps).then(result => {
            if (result.kind === 'error' && result.text !== undefined && result.text !== '') {
              deps.appendNotice(result.text, 'error')
            }
          })
        },
        () => deps.appendNotice(messages().notices.saveCancelled),
      )
      return { kind: 'success' }
    }
  }

  try {
    const meta: SaveExportMeta = {
      sessionId: deps.sessionId,
      title: scoped.title,
      cwd: deps.cwd,
      createdAt: deps.createdAt,
      exportedAt: deps.now(),
    }
    const body = await renderSaveBody(request, codeBlock, format, scoped.events, meta, deps)
    writeSaveFile(deps.cwd, target, body, existed && request.force === true)

    const verb = request.path !== '' && existed && request.force === true
      ? messages().notices.saveVerbOverwrote
      : messages().notices.saveVerbSaved
    if (request.code === true && codeBlock !== undefined) {
      const language = normalizeLanguage(codeBlock.language) || 'txt'
      deps.appendNotice(messages().notices.saveCode(
        verb, selectedCode?.label ?? messages().notices.saveLast, language, displayText(target), Buffer.byteLength(body, 'utf8'),
      ))
      return { kind: 'success' }
    }
    const scopeLabel = scoped.range === undefined ? messages().notices.saveScopeSession : messages().notices.saveScopeTurn(scoped.range.turn)
    const formatLabel = format === 'jsonl' ? ' (JSONL)' : format === 'json' ? ' (JSON)' : ''
    deps.appendNotice(messages().notices.saveSession(
      verb, scopeLabel, formatLabel, scoped.events.length, displayText(target), Buffer.byteLength(body, 'utf8'),
    ))
    return { kind: 'success' }
  } catch (error: unknown) {
    return {
      kind: 'error',
      text: messages().notices.saveError(
        request.code === true ? messages().notices.saveWhatCode : messages().notices.saveWhatTranscript,
        errorChain(error),
      ),
    }
  }
}
