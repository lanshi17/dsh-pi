/**
 * `/provider add` with no flags: a keyboard-driven form for declaring one
 * llm-pi-ai route, instead of memorizing seven flags in one command line.
 *
 * The form has seven rows (name, base URL, protocol, credential env var,
 * model, context window, default toggle). `Tab`/`Shift+Tab` move between
 * rows, `Enter` accepts a row and advances, `Ctrl+T` fetches the gateway's
 * model list so the model row becomes a picker, and `Esc` cancels. The
 * component renders and edits only; probing and persistence are injected.
 *
 * @module dsh-pi/terminal/components/provider-wizard
 */

import {
  Input,
  Key,
  SelectList,
  matchesKey,
  truncateToWidth,
  visibleWidth,
  type Component,
  type Focusable,
  type SelectItem,
} from '@earendil-works/pi-tui'
import { renderDialog } from './dialogs.ts'
import { displayText } from './text.ts'
import { dialogSelectTheme, type Palette } from './theme.ts'
import { searchProviderPresets, type ProviderPreset } from '../chat/provider-presets.ts'
import { validProviderUrl } from '../chat/provider-add.ts'

/** One route as the form collected it. */
export interface ProviderDraft {
  readonly name: string
  readonly baseUrl: string
  readonly api: string
  readonly apiKeyEnv: string
  readonly model: string
  readonly context?: number
  readonly asDefault: boolean
}

/** Localized labels, hints and messages for the form. */
export interface ProviderWizardStrings {
  readonly title: string
  readonly labels: {
    readonly name: string
    readonly baseUrl: string
    readonly api: string
    readonly apiKeyEnv: string
    readonly model: string
    readonly context: string
    readonly asDefault: string
  }
  readonly navHint: string
  readonly probeHint: string
  readonly envPresent: string
  readonly envMissing: (variable: string) => string
  readonly probing: string
  readonly saving: string
  readonly saveFailed: string
  /** `Ctrl+K` key entry: the masked dialog, its footer and the form hint. */
  readonly secret: {
    readonly label: string
    readonly dialogHint: string
    readonly openHint: string
  }
  readonly probeOk: (count: number) => string
  readonly probeFailed: (message: string) => string
  readonly probeNoKey: (variable: string) => string
  readonly errors: {
    readonly name: string
    readonly baseUrl: string
    readonly apiKeyEnv: string
    readonly model: string
    readonly context: string
  }
}

/** Collaborators the form calls; nothing here touches the terminal. */
export interface ProviderWizardDeps {
  readonly palette: Palette
  readonly strings: ProviderWizardStrings
  /** Fetch model ids from the gateway using the credential reference. */
  probe(baseUrl: string, apiKeyEnv: string, api: string, apiKey?: string): Promise<{ models: readonly string[] } | { error: string }>
  /** Whether the credential reference is present in the launch environment. */
  envPresent(variable: string): boolean
  /** Whether the credential store already holds a key for this reference. */
  hasStoredKey(variable: string): Promise<boolean>
  /** Receive the completed form. Validation already passed. */
  submit(draft: ProviderDraft, apiKey?: string): void | Promise<string | undefined>
  cancel(): void
  /** Ask the host to repaint; required for state that settles off the input path. */
  render(): void
  /** Prefill from a provider preset and start on the model field. */
  initial?: Partial<ProviderDraft>
  readonly editing?: boolean
}

type RowKey = 'name' | 'baseUrl' | 'api' | 'apiKeyEnv' | 'model' | 'context' | 'asDefault'

/** Protocols the form offers, in the order they cycle. */
export const PROVIDER_PROTOCOLS = ['openai-responses', 'openai-completions', 'anthropic-messages'] as const

/** Sequence that moves an input's cursor to the end after a programmatic fill. */
const END_OF_LINE = '\x1b[F'

/** Most model suggestions the form shows below the model row. */
const MAX_SUGGESTIONS = 6

/**
 * Normalize a pasted endpoint into the route's base URL: users copy
 * `…/v1/responses` or `…/v1/chat/completions` from gateway docs, while the
 * adapter appends the protocol path itself.
 * @param value - typed or pasted URL.
 * @returns the base URL without a trailing protocol path or slash.
 */
