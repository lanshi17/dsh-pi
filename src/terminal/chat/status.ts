/**
 * Row layout for the `/status` overlay. The terminal gathers the live values;
 * this module only aligns labels and appends the system prompt and tool list so
 * the panel stays a scrollable read-only snapshot instead of transcript output.
 * @module dsh-pi/terminal/chat/status
 */

import { visibleWidth } from '@earendil-works/pi-tui'
import { currentLocale } from '../i18n.ts'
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
  const zh = currentLocale() === 'zh'
  const labelWidth = Math.max(1, ...fields.map(field => visibleWidth(field.label)))
  const rows: PanelRow[] = fields.map(field => {
    const pad = ' '.repeat(Math.max(0, labelWidth - visibleWidth(field.label)) + 2)
    return { text: `${field.label}${pad}${field.value}` }
  })
  rows.push({ text: '' }, { text: zh ? '系统提示词' : 'System prompt', tone: 'accent', bold: true })
  const promptLines = systemPrompt.trim() === '' ? [zh ? '（空）' : '(empty)'] : systemPrompt.split('\n')
  for (const line of promptLines) rows.push({ text: line })
  rows.push({ text: '' }, { text: zh ? '已注册工具' : 'Registered tools', tone: 'accent', bold: true })
  rows.push({ text: tools.trim() === '' ? (zh ? '（无）' : '(none)') : tools, tone: 'dim' })
  return rows
}
