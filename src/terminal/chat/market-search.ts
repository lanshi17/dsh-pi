/**
 * `/marketplace search`: read-only search over the user's plugin market
 * indexes.
 *
 * The `pluginMarket` service belongs to the experimental market bundle, not
 * `dsh-base`; when it is mounted the terminal can browse the configured
 * indexes, and when it is not the command names the bundle instead of failing.
 *
 * @module dsh-pi/terminal/chat/market-search
 */

import type { PanelRow } from '../pi.ts'

/** One entry as the panel renders it. */
export interface MarketEntryLike {
  readonly name: string
  readonly defaultVersion?: string
  readonly installation?: { readonly status?: string }
}

/** One index's result page. */
export interface MarketResultLike {
  readonly url: string
  readonly title?: string
  readonly entries: readonly MarketEntryLike[]
}

/**
 * Build the search panel rows.
 * @param results - one page per queried index.
 * @returns a header line per index and one row per entry.
 */
export function marketSearchRows(results: readonly MarketResultLike[]): PanelRow[] {
  const rows: PanelRow[] = []
  for (const result of results) {
    rows.push({ text: result.title === undefined ? result.url : `${result.title} · ${result.url}`, tone: 'accent', bold: true, selectable: false })
    if (result.entries.length === 0) {
      rows.push({ text: '  no matches', tone: 'dim', selectable: false })
      continue
    }
    for (const entry of result.entries) {
      const version = entry.defaultVersion === undefined ? '' : ` ${entry.defaultVersion}`
      const status = entry.installation?.status === undefined || entry.installation.status === 'not-installed'
        ? ''
        : ` · ${entry.installation.status}`
      rows.push({ text: `  ${entry.name}${version}${status}`, selectable: false })
    }
    rows.push({ text: '', selectable: false })
  }
  return rows
}