export function normalizeBaseUrl(value: string): string {
  return value.trim()
    .replace(/\/(?:responses|chat\/completions|messages)\/?$/u, '')
    .replace(/\/+$/u, '')
}

/**
 * Derive the conventional credential variable from a route name: upper-case,
 * non-alphanumerics collapsed to underscores, `_API_KEY` suffixed.
 * @param name - route name being typed.
 * @returns the suggested environment variable, or an empty string.
 */
export function suggestCredentialVariable(name: string): string {
  const slug = name.trim().toUpperCase().replace(/[^A-Z0-9]+/gu, '_').replace(/^_+|_+$/gu, '')
  return slug === '' ? '' : `${slug}_API_KEY`
}

/** One row that can carry a validation problem. */
type ProblemRow = keyof ProviderWizardStrings['errors']

/**
 * Validate one draft.
 * @param draft - the fields as typed.
 * @param modelRequired - whether an empty model is a problem; a form that will
 *   discover a model on save may leave it blank.
 * @returns the first offending row, if any.
 */
function validate(
  draft: { name: string, baseUrl: string, apiKeyEnv: string, model: string, context: string },
  modelRequired: boolean,
): ProblemRow | undefined {
  if (!/^[a-z0-9][a-z0-9-]*$/u.test(draft.name.trim())) return 'name'
  if (!validProviderUrl(draft.baseUrl.trim())) return 'baseUrl'
  if (draft.apiKeyEnv.trim() !== '' && !/^[A-Z_][A-Z0-9_]*$/u.test(draft.apiKeyEnv.trim())) return 'apiKeyEnv'
  if (draft.context.trim() !== '' && !/^\d+$/u.test(draft.context.trim())) return 'context'
  if (modelRequired && draft.model.trim() === '') return 'model'
  return undefined
}

/** Keyboard form for one provider route; see the module comment for the keys. */
export class ProviderWizard implements Component, Focusable {
  private readonly secret = new Input()
  private editingSecret = false
  focused = false
  private readonly texts: Record<'name' | 'baseUrl' | 'apiKeyEnv' | 'model' | 'context', Input>
  private readonly rows: readonly RowKey[] = ['name', 'baseUrl', 'api', 'apiKeyEnv', 'model', 'context', 'asDefault']
  private row = 0
  private readonly protocols: readonly string[]
  private apiIndex: number
  private asDefault = false
  private catalog: readonly string[] = []
  private suggestion = 0
  private status = ''
  private statusTone: 'dim' | 'success' | 'error' = 'dim'
  private problem: { row: RowKey, text: string } | undefined
  private probing = false
  private saving = false
  /** The probe currently in flight, for callers that must wait for it. */
  probeDone: Promise<void> | undefined
  /** Set once the credential variable was edited by hand, so the name stops rewriting it. */
  private credentialTouched: boolean

  constructor(private readonly deps: ProviderWizardDeps) {
    const initial = deps.initial ?? {}
    const text = (value: string): Input => {
      const input = new Input()
      input.setValue(value)
      if (value !== '') input.handleInput(END_OF_LINE)
      return input
    }
    this.texts = {
      name: text(initial.name ?? ''),
      baseUrl: text(initial.baseUrl ?? ''),
      apiKeyEnv: text(initial.apiKeyEnv ?? ''),
      model: text(initial.model ?? ''),
      context: text(initial.context === undefined ? '' : String(initial.context)),
    }
    this.credentialTouched = initial.apiKeyEnv !== undefined
    // A stored route may use a protocol this form does not offer; keep it
    // selectable instead of silently rewriting it to the first one.
    const protocol = initial.api ?? 'openai-responses'
    this.protocols = PROVIDER_PROTOCOLS.some(api => api === protocol)
      ? PROVIDER_PROTOCOLS : [...PROVIDER_PROTOCOLS, protocol]
    this.apiIndex = this.protocols.indexOf(protocol)
    this.asDefault = initial.asDefault === true
    if (deps.initial !== undefined) this.row = this.rows.indexOf(deps.editing ? 'baseUrl' : 'model')
    this.texts.name.onSubmit = () => { this.advance() }
  }

