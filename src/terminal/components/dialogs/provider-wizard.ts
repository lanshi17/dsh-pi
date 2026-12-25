/**
 * Built-in provider onboarding and key management.
 *
 * Built-in routes are fixed catalog entries: the user supplies one or more
 * API keys and the endpoint, protocol and model catalog come from the
 * installed provider metadata. Custom routes are injected out of band through
 * `~/.dsh-pi/agent/models.yml` instead of an editable wizard.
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
import { MAX_PROVIDER_KEYS } from '../../../shared/contracts/provider-options.js'
import { DialogCursor, DialogInput } from './dialog-cursor.ts'
import { renderDialog, renderFilterRow } from './dialogs.ts'
import { displayText } from '../../core/text.ts'
import { dialogSelectTheme, type Palette } from '../../core/theme.ts'
import { searchProviderPresets, type ProviderPreset } from '../../core/provider-presets.ts'

/** Localized labels, hints and messages for the key-only onboarding. */
export interface ProviderKeyPromptStrings {
  readonly title: (label: string) => string
  readonly endpoint: (baseUrl: string, api: string) => string
  readonly defaultModel: (model: string) => string
  readonly keyLabel: string
  readonly hint: string
  readonly existingKey: (variable: string) => string
  readonly keysConfigured: (count: number) => string
  readonly needKey: (variable: string) => string
  readonly saving: string
  readonly saveFailed: string
}

/** One credential slot shown by the key prompt without its secret. */
export interface ProviderKeySlotInfo {
  readonly index: number
  readonly ref: string
  readonly source?: string
}

/** The built-in route a key-only prompt collects credentials for. */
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
  /** List configured key slots for this route (host or environment). */
  listKeys(): Promise<readonly ProviderKeySlotInfo[]>
  /**
   * Save one typed key (kept dialog-local so another key can be added), or
   * complete the route with an existing key when `apiKey` is `undefined`.
   * @returns an error message, or `undefined` on success.
   */
  submit(apiKey: string | undefined): void | Promise<string | undefined>
  /** Close after the route is saved or keys were added. */
  close(): void
  /** Close without saving anything this session. */
  cancel(): void
  /** Ask the host to repaint; required for state that settles off the input path. */
  render(): void
  readonly editing?: boolean
  /** Rows available to the dialog after overlay margin/maxHeight. */
  readonly availableRows?: () => number
}

/**
 * Built-in provider onboarding: one masked API-key field. Enter stores the
 * typed key into the next free slot and closes, so reopening the provider adds
 * another key; a blank Enter reuses an existing key and completes the route.
 * Endpoint, protocol, credential reference and default model come from the
 * registry; there is no endpoint editing path here.
 */
export class ProviderKeyPrompt implements Component, Focusable {
  focused = true
  private readonly cursor = new DialogCursor()
  private readonly input = new Input()
  private slots: readonly ProviderKeySlotInfo[] = []
  private loaded = false
  private saving = false
  private status = ''
  private statusTone: 'dim' | 'success' | 'error' = 'dim'
  private disposed = false

  constructor(private readonly deps: ProviderKeyPromptDeps) {
    void deps.listKeys().then((slots) => {
      if (this.disposed) return
      this.slots = slots
      this.loaded = true
      this.deps.render()
    }, () => {
      if (this.disposed) return
      this.loaded = true
      this.deps.render()
    })
  }

  invalidate(): void {
    this.input.invalidate()
  }

  /** Bind the overlay host's repaint and lifetime to the shared dialog cursor. */
  attachDialogCursor(redraw: () => void, signal: AbortSignal): void {
    this.cursor.attach(redraw, signal)
    signal.addEventListener('abort', () => { this.disposed = true }, { once: true })
  }

  private nextIndex(): number {
    const used = new Set(this.slots.map(slot => slot.index))
    for (let index = 1; index <= MAX_PROVIDER_KEYS; index += 1) {
      if (!used.has(index)) return index
    }
    return MAX_PROVIDER_KEYS
  }

  /** Whether a form completion has any credential to reuse. */
  private hasAvailableKey(): boolean {
    const variable = this.deps.preset.apiKeyEnv
    return this.slots.length > 0 || (variable !== '' && this.deps.envPresent(variable))
  }

  private showFailure(text: string): void {
    this.status = text
    this.statusTone = 'error'
    this.saving = false
    this.deps.render()
  }

  private settle(result: void | Promise<string | undefined>): void {
    let promise: Promise<string | undefined>
    try {
      promise = Promise.resolve(result).then(value => value ?? undefined)
    } catch (error: unknown) {
      this.showFailure(error instanceof Error ? error.message : String(error))
      return
    }
    void promise.then((message) => {
      if (message !== undefined) {
        this.showFailure(message)
        return
      }
      this.input.setValue('')
      this.saving = false
      this.deps.close()
    }, () => {
      this.showFailure(this.deps.strings.saveFailed)
    })
    this.deps.render()
  }

