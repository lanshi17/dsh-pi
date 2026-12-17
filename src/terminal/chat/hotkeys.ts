/**
 * `/hotkeys`: every keyboard shortcut this terminal binds, grouped by area.
 *
 * The strings live in the i18n catalog, so the panel follows `/lang`; this
 * module only lays them out with a stable key column.
 *
 * @module dsh-pi/terminal/chat/hotkeys
 */

import { visibleWidth } from '@earendil-works/pi-tui'
import type { PanelRow } from '../pi.ts'

/** One shortcut group. */
export interface HotkeyGroup {
  readonly title: string
  readonly items: readonly { readonly keys: string, readonly action: string }[]
}

/**
 * Build the panel rows.
 * @param groups - localized groups.
 * @returns a heading per group and one aligned row per shortcut.
 */
export function hotkeyRows(groups: readonly HotkeyGroup[]): PanelRow[] {
  const width = Math.max(...groups.flatMap(group => group.items.map(item => visibleWidth(item.keys))), 0)
  const rows: PanelRow[] = []
  for (const group of groups) {
    if (rows.length > 0) rows.push({ text: '', selectable: false })
    rows.push({ text: group.title, tone: 'accent', bold: true, selectable: false })
    for (const item of group.items) {
      const pad = ' '.repeat(Math.max(0, width - visibleWidth(item.keys)) + 2)
      rows.push({ text: `  ${item.keys}${pad}${item.action}`, selectable: false })
    }
  }
  return rows
}
