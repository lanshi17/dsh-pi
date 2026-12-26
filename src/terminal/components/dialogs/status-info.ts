/**
 * OMP-style session-info sheet for `/status`: a framed box with identity
 * fields, a context-window meter, provider/session fields, compact stats grids,
 * and scrollable system prompt/tool sections. Scrolling uses a right-hand
 * thumb bar; Esc/q closes the sheet like other read-only panels.
 *
 * @module dsh-pi/terminal/components/dialogs/status-info
 */

import { Key, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component } from '#omp-tui'
import { displayText } from '../../core/text.ts'
import type { Palette } from '../../core/theme.ts'
import type { StatusContext, StatusField, StatusGroup, StatusReport } from '../../core/status-report.ts'

/** Localized chrome for the status sheet. */
export interface StatusInfoDialogStrings {
  readonly title: string
  readonly footer: string
}

/** Collaborators the status sheet needs at construction time. */
export interface StatusInfoDialogDeps {
  readonly palette: Palette
  readonly report: StatusReport
  readonly strings: StatusInfoDialogStrings
  readonly cancel: () => void
  readonly availableRows: () => number
}

function paintValue(palette: Palette, field: StatusField): string {
  const value = displayText(field.value)
  return field.tone === undefined ? value : palette[field.tone](value)
}

function wrapOrBlank(text: string, width: number): string[] {
  const lines = wrapTextWithAnsi(text, width)
  return lines.length === 0 ? [''] : lines
}

function headingLine(text: string, width: number, palette: Palette): string {
  return truncateToWidth(palette.bold(palette.accent(displayText(text))), width, '')
}

/** Render aligned label/value rows with wrapped values and hanging indents. */
function fieldLines(fields: readonly StatusField[], width: number, palette: Palette): string[] {
  if (fields.length === 0) return []
  const labelWidth = Math.max(...fields.map(field => visibleWidth(field.label)))
  const indent = labelWidth + 2
  const valueWidth = Math.max(1, width - indent)
  const lines: string[] = []
  for (const field of fields) {
    const label = palette.dim(displayText(field.label))
    const pad = ' '.repeat(Math.max(0, labelWidth - visibleWidth(field.label)) + 2)
    const wrapped = wrapOrBlank(paintValue(palette, field), valueWidth)
    lines.push(`${label}${pad}${wrapped[0] ?? ''}`)
    for (const continuation of wrapped.slice(1)) lines.push(`${' '.repeat(indent)}${continuation}`)
  }
  return lines
}

/** Render the OMP-style context header and meter bar. */
function contextLines(context: StatusContext, width: number, palette: Palette): string[] {
  const label = displayText(context.label)
  const summary = palette.dim(displayText(context.summary))
  const percent = context.percentText === undefined || context.percentText === ''
    ? ''
    : `  ${palette.bold(context.percentText)}`
  const right = `${summary}${percent}`
  const gap = Math.max(1, width - visibleWidth(label) - visibleWidth(right))
  const head = truncateToWidth(`${label}${' '.repeat(gap)}${right}`, width, '')
  const lines = [head]
  if (context.percent !== undefined) {
    const barWidth = Math.min(28, Math.max(8, width - 2))
    const clamped = Math.max(0, Math.min(100, context.percent))
    const filled = Math.round(barWidth * clamped / 100)
    const color = context.percent >= 90 ? palette.error : context.percent >= 70 ? palette.warning : palette.accent
    lines.push(`${color('█'.repeat(filled))}${palette.dim('░'.repeat(barWidth - filled))}`)
  }
  return lines
}

/** Render stats groups side by side when wide, otherwise stacked. */
function statsLines(groups: readonly StatusGroup[], width: number, palette: Palette): string[] {
  const block = (group: StatusGroup, blockWidth: number): string[] => [
    headingLine(group.heading, blockWidth, palette),
    ...fieldLines(group.fields, blockWidth, palette),
  ]
  if (width < 64 || groups.length < 2) {
    const lines: string[] = []
    for (const group of groups) {
      if (lines.length > 0) lines.push('')
      lines.push(...block(group, width))
    }
    return lines
  }
  const gap = 3
  const columnWidth = Math.max(20, Math.floor((width - gap) / 2))
  const columns: string[][] = [[], []]
  for (const group of groups) {
    const target = columns[0]!.length <= columns[1]!.length ? columns[0]! : columns[1]!
    if (target.length > 0) target.push('')
    target.push(...block(group, columnWidth))
  }
  const height = Math.max(columns[0]!.length, columns[1]!.length)
  const rows: string[] = []
  for (let index = 0; index < height; index += 1) {
    const left = columns[0]![index] ?? ''
    const right = columns[1]![index] ?? ''
    if (right === '') {
      rows.push(truncateToWidth(left, width, ''))
      continue
    }
    const clipped = truncateToWidth(left, columnWidth, '')
    const padded = `${clipped}${' '.repeat(Math.max(0, columnWidth - visibleWidth(clipped)))}`
    rows.push(truncateToWidth(`${padded}${' '.repeat(gap)}${truncateToWidth(right, columnWidth, '')}`, width, ''))
  }
  return rows
}

