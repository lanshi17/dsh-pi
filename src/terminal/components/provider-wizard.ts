/**
 * `/provider add` with no flags: a keyboard-driven form for declaring one
 * llm-pi-ai route, instead of memorizing seven flags in one command line.
 *
 * The form has six rows (name, base URL, protocol, model, context window,
 * default toggle). The credential env var is derived from the route name, so
 * it is never a row to fill. `Tab`/`Shift+Tab` move between rows, `Enter`
 * accepts a row and advances, `Ctrl+T` fetches the gateway's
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
  wrapTextWithAnsi,
  type Component,
  type Focusable,
  type SelectItem,
} from '#omp-tui'
import { PROVIDER_PROTOCOLS } from '../../provider-namespaces.js'
import { DialogCursor, DialogInput } from './dialog-cursor.ts'
import { renderDialog, renderFilterRow } from './dialogs.ts'
import { displayText } from './text.ts'
import { dialogSelectTheme, type Palette } from './theme.ts'
import { searchProviderPresets, type ProviderPreset } from '../chat/provider-presets.ts'
import { validProviderUrl } from '../chat/provider-add.ts'
import { rankModelIds } from '../chat/search-rank.ts'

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
    readonly model: string
    readonly context: string
    readonly asDefault: string
  }
  readonly navHint: string
  readonly probeHint: string
  /** Empty model-match guidance, when the caller supplies localized copy. */
  readonly modelNoMatch?: string
  readonly yes?: string
  readonly no?: string
  readonly cycleHint?: string
  readonly toggleHint?: string
  readonly gatewayCount?: (count: number) => string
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

type RowKey = 'name' | 'baseUrl' | 'api' | 'model' | 'context' | 'asDefault'

export { PROVIDER_PROTOCOLS }

/** Sequence that moves an input's cursor to the end after a programmatic fill. */
const END_OF_LINE = '\x1b[F'

/** Most model suggestions the form shows below the model row. */
const MAX_SUGGESTIONS = 6
/** Display width reserved for the form's label column. */
const FORM_LABEL_WIDTH = 14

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
  draft: { name: string, baseUrl: string, model: string, context: string },
  modelRequired: boolean,
): ProblemRow | undefined {
  if (!/^[a-z0-9][a-z0-9-]*$/u.test(draft.name.trim())) return 'name'
  if (!validProviderUrl(draft.baseUrl.trim())) return 'baseUrl'
  if (draft.context.trim() !== '' && !/^\d+$/u.test(draft.context.trim())) return 'context'
  if (modelRequired && draft.model.trim() === '') return 'model'
  return undefined
}

/** Keyboard form for one provider route; see the module comment for the keys. */
export class ProviderWizard implements Component, Focusable {
  private readonly cursor = new DialogCursor()
  private readonly secret = new Input()
  private editingSecret = false
  focused = false
  private readonly texts: Record<'name' | 'baseUrl' | 'model' | 'context', Input>
  private readonly rows: readonly RowKey[] = ['name', 'baseUrl', 'api', 'model', 'context', 'asDefault']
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
  /** Credential reference fixed by a preset or an edited route; absent for a new custom route. */
  private readonly fixedApiKeyEnv: string | undefined