  invalidate(): void {
    for (const input of Object.values(this.texts)) input.invalidate()
  }

  private get rowKey(): RowKey { return this.rows[this.row] ?? 'name' }

  private advance(): void {
    this.row = (this.row + 1) % this.rows.length
    this.problem = undefined
  }

  private back(): void {
    this.row = (this.row - 1 + this.rows.length) % this.rows.length
    this.problem = undefined
  }

  private draft(): ProviderDraft {
    const context = this.texts.context.getValue().trim()
    const apiKeyEnv = this.texts.apiKeyEnv.getValue().trim()
    return {
      name: this.texts.name.getValue().trim(),
      baseUrl: normalizeBaseUrl(this.texts.baseUrl.getValue()),
      api: this.protocols[this.apiIndex] ?? PROVIDER_PROTOCOLS[0],
      apiKeyEnv,
      model: this.texts.model.getValue().trim(),
      ...context === '' ? {} : { context: Number(context) },
      asDefault: this.asDefault,
    }
  }

  private submit(): void {
    const draft = this.draft()
    const apiKey = this.secret.getValue().trim() || undefined
    const invalid = validate({
      name: draft.name,
      baseUrl: draft.baseUrl,
      apiKeyEnv: draft.apiKeyEnv,
      model: draft.model,
      context: this.texts.context.getValue(),
    }, apiKey === undefined)
    if (invalid !== undefined) {
      this.showProblem(invalid)
      return
    }
    this.saving = true
    this.status = this.deps.strings.saving
    this.statusTone = 'dim'
    this.settleSave(this.deps.submit(draft, apiKey))
  }

  /** Put one validation failure on its row. */
  private showProblem(row: ProblemRow): void {
    this.problem = { row, text: this.deps.strings.errors[row] }
    this.row = this.rows.indexOf(row)
  }

  /**
   * Await the host's save, keeping the form open until it reports success.
   * @param result - the host's promise, or `undefined` when it saved synchronously.
   */
  private settleSave(result: void | Promise<string | undefined>): void {
    if (result === undefined) {
      this.secret.setValue('')
      this.saving = false
      return
    }
    void result.then(message => {
      if (message === undefined) {
        this.secret.setValue('')
        return
      }
      this.status = message
      this.statusTone = 'error'
    }, () => {
      this.status = this.deps.strings.saveFailed
      this.statusTone = 'error'
    }).finally(() => {
      this.saving = false
      this.deps.render()
    })
    this.deps.render()
  }

  /**
   * Whether a fetch has a credential to send: the key typed into the form, one
   * already in this shell, or one the credential store holds for the reference.
   */
  private async hasUsableKey(apiKey: string | undefined, apiKeyEnv: string): Promise<boolean> {
    if (apiKey !== undefined || apiKeyEnv === '') return true
    if (this.deps.envPresent(apiKeyEnv)) return true
    return this.deps.hasStoredKey(apiKeyEnv)
  }

