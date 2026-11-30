/**
 * Row layout for the `/status` overlay. The terminal gathers the live values;
 * this module only aligns labels and appends the system prompt and tool list so
 * the panel stays a scrollable read-only snapshot instead of transcript output.
 * @module dsh-pi/terminal/chat/status
 */

import type { PanelRow } from '../pi.ts'

/** One labelled status value. */
export interface StatusField {
  readonly label: string
  readonly value: string
}

/**
 * Build the rows rendered by the `/status` panel.
 * @param fields - labelled summary values, in display order.
 * @param systemPrompt - the assembled system prompt, one row per line.
 * @param tools - comma-separated registered tool names.
 * @returns rows for the scrollable status panel, excluding its title.
 */
export function statusPanelRows(
  fields: readonly StatusField[],
  systemPrompt: string,
  tools: string,
): PanelRow[] {
  const labelWidth = Math.max(1, ...fields.map(field => field.label.length))
  const rows: PanelRow[] = fields.map(field => ({
    text: `${field.label.padEnd(labelWidth)}  ${field.value}`,
  }))
  rows.push({ text: '' }, { text: 'System prompt', tone: 'accent', bold: true })
  const promptLines = systemPrompt.trim() === '' ? ['(empty)'] : systemPrompt.split('\n')
  for (const line of promptLines) rows.push({ text: line })
  rows.push({ text: '' }, { text: 'Registered tools', tone: 'accent', bold: true })
  rows.push({ text: tools.trim() === '' ? '(none)' : tools, tone: 'dim' })
  return rows
}
