/**
 * Built-in provider onboarding and key management.
 *
 * Built-in routes are fixed catalog entries: the user supplies one or more
 * API keys and the endpoint, protocol and model catalog come from the
 * installed provider metadata. The key prompt only shows editable credential
 * state; choosing the new-session default model is a separate picker step.
 * Custom routes are injected out of band through `~/.dsh-pi/agent/models.yml`
 * instead of an editable wizard.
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
import type { ModelModality } from '../../../shared/providers/model-modalities.js'
import { DialogCursor, DialogInput } from './dialog-cursor.ts'
import { renderDialog, renderFilterRow } from './dialogs.ts'
import { displayText } from '../../core/text.ts'
import { dialogSelectTheme, type Palette } from '../../core/theme.ts'
import { searchProviderPresets, type ProviderPreset } from '../../core/provider-presets.ts'
import { rankSearch } from '../../core/search-rank.ts'

/** Localized labels, hints and messages for the key-only onboarding. */
export interface ProviderKeyPromptStrings {
  readonly title: (label: string) => string
  readonly keyLabel: string
  readonly addKeyLabel: (index: number) => string
  readonly replaceKeyLabel: (index: number) => string
  readonly deleteConfirm: (index: number, ref: string, preview?: string) => string
  readonly removing: (index: number) => string
  readonly hint: string
  readonly existingKey: (variable: string) => string
  readonly keysConfigured: (count: number) => string
  readonly needKey: (variable: string) => string
  readonly saving: string
  readonly checkingConnectivity: string
  readonly saveFailed: string
}

/** One credential slot shown by the key prompt without its secret. */
export interface ProviderKeySlotInfo {
  readonly index: number
  readonly ref: string
  readonly source?: string
  readonly preview?: string
}

/** Route metadata that accompanies a key-only prompt; not rendered as fields. */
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
   * `replaceIndex` targets an existing key slot; omitting it adds the key to
   * the next free slot.
   * @returns an error message, or `undefined` on success.
   */
  submit(
    apiKey: string | undefined,
    replaceIndex?: number,
    reportCheck?: (checking: boolean) => void,
  ): void | Promise<string | undefined>
  /** Delete one configured slot; resolves to an error message, or `undefined` on success. */
  remove(index: number): void | Promise<string | undefined>
  /** Escape hatch invoked by Enter while a host connectivity check is pending. */
  skipConnectivity?(): void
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
 * Built-in provider onboarding: one masked API-key field with a selectable
 * slot list. Enter stores the typed key into the selected existing slot or the
 * next free slot and closes; blank Enter reuses an existing key and completes
 * the route; Delete followed by Enter removes the selected existing slot.
 * Editing mode starts on the first configured key, while onboarding starts on
 * the add-key row. Endpoint, protocol and credential reference come from the
 * registry, so the prompt renders only credential state the user can act on.
 */
export class ProviderKeyPrompt implements Component, Focusable {
  focused = true
  private readonly cursor = new DialogCursor()
  private readonly input = new Input()
  private slots: readonly ProviderKeySlotInfo[] = []
  private loaded = false
  private selected: number | 'new' | undefined
  private pendingDelete: number | undefined
  private saving = false
  private checking = false
  private status = ''
  private statusTone: 'dim' | 'success' | 'warning' | 'error' = 'dim'
  private disposed = false

