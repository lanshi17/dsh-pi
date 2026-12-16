/**
 * `/setup`: the readiness checklist for this session.
 *
 * oh-my-pi's `/setup` opens an interactive provider wizard. dsh-pi's profile
 * is configured in `cordis.patch.yml`, so the useful half is a read-only check
 * of everything a session needs before work starts: a routed model, a
 * workspace, an editor for `/local`, terminal capabilities, and the mounted
 * host surfaces. Every missing piece carries the command or variable that
 * fixes it.
 *
 * @module dsh-pi/terminal/chat/setup
 */

import { visibleWidth } from '@earendil-works/pi-tui'
import type { PanelRow } from '../pi.ts'
import { messages } from '../i18n.ts'

/** One model route the session would use. */
export interface SetupRoute {
  readonly provider: string
  readonly model: string
  readonly effort?: string
}

/** Sandbox facts, absent when no policy is mounted. */
export interface SetupSandbox {
  readonly mode?: string
  readonly root?: string
  readonly extras?: readonly string[]
}

/** Terminal capabilities as pi-tui reports them. */
export interface SetupTerminal {
  readonly images: string
  readonly trueColor: boolean
  readonly hyperlinks: boolean
}

/** Everything `/setup` reads at open time. */
export interface SetupFacts {
  readonly version: string
  /** Registered provider routes. */
  readonly providers: readonly string[]
  /** The session's current route, when one is selected. */
  readonly model?: SetupRoute
  readonly workspace: string
  readonly branch?: string
  readonly sandbox?: SetupSandbox
  /** The parsed `$VISUAL`/`$EDITOR` command. */
  readonly editor?: { readonly command: string, readonly args?: readonly string[] }
  readonly terminal: SetupTerminal
  readonly commands?: number
  readonly skills?: number
  readonly sessionStore: boolean
  readonly planMode: boolean
}

/** A section header row. */
function header(text: string): PanelRow {
  return { text, tone: 'accent', bold: true, selectable: false }
}

/** A dim hint row. */
function hint(text: string): PanelRow {
  return { text: `  ${text}`, tone: 'dim', selectable: false }
}

/**
 * Build the `/setup` panel rows.
 * @param facts - values gathered at open time.
 * @returns grouped rows with a tone per readiness state.
 */
export function setupRows(facts: SetupFacts, includeTitle = true): PanelRow[] {
  const strings = messages().setup
  const fields: { readonly label: string, readonly value: string, readonly tone: PanelRow['tone'] }[] = []
  const hints: PanelRow[] = []

  const routeReady = facts.model !== undefined && facts.providers.includes(facts.model.provider)
  fields.push({
    label: strings.providers,
    value: facts.providers.length === 0
      ? strings.noneRegistered
      : `${strings.registered(facts.providers.length)} · ${facts.providers.join(', ')}`,
    tone: facts.providers.length === 0 ? 'warning' : 'success',
  })
  if (facts.providers.length === 0) hints.push(hint(strings.hints.provider))

  fields.push({
    label: strings.model,
    value: facts.model === undefined
      ? strings.noRoute
      : `${facts.model.provider}/${facts.model.model}${facts.model.effort === undefined ? '' : strings.effort(facts.model.effort)}`,
    tone: routeReady ? 'success' : 'warning',
  })
  if (facts.model === undefined) hints.push(hint(strings.hints.model))
  else if (!facts.providers.includes(facts.model.provider)) {
    hints.push(hint(strings.hints.route(facts.model.provider)))
  }

  fields.push({ label: strings.workspace, value: facts.workspace, tone: undefined })
  fields.push({
    label: strings.branch,
    value: facts.branch ?? strings.notGit,
    tone: facts.branch === undefined ? 'dim' : undefined,
  })
  fields.push({
    label: strings.sandbox,
    value: facts.sandbox === undefined
      ? strings.noSandbox
      : strings.sandboxRoot(facts.sandbox.mode ?? strings.unknown, facts.sandbox.root ?? facts.workspace)
        + `${facts.sandbox.extras === undefined || facts.sandbox.extras.length === 0 ? '' : strings.sandboxExtra(facts.sandbox.extras.join(', '))}`,
    tone: facts.sandbox === undefined ? 'dim' : undefined,
  })

  fields.push({
    label: strings.editor,
    value: facts.editor === undefined
      ? strings.noEditor
      : `${facts.editor.command}${facts.editor.args === undefined || facts.editor.args.length === 0 ? '' : ` ${facts.editor.args.join(' ')}`}`,
    tone: facts.editor === undefined ? 'warning' : 'success',
  })
  if (facts.editor === undefined) hints.push(hint(strings.hints.editor))

  fields.push({
    label: strings.color,
    value: facts.terminal.trueColor ? strings.truecolor : strings.ansi256,
    tone: facts.terminal.trueColor ? 'success' : 'dim',
  })
  fields.push({
    label: strings.hyperlinks,
    value: facts.terminal.hyperlinks ? messages().values.on : messages().values.off,
    tone: facts.terminal.hyperlinks ? 'success' : 'dim',
  })
  fields.push({
    label: strings.images,
    value: facts.terminal.images === 'none' ? strings.imagesNone : facts.terminal.images,
    tone: facts.terminal.images === 'none' ? 'dim' : 'success',
  })

  fields.push({
    label: strings.commands,
    value: facts.commands === undefined ? strings.unknown : strings.registeredCount(facts.commands),
    tone: 'dim',
  })
  fields.push({
    label: strings.skills,
    value: facts.skills === undefined ? strings.unknown : strings.availableCount(facts.skills),
    tone: 'dim',
  })
  fields.push({
    label: strings.sessions,
    value: facts.sessionStore ? strings.sessionStore : strings.noSessionStore,
    tone: facts.sessionStore ? 'success' : 'warning',
  })
  if (!facts.sessionStore) hints.push(hint(strings.hints.sessions))
  fields.push({
    label: strings.planMode,
    value: facts.planMode ? messages().values.on : messages().values.off,
    tone: facts.planMode ? 'accent' : 'dim',
  })
  fields.push({ label: strings.version, value: facts.version, tone: 'dim' })

  const width = Math.max(...fields.map(field => visibleWidth(field.label)))
  const rows: PanelRow[] = includeTitle ? [header(strings.title), { text: '', selectable: false }] : []
  for (const field of fields) {
    const pad = ' '.repeat(Math.max(0, width - visibleWidth(field.label)) + 2)
    rows.push({ text: `${field.label}${pad}${field.value}`, tone: field.tone, selectable: false })
  }
  if (hints.length > 0) {
    rows.push({ text: '', selectable: false }, header(strings.nextSteps), ...hints)
  }
  return rows
}