  constructor(private readonly deps: ProviderWizardDeps) {
    const initial = deps.initial ?? {}
    const text = (value: string): Input => {
      const input = new DialogInput(this.cursor)
      input.setValue(value)
      if (value !== '') input.handleInput(END_OF_LINE)
      return input
    }
    this.texts = {
      name: text(initial.name ?? ''),
      baseUrl: text(initial.baseUrl ?? ''),
      model: text(initial.model ?? ''),
      context: text(initial.context === undefined ? '' : String(initial.context)),
    }
    this.fixedApiKeyEnv = initial.apiKeyEnv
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

  /** Bind the overlay host's repaint and lifetime to the shared dialog cursor. */
  attachDialogCursor(redraw: () => void, signal: AbortSignal): void {
    this.cursor.attach(redraw, signal)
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
    const name = this.texts.name.getValue().trim()
    return {
      name,
      baseUrl: normalizeBaseUrl(this.texts.baseUrl.getValue()),
      api: this.protocols[this.apiIndex] ?? PROVIDER_PROTOCOLS[0],
      apiKeyEnv: this.credentialVariable(),
      model: this.texts.model.getValue().trim(),
      ...context === '' ? {} : { context: Number(context) },
      asDefault: this.asDefault,
    }
  }

  /** The credential reference a preset or edited route keeps, or one derived from the custom route name. */
  private credentialVariable(): string {
    return this.fixedApiKeyEnv ?? suggestCredentialVariable(this.texts.name.getValue())
  }

  private submit(): void {
    const draft = this.draft()
    const apiKey = this.secret.getValue().trim() || undefined
    const invalid = validate({
      name: draft.name,
      baseUrl: draft.baseUrl,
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
    const apiKeyEnv = this.credentialVariable()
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

  /** Catalog entries matching the model text, best fuzzy matches first. */
  private matches(): readonly string[] {
    const query = this.texts.model.getValue().trim()
    const entries = query === '' ? this.catalog : rankModelIds(this.catalog, query)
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
      this.texts.name.handleInput(data)
      this.catalog = []
      this.invalidate()
      return
    }
    if (key === 'baseUrl') { this.catalog = []; this.status = '' }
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
      const masked = `${strings.secret.label}: ${'•'.repeat(this.secret.getValue().length)}${this.cursor.glyph('▏')}`
      return renderDialog(strings.title, [
        truncateToWidth(masked, inner, ''),
        strings.secret.dialogHint,
      ], width, palette)
    }
    const marker = (key: RowKey): string => key === this.rowKey ? palette.accent(`${this.cursor.glyph('❯')} `) : '  '
    const labelCell = (label: string): string => {
      const clipped = truncateToWidth(label, FORM_LABEL_WIDTH)
      return `${clipped}${' '.repeat(Math.max(0, FORM_LABEL_WIDTH - visibleWidth(clipped)))}`
    }
    const trailingNote = (note: string | undefined): string => {
      // The note never squeezes the field: it gets at most a third of the row.
      const noteBudget = note === undefined ? 0 : Math.min(visibleWidth(note), Math.max(0, Math.floor(inner / 3)))
      return note === undefined || noteBudget === 0
        ? ''
        : `  ${palette.dim(truncateToWidth(note, noteBudget))}`
    }
    const composeRow = (key: RowKey, label: string, value: string, note?: string): string => {
      const trailing = trailingNote(note)
      const valueWidth = Math.max(1, inner - 2 - FORM_LABEL_WIDTH - visibleWidth(trailing))
      const clippedValue = truncateToWidth(value, valueWidth)
      const clipped = `${marker(key)}${labelCell(label)}${clippedValue}`
      return `${clipped}${' '.repeat(Math.max(0, inner - visibleWidth(clipped) - visibleWidth(trailing)))}${trailing}`
    }
    const row = (key: RowKey, label: string, value: string, note?: string): string =>
      composeRow(key, label, value, note)
    const textRow = (key: 'name' | 'baseUrl' | 'model' | 'context', label: string, note?: string): string => {
      const input = this.texts[key]
      input.focused = key === this.rowKey
      const trailing = trailingNote(note)
      const valueWidth = Math.max(1, inner - 2 - FORM_LABEL_WIDTH - visibleWidth(trailing))
      const rendered = truncateToWidth(input.render(valueWidth).join(''), valueWidth)
      return composeRow(key, label, rendered, note)
    }
    const body: string[] = [
      this.deps.editing ? row('name', strings.labels.name, this.texts.name.getValue()) : textRow('name', strings.labels.name),
      textRow('baseUrl', strings.labels.baseUrl),
      row('api', strings.labels.api, this.protocols[this.apiIndex] ?? '', strings.cycleHint ?? 'space cycles'),
      textRow(
        'model',
        strings.labels.model,
        this.catalog.length > 0
          ? strings.gatewayCount?.(this.catalog.length) ?? `${String(this.catalog.length)} from gateway`
          : undefined,
      ),
    ]
    if (this.rowKey === 'model' && this.catalog.length > 0) {
      const entries = this.matches()
      for (const [index, entry] of entries.entries()) {
        const painted = index === this.suggestion ? palette.accent(`  ▸ ${entry}`) : palette.dim(`    ${entry}`)
        body.push(truncateToWidth(painted, inner))
      }
      if (entries.length === 0) {
        for (const line of wrapTextWithAnsi(palette.dim(strings.modelNoMatch ?? 'no match'), Math.max(1, inner - 4))) {
          body.push(`    ${line}`)
        }
      }
    }
    body.push(
      textRow('context', strings.labels.context),
      row(
        'asDefault',
        strings.labels.asDefault,
        this.asDefault ? strings.yes ?? 'yes' : strings.no ?? 'no',
        strings.toggleHint ?? 'space toggles',
      ),
    )
    if (this.problem !== undefined) {
      body.push('')
      for (const line of wrapTextWithAnsi(palette.error(`✗ ${this.problem.text}`), inner)) body.push(line)
    }
    if (this.status !== '') {
      for (const line of wrapTextWithAnsi(palette[this.statusTone](this.status), inner)) body.push(line)
    }
    body.push('')
    for (const line of wrapTextWithAnsi(palette.dim(`${strings.secret.openHint} · ${strings.probeHint}`), inner)) body.push(line)
    for (const line of wrapTextWithAnsi(palette.dim(strings.navHint), inner)) body.push(line)
    return renderDialog(strings.title, body, width, palette)
  }
}

/** Localized labels and hints for the key-only built-in onboarding. */
export interface ProviderKeyPromptStrings {
  readonly title: (label: string) => string
  readonly endpoint: (baseUrl: string, api: string) => string
  readonly defaultModel: (model: string) => string
  readonly keyLabel: string
  readonly hint: string
  readonly existingKey: (variable: string) => string
  readonly needKey: (variable: string) => string
  readonly saving: string
  readonly saveFailed: string
}

/** The built-in route a key-only prompt collects one credential for. */
export interface ProviderKeyPreset {
  readonly id: string
  readonly label: string
  readonly baseUrl: string
  readonly api: string
  readonly apiKeyEnv: string
  readonly defaultModel?: string
}

/** Collaborators the key-only prompt calls. */
export interface ProviderKeyPromptDeps {
  readonly palette: Palette
  readonly strings: ProviderKeyPromptStrings
  readonly preset: ProviderKeyPreset
  /** Whether the credential reference is present in the launch environment. */
  envPresent(variable: string): boolean
  /** Whether the credential store already holds a key for this reference. */
  hasStoredKey(variable: string): Promise<boolean>
  /** Save the route with a typed key, or `undefined` when reusing an existing one. */
  submit(apiKey: string | undefined): void | Promise<string | undefined>
  /** Open the full editable form instead. */
  advanced(): void
  cancel(): void
  /** Ask the host to repaint; required for state that settles off the input path. */
  render(): void
  readonly editing?: boolean
}

/**
 * Built-in provider onboarding: one masked API-key field, Enter saves and
 * selects a model. Endpoint, protocol, credential reference and default model
 * come from the registry; Tab opens the full editable form when an override is
 * needed. The component owns only input and masked rendering.
 */
export class ProviderKeyPrompt implements Component, Focusable {
  focused = true
  private readonly cursor = new DialogCursor()
  private readonly input = new Input()
  private stored = false
  private saving = false
  private status = ''
  private statusTone: 'dim' | 'error' = 'dim'

  constructor(private readonly deps: ProviderKeyPromptDeps) {
    const variable = deps.preset.apiKeyEnv
    if (variable !== '') {
      void deps.hasStoredKey(variable).then((stored) => {
        this.stored = stored
        deps.render()
      }, () => { /* A locked store is reported by submit, not as an opening error. */ })
    }
  }

  invalidate(): void {
    this.input.invalidate()
  }

  /** Bind the overlay host's repaint and lifetime to the shared dialog cursor. */
  attachDialogCursor(redraw: () => void, signal: AbortSignal): void {
    this.cursor.attach(redraw, signal)
  }

  /** Whether a credential is available without typing a new one. */
  private reuseAvailable(): boolean {
    const variable = this.deps.preset.apiKeyEnv
    return variable !== '' && (this.stored || this.deps.envPresent(variable))
  }

  private save(): void {
    const variable = this.deps.preset.apiKeyEnv
    const key = this.input.getValue().trim()
    if (variable !== '' && key === '' && !this.reuseAvailable()) {
      this.status = this.deps.strings.needKey(variable)
      this.statusTone = 'error'
      return
    }
    this.saving = true
    this.status = this.deps.strings.saving
    this.statusTone = 'dim'
    const apiKey = key === '' ? undefined : key
    let result: void | Promise<string | undefined>
    try {
      result = this.deps.submit(apiKey)
    } catch (error: unknown) {
      this.status = error instanceof Error ? error.message : String(error)
      this.statusTone = 'error'
      this.saving = false
      return
    }
    if (result === undefined) {
      this.input.setValue('')
      this.saving = false
      return
    }
    void result.then((message) => {
      if (message === undefined) return
      this.status = message
      this.statusTone = 'error'
    }, () => {
      this.status = this.deps.strings.saveFailed
      this.statusTone = 'error'
    }).finally(() => {
      this.saving = false
      if (this.statusTone === 'error') this.input.setValue('')
      this.deps.render()
    })
    this.deps.render()
  }

  handleInput(data: string): void {
    if (this.saving) return
    if (matchesKey(data, Key.escape)) {
      this.deps.cancel()
      return
    }
    if (matchesKey(data, Key.tab)) {
      this.deps.advanced()
      return
    }
    if (matchesKey(data, Key.enter)) {
      this.save()
      this.invalidate()
      return
    }
    this.input.handleInput(data)
    this.status = ''
    this.invalidate()
  }

  render(width: number): string[] {
    const { preset, strings, palette } = this.deps
    const inner = Math.max(1, width - 4)
    const body: string[] = []
    if (preset.baseUrl !== '') {
      for (const line of wrapTextWithAnsi(palette.dim(strings.endpoint(preset.baseUrl, preset.api)), inner)) body.push(line)
    }
    if (preset.defaultModel !== undefined) {
      for (const line of wrapTextWithAnsi(palette.dim(strings.defaultModel(preset.defaultModel)), inner)) body.push(line)
    }
    if (this.reuseAvailable() && preset.apiKeyEnv !== '') {
      for (const line of wrapTextWithAnsi(palette.dim(strings.existingKey(preset.apiKeyEnv)), inner)) body.push(line)
    }
    const masked = '•'.repeat(this.input.getValue().length)
    body.push(`${palette.accent(strings.keyLabel)}: ${masked}${this.cursor.glyph('▏')}`)
    if (this.status !== '') {
      for (const line of wrapTextWithAnsi(palette[this.statusTone](this.status), inner)) body.push(line)
    }
    body.push('')
    for (const line of wrapTextWithAnsi(palette.dim(strings.hint), inner)) body.push(line)
    return renderDialog(strings.title(preset.label), body, width, palette)
  }
}

/** Localized strings for the preset picker. */
export interface ProviderPickerStrings {
  readonly title: string
  readonly custom: string
  readonly customHint: string
  readonly noMatch: string
  readonly footer: string
  /** Persistent filter label, when supplied by the host strings. */
  readonly filterLabel?: string
  /** Result-count note shown at the right of the filter row. */
  readonly count?: (shown: number, total: number) => string
  /** Label for a catalog-only preset with no protocol in its entry. */
  readonly builtInCatalog?: string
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
/** SelectList value prefix of a vendor/plan family row; route ids start with a letter. */
const GROUP_ROUTE_ITEM_PREFIX = '__group__:'

/**
 * Searchable list of pre-registered routes. The first match is selected by
 * default; the custom route remains available even when nothing matches.
 * With an empty filter, presets that share a vendor/plan family collapse
 * into expandable tree branches; typing a query searches the flat catalog.
 */
export class ProviderPresetPicker implements Component, Focusable {
  focused = false
  private readonly cursor = new DialogCursor()
  private readonly filter = new DialogInput(this.cursor)
  private readonly expanded = new Set<string>()
  private list: SelectList
  private hasMatches = false
  private matchCount = 0

  constructor(private readonly deps: ProviderPickerDeps) {
    this.list = new SelectList([], 12, dialogSelectTheme(deps.palette, () => this.cursor.glyph('❯')), { overflowSearch: false })
    this.rebuild()
  }

  invalidate(): void {
    this.filter.invalidate()
    this.list.invalidate()
  }

  /** Bind the overlay host's repaint and lifetime to the shared dialog cursor. */
  attachDialogCursor(redraw: () => void, signal: AbortSignal): void {
    this.cursor.attach(redraw, signal)
  }

  /** Re-run the search and replace the list for the current filter text. */
  private rebuild(preserveValue?: string): void {
    const matched = searchProviderPresets(this.filter.getValue(), this.deps.presets)
    this.hasMatches = matched.length > 0
    this.matchCount = matched.length
    this.list = this.buildList(matched, preserveValue)
  }

  private buildList(matched: readonly ProviderPreset[], preserveValue?: string): SelectList {
    const customItem: SelectItem = {
      value: CUSTOM_ROUTE_ITEM,
      label: displayText(this.deps.strings.custom),
      description: displayText(this.deps.strings.customHint),
    }
    const presetItem = (preset: ProviderPreset, prefix = ''): SelectItem => {
      const host = providerHost(preset.baseUrl)
      const transport = preset.api === '' ? this.deps.strings.builtInCatalog ?? 'built-in catalog' : preset.api
      return {
        value: preset.id,
        label: displayText(`${prefix}${host === '' ? preset.label : `${preset.label} · ${host}`}`),
        description: displayText(preset.apiKeyEnv === '' ? transport : `${transport} · ${preset.apiKeyEnv}`),
      }
    }
    const searching = this.filter.getValue().trim() !== ''
    const items: SelectItem[] = []
    let presetRows = 0
    if (searching) {
      for (const preset of matched) {
        items.push(presetItem(preset))
        presetRows += 1
      }
      items.push(customItem)
    } else {
      // A long catalog would scroll the custom row out of the first frame when
      // nothing is typed; keep it at the top until the user narrows the search.
      items.push(customItem)
      const groups = new Map<string, ProviderPreset[]>()
      for (const preset of matched) {
        if (preset.group === undefined) continue
        const members = groups.get(preset.group)
        if (members === undefined) groups.set(preset.group, [preset])
        else members.push(preset)
      }
      const emitted = new Set<string>()
      for (const preset of matched) {
        if (preset.group === undefined) {
          items.push(presetItem(preset))
          presetRows += 1
          continue
        }
        if (emitted.has(preset.group)) continue
        emitted.add(preset.group)
        const members = groups.get(preset.group) ?? [preset]
        const expanded = this.expanded.has(preset.group)
        items.push({
          value: `${GROUP_ROUTE_ITEM_PREFIX}${preset.group}`,
          label: displayText(`${expanded ? '▾' : '▸'} ${preset.group} (${String(members.length)})`),
        })
        presetRows += 1
        if (!expanded) continue
        for (const [index, member] of members.entries()) {
          items.push(presetItem(member, index === members.length - 1 ? '  └─ ' : '  ├─ '))
          presetRows += 1
        }
      }
    }
    const list = new SelectList(items, 12, dialogSelectTheme(this.deps.palette, () => this.cursor.glyph('❯')), { overflowSearch: false })
    if (preserveValue !== undefined) {
      const index = items.findIndex(item => item.value === preserveValue)
      if (index >= 0) list.setSelectedIndex(index)
    } else if (!searching && presetRows > 0) {
      list.setSelectedIndex(1)
    }
    list.onSelect = (item) => {
      if (item.value === CUSTOM_ROUTE_ITEM) {
        this.deps.chooseCustom()
        return
      }
      if (item.value.startsWith(GROUP_ROUTE_ITEM_PREFIX)) {
        const group = item.value.slice(GROUP_ROUTE_ITEM_PREFIX.length)
        if (this.expanded.has(group)) this.expanded.delete(group)
        else this.expanded.add(group)
        this.rebuild(item.value)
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
    } else if (this.filter.getValue().trim() === '' && (matchesKey(data, Key.left) || matchesKey(data, Key.right))) {
      const selected = this.list.getSelectedItem()
      const value = selected?.value
      if (value !== undefined && value.startsWith(GROUP_ROUTE_ITEM_PREFIX)) {
        const group = value.slice(GROUP_ROUTE_ITEM_PREFIX.length)
        if (matchesKey(data, Key.right)) this.expanded.add(group)
        else this.expanded.delete(group)
        this.rebuild(value)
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
    const query = this.filter.getValue().trim()
    const note = this.deps.strings.count?.(this.matchCount, this.deps.presets.length)
      ?? `${String(this.matchCount)}/${String(this.deps.presets.length)}`
    const filterLine = renderFilterRow(
      this.deps.palette,
      this.filter,
      this.deps.strings.filterLabel ?? '',
      note,
      inner,
    )
    return renderDialog(this.deps.strings.title, [
      filterLine,
      '',
      ...!this.hasMatches && query !== ''
        ? [this.deps.palette.dim(this.deps.strings.noMatch)]
        : [],
      ...this.list.render(inner),
      '',
      ...wrapTextWithAnsi(this.deps.palette.dim(this.deps.strings.footer), inner),
    ], width, this.deps.palette)
  }
}

/** Host portion of a preset endpoint, or empty for a keyless/catalog-only entry. */
export function providerHost(baseUrl: string): string {
  try {
    return new URL(baseUrl).host
  } catch {
    return ''
  }
}
