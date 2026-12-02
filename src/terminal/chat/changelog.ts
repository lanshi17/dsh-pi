/**
 * `/changelog`: the package's CHANGELOG entries, rendered in a panel.
 *
 * oh-my-pi ships a `/changelog` reader over its own changelog. dsh-pi does the
 * same over this package's `CHANGELOG.md`: walk up from the workspace (then
 * from the module) until the file is found, split it by release headings, and
 * show the last N releases or everything.
 *
 * @module dsh-pi/terminal/chat/changelog
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, parse } from 'node:path'
import type { PanelRow } from '../pi.ts'

/** One release section of a changelog. */
export interface ChangelogSection {
  /** The `##` heading text. */
  readonly title: string
  /** Body lines, leading/trailing blanks trimmed. */
  readonly lines: readonly string[]
}

/** Which releases to show. */
export type ChangelogView = { readonly full: true } | { readonly last: number }

/**
 * Walk up from `start` looking for a `CHANGELOG.md`.
 * @param start - directory to start from.
 * @returns the file path, or undefined.
 */
export function findChangelog(start: string): string | undefined {
  let current = start
  const root = parse(current).root
  for (;;) {
    const candidate = join(current, 'CHANGELOG.md')
    if (existsSync(candidate)) return candidate
    if (current === root) return undefined
    current = dirname(current)
  }
}

/**
 * Split a changelog into release sections.
 * @param text - file contents.
 * @returns sections in file order; text before the first `##` is ignored.
 */
export function parseChangelog(text: string): ChangelogSection[] {
  const sections: ChangelogSection[] = []
  let title: string | undefined
  let lines: string[] = []
  const flush = (): void => {
    if (title === undefined) return
    while (lines.length > 0 && lines[0]!.trim() === '') lines.shift()
    while (lines.length > 0 && lines.at(-1)!.trim() === '') lines.pop()
    sections.push({ title, lines })
  }
  for (const line of text.split('\n')) {
    if (line.startsWith('## ')) {
      flush()
      title = line.slice(3).trim()
      lines = []
      continue
    }
    if (title !== undefined) lines.push(line)
  }
  flush()
  return sections
}

/**
 * Select the requested releases.
 * @param sections - parsed sections.
 * @param view - full or last N.
 * @returns the selected sections in file order.
 */
export function selectChangelog(sections: readonly ChangelogSection[], view: ChangelogView): ChangelogSection[] {
  if ('full' in view) return [...sections]
  const count = Math.max(1, Math.min(view.last, sections.length))
  return sections.slice(0, count)
}

/**
 * Build panel rows.
 * @param sections - selected releases.
 * @returns one heading per release and its body lines.
 */
export function changelogRows(sections: readonly ChangelogSection[]): PanelRow[] {
  const rows: PanelRow[] = []
  for (const section of sections) {
    rows.push({ text: section.title, tone: 'accent', bold: true, selectable: false })
    for (const line of section.lines) rows.push({ text: line === '' ? ' ' : `  ${line}`, tone: 'dim', selectable: false })
    rows.push({ text: '', selectable: false })
  }
  return rows
}

/**
 * Read and render the package changelog.
 * @param startDirs - directories to search, in order.
 * @param view - full or last N.
 * @returns the rows and how many releases they cover, or undefined without a file.
 */
export function readChangelog(startDirs: readonly string[], view: ChangelogView): { rows: PanelRow[], releases: number } | undefined {
  let file: string | undefined
  for (const dir of startDirs) {
    file = findChangelog(dir)
    if (file !== undefined) break
  }
  if (file === undefined) return undefined
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return undefined
  }
  const selected = selectChangelog(parseChangelog(text), view)
  return { rows: changelogRows(selected), releases: selected.length }
}