/** Build the unwrapped/width-wrapped logical report lines for one sheet width. */
function reportLines(report: StatusReport, width: number, palette: Palette): string[] {
  const blocks: string[][] = []
  if (report.identity.length > 0) blocks.push(fieldLines(report.identity, width, palette))
  blocks.push(contextLines(report.context, width, palette))

  let stats: StatusGroup[] = []
  const flushStats = (): void => {
    if (stats.length === 0) return
    blocks.push(statsLines(stats, width, palette))
    stats = []
  }
  for (const group of report.groups) {
    if (group.layout === 'stats') {
      stats.push(group)
      continue
    }
    flushStats()
    blocks.push([
      headingLine(group.heading, width, palette),
      ...fieldLines(group.fields, width, palette),
    ])
  }
  flushStats()

  const promptText = displayText(report.systemPrompt.text)
  const promptLines = promptText.trim() === ''
    ? wrapOrBlank(palette.dim(report.systemPrompt.empty), width)
    : promptText.split('\n').flatMap(line => wrapOrBlank(line, width))
  blocks.push([headingLine(report.systemPrompt.heading, width, palette), ...promptLines])

  const toolLines = report.tools.names.length === 0
    ? wrapOrBlank(palette.dim(report.tools.empty), width)
    : report.tools.names.flatMap(name => wrapOrBlank(palette.accent(displayText(name)), width))
  blocks.push([headingLine(report.tools.heading, width, palette), ...toolLines])

  const lines: string[] = []
  for (const block of blocks) {
    if (block.length === 0) continue
    if (lines.length > 0) lines.push('')
    lines.push(...block)
  }
  return lines
}

/** OMP session-info style sheet for the structured `/status` report. */
export class StatusInfoDialog implements Component {
  private offset = 0
  private viewport = 1
  private maxOffset = 0

  constructor(private readonly deps: StatusInfoDialogDeps) {}

  invalidate(): void {}

  private bodyHeight(): number {
    return Math.max(1, Math.max(5, this.deps.availableRows()) - 4)
  }

  handleInput(data: string): void {
    if (matchesKey(data, Key.escape) || matchesKey(data, Key.ctrl('c')) || data === 'q') {
      this.deps.cancel()
      return
    }
    const page = Math.max(1, this.viewport - 1)
    if (matchesKey(data, Key.up)) this.offset = Math.max(0, this.offset - 1)
    else if (matchesKey(data, Key.down)) this.offset = Math.min(this.maxOffset, this.offset + 1)
    else if (matchesKey(data, Key.pageUp)) this.offset = Math.max(0, this.offset - page)
    else if (matchesKey(data, Key.pageDown)) this.offset = Math.min(this.maxOffset, this.offset + page)
    else if (matchesKey(data, Key.home)) this.offset = 0
    else if (matchesKey(data, Key.end)) this.offset = this.maxOffset
    this.invalidate()
  }

  render(width: number): string[] {
    const usable = Math.max(24, width)
    const inner = Math.max(1, usable - 4)
    const palette = this.deps.palette
    const bodyHeight = this.bodyHeight()
    let lines = reportLines(this.deps.report, inner, palette)
    const scroll = lines.length > bodyHeight
    if (scroll) lines = reportLines(this.deps.report, Math.max(1, inner - 1), palette)
    this.viewport = bodyHeight
    this.maxOffset = Math.max(0, lines.length - bodyHeight)
    this.offset = Math.min(Math.max(0, this.offset), this.maxOffset)

    const body: string[] = []
    if (scroll) {
      const contentWidth = Math.max(1, inner - 1)
      const total = Math.max(1, lines.length)
      const thumb = Math.max(1, Math.round(bodyHeight * bodyHeight / total))
      const thumbStart = Math.round((this.offset / Math.max(1, total - bodyHeight)) * (bodyHeight - thumb))
      const visible = lines.slice(this.offset, this.offset + bodyHeight)
      for (let index = 0; index < visible.length; index += 1) {
        const line = truncateToWidth(visible[index] ?? '', contentWidth, '')
        const padded = `${line}${' '.repeat(Math.max(0, contentWidth - visibleWidth(line)))}`
        const thumbBar = index >= thumbStart && index < thumbStart + thumb
          ? palette.accent('█')
          : palette.dim('│')
        body.push(`${padded}${thumbBar}`)
      }
    } else {
      for (const line of lines) body.push(truncateToWidth(line, inner, ''))
    }

    const padLine = (line: string): string =>
      `${palette.accent('│')} ${line}${' '.repeat(Math.max(0, inner - visibleWidth(line)))} ${palette.accent('│')}`
    const title = displayText(this.deps.strings.title)
    const label = ` ${truncateToWidth(title, inner, '')} `
    const top = palette.accent(`╭${label}${'─'.repeat(Math.max(0, usable - visibleWidth(label) - 2))}╮`)
    const rule = palette.accent(`├${'─'.repeat(Math.max(0, usable - 2))}┤`)
    const footer = truncateToWidth(palette.dim(displayText(this.deps.strings.footer)), inner, '')
    return [
      top,
      ...body.map(padLine),
      rule,
      padLine(footer),
      palette.accent(`╰${'─'.repeat(Math.max(0, usable - 2))}╯`),
    ]
  }
}