  private save(): void {
    const key = this.input.getValue().trim()
    if (key === '') {
      const variable = this.deps.preset.apiKeyEnv
      if (!this.hasAvailableKey()) {
        this.showFailure(this.deps.strings.needKey(variable))
        return
      }
      this.saving = true
      this.status = this.deps.strings.saving
      this.statusTone = 'dim'
      this.settle(this.deps.submit(undefined))
      return
    }
    this.saving = true
    this.status = this.deps.strings.saving
    this.statusTone = 'dim'
    this.settle(this.deps.submit(key))
  }

  handleInput(data: string): void {
    if (this.saving) return
    if (matchesKey(data, Key.escape)) {
      this.deps.cancel()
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
    const headLines: string[] = []
    if (preset.baseUrl !== '') {
      for (const line of wrapTextWithAnsi(palette.dim(strings.endpoint(preset.baseUrl, preset.api)), inner)) headLines.push(line)
    }
    if (preset.defaultModel !== undefined) {
      for (const line of wrapTextWithAnsi(palette.dim(strings.defaultModel(preset.defaultModel)), inner)) headLines.push(line)
    }
    const slotLines: string[] = []
    if (this.slots.length > 0) {
      for (const line of wrapTextWithAnsi(palette.dim(strings.keysConfigured(this.slots.length)), inner)) slotLines.push(line)
      for (const slot of this.slots) {
        const detail = slot.source === undefined ? '' : ` · ${slot.source}`
        slotLines.push(truncateToWidth(palette.dim(`  #${String(slot.index)} ${slot.ref}${detail}`), inner, ''))
      }
    } else if (this.loaded && preset.apiKeyEnv !== '' && this.deps.envPresent(preset.apiKeyEnv)) {
      for (const line of wrapTextWithAnsi(palette.dim(strings.existingKey(preset.apiKeyEnv)), inner)) slotLines.push(line)
    }
    const tailLines: string[] = []
    const index = this.nextIndex()
    const keyNumber = index > 1 ? ` #${String(index)}` : ''
    const masked = '•'.repeat(this.input.getValue().length)
    tailLines.push(`${palette.accent(`${strings.keyLabel}${keyNumber}`)}: ${masked}${this.cursor.glyph('▏')}`)
    if (this.status !== '') {
      for (const line of wrapTextWithAnsi(palette[this.statusTone](this.status), inner)) tailLines.push(line)
    }
    tailLines.push('')
    for (const line of wrapTextWithAnsi(palette.dim(strings.hint), inner)) tailLines.push(line)
    const maxRows = Math.max(4, Math.min(22, this.deps.availableRows?.() ?? 22))
    let head = headLines
    let slotBudget = maxRows - 2 - head.length - tailLines.length
    if (slotBudget < 0) {
      head = head.slice(0, Math.max(0, head.length + slotBudget))
      slotBudget = 0
    }
    let visibleSlots = slotLines
    if (slotLines.length > slotBudget) {
      visibleSlots = slotBudget <= 0
        ? []
        : slotBudget === 1
          ? [palette.dim(`  … ${String(this.slots.length)} key${this.slots.length === 1 ? '' : 's'}`)]
          : [
            ...slotLines.slice(0, slotBudget - 1),
            palette.dim(`  … +${String(Math.max(1, this.slots.length - (slotBudget - 2)))} more keys`),
          ]
    }
    const body = [...head, ...visibleSlots, ...tailLines]
    return renderDialog(strings.title(preset.label), body, width, palette)
  }
}

/** Localized strings for the preset picker. */
export interface ProviderPickerStrings {
  readonly title: string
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
  /** A preset was chosen: collect its API key next. */
  choose(preset: ProviderPreset): void
  cancel(): void
  /** Rows available to the dialog after overlay margin/maxHeight. */
  readonly availableRows?: () => number
}

/** SelectList value prefix of a vendor/plan family row; route ids start with a letter. */
const GROUP_ROUTE_ITEM_PREFIX = '__group__:'

/**
 * Searchable list of pre-registered routes. The first match is selected by
 * default. With an empty filter, presets that share a vendor/plan family
 * collapse into expandable tree branches; typing a query searches the flat
 * catalog. Custom routes are injected through models.yml, not this list.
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
    if (searching) {
      for (const preset of matched) items.push(presetItem(preset))
    } else {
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
        if (!expanded) continue
        for (const [index, member] of members.entries()) {
          items.push(presetItem(member, index === members.length - 1 ? '  └─ ' : '  ├─ '))
        }
      }
    }
    const list = new SelectList(items, 12, dialogSelectTheme(this.deps.palette, () => this.cursor.glyph('❯')), { overflowSearch: false })
    if (preserveValue !== undefined) {
      const index = items.findIndex(item => item.value === preserveValue)
      if (index >= 0) list.setSelectedIndex(index)
    }
    list.onSelect = (item) => {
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
    const noMatchLines = !this.hasMatches && query !== '' ? [this.deps.palette.dim(this.deps.strings.noMatch)] : []
    const footerLines = wrapTextWithAnsi(this.deps.palette.dim(this.deps.strings.footer), inner)
    const maxRows = Math.max(5, Math.min(22, this.deps.availableRows?.() ?? 22))
    const listRows = Math.max(1, maxRows - 2 - 1 - 1 - noMatchLines.length - 1 - footerLines.length)
    this.list.setMaxVisible(listRows)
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
      ...noMatchLines,
      ...this.list.render(inner),
      '',
      ...footerLines,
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