  /** Fetch the gateway's catalog so the model row can be picked, not typed. */
  private async probe(): Promise<void> {
    if (this.probing) return
    const baseUrl = normalizeBaseUrl(this.texts.baseUrl.getValue())
    const apiKeyEnv = this.texts.apiKeyEnv.getValue().trim()
    if (!validProviderUrl(baseUrl)) {
      this.problem = { row: 'baseUrl', text: this.deps.strings.errors.baseUrl }
      this.row = this.rows.indexOf('baseUrl')
      return
    }
    const apiKey = this.secret.getValue().trim() || undefined
    this.probing = true
    this.status = this.deps.strings.probing
    this.statusTone = 'dim'
    try {
      // The credential lookup is part of the probe: a store or decrypt failure
      // has to land in the same failed status as a gateway error, not escape as
      // a rejected promise nobody awaits.
      if (!await this.hasUsableKey(apiKey, apiKeyEnv)) {
        this.status = this.deps.strings.probeNoKey(apiKeyEnv)
        this.statusTone = 'error'
        return
      }
      const result = await this.deps.probe(baseUrl, apiKeyEnv, this.protocols[this.apiIndex] ?? PROVIDER_PROTOCOLS[0], apiKey)
      if ('error' in result) {
        this.status = this.deps.strings.probeFailed(result.error)
        this.statusTone = 'error'
        this.catalog = []
      } else {
        this.catalog = result.models
        this.suggestion = 0
        this.status = this.deps.strings.probeOk(result.models.length)
        this.statusTone = 'success'
        this.row = this.rows.indexOf('model')
        this.problem = undefined
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      this.status = this.deps.strings.probeFailed(apiKey === undefined ? message : message.replaceAll(apiKey, '[redacted]'))
      this.statusTone = 'error'
      this.catalog = []
    } finally {
      this.probing = false
    }
  }

  /** Catalog entries matching the model text, best-effort substring. */
  private matches(): readonly string[] {
    const query = this.texts.model.getValue().trim().toLowerCase()
    const entries = query === '' ? this.catalog : this.catalog.filter(id => id.toLowerCase().includes(query))
    return entries.slice(0, MAX_SUGGESTIONS)
  }

  private acceptSuggestion(): boolean {
    const entries = this.matches()
    const picked = entries[Math.min(this.suggestion, entries.length - 1)]
    if (picked === undefined) return false
    this.texts.model.setValue(picked)
    this.texts.model.handleInput(END_OF_LINE)
    this.catalog = []
    return true
  }

  handleInput(data: string): void {
    if (this.saving) return
    if (this.editingSecret) {
      if (matchesKey(data, Key.escape)) {
        this.secret.setValue('')
        this.editingSecret = false
      } else if (matchesKey(data, Key.enter)) {
        this.editingSecret = false
      } else {
        this.secret.handleInput(data)
      }
      return
    }
    if (matchesKey(data, Key.ctrl('k'))) {
      this.editingSecret = true
      return
    }
    if (matchesKey(data, Key.escape)) {
      if (this.catalog.length > 0) {
        this.catalog = []
        this.invalidate()
        return
      }
      this.deps.cancel()
      return
    }
    if (matchesKey(data, Key.ctrl('t'))) {
      this.probeDone = this.probe().finally(() => {
        this.probeDone = undefined
        this.invalidate()
        this.deps.render()
      })
      return
    }
    if (matchesKey(data, Key.shift(Key.tab))) {
      if (this.rowKey === 'apiKeyEnv' && !this.credentialTouched) this.credentialTouched = true
      this.back()
      this.invalidate()
      return
    }
    if (matchesKey(data, Key.tab)) { this.advance(); this.invalidate(); return }
    const key = this.rowKey
    if (matchesKey(data, Key.up) || matchesKey(data, Key.down)) {
      const step = matchesKey(data, Key.down) ? 1 : -1
      if (key === 'model' && this.catalog.length > 0) {
        const entries = this.matches()
        this.suggestion = Math.max(0, Math.min(entries.length - 1, this.suggestion + step))
      } else {
        if (step > 0) this.advance(); else this.back()
      }
      this.invalidate()
      return
    }
    if (matchesKey(data, Key.enter)) {
      if (key === 'model' && this.catalog.length > 0 && this.acceptSuggestion()) {
        this.invalidate()
        return
      }
      // Toggle rows change on Space; Enter accepts the shown value and moves on.
      if (key === 'api' || key === 'asDefault') {
        if (this.row === this.rows.length - 1) { this.submit(); this.invalidate(); return }
        this.advance()
        this.invalidate()
        return
      }
      if (this.row === this.rows.length - 1) { this.submit(); this.invalidate(); return }
      this.advance()
      this.invalidate()
      return
    }
    if (key === 'api' || key === 'asDefault') {
      if (matchesKey(data, Key.space) || matchesKey(data, Key.left) || matchesKey(data, Key.right)) {
        this.toggleRow()
        this.invalidate()
      }
      return
    }
    if (key === 'name') {
      if (this.deps.editing) return
      const before = this.texts.name.getValue()
      this.texts.name.handleInput(data)
      const after = this.texts.name.getValue()
      if (after !== before && !this.credentialTouched) {
        this.texts.apiKeyEnv.setValue(suggestCredentialVariable(after))
        this.texts.apiKeyEnv.handleInput(END_OF_LINE)
      }
      this.catalog = []
      this.invalidate()
      return
    }
    if (key === 'baseUrl') { this.catalog = []; this.status = '' }
    if (key === 'apiKeyEnv') this.credentialTouched = true
    if (key === 'model' && this.catalog.length > 0) this.suggestion = 0
    this.texts[key].handleInput(data)
    this.invalidate()
  }

  private toggleRow(): void {
    if (this.rowKey === 'api') this.apiIndex = (this.apiIndex + 1) % this.protocols.length
    else if (this.rowKey === 'asDefault') this.asDefault = !this.asDefault
  }

  render(width: number): string[] {
    const inner = Math.max(1, width - 4)
    const strings = this.deps.strings
    const palette = this.deps.palette
    if (this.editingSecret) {
      const masked = `${strings.secret.label}: ${'•'.repeat(this.secret.getValue().length)}`
      return renderDialog(strings.title, [
        truncateToWidth(masked, inner, ''),
        strings.secret.dialogHint,
      ], width, palette)
    }
    const marker = (key: RowKey): string => key === this.rowKey ? palette.accent('❯ ') : '  '
    const row = (key: RowKey, label: string, value: string, note?: string): string => {
      const padded = `${marker(key)}${label.padEnd(14)}${value}`
      const clipped = truncateToWidth(padded, inner, '…')
      const trailing = note === undefined ? '' : `  ${palette.dim(note)}`
      return `${clipped}${' '.repeat(Math.max(0, inner - visibleWidth(padded) - visibleWidth(trailing)))}${trailing}`
    }
    const textRow = (key: 'name' | 'baseUrl' | 'apiKeyEnv' | 'model' | 'context', label: string, note?: string): string => {
      const input = this.texts[key]
      input.focused = key === this.rowKey
      // The note never squeezes the field: it gets at most a third of the row.
      const noteBudget = note === undefined ? 0 : Math.min(visibleWidth(note), Math.max(0, Math.floor(inner / 3)))
      const trailing = note === undefined || noteBudget === 0 ? '' : `  ${palette.dim(truncateToWidth(note, noteBudget, '…'))}`
      const valueWidth = Math.max(1, inner - 16 - visibleWidth(trailing))
      const rendered = truncateToWidth(input.render(valueWidth).join(''), valueWidth, '…')
      const clipped = `${marker(key)}${label.padEnd(14)}${rendered}`
      return `${clipped}${' '.repeat(Math.max(0, inner - visibleWidth(clipped) - visibleWidth(trailing)))}${trailing}`
    }
    const credential = this.texts.apiKeyEnv.getValue().trim()
    const credentialNote = credential === ''
      ? undefined
      : this.deps.envPresent(credential) ? strings.envPresent : strings.envMissing(credential)
    const body: string[] = [
      this.deps.editing ? row('name', strings.labels.name, this.texts.name.getValue()) : textRow('name', strings.labels.name),
      textRow('baseUrl', strings.labels.baseUrl),
      row('api', strings.labels.api, this.protocols[this.apiIndex] ?? '', 'space cycles'),
      textRow('apiKeyEnv', strings.labels.apiKeyEnv, credentialNote),
      textRow('model', strings.labels.model, this.catalog.length > 0 ? `${String(this.catalog.length)} from gateway` : undefined),
    ]
    if (this.rowKey === 'model' && this.catalog.length > 0) {
      const entries = this.matches()
      for (const [index, entry] of entries.entries()) {
        const painted = index === this.suggestion ? palette.accent(`  ▸ ${entry}`) : palette.dim(`    ${entry}`)
        body.push(truncateToWidth(painted, inner, '…'))
      }
      if (entries.length === 0) body.push(palette.dim('    no match'))
    }
    body.push(
      textRow('context', strings.labels.context),
      row('asDefault', strings.labels.asDefault, this.asDefault ? 'yes' : 'no', 'space toggles'),
    )
    if (this.problem !== undefined) body.push('', palette.error(`✗ ${this.problem.text}`))
    if (this.status !== '') body.push(palette[this.statusTone](this.status))
    body.push('', palette.dim(`${strings.secret.openHint} · ${strings.probeHint}`), palette.dim(strings.navHint))
    return renderDialog(strings.title, body, width, palette)
  }
}

/** Localized strings for the preset picker. */
export interface ProviderPickerStrings {
  readonly title: string
  readonly custom: string
  readonly customHint: string
  readonly noMatch: string
  readonly footer: string
}

/** Collaborators the picker calls. */
export interface ProviderPickerDeps {
  readonly palette: Palette
  readonly strings: ProviderPickerStrings
  readonly presets: readonly ProviderPreset[]
  /** A preset was chosen: prefill the form from it. */
  choose(preset: ProviderPreset): void
  /** The escape hatch: start from an empty form. */
  chooseCustom(): void
  cancel(): void
}

/** SelectList value of the escape-hatch row; a route name never starts with `_`. */
const CUSTOM_ROUTE_ITEM = '__custom__'

/**
 * Searchable list of pre-registered routes. The first match is selected by
 * default; the custom route remains available even when nothing matches.
 */
export class ProviderPresetPicker implements Component, Focusable {
  focused = false
  private readonly filter = new Input()
  private list: SelectList
  private hasMatches = false

