/**
 * Editor autocomplete provider merging path-only file candidates and optional
 * session-reference snapshots with the base slash-command completions.
 * @module dsh-pi/terminal/chat/autocomplete
 */

import {
  CombinedAutocompleteProvider,
  type AutocompleteItem,
  type AutocompleteProvider,
} from '#omp-tui'
import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  formatSessionReferenceMention,
  type SessionReferenceResolver,
} from '@deepseek-ai/dsh-session-reference'
import { messages } from '../../core/i18n.ts'
import { displayInlineText } from '../../core/text.ts'
import { activeAtToken, formatFileMention, WorkspaceFileSearch } from './file-autocomplete.ts'

// pi-tui hides descriptions in narrow terminals. Keep the action or live
// status in the primary column, with a gap even for long command names.
function commandLabel(name: string, text: string): string {
  return `${name.padEnd(9)} ${displayInlineText(text)}`
}

/** Merge path-only file candidates and optional session snapshots with commands. */
export class ReferenceAutocompleteProvider implements AutocompleteProvider {
  private pendingReferences: AbortController | undefined

  constructor(
    private readonly base: CombinedAutocompleteProvider,
    private readonly files: WorkspaceFileSearch,
    private readonly sessions: SessionReferenceResolver | undefined,
    private readonly agent: Agent,
    private readonly commandStatus?: () => Readonly<Record<string, string>>,
  ) {}

  getSuggestions(lines: string[], cursorLine: number, cursorCol: number) {
    return this.suggest(lines, cursorLine, cursorCol, false)
  }

  getForceFileSuggestions(lines: string[], cursorLine: number, cursorCol: number) {
    return this.suggest(lines, cursorLine, cursorCol, true)
  }

  private async suggest(
    lines: string[],
    cursorLine: number,
    cursorCol: number,
    force: boolean,
  ) {
    // OMP drops stale menus by request ID but does not pass an AbortSignal.
    // Stop the previous reference lookup without killing the shared file index.
    this.pendingReferences?.abort()
    this.pendingReferences = undefined
    const currentLine = lines[cursorLine] ?? ''
    const token = activeAtToken(currentLine, cursorCol)
    if (token === undefined) this.files.invalidate()

    // `/help /name` accepts an optional slash. Hide it from OMP's mid-prompt
    // skill lookup, then restore the full argument for replacement on accept.
    const beforeCursor = currentLine.slice(0, cursorCol)
    const helpArgument = cursorLine === 0 && /^\/help (\/\S*)$/u.exec(beforeCursor)?.[1]
    if (helpArgument) {
      const input = `/help ${helpArgument.replace(/^\/+/u, '')}`
      const result = await this.base.getSuggestions([input], 0, input.length)
      if (result) result.prefix = helpArgument
      return result
    }

    // Explicit Tab normally requests paths, but slash arguments must first
    // reach the command's own completion provider.
    const basePromise = force && !/^\/[^\s/]+\s/u.test(beforeCursor)
      ? this.base.getForceFileSuggestions(lines, cursorLine, cursorCol)
      : this.base.getSuggestions(lines, cursorLine, cursorCol)
    if (token === undefined) {
      if (force || currentLine[0] !== '/' || cursorCol === 0) return basePromise
      const result = await basePromise
      if (result === null || result.prefix.length !== cursorCol) return result
      const status = this.commandStatus?.()
      if (result.prefix === '/') {
        const quick = messages().composer.quick
        const items: AutocompleteItem[] = []
        for (const [name, description] of Object.entries(quick)) {
          const item = result.items.find(candidate => candidate.value === name)
          if (item === undefined) continue
          const row = { value: item.value, label: commandLabel(name, description) }
          if (name === 'retry' && status !== undefined && Object.hasOwn(status, name)) items.unshift(row)
          else items.push(row)
        }
        for (const item of result.items) {
          if (!Object.hasOwn(quick, item.value)) items.push(item)
        }
        result.items = items
      }
      // pi-tui creates fresh command items per query. Only change their labels
      // so fuzzy ranking, argument hints and insertion values stay intact.
      if (status !== undefined) {
        for (const item of result.items) {
          const text = Object.hasOwn(status, item.value) ? status[item.value] : undefined
          if (text) item.label = commandLabel(item.value, text)
        }
      }
      return result
    }
    this.pendingReferences = new AbortController()
    const { signal } = this.pendingReferences
    const filePromise = this.files.list(token.query, signal).catch(() => [])
    const sessionPromise = this.sessions === undefined || token.quoted
      ? Promise.resolve([])
      : this.sessions.listCandidates(this.agent, token.query, undefined, signal).catch(() => [])
    const [base, fileCandidates, sessionCandidates] = await Promise.all([
      basePromise,
      filePromise,
      sessionPromise,
    ])
    if (signal.aborted) return null
    this.pendingReferences = undefined
    const fileItems: AutocompleteItem[] = fileCandidates.flatMap((candidate) => {
      const value = formatFileMention(candidate, token.quoted)
      if (value === undefined) return []
      const name = candidate.path.slice(candidate.path.lastIndexOf('/') + 1)
      const directory = candidate.kind === 'directory'
      return [{
        value,
        label: `${directory ? 'Folder' : 'File'} · ${displayInlineText(name)}${directory ? '/' : ''}`,
        description: displayInlineText(candidate.path),
      }]
    })
    const sessionItems: AutocompleteItem[] = sessionCandidates.map((candidate) => {
      const mentionLabel = displayInlineText(candidate.label)
      const sessionId = displayInlineText(candidate.sessionId)
      const location = candidate.cwd === undefined ? '(no cwd)' : displayInlineText(candidate.cwd)
      const description = `${candidate.label === candidate.sessionId ? '' : `${sessionId} · `}${location} · ${new Date(candidate.createdAt).toISOString()}`
      return {
        value: formatSessionReferenceMention({ sessionId: candidate.sessionId, label: mentionLabel }),
        label: `Session · ${mentionLabel}`,
        description,
      }
    })
    const items = [...fileItems, ...sessionItems]
    if (items.length === 0) return base
    const seen = new Set(items.map(item => item.value))
    for (const item of base?.items ?? []) {
      if (seen.has(item.value)) continue
      seen.add(item.value)
      items.push(item)
    }
    return { items, prefix: token.prefix }
  }

  applyCompletion(
    lines: string[],
    cursorLine: number,
    cursorCol: number,
    item: AutocompleteItem,
    prefix: string,
  ): { lines: string[]; cursorLine: number; cursorCol: number } {
    return this.base.applyCompletion(lines, cursorLine, cursorCol, item, prefix)
  }

  shouldTriggerFileCompletion(lines: string[], cursorLine: number, cursorCol: number): boolean {
    return this.base.shouldTriggerFileCompletion(lines, cursorLine, cursorCol)
  }
}
