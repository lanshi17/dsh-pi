/**
 * Editor autocomplete provider merging path-only file candidates and optional
 * session-reference snapshots with the base slash-command completions.
 * @module dsh-pi/terminal/chat/autocomplete
 */

import {
  CombinedAutocompleteProvider,
  type AutocompleteItem,
  type AutocompleteProvider,
  type AutocompleteSuggestions,
} from '@earendil-works/pi-tui'
import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  formatSessionReferenceMention,
  type SessionReferenceResolver,
} from '@deepseek-ai/dsh-session-reference'
import { messages } from '../i18n.ts'
import { displayInlineText } from '../components/text.ts'
import { activeAtToken, formatFileMention, WorkspaceFileSearch } from './file-autocomplete.ts'

// pi-tui hides descriptions in narrow terminals. Keep the action or live
// status in the primary column, with a gap even for long command names.
function commandLabel(name: string, text: string): string {
  return `${name.padEnd(9)} ${displayInlineText(text)}`
}

/** Merge path-only file candidates and optional session snapshots with commands. */
export class ReferenceAutocompleteProvider implements AutocompleteProvider {
  constructor(
    private readonly base: CombinedAutocompleteProvider,
    private readonly files: WorkspaceFileSearch,
    private readonly sessions: SessionReferenceResolver | undefined,
    private readonly agent: Agent,
    private readonly commandStatus?: () => Readonly<Record<string, string>>,
  ) {}

  async getSuggestions(
    lines: string[],
    cursorLine: number,
    cursorCol: number,
    options: { signal: AbortSignal; force?: boolean },
  ): Promise<AutocompleteSuggestions | null> {
    const currentLine = lines[cursorLine]
    /* v8 ignore next -- Editor always supplies its current state line. */
    if (currentLine === undefined) return this.base.getSuggestions(lines, cursorLine, cursorCol, options)
    const beforeCursor = currentLine.slice(0, cursorCol)
    // Explicit Tab on `/command <argument>` must ask the command for argument
    // suggestions. pi-tui passes force=true there, which CombinedAutocomplete
    // treats as a path-completion request and skips slash argument completion.
    const slashArgument = /^\/[^\s/]+\s/u.test(beforeCursor)
    const basePromise = this.base.getSuggestions(
      lines,
      cursorLine,
      cursorCol,
      options.force === true && slashArgument ? { ...options, force: false } : options,
    )
    const token = activeAtToken(currentLine, cursorCol)
    if (token === undefined) {
      this.files.invalidate()
      if (options.force || currentLine[0] !== '/' || cursorCol === 0) return basePromise
      const result = await basePromise
      // Only command names consume the full prefix. An argument such as
      // `/help /retry` can itself start with a slash.
      if (result === null || result.prefix.length !== cursorCol || options.signal.aborted) return result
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
    const filePromise = this.files.list(token.query, options.signal).catch(() => [])
    const sessionPromise = this.sessions === undefined || token.quoted
      ? Promise.resolve([])
      : this.sessions.listCandidates(this.agent, token.query, undefined, options.signal).catch(() => [])
    const [base, fileCandidates, sessionCandidates] = await Promise.all([
      basePromise,
      filePromise,
      sessionPromise,
    ])
    if (options.signal.aborted) return base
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
    return { items: [...items, ...(base?.items ?? [])], prefix: token.prefix }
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