  constructor(private readonly deps: ProviderKeyPromptDeps) {
    void deps.listKeys().then((slots) => {
      if (this.disposed) return
      this.slots = [...slots].sort((left, right) => left.index - right.index)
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

  private freeKeyIndex(): number | undefined {
    const used = new Set(this.slots.map(slot => slot.index))
    for (let index = 1; index <= MAX_PROVIDER_KEYS; index += 1) {
      if (!used.has(index)) return index
    }
    return undefined
  }

  private targets(): readonly (number | 'new')[] {
    const indexes = this.slots.map(slot => slot.index)
    return this.freeKeyIndex() === undefined ? indexes : [...indexes, 'new']
  }

  private currentTarget(): number | 'new' {
    const targets = this.targets()
    if (this.selected !== undefined && targets.includes(this.selected)) return this.selected
    if (this.deps.editing === true && this.slots.length > 0) return this.slots[0]!.index
    if (this.freeKeyIndex() !== undefined) return 'new'
    return targets[0] ?? 'new'
  }

  private moveSelection(delta: number): void {
    const targets = this.targets()
    if (targets.length <= 1) return
    const position = targets.indexOf(this.currentTarget())
    this.selected = targets[(position + delta + targets.length) % targets.length]!
    this.input.setValue('')
    this.pendingDelete = undefined
    this.status = ''
    this.statusTone = 'dim'
    this.deps.render()
  }

  private requestRemove(): void {
    const target = this.currentTarget()
    if (target === 'new') {
      this.pendingDelete = undefined
      this.status = ''
      this.statusTone = 'dim'
      this.deps.render()
      return
    }
    const slot = this.slots.find(candidate => candidate.index === target)
    if (slot === undefined) return
    this.pendingDelete = target
    this.status = this.deps.strings.deleteConfirm(target, slot.ref, slot.preview)
    this.statusTone = 'warning'
    this.deps.render()
  }

  private confirmRemove(index: number): void {
    this.pendingDelete = undefined
    this.saving = true
    this.checking = false
    this.status = this.deps.strings.removing(index)
    this.statusTone = 'dim'
    this.settle(this.deps.remove(index))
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
    this.checking = false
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
    const target = this.currentTarget()
    this.pendingDelete = undefined
    this.checking = false
    const reportCheck = (checking: boolean): void => {
      if (this.disposed) return
      this.checking = checking
      this.status = checking ? this.deps.strings.checkingConnectivity : this.deps.strings.saving
      this.statusTone = 'dim'
      this.deps.render()
    }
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
      this.settle(this.deps.submit(undefined, undefined, reportCheck))
      return
    }
    this.saving = true
    this.status = this.deps.strings.saving
    this.statusTone = 'dim'
    this.settle(target === 'new'
      ? this.deps.submit(key, undefined, reportCheck)
      : this.deps.submit(key, target, reportCheck))
  }

  handleInput(data: string): void {
    if (this.saving) {
      if (this.checking && matchesKey(data, Key.enter)) {
        this.checking = false
        this.status = this.deps.strings.saving
        this.statusTone = 'dim'
        this.deps.skipConnectivity?.()
        this.deps.render()
        this.invalidate()
      }
      return
    }
    if (matchesKey(data, Key.escape)) {
      if (this.pendingDelete !== undefined) {
        this.pendingDelete = undefined
        this.status = ''
        this.statusTone = 'dim'
        this.deps.render()
        this.invalidate()
        return
      }
      this.deps.cancel()
      return
    }
    if (matchesKey(data, Key.up) || matchesKey(data, Key.down)) {
      this.moveSelection(matchesKey(data, Key.up) ? -1 : 1)
      this.invalidate()
      return
    }
    if (matchesKey(data, Key.delete) && this.input.getValue() === '') {
      this.requestRemove()
      this.invalidate()
      return
    }
    if (matchesKey(data, Key.enter)) {
      if (this.pendingDelete !== undefined) {
        const pending = this.pendingDelete
        if (pending === this.currentTarget() && this.input.getValue() === '') {
          this.confirmRemove(pending)
          this.invalidate()
          return
        }
        this.pendingDelete = undefined
        this.status = ''
        this.statusTone = 'dim'
        this.invalidate()
        return
      }
      this.save()
      this.invalidate()
      return
    }
    this.input.handleInput(data)
    this.pendingDelete = undefined
    this.status = ''
    this.statusTone = 'dim'
    this.invalidate()
  }

  render(width: number): string[] {
    const { preset, strings, palette } = this.deps
    const inner = Math.max(1, width - 4)
    const slotLines: string[] = []
    if (this.slots.length > 0) {
      for (const line of wrapTextWithAnsi(palette.dim(strings.keysConfigured(this.slots.length)), inner)) slotLines.push(line)
      const target = this.currentTarget()
      for (const slot of this.slots) {
        const detail = slot.source === undefined ? '' : ` · ${slot.source}`
        const marker = target === slot.index
          ? `${palette.accent(this.cursor.glyph('❯'))} `
          : '  '
        slotLines.push(truncateToWidth(`${marker}${palette.dim(`#${String(slot.index)} ${slot.ref}${detail}`)}`, inner, ''))
      }
      const freeIndex = this.freeKeyIndex()
      if (freeIndex !== undefined) {
        const marker = target === 'new'
          ? `${palette.accent(this.cursor.glyph('❯'))} `
          : '  '
        slotLines.push(truncateToWidth(`${marker}${palette.dim(strings.addKeyLabel(freeIndex))}`, inner, ''))
      }
    } else if (this.loaded && preset.apiKeyEnv !== '' && this.deps.envPresent(preset.apiKeyEnv)) {
      for (const line of wrapTextWithAnsi(palette.dim(strings.existingKey(preset.apiKeyEnv)), inner)) slotLines.push(line)
    }
    const tailLines: string[] = []
    const target = this.currentTarget()
    const index = target === 'new' ? (this.freeKeyIndex() ?? 1) : target
    const label = target === 'new'
      ? `${strings.keyLabel}${index > 1 ? ` #${String(index)}` : ''}`
      : strings.replaceKeyLabel(target)
    const masked = '•'.repeat(this.input.getValue().length)
    tailLines.push(`${palette.accent(label)}: ${masked}${this.cursor.glyph('▏')}`)
    if (this.status !== '') {
      for (const line of wrapTextWithAnsi(palette[this.statusTone](this.status), inner)) tailLines.push(line)
    }
    tailLines.push('')
    for (const line of wrapTextWithAnsi(palette.dim(strings.hint), inner)) tailLines.push(line)
    const maxRows = Math.max(4, Math.min(22, this.deps.availableRows?.() ?? 22))
    const slotBudget = Math.max(0, maxRows - 2 - tailLines.length)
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
    const body = [...visibleSlots, ...tailLines]
    return renderDialog(strings.title(preset.label), body, width, palette)
  }
}

/** One model advertised by the provider route being onboarded. */
export interface ProviderModelOption {
  readonly id: string
  readonly name?: string
  readonly contextWindow?: number
  readonly maxTokens?: number
  /** Declared input modalities, when the catalog or stored profile discloses them. */
  readonly input?: readonly ModelModality[]
}

/** Localized strings for the provider onboarding default-model picker. */
export interface ProviderModelPickerStrings {
  readonly title: (provider: string) => string
  readonly filterLabel?: string
  readonly count?: (shown: number, total: number) => string
  readonly noMatch: string
  readonly footer: string
}

/** Collaborators the provider default-model picker calls. */
export interface ProviderModelPickerDeps {
  readonly palette: Palette
  readonly strings: ProviderModelPickerStrings
  readonly providerLabel: string
  readonly models: readonly ProviderModelOption[]
  readonly initialId?: string
  /** Enter on the highlighted model: save it as the default route. */
  choose(model: string): void
  /** Escape with no filter: keep the saved route but leave the default unchanged. */
  cancel(): void
  readonly availableRows?: () => number
}

function modelDescription(model: ProviderModelOption): string {
  const parts: string[] = []
  if (model.name !== undefined && model.name.trim() !== '' && model.name !== model.id) parts.push(model.name)
  if (model.contextWindow !== undefined) parts.push(`${String(Math.round(model.contextWindow / 1000))}k`)
  return parts.join(' · ')
}

/**
 * OMP-style default-model step after provider onboarding: search the models
 * the route advertises, Enter saves the highlighted one as the new-session
 * default, and Escape skips changing the default while keeping the route.
 */
export class ProviderModelPicker implements Component, Focusable {
  focused = false
  private readonly cursor = new DialogCursor()
  private readonly filter = new DialogInput(this.cursor)
  private list: SelectList
  private matchCount = 0

  constructor(private readonly deps: ProviderModelPickerDeps) {
    this.list = new SelectList([], 12, dialogSelectTheme(deps.palette, () => this.cursor.glyph('❯')), { overflowSearch: false })
    this.rebuild(deps.initialId)
  }

  invalidate(): void {
    this.filter.invalidate()
    this.list.invalidate()
  }

  /** Bind the overlay host's repaint and lifetime to the shared dialog cursor. */
  attachDialogCursor(redraw: () => void, signal: AbortSignal): void {
    this.cursor.attach(redraw, signal)
  }

  private matched(): readonly ProviderModelOption[] {
    const query = this.filter.getValue().trim()
    if (query === '') return this.deps.models
    return rankSearch(this.deps.models, query, model => [
      { text: model.id, penalty: 0 },
      { text: model.name ?? '', penalty: 30 },
    ])
  }

  private rebuild(preserveValue?: string): void {
    const matched = this.matched()
    this.matchCount = matched.length
    const items: SelectItem[] = matched.map(model => ({
      value: model.id,
      label: displayText(model.id),
      description: displayText(modelDescription(model)),
    }))
    const list = new SelectList(items, 12, dialogSelectTheme(this.deps.palette, () => this.cursor.glyph('❯')), { overflowSearch: false })
    const selected = preserveValue ?? this.deps.initialId
    const index = selected === undefined ? -1 : items.findIndex(item => item.value === selected)
    if (index >= 0) list.setSelectedIndex(index)
    list.onSelect = item => {
      const model = matched.find(candidate => candidate.id === item.value)
      if (model !== undefined) this.deps.choose(model.id)
    }
    list.onCancel = this.deps.cancel
    this.list = list
  }

  handleInput(data: string): void {
    if (matchesKey(data, Key.escape)) {
      if (this.filter.getValue() !== '') {
        this.filter.setValue('')
        this.rebuild()
      } else {
        this.deps.cancel()
      }
    } else if (
      matchesKey(data, Key.up) || matchesKey(data, Key.down) || matchesKey(data, Key.enter)
      || matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown)
    ) {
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
    const noMatchLines = this.matchCount === 0 ? [this.deps.palette.dim(this.deps.strings.noMatch)] : []
    const footerLines = wrapTextWithAnsi(this.deps.palette.dim(this.deps.strings.footer), inner)
    const maxRows = Math.max(5, Math.min(22, this.deps.availableRows?.() ?? 22))
    const listRows = Math.max(1, maxRows - 2 - 1 - 1 - noMatchLines.length - 1 - footerLines.length)
    this.list.setMaxVisible(listRows)
    const note = this.deps.strings.count?.(this.matchCount, this.deps.models.length)
      ?? `${String(this.matchCount)}/${String(this.deps.models.length)}`
    const filterLine = renderFilterRow(
      this.deps.palette,
      this.filter,
      this.deps.strings.filterLabel ?? '',
      note,
      inner,
    )
    return renderDialog(this.deps.strings.title(this.deps.providerLabel), [
      filterLine,
      '',
      ...noMatchLines,
      ...this.list.render(inner),
      '',
      ...footerLines,
    ], width, this.deps.palette)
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