  constructor(private readonly deps: ProviderPickerDeps) {
    this.list = new SelectList([], 12, dialogSelectTheme(deps.palette))
    this.rebuild()
  }

  invalidate(): void {
    this.filter.invalidate()
    this.list.invalidate()
  }

  /** Re-run the search and replace the list for the current filter text. */
  private rebuild(): void {
    const matched = searchProviderPresets(this.filter.getValue(), this.deps.presets)
    this.hasMatches = matched.length > 0
    this.list = this.buildList(matched)
  }

  private buildList(matched: readonly ProviderPreset[]): SelectList {
    const customItem: SelectItem = {
      value: CUSTOM_ROUTE_ITEM,
      label: displayText(this.deps.strings.custom),
      description: displayText(this.deps.strings.customHint),
    }
    const presetItems: SelectItem[] = matched.map(preset => ({
      value: preset.id,
      label: displayText(`${preset.label} · ${new URL(preset.baseUrl).host}`),
      description: displayText(preset.apiKeyEnv === '' ? preset.api : `${preset.api} · ${preset.apiKeyEnv}`),
    }))
    // A long catalog would scroll the custom row out of the first frame when
    // nothing is typed; keep it at the top until the user narrows the search.
    const items = this.filter.getValue().trim() === ''
      ? [customItem, ...presetItems]
      : [...presetItems, customItem]
    const list = new SelectList(items, 12, dialogSelectTheme(this.deps.palette))
    if (this.filter.getValue().trim() === '' && presetItems.length > 0) list.setSelectedIndex(1)
    list.onSelect = (item) => {
      if (item.value === CUSTOM_ROUTE_ITEM) {
        this.deps.chooseCustom()
        return
      }
      const preset = matched.find(candidate => candidate.id === item.value)
      if (preset !== undefined) this.deps.choose(preset)
    }
    list.onCancel = this.deps.cancel
    return list
  }

  handleInput(data: string): void {
    if (matchesKey(data, Key.escape)) {
      if (this.filter.getValue() !== '') {
        this.filter.setValue('')
        this.rebuild()
      } else {
        this.deps.cancel()
      }
    } else if (matchesKey(data, Key.up) || matchesKey(data, Key.down) || matchesKey(data, Key.enter)) {
      this.list.handleInput(data)
    } else {
      const previous = this.filter.getValue()
      this.filter.focused = true
      this.filter.handleInput(data)
      if (this.filter.getValue() !== previous) this.rebuild()
    }
    this.invalidate()
  }

  render(width: number): string[] {
    const inner = Math.max(1, width - 4)
    this.filter.focused = true
    const filterLine = truncateToWidth(this.filter.render(inner).join(''), inner, '')
    return renderDialog(this.deps.strings.title, [
      filterLine,
      '',
      ...!this.hasMatches && this.filter.getValue().trim() !== ''
        ? [this.deps.palette.dim(this.deps.strings.noMatch)]
        : [],
      ...this.list.render(inner),
      '',
      this.deps.palette.dim(this.deps.strings.footer),
    ], width, this.deps.palette)
  }
}
