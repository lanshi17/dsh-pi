/**
 * Structured data for the `/status` report. The OMP-style session info
 * dialog renders these groups as an identity block, a context meter, field and
 * stats grids, and scrollable prompt/tool sections; `/status print` emits the
 * same data as a plain report.
 *
 * @module dsh-pi/terminal/core/status-report
 */

/** Visual tone of one status value. */
export type StatusTone = 'accent' | 'dim' | 'success' | 'warning' | 'error'

/** One labelled status value. */
export interface StatusField {
  readonly label: string
  readonly value: string
  readonly tone?: StatusTone
}

/** Context-window summary and meter input. */
export interface StatusContext {
  readonly label: string
  /** Token pair or fallback note shown at the right of the label. */
  readonly summary: string
  /** Rounded percentage of the window used, when the window is known. */
  readonly percentText?: string
  readonly percent?: number
}

/** One report section: provider/session fields or a compact stats grid. */
export interface StatusGroup {
  readonly heading: string
  readonly layout: 'fields' | 'stats'
  readonly fields: readonly StatusField[]
}

/** One heading plus text/tool content shown underneath the structured groups. */
export interface StatusTextSection {
  readonly heading: string
  readonly empty: string
}

/** Complete `/status` report, in OMP session-info display order. */
export interface StatusReport {
  readonly identity: readonly StatusField[]
  readonly context: StatusContext
  readonly groups: readonly StatusGroup[]
  readonly systemPrompt: StatusTextSection & { readonly text: string }
  readonly tools: StatusTextSection & { readonly names: readonly string[] }
}
