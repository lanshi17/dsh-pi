/**
 * `/help` renderer: titled sections of commands with aligned usage columns when
 * the terminal is wide enough and a stacked layout when it is not.
 * @module dsh-pi/terminal/components/help
 */

import { visibleWidth, wrapTextWithAnsi, type Component } from '@earendil-works/pi-tui'
import type { Palette } from './theme.ts'
import type { HelpEntry, HelpSection } from '../chat/slash.ts'

/** Entry indent inside a section. */
const ENTRY_INDENT = '  '
/** Indent for a stacked entry's usage line. */
const BODY_INDENT = '    '
/** Indent for a stacked entry's description, one step below its usage. */
const DESCRIPTION_INDENT = '      '

/**
 * Render the grouped command list appended by `/help`.
 *
 * Descriptions share the usage row while the usage text fits the column budget;
 * a long argument hint (for example `/pi` or `/goal`) drops the description to
 * its own indented block so neither wraps in the middle of a command name.
 */
export class CommandHelpComponent implements Component {
  constructor(
    private readonly sections: readonly HelpSection[],
    private readonly palette: Palette,
  ) {}

  invalidate(): void {}

  render(width: number): string[] {
    const safeWidth = Math.max(20, width)
    const columnCap = Math.min(38, Math.max(18, Math.floor(safeWidth * 0.42)))
    const descriptionColumn = ENTRY_INDENT.length + columnCap + 2
    const descriptionWidth = Math.max(10, safeWidth - descriptionColumn)
    const lines: string[] = [
      this.palette.bold(this.palette.accent('Commands')),
      ...wrapTextWithAnsi(
        this.palette.dim('Type / to filter. /help <text> searches. Tab completes names, arguments, @files and /skill: names.'),
        safeWidth,
      ),
    ]
    for (const section of this.sections) {
      lines.push('', this.palette.bold(this.palette.accent(section.title)))
      for (const entry of section.entries) {
        lines.push(...this.renderEntry(entry, safeWidth, columnCap, descriptionColumn, descriptionWidth))
      }
    }
    return lines
  }

  private renderEntry(
    entry: HelpEntry,
    width: number,
    columnCap: number,
    descriptionColumn: number,
    descriptionWidth: number,
  ): string[] {
    // `|` is the only break opportunity inside a long enumeration; spacing it
    // lets the wrapper keep whole alternatives on one line.
    const displayArgs = entry.args.replaceAll('|', ' | ')
    const usagePlain = displayArgs === '' ? entry.name : `${entry.name} ${displayArgs}`
    const usage = `${this.palette.accent(entry.name)}${displayArgs === '' ? '' : ` ${this.palette.dim(displayArgs)}`}`
    const inline = visibleWidth(usagePlain) <= columnCap
    if (inline) {
      const gap = ' '.repeat(Math.max(2, descriptionColumn - ENTRY_INDENT.length - visibleWidth(usagePlain)))
      const description = wrapTextWithAnsi(this.palette.dim(entry.description), descriptionWidth)
      const rows = description.map((line, index) =>
        index === 0
          ? `${ENTRY_INDENT}${usage}${gap}${line}`
          : `${' '.repeat(descriptionColumn)}${line}`)
      return rows
    }
    const usageBudget = Math.max(10, width - BODY_INDENT.length)
    const rows = wrapTextWithAnsi(usage, usageBudget).map(line => `${BODY_INDENT}${line}`)
    const descriptionWidthStacked = Math.max(10, width - DESCRIPTION_INDENT.length)
    for (const line of wrapTextWithAnsi(this.palette.dim(entry.description), descriptionWidthStacked)) {
      rows.push(`${DESCRIPTION_INDENT}${line}`)
    }
    return rows
  }
}
