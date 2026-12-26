/**
 * Plain `/status print` formatting for the structured status report. The
 * interactive `/status` sheet renders the same report in the OMP session-info
 * layout; this module keeps the transcript snapshot readable and copyable.
 *
 * @module dsh-pi/terminal/chat/status
 */

import type { StatusField, StatusReport } from '../../core/status-report.ts'

/** Render one field as an OMP-style `Label: value` report line. */
function fieldLines(fields: readonly StatusField[]): string[] {
  return fields.map(field => `${field.label}: ${field.value}`)
}

/**
 * Format the `/status print` report.
 * @param report - structured session report.
 * @returns report lines in display order.
 */
export function statusReportLines(report: StatusReport): string[] {
  const blocks: string[][] = []
  if (report.identity.length > 0) blocks.push(fieldLines(report.identity))
  const context = `${report.context.label}: ${report.context.summary}`
    + (report.context.percentText === undefined || report.context.percentText === ''
      ? ''
      : ` (${report.context.percentText})`)
  blocks.push([context])
  for (const group of report.groups) {
    blocks.push([group.heading, ...fieldLines(group.fields)])
  }
  const promptLines = report.systemPrompt.text.trim() === ''
    ? [report.systemPrompt.empty]
    : report.systemPrompt.text.split('\n')
  blocks.push([report.systemPrompt.heading, ...promptLines])
  const toolLines = report.tools.names.length === 0
    ? [report.tools.empty]
    : [...report.tools.names]
  blocks.push([report.tools.heading, ...toolLines])
  return blocks.flatMap((block, index) => index === 0 ? block : ['', ...block])
}
