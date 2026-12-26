/**
 * pi-tui dialog and selector components for the terminal front door: the status
 * card, prompt-context line, model selector, resume picker, and user-question
 * dialog, plus the model-choice and resume-candidate data they present.
 * @module dsh-pi/terminal/components/dialogs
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
import type { Context } from '@deepseek-ai/cordis'
import { currentLocale, messages } from '../../core/i18n.ts'
import {
  type Agent,
  type ModelSelection,
} from '@deepseek-ai/dsh-agent'
import type { LlmModelInfo, LlmModelReasoningInfo, ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type {} from '../../../shared/contracts/events.js'
import { maskSecretDraft } from '../../../shared/runtime/secrets.ts'
import { formatCount } from '../../../shared/text/utils.js'
import { protectChatText } from '../../../shared/runtime/session-secrets.ts'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionRecord } from '@deepseek-ai/dsh-session-query'
import type { AskUserQuestionItem } from '@deepseek-ai/dsh-user-questions'
import { BRACKETED_PASTE_END, BRACKETED_PASTE_START, displayText, sanitizePastedText } from '../../core/text.ts'
import { DialogCursor, DialogInput } from './dialog-cursor.ts'
import { dialogSelectTheme, type Palette } from '../../core/theme.ts'
import type { ToolCardVisibility } from '../transcript/transcript.ts'
import { rankModelChoices } from '../../core/search-rank.ts'
import {
  renderTuiPromptTemplate,
  type TuiPromptTemplateToken,
} from '../../core/prompt.ts'

/** A selectable model advertised by a provider, with its display name, description, and reasoning metadata. */
export interface ModelChoice extends ModelSelection {
  modelName: string
  description?: string
  reasoning?: LlmModelReasoningInfo
  /** Provider-advertised context capacity, when known. */
  contextWindow?: number
}

/**
 * The provider/model route and selected reasoning effort resolved from a model dialog.
 */
export interface ModelDialogSelection {
  choice: ModelChoice
  reasoningEffort: ReasoningEffortId | undefined
}

/**
 * Format a provider/model selection as its `provider/model` label.
 * @param target - The model selection.
 * @returns The `provider/model` label.
 */
export function targetLabel(target: ModelSelection): string {
  return `${target.provider}/${target.model}`
}

/**
 * Format a selection compactly as its model name with any selected reasoning effort appended.
 * @param target - The model selection.
 * @returns The compact `model [effort]` label.
 */
export function compactTargetLabel(target: ModelSelection): string {
  return `${target.model}${target.reasoningEffort === undefined ? '' : ` ${target.reasoningEffort}`}`
}

/**
 * Resolve the display label for a choice's reasoning effort.
 * @param choice - The model choice carrying advertised reasoning metadata.
 * @param effort - The selected effort, or `undefined` for provider default.
 * @returns The effort's display name, `Default`, or `undefined` when the model has no reasoning metadata.
 */
export function targetReasoningLabel(choice: ModelChoice, effort: ReasoningEffortId | undefined): string | undefined {
  if (effort === undefined) return choice.reasoning === undefined ? undefined : 'Default'
  return choice.reasoning?.efforts.find(candidate => candidate.id === effort)?.name ?? effort
}

/**
 * Read the agent's current model selection: the recorded choice, the latest
 * request header, or the agent's live route options, in that precedence.
 * @param agent - The driven agent.
 * @returns The current selection, or `undefined` when unset.
 */
export function initialTarget(agent: Agent): ModelSelection | undefined {
  return agent.model.current()
}

/**
 * List every advertised model across registered providers, appending the current
 * target when a provider does not advertise it.
 * @param ctx - Context supplying the LLM service.
 * @param current - The current target, appended when unadvertised.
 * @returns The model choices, flattened across providers.
 */
export async function readModelChoices(
  ctx: Context,
  current: ModelSelection | undefined,
): Promise<ModelChoice[]> {
  const live = ctx.llm.listProviders()
  // A configured route can list nothing — a missing credential, a dead
  // endpoint, a rejected catalog — while its profile still declares the
  // models the selector should offer, so those are merged back in.
  const providers = ctx.bail('dsh-pi/providers')
  const declared = providers?.readDeclaredModels() ?? new Map<string, { readonly id: string; readonly name?: string; readonly contextWindow?: number }[]>()
  const groups = await Promise.all(live.map(async (provider) => {
    const advertised = await ctx.llm.listModels(provider.id).catch(() => [] as readonly LlmModelInfo[])
    const models: LlmModelInfo[] = providers === undefined
      ? [...advertised]
      : providers.mergeDeclaredModels(provider.id, advertised, declared.get(provider.id))
    if (
      current?.provider === provider.id
      && !models.some(model => model.id === current.model)
    ) {
      models.push({ provider: provider.id, id: current.model, name: current.model })
    }
    return Promise.all(models.map(async (model): Promise<ModelChoice> => {
      const resolved = await ctx.llm.resolveModelInfo(provider.id, model.id)
        .catch(() => undefined)
      const reasoning = resolved?.reasoning
      const contextWindow = resolved?.context?.contextWindow
      return {
        provider: provider.id,
        model: model.id,
        modelName: model.name,
        ...model.description === undefined ? {} : { description: model.description },
        ...reasoning === undefined ? {} : { reasoning },
        ...contextWindow === undefined ? {} : { contextWindow },
      }
    }))
  }))
  return groups.flat()
}

/**
 * Format a diagnostic integer with grouping separators.
 * @param value - Integer to format.
 * @returns The grouped decimal string.
 */
export function formatDiagnosticNumber(value: number): string {
  return value.toLocaleString('en-US')
}

/** Format a resume-list timestamp in local `YYYY-MM-DD HH:MM` form. */
export function formatResumeTimestamp(value: number): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * Format a diagnostic timestamp as an ISO date-time in UTC.
 * @param value - Epoch milliseconds.
 * @returns The formatted UTC timestamp.
 */
export function formatDiagnosticTime(value: number): string {
  return new Date(value).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/u, ' UTC')
}

/**
 * Format a pluralized count for a diagnostic row.
 * @param value - Count.
 * @param singular - Singular noun; an `s` is appended for other counts.
 * @returns The formatted count.
 */
export function formatDiagnosticCount(value: number, singular: string): string {
  return formatCount(value, singular)
}

/** The left/right template line rendered above the editor. */
export class PromptContextComponent implements Component {
  constructor(
    private readonly leftTemplate: readonly TuiPromptTemplateToken[],
    private readonly rightTemplate: readonly TuiPromptTemplateToken[],
    private readonly resolve: (name: string) => string | undefined,
    private readonly fitCwd?: (width: number) => string | undefined,
    private readonly status?: () => { usage: boolean; context: string | undefined },
  ) {}

  invalidate(): void {}

  render(width: number): string[] {
    // Keep custom template order literal. The default layout can shed optional
    // fields as complete units, reserving the queue and workspace first.
    if (this.status !== undefined && this.fitCwd !== undefined) {
      const status = this.status()
      let right = truncateToWidth(this.resolve('queued') ?? '', width)
      let available = width - visibleWidth(right) - (right === '' ? 0 : 2)
      const vim = this.resolve('vim') ?? ''
      if (vim !== '' && visibleWidth(vim) + 8 <= available) {
        right = right === '' ? vim : `${vim}  ${right}`
        available -= visibleWidth(vim) + 2
      }
      if (status.context !== undefined && visibleWidth(status.context) + 8 <= available) {
        const full = this.resolve('context')?.trimStart() ?? status.context
        const context = visibleWidth(full) + 32 <= available ? full : status.context
        right = right === '' ? context : `${context}  ${right}`
        available -= visibleWidth(context) + 2
      }
      // Reserve a readable basename even when a long model route would fill the row.
      const workspace = available >= 16 ? Math.min(16, Math.floor(available / 2)) : 0
      const model = truncateToWidth(this.resolve('model') ?? '', Math.max(0, available - workspace))
      const room = available - visibleWidth(model)
      const branch = this.resolve('git/worktree') ?? ''
      const usage = status.usage ? this.resolve('token_meter/cache_hit_rate') ?? '' : ''
      // Shorten deep paths before sacrificing the branch and usage, but
      // always leave a recognizable workspace name beside the model.
      const git = visibleWidth(branch) + 16 <= room ? branch : ''
      const pathRoom = room - visibleWidth(git)
      const showUsage = usage !== '' && visibleWidth(usage) + 20 <= pathRoom
      const path = this.fitCwd(pathRoom - (showUsage ? visibleWidth(usage) : 0)) ?? ''
      if (showUsage) {
        right = `${usage.trimStart()}${right === '' ? '' : `  ${right}`}`
      }
      const left = `${model}${path}${git}`
      if (right === '') return [left]
      return [`${left}${' '.repeat(Math.max(0, width - visibleWidth(left) - visibleWidth(right)))}${right}`]
    }
    const right = truncateToWidth(renderTuiPromptTemplate(this.rightTemplate, this.resolve), width, '')
    const rightWidth = visibleWidth(right)
    const leftCapacity = Math.max(0, width - rightWidth - (rightWidth === 0 ? 0 : 2))
    let left = renderTuiPromptTemplate(this.leftTemplate, this.resolve)
    if (visibleWidth(left) > leftCapacity) {
      const fitCwd = this.fitCwd
      const cwdIndex = fitCwd === undefined ? -1 : this.leftTemplate.findIndex(token => token.kind === 'value' && token.name === 'cwd')
      if (fitCwd !== undefined && cwdIndex !== -1
        && !this.leftTemplate.some((token, index) => index > cwdIndex && token.kind === 'value' && token.name === 'cwd')) {
        const withoutPath = renderTuiPromptTemplate(this.leftTemplate, name => name === 'cwd' ? undefined : this.resolve(name))
        const cwd = fitCwd(leftCapacity - visibleWidth(withoutPath))
        left = cwd === undefined ? withoutPath : renderTuiPromptTemplate(this.leftTemplate, name => name === 'cwd' ? cwd : this.resolve(name))
      }
      left = truncateToWidth(left, leftCapacity)
    }
    if (rightWidth === 0) return [left]
    const gap = ' '.repeat(Math.max(0, width - visibleWidth(left) - rightWidth))
    return [`${left}${gap}${right}`]
  }
}

/** A user's answer to one question: chosen option labels and an optional custom answer. */
export interface QuestionSelection {
  selected: string[]
  custom?: string
}

/**
 * Render a bordered dialog frame around body lines with a titled top edge.
 * @param title - Dialog title shown in the top border.
 * @param body - Body lines.
 * @param width - Dialog width in columns.
 * @param palette - Active role palette.
 * @returns The framed dialog lines.
 */
export function renderDialog(
  title: string,
  body: readonly string[],
  width: number,
  palette: Palette,
): string[] {
  const innerWidth = Math.max(1, width - 4)
  const topLabel = ` ${truncateToWidth(displayText(title), innerWidth)} `
  const top = `╭${topLabel}${'─'.repeat(Math.max(0, width - visibleWidth(topLabel) - 2))}╮`
  const lines: string[] = [palette.accent(top)]
  for (const line of body) {
    const clipped = truncateToWidth(line, innerWidth, '')
    lines.push(`${palette.accent('│')} ${clipped}${' '.repeat(Math.max(0, innerWidth - visibleWidth(clipped)))} ${palette.accent('│')}`)
  }
  lines.push(palette.accent(`╰${'─'.repeat(Math.max(0, width - 2))}╯`))
  return lines
}

/**
 * Render a search/filter input with a persistent label and an optional
 * right-aligned result count. On narrow widths the count is dropped before the
 * input is squeezed below a usable size.
 * @param palette - active role palette.
 * @param input - focused filter input component.
 * @param labelText - localized field label.
 * @param note - localized count or status note.
 * @param width - available inner width.
 * @returns the composed filter row.
 */
export function renderFilterRow(
  palette: Palette,
  input: Input,
  labelText: string,
  note: string,
  width: number,
): string {
  const label = labelText === '' ? '' : `${palette.dim(labelText)}  `
  const labelWidth = visibleWidth(label)
  const noteText = note === '' ? undefined : palette.dim(note)
  const noteWidth = noteText === undefined ? 0 : visibleWidth(noteText)
  const gapWidth = 2
  const showNote = noteText !== undefined && width >= labelWidth + noteWidth + gapWidth + 12
  const inputWidth = Math.max(8, width - labelWidth - (showNote ? noteWidth + gapWidth : 0))
  const inputText = truncateToWidth(input.render(inputWidth).join(''), inputWidth, '')
  const line = `${label}${inputText}`
  if (!showNote || noteText === undefined) return line
  const gap = Math.max(gapWidth, width - visibleWidth(line) - noteWidth)
  return `${line}${' '.repeat(gap)}${noteText}`
}

/**
 * Keyboard model selector in the OMP picker-sheet idiom: search row, provider
 * scope cycling, model rows with the current marker, a detail block with the
 * highlighted route's reasoning slider, and a key-hint footer.
 */
export class ModelDialog implements Component {
  private readonly cursor = new DialogCursor()
  private readonly filter = new DialogInput(this.cursor)
  private readonly choices: ModelChoice[] = []
  private readonly efforts = new Map<string, ReasoningEffortId | undefined>()
  private currentValue: string | undefined
  private selectedValue: string | undefined
  private providerScope: string | undefined
  private refreshing: boolean
  private matchCount = 0
  private scopeCount = 0

  constructor(
    choices: readonly ModelChoice[],
    current: ModelSelection | undefined,
    private readonly maxVisible: number,
    private readonly palette: Palette,
    private readonly done: (selection: ModelDialogSelection) => void,
    private readonly cancel: () => void,
    private readonly availableRows: () => number = () => Infinity,
    refreshing = false,
  ) {
    this.refreshing = refreshing
    this.populate(choices, current, false)
    this.selectedValue = this.currentValue ?? this.firstValue()
  }

  private populate(
    choices: readonly ModelChoice[],
    current: ModelSelection | undefined,
    preserveEfforts: boolean,
  ): void {
    const previousEfforts = preserveEfforts ? new Map(this.efforts) : undefined
    this.choices.length = 0
    this.efforts.clear()
    this.currentValue = current === undefined ? undefined : targetLabel(current)
    for (const choice of choices) {
      const value = targetLabel(choice)
      const isCurrent = current?.provider === choice.provider && current.model === choice.model
      this.choices.push(choice)
      const preserved = previousEfforts?.has(value) ? previousEfforts.get(value) : undefined
      this.efforts.set(
        value,
        previousEfforts?.has(value)
          ? preserved
          : isCurrent
            ? current.reasoningEffort ?? choice.reasoning?.defaultEffort
            : choice.reasoning?.defaultEffort,
      )
    }
    const providers = this.providers()
    if (this.providerScope !== undefined && !providers.includes(this.providerScope)) {
      this.providerScope = undefined
    }
  }

  private providers(): string[] {
    return [...new Set(this.choices.map(choice => choice.provider))].sort((left, right) => left.localeCompare(right))
  }

  private scopedChoices(): ModelChoice[] {
    const scoped = this.providerScope === undefined
      ? this.choices
      : this.choices.filter(choice => choice.provider === this.providerScope)
    this.scopeCount = scoped.length
    const query = this.filter.getValue().trim()
    const visible = query === '' ? [...scoped] : rankModelChoices(scoped, query)
    this.matchCount = visible.length
    return visible
  }

  private firstValue(): string | undefined {
    return this.scopedChoices()[0] === undefined ? undefined : targetLabel(this.scopedChoices()[0]!)
  }

  private selectedChoice(visible = this.scopedChoices()): ModelChoice | undefined {
    const found = this.selectedValue === undefined
      ? undefined
      : visible.find(choice => targetLabel(choice) === this.selectedValue)
    return found ?? visible[0]
  }

  private resetSelection(): void {
    this.selectedValue = this.scopedChoices()[0] === undefined ? undefined : targetLabel(this.scopedChoices()[0]!)
  }

  /** Replace the advertised model list in place while keeping filter text and selection. */
  updateChoices(
    choices: readonly ModelChoice[],
    current: ModelSelection | undefined,
    refreshing = false,
  ): void {
    const selected = this.selectedValue
    this.refreshing = refreshing
    this.populate(choices, current, true)
    const visible = this.scopedChoices()
    this.selectedValue = selected !== undefined && visible.some(choice => targetLabel(choice) === selected)
      ? selected
      : this.currentValue ?? this.firstValue()
  }

  /** Toggle the background catalog-refresh indicator in the dialog title. */
  setRefreshing(refreshing: boolean): void {
    if (this.refreshing === refreshing) return
    this.refreshing = refreshing
  }

  private moveSelection(delta: -1 | 1): void {
    const visible = this.scopedChoices()
    if (visible.length === 0) return
    const selected = this.selectedChoice(visible)
    const index = Math.max(0, visible.findIndex(choice => choice === selected))
    const next = visible[(index + delta + visible.length) % visible.length]
    if (next !== undefined) this.selectedValue = targetLabel(next)
  }

  private cycleProvider(): void {
    const scopes: Array<string | undefined> = [undefined, ...this.providers()]
    const index = scopes.indexOf(this.providerScope)
    this.providerScope = scopes[(index + 1) % scopes.length]
    const visible = this.scopedChoices()
    this.selectedValue = visible.some(choice => targetLabel(choice) === this.currentValue)
      ? this.currentValue
      : this.firstValue()
  }

  private cycleReasoningEffort(direction: -1 | 1 = 1): void {
    const selected = this.selectedChoice()
    if (selected?.reasoning === undefined) return
    const value = targetLabel(selected)
    const efforts: Array<ReasoningEffortId | undefined> = [
      ...selected.reasoning.defaultEffort === undefined ? [undefined] : [],
      ...selected.reasoning.efforts.map(effort => effort.id),
    ]
    const currentIndex = efforts.indexOf(this.efforts.get(value))
    const nextIndex = (currentIndex + direction + efforts.length) % efforts.length
    this.efforts.set(value, efforts[nextIndex])
  }

  private confirm(): void {
    const selected = this.selectedChoice()
    if (selected === undefined) return
    const value = targetLabel(selected)
    this.done({ choice: selected, reasoningEffort: this.efforts.get(value) })
  }

  invalidate(): void {
    this.filter.invalidate()
  }

  /** Bind the overlay host's repaint and lifetime to the shared dialog cursor. */
  attachDialogCursor(redraw: () => void, signal: AbortSignal): void {
    this.cursor.attach(redraw, signal)
  }

  handleInput(data: string): void {
    if (matchesKey(data, Key.shift(Key.tab))) {
      this.cycleReasoningEffort(1)
    } else if ((matchesKey(data, Key.left) || matchesKey(data, Key.right)) && this.filter.getValue() === '') {
      this.cycleReasoningEffort(matchesKey(data, Key.right) ? 1 : -1)
    } else if (matchesKey(data, Key.tab)) {
      this.cycleProvider()
    } else if (matchesKey(data, Key.escape)) {
      if (this.filter.getValue() === '') this.cancel()
      else {
        this.filter.setValue('')
        this.resetSelection()
      }
    } else if (matchesKey(data, Key.up)) {
      this.moveSelection(-1)
    } else if (matchesKey(data, Key.down)) {
      this.moveSelection(1)
    } else if (matchesKey(data, Key.enter)) {
      this.confirm()
    } else {
      const previous = this.filter.getValue()
      this.filter.focused = true
      this.filter.handleInput(data)
      if (this.filter.getValue() !== previous) this.resetSelection()
    }
    this.invalidate()
  }

  private rowLabel(choice: ModelChoice, selected: boolean, width: number): string {
    const isCurrent = targetLabel(choice) === this.currentValue
    const marker = selected ? `${this.palette.accent(this.cursor.glyph('❯'))} ` : '  '
    const route = `${this.palette.dim(`${choice.provider}/`)}${selected ? this.palette.accent(choice.model) : choice.model}`
    const current = isCurrent ? ` ${this.palette.success('●')}` : ''
    const metaText = [choice.modelName !== '' && choice.modelName !== choice.model ? choice.modelName : '', choice.contextWindow]
      .filter((part): part is string | number => part !== '')
      .map(part => typeof part === 'number' ? `${Math.round(part / 1000)}k` : part)
      .join(' · ')
    const leftWidth = visibleWidth(marker) + visibleWidth(route) + visibleWidth(current)
    const available = width - leftWidth
    const meta = metaText !== '' && available >= visibleWidth(metaText) + 4 ? this.palette.dim(metaText) : ''
    const room = width - visibleWidth(marker) - visibleWidth(current) - (meta === '' ? 0 : visibleWidth(meta) + 2)
    const shownRoute = truncateToWidth(route, Math.max(1, room))
    const gap = meta === ''
      ? ' '.repeat(Math.max(0, width - visibleWidth(marker) - visibleWidth(shownRoute) - visibleWidth(current)))
      : '  '
    return `${marker}${shownRoute}${current}${gap}${meta}`
  }

  private detailRows(selected: ModelChoice | undefined, width: number): [string, string] {
    if (selected === undefined) return [this.palette.dim(messages().pickers.model.noSelection), '']
    const pickerStrings = messages().pickers.model
    const value = targetLabel(selected)
    const isCurrent = value === this.currentValue
    const facts = [
      selected.modelName === '' ? selected.model : selected.modelName,
      ...isCurrent ? [pickerStrings.current] : [],
      ...selected.description === undefined || selected.description === '' ? [] : [selected.description],
      ...selected.contextWindow === undefined ? [] : [pickerStrings.contextWindow(selected.contextWindow)],
    ]
    const line1 = truncateToWidth(this.palette.dim(facts.join(' · ')), width)
    if (selected.reasoning === undefined) return [line1, truncateToWidth(this.palette.dim(pickerStrings.noReasoning), width)]
    const selectedEffort = this.efforts.get(value)
    const steps: Array<{ readonly effort: ReasoningEffortId | undefined; readonly label: string }> = [
      ...selected.reasoning.defaultEffort === undefined
        ? [{ effort: undefined, label: pickerStrings.defaultEffort }]
        : [],
      ...selected.reasoning.efforts.map(effort => ({ effort: effort.id, label: effort.name })),
    ]
    const slider = steps.map(step => {
      const label = displayText(step.label)
      return step.effort === selectedEffort ? this.palette.accent(`[${label}]`) : label
    }).join(this.palette.dim(' · '))
    return [line1, truncateToWidth(`${this.palette.dim(`${pickerStrings.reasoning}: `)}${slider}`, width)]
  }

  render(width: number): string[] {
    const innerWidth = Math.max(1, width - 4)
    this.filter.focused = true
    const pickerStrings = messages().pickers.model
    const visible = this.scopedChoices()
    const selected = this.selectedChoice(visible)
    if (selected !== undefined) this.selectedValue = targetLabel(selected)
    const budget = Number.isFinite(this.availableRows())
      ? Math.max(4, Math.floor(this.availableRows()))
      : this.maxVisible + 12
    const bodyBudget = Math.max(0, budget - 2)
    const footerLines = bodyBudget > 1
      ? wrapTextWithAnsi(this.palette.dim(pickerStrings.footer), innerWidth)
      : []
    const filterLine = renderFilterRow(
      this.palette,
      this.filter,
      pickerStrings.filterLabel,
      pickerStrings.count(this.matchCount, this.scopeCount),
      innerWidth,
    )
    const selectedValue = selected === undefined ? undefined : targetLabel(selected)
    const selectedEffort = selectedValue === undefined ? undefined : this.efforts.get(selectedValue)
    const effortLabel = selected?.reasoning === undefined
      ? pickerStrings.noReasoning
      : pickerStrings.thinking(selectedEffort === undefined
        ? pickerStrings.defaultEffort
        : targetReasoningLabel(selected, selectedEffort) ?? pickerStrings.defaultEffort)
    const statusLine = truncateToWidth(
      `${this.palette.dim(pickerStrings.status)} · ${this.palette.dim(pickerStrings.providerScope(this.providerScope ?? pickerStrings.allProviders))} · ${this.palette.dim(effortLabel)}`,
      innerWidth,
    )
    const details = this.detailRows(selected, innerWidth)

    let remaining = bodyBudget
    let showFilter = false
    let showFooter = false
    let showStatus = false
    let showDetails = false
    let listCapacity = 1
    if (remaining >= 2) {
      showFilter = true
      remaining -= 1
    }
    if (remaining >= 1 + footerLines.length) {
      showFooter = true
      remaining -= footerLines.length
    }
    if (remaining >= 2) {
      showStatus = true
      remaining -= 1
    }
    if (remaining >= 1 + 3) {
      showDetails = true
      remaining -= 3
    }
    listCapacity = Math.max(1, Math.min(this.maxVisible, remaining))

    const body: string[] = []
    if (showStatus) body.push(statusLine)
    if (showFilter) body.push(filterLine)
    if (visible.length === 0) {
      const query = displayText(this.filter.getValue().trim())
      body.push(truncateToWidth(this.palette.dim(`  ${pickerStrings.noMatch(query)}`), innerWidth))
    } else {
      const selectedIndex = Math.max(0, selected === undefined ? 0 : visible.findIndex(choice => choice === selected))
      const start = Math.max(0, Math.min(selectedIndex - Math.floor(listCapacity / 2), visible.length - listCapacity))
      const end = Math.min(visible.length, start + listCapacity)
      if (visible.length > listCapacity) {
        const bar = Array.from({ length: Math.max(1, end - start) }, (_, index) => {
          const pos = start + index
          const thumbStart = Math.floor(start / visible.length * listCapacity)
          const thumbSize = Math.max(1, Math.floor(listCapacity * listCapacity / visible.length))
          return pos >= thumbStart && pos < thumbStart + thumbSize
            ? this.palette.accent('█')
            : this.palette.dim('│')
        })
        for (let index = start; index < end; index += 1) {
          const choice = visible[index]!
          const rowWidth = Math.max(1, innerWidth - 1)
          const row = this.rowLabel(choice, choice === selected, rowWidth)
          body.push(`${row}${bar[index - start] ?? ''}`)
        }
      } else {
        for (let index = start; index < end; index += 1) {
          body.push(this.rowLabel(visible[index]!, visible[index] === selected, innerWidth))
        }
      }
    }
    if (showDetails) body.push('', details[0], details[1])
    if (showFooter) body.push(...footerLines)
    if (body.length < bodyBudget) {
      // Keep the dialog compact to its content rather than forcing a tall frame.
    }
    const title = this.refreshing ? `${pickerStrings.title} · ${pickerStrings.refreshing}` : pickerStrings.title
    return renderDialog(title, body.slice(0, Math.max(0, bodyBudget)), width, this.palette)
  }
}

/** Both transcript-detail dimensions, applied immediately on each Tab. */
export interface DetailsSelection {
  readonly visibility: ToolCardVisibility
  readonly showReasoning: boolean
}

const TOOL_CARD_PHASES: readonly ToolCardVisibility[] = ['collapsed', 'expanded', 'hidden']

/**
 * Keyboard toggle over the two transcript-detail entries — tool-card
 * visibility and reasoning display. Tab cycles the highlighted entry's value
 * and applies it immediately, so the transcript behind the dialog is the live
 * preview; Enter, Esc, or Ctrl+C closes.
 */
export class DetailsDialog implements Component {
  private readonly cursor = new DialogCursor()
  private readonly list: SelectList
  private readonly toolsItem: SelectItem
  private readonly reasoningItem: SelectItem

  constructor(
    private visibility: ToolCardVisibility,
    private showReasoning: boolean,
    private readonly palette: Palette,
    private readonly apply: (selection: DetailsSelection) => void,
    private readonly close: () => void,
  ) {
    this.toolsItem = { value: 'tools', label: 'Tool cards', description: visibility }
    this.reasoningItem = { value: 'reasoning', label: 'Reasoning phase indicator', description: this.reasoningLabel() }
    this.list = new SelectList([this.toolsItem, this.reasoningItem], 2, dialogSelectTheme(palette, () => this.cursor.glyph('❯')))
    this.list.onSelect = close
  }

  private reasoningLabel(): string {
    return this.showReasoning ? 'shown' : 'hidden'
  }

  /** Cycle the highlighted entry one step and apply the new state. */
  private cycle(): void {
    const selected = this.list.getSelectedItem()
    /* v8 ignore next -- the two-entry list always has a selection. */
    if (selected === null) return
    if (selected.value === 'tools') {
      const index = TOOL_CARD_PHASES.indexOf(this.visibility)
      this.visibility = TOOL_CARD_PHASES[(index + 1) % TOOL_CARD_PHASES.length] as ToolCardVisibility
      this.toolsItem.description = this.visibility
    } else {
      this.showReasoning = !this.showReasoning
      this.reasoningItem.description = this.reasoningLabel()
    }
    this.apply({ visibility: this.visibility, showReasoning: this.showReasoning })
  }

  invalidate(): void {
    this.list.invalidate()
  }

  /** Bind the overlay host's repaint and lifetime to the shared dialog cursor. */
  attachDialogCursor(redraw: () => void, signal: AbortSignal): void {
    this.cursor.attach(redraw, signal)
  }

  handleInput(data: string): void {
    if (matchesKey(data, Key.escape) || matchesKey(data, Key.ctrl('c'))) this.close()
    else if (matchesKey(data, Key.tab)) this.cycle()
    else this.list.handleInput(data)
    this.invalidate()
  }

  render(width: number): string[] {
    const innerWidth = Math.max(1, width - 4)
    return renderDialog('Transcript details', [
      ...this.list.render(innerWidth),
      '',
      ...wrapTextWithAnsi(this.palette.dim('↑/↓ move · Tab toggle · Enter/Esc close'), innerWidth),
    ], width, this.palette)
  }
}

/** A resume selector row summarizing one session from metadata and its folded title. */
export interface ResumeCandidate {
  record: SessionRecord
  title: string
  /** Last observed change: live last-event time or artifact mtime, falling back to creation. */
  lastActivityAt: number
  /** Whether the session's workspace is the one the current session runs in, which selects the picker scope that lists it. */
  currentWorkspace: boolean
  /** Whether this is the session the terminal currently drives. */
  isCurrent?: boolean
  /** The session's own workspace as a prompt-style label; the all-workspaces scope shows it per row. */
  workspaceLabel: string
  /** Whether the session is pinned to the top of the list. */
  pinned?: boolean
  disabledReason?: string
}

/**
 * Build one resume selector row from a record, its batch-folded title, and a
 * metadata-derived activity time, deriving the workspace scope and any reason
 * the session cannot be resumed here. A workspace other than the current one
 * is a scope, not a disabled reason: resuming it hands the process off into
 * that directory. Rows carry no per-log detail beyond the title — route and
 * replay validity are checked by the Enter-time preflight against the one
 * chosen log.
 * @param record - The session record.
 * @param title - The session's batch-folded title, absent for an untitled log.
 * @param lastActivityAt - Metadata activity time; absent falls back to the header's creation time.
 * @param currentId - The current session id.
 * @param cwd - The CURRENT session's workspace, which decides the picker scope this row falls in.
 * @param formatWorkspace - Renders THIS record's own cwd as its prompt-style label.
 * @param canAdoptLive - Whether the host can move the channel onto a live session in place.
 * @returns The summarized resume candidate.
 */
export function summarizeResumeCandidate(
  record: SessionRecord,
  title: string | undefined,
  lastActivityAt: number | undefined,
  currentId: SessionId,
  cwd: string | undefined,
  formatWorkspace: (cwd: string | undefined) => string,
  canAdoptLive = false,
): ResumeCandidate {
  let disabledReason: string | undefined
  if (record.header.id === currentId) disabledReason = messages().resume.reasons.current
  else if (record.live && !canAdoptLive) disabledReason = messages().resume.reasons.live
  else if (record.header.cwd === undefined) disabledReason = messages().resume.reasons.noWorkspace
  return {
    record,
    title: title ?? messages().resume.untitled,
    lastActivityAt: lastActivityAt ?? record.header.createdAt,
    currentWorkspace: record.header.cwd === cwd,
    ...record.header.id === currentId ? { isCurrent: true } : {},
    workspaceLabel: formatWorkspace(record.header.cwd),
    ...disabledReason === undefined ? {} : { disabledReason },
  }
}

/** Which workspaces the resume picker currently lists. */
export type ResumeScope = 'workspace' | 'all'

/**
 * Full-viewport keyboard selector over detached, preflighted resume summaries.
 *
 * Two scopes over one candidate set: `workspace` (the default) lists only the
 * current session's workspace, `all` lists every workspace and labels each row
 * with its own. Tab toggles between them; the search query and selection reset
 * on a scope change so the highlighted row always belongs to the visible list.
 *
 * The picker opens before the session scan settles: an `undefined` candidate
 * set renders a loading placeholder that keeps input away from the editor,
 * and `setCandidates` swaps the scanned rows in without replacing the overlay.
 */
export class ResumePicker implements Component, Focusable {
  private static readonly PREVIEW_ROWS = 5
  /** Heading + preview rows. */
  private static readonly PREVIEW_HEIGHT = ResumePicker.PREVIEW_ROWS + 1
  private readonly cursor = new DialogCursor()
  private readonly search = new DialogInput(this.cursor)
  private pasteBuffer: string | undefined
  private selectedIndex = 0
  private error = ''
  private scope: ResumeScope = 'workspace'
  private candidates: readonly ResumeCandidate[] | undefined
  private previewMode = false
  private previewId: string | undefined
  private previewTitle = ''
  private previewLines: readonly string[] = []
  private previewError = ''
  private previewLoading = false
  private previewLoaded = false
  private previewOffset = 0
  private previewWorkspace = ''
  /** Footer and error rows currently reserved at the bottom of the picker. */
  private footerRows = 1
  focused = false

  constructor(
    candidates: readonly ResumeCandidate[] | undefined,
    private readonly maxVisible: number,
    private readonly workspaceLabel: string,
    private readonly viewportRows: () => number,
    private readonly palette: Palette,
    private readonly done: (candidate: ResumeCandidate) => void,
    private readonly cancel: () => void,
    private readonly preview?: (candidate: ResumeCandidate, force?: boolean) => void,
    initialScope: ResumeScope = 'workspace',
    /** Toggle one row's pin; returns the new state, or undefined when unsupported. */
    private readonly togglePin?: (candidate: ResumeCandidate) => boolean | undefined,
  ) {
    this.candidates = candidates
    this.scope = initialScope
    if (candidates !== undefined) this.selectedIndex = this.firstEnabledIndex()
  }

  invalidate(): void {
    this.search.invalidate()
  }

  /** Bind the overlay host's repaint and lifetime to the shared dialog cursor. */
  attachDialogCursor(redraw: () => void, signal: AbortSignal): void {
    this.cursor.attach(redraw, signal)
  }

  private firstEnabledIndex(): number {
    return Math.max(0, this.filtered().findIndex(candidate => candidate.disabledReason === undefined))
  }

  /**
   * Replace the loading placeholder with the scanned candidate set.
   * @param candidates - the summarized rows the finished scan produced.
   */
  setCandidates(candidates: readonly ResumeCandidate[]): void {
    this.candidates = candidates
    // The freshest row is usually the live current session, which answers
    // Enter with 'unavailable: current session' — a trap for the muscle-memory
    // resume. Land the highlight on the first row that can actually resume;
    // disabled rows stay visible above for orientation.
    this.selectedIndex = this.firstEnabledIndex()
    // A still-loading error is false the moment rows exist.
    this.error = ''
    this.refreshPreview()
    this.invalidate()
  }

  /**
   * Fill the preview pane for one candidate. A response for a candidate the
   * user already moved past is ignored.
   * @param id - session id the preview was requested for.
   * @param lines - one-line message excerpts, oldest first.
   * @param error - why the preview could not be read, when it failed.
   */
  setPreview(id: string, lines: readonly string[], error?: string): void {
    if (this.previewId !== id) return
    this.previewLines = lines
    this.previewError = error ?? ''
    this.previewLoading = false
    this.previewLoaded = true
    this.previewOffset = 0
    this.invalidate()
  }

  /** Toggle the preview pane and start loading the current row's tail. */
  private togglePreview(): void {
    if (this.preview === undefined) {
      this.error = messages().resume.previewUnavailable
      return
    }
    if (!this.previewMode && this.viewportRows() < 20) {
      this.error = messages().resume.previewTall
      return
    }
    this.previewMode = !this.previewMode
    this.error = ''
    if (!this.previewMode) {
      this.previewId = undefined
      this.previewTitle = ''
      this.previewWorkspace = ''
      this.previewLines = []
      this.previewError = ''
      this.previewLoading = false
      this.previewLoaded = false
      this.previewOffset = 0
      return
    }
    this.refreshPreview()
  }

  /**
   * Request a preview for the highlighted row when the pane is open.
   * @param force - bypass the controller's cache and reload the log.
   */
  private refreshPreview(force = false): void {
    if (!this.previewMode) return
    const selected = this.filtered()[this.selectedIndex]
    if (selected === undefined) {
      this.previewId = undefined
      this.previewTitle = ''
      this.previewWorkspace = ''
      this.previewLines = []
      this.previewError = ''
      this.previewLoading = false
      this.previewLoaded = false
      return
    }
    const id = String(selected.record.header.id)
    if (!force && id === this.previewId && this.previewLoaded) return
    this.previewId = id
    this.previewTitle = selected.title
    this.previewWorkspace = selected.workspaceLabel
    this.previewLines = []
    this.previewError = ''
    this.previewLoading = true
    this.previewLoaded = false
    this.previewOffset = 0
    if (selected.disabledReason !== undefined) {
      this.previewLoading = false
      this.previewError = selected.disabledReason
      this.previewLoaded = true
      return
    }
    this.preview?.(selected, force)
  }

  /** Candidates in the active scope, before the search query narrows them. */
  private scoped(): ResumeCandidate[] {
    const candidates = this.candidates ?? []
    return this.scope === 'all'
      ? [...candidates]
      : candidates.filter(candidate => candidate.currentWorkspace)
  }

  private filtered(): ResumeCandidate[] {
    const query = this.search.getValue().trim().toLocaleLowerCase()
    const scoped = this.scoped()
    if (query === '') return scoped
    // The workspace label only distinguishes rows once it is on screen, so it
    // joins the searchable text exactly in the scope that shows it.
    return scoped.filter(candidate => candidate.title.toLocaleLowerCase().includes(query)
      || candidate.record.header.id.toLocaleLowerCase().includes(query)
      || (this.scope === 'all' && candidate.workspaceLabel.toLocaleLowerCase().includes(query)))
  }

  /**
   * Move the selection one row in `direction`, skipping rows Enter cannot
   * resume. Disabled rows stay visible — the live current session at the top
   * is orientation, not a trap — but the wrap-around walk never lands on one.
   * With no enabled row the selection stays put, where Enter's error message
   * explains why.
   */
  private stepEnabled(filtered: readonly ResumeCandidate[], direction: -1 | 1): number {
    if (filtered.length === 0) return 0
    if (!filtered.some(candidate => candidate.disabledReason === undefined)) return this.selectedIndex
    let index = this.selectedIndex
    for (let steps = 0; steps < filtered.length; steps += 1) {
      index = (index + direction + filtered.length) % filtered.length
      if (filtered[index]?.disabledReason === undefined) return index
    }
    return this.selectedIndex
  }

  private pageEnabled(filtered: readonly ResumeCandidate[], direction: -1 | 1, count: number): number {
    let index = this.selectedIndex
    for (let step = 0; step < Math.max(1, count); step += 1) {
      let next = index + direction
      while (next >= 0 && next < filtered.length && filtered[next]?.disabledReason !== undefined) next += direction
      if (next < 0 || next >= filtered.length || next === index) break
      index = next
    }
    return index
  }

  private visibleCandidateCount(): number {
    // The all-workspaces scope adds a per-row workspace line, so a row costs
    // one more terminal row there than in the single-workspace scope.
    const rowHeight = this.scope === 'all' ? 4 : 3
    const previewRows = this.previewMode ? ResumePicker.PREVIEW_HEIGHT : 0
    const footerExtra = Math.max(0, this.footerRows - 1)
    const candidateBudget = Math.max(1, Math.floor(
      (Math.max(1, this.viewportRows()) - 9 - previewRows - footerExtra) / rowHeight,
    ))
    return Math.min(this.maxVisible, candidateBudget)
  }

  private handleBracketedPaste(data: string): boolean {
    const start = data.indexOf(BRACKETED_PASTE_START)
    if (this.pasteBuffer === undefined && start < 0) return false
    if (this.pasteBuffer === undefined) {
      const prefix = data.slice(0, start)
      if (prefix !== '') this.handleInput(prefix)
      this.pasteBuffer = data.slice(start + BRACKETED_PASTE_START.length)
    } else {
      this.pasteBuffer += data
    }
    const end = this.pasteBuffer.indexOf(BRACKETED_PASTE_END)
    if (end < 0) return true
    const pasted = sanitizePastedText(this.pasteBuffer.slice(0, end))
    const remaining = this.pasteBuffer.slice(end + BRACKETED_PASTE_END.length)
    this.pasteBuffer = undefined
    const previous = this.search.getValue()
    this.search.handleInput(`${BRACKETED_PASTE_START}${pasted}${BRACKETED_PASTE_END}`)
    if (this.search.getValue() !== previous) {
      this.selectedIndex = 0
      this.error = ''
    }
    if (remaining !== '') this.handleInput(remaining)
    this.invalidate()
    return true
  }

  /** Toggle the highlighted row's pin and keep the list pinned-first. */
  private toggleSelectedPin(): void {
    const selected = this.filtered()[this.selectedIndex]
    if (selected === undefined) {
      this.error = 'No session matches this search.'
      return
    }
    const next = this.togglePin?.(selected)
    if (next === undefined) {
      this.error = 'Pinning is not available in this session.'
      return
    }
    selected.pinned = next
    const all = this.candidates ?? []
    this.candidates = [
      ...all.filter(candidate => candidate.pinned === true),
      ...all.filter(candidate => candidate.pinned !== true),
    ]
    const index = this.filtered().indexOf(selected)
    this.selectedIndex = index < 0 ? 0 : index
    this.error = ''
    this.invalidate()
  }

  handleInput(data: string): void {
    if (this.handleBracketedPaste(data)) return
    const filtered = this.filtered()
    if (matchesKey(data, Key.alt('p'))) {
      this.toggleSelectedPin()
      return
    }
    if (matchesKey(data, Key.ctrl('p'))) {
      this.togglePreview()
      this.invalidate()
      return
    }
    if (this.previewMode && matchesKey(data, Key.ctrl('r'))) {
      if (this.filtered()[this.selectedIndex] !== undefined) {
        this.refreshPreview(true)
        this.invalidate()
      }
      return
    }
    if (this.previewMode && this.previewOffset > 0 && matchesKey(data, Key.ctrl('e'))) {
      this.previewOffset = 0
      this.invalidate()
      return
    }
    if (this.previewMode && !this.previewLoading && this.previewError === ''
      && this.previewLines.length > ResumePicker.PREVIEW_ROWS) {
      const maxOffset = this.previewLines.length - ResumePicker.PREVIEW_ROWS
      if (matchesKey(data, Key.pageUp)) {
        this.previewOffset = Math.min(maxOffset, this.previewOffset + ResumePicker.PREVIEW_ROWS)
        this.invalidate()
        return
      }
      if (matchesKey(data, Key.pageDown)) {
        this.previewOffset = Math.max(0, this.previewOffset - ResumePicker.PREVIEW_ROWS)
        this.invalidate()
        return
      }
    }
    if (matchesKey(data, Key.ctrl('c'))) {
      this.cancel()
      return
    }
    if (matchesKey(data, Key.escape)) {
      if (this.search.getValue() === '') this.cancel()
      else {
        this.search.setValue('')
        this.selectedIndex = 0
        this.error = ''
      }
    } else if (matchesKey(data, Key.up)) {
      this.selectedIndex = this.stepEnabled(filtered, -1)
    } else if (matchesKey(data, Key.down)) {
      this.selectedIndex = this.stepEnabled(filtered, 1)
    } else if (matchesKey(data, Key.pageUp)) {
      this.selectedIndex = this.pageEnabled(filtered, -1, this.visibleCandidateCount())
    } else if (matchesKey(data, Key.pageDown)) {
      this.selectedIndex = this.pageEnabled(filtered, 1, this.visibleCandidateCount())
    } else if (matchesKey(data, Key.tab)) {
      this.scope = this.scope === 'workspace' ? 'all' : 'workspace'
      this.search.setValue('')
      this.selectedIndex = 0
      this.error = ''
    } else if (matchesKey(data, Key.enter)) {
      const selected = filtered[this.selectedIndex]
      if (this.candidates === undefined) this.error = 'Sessions are still loading.'
      else if (selected === undefined) this.error = 'No session matches this search.'
      else if (selected.disabledReason !== undefined) this.error = selected.disabledReason
      else this.done(selected)
    } else {
      const previous = this.search.getValue()
      this.search.focused = this.focused
      this.search.handleInput(data)
      if (this.search.getValue() !== previous) {
        this.selectedIndex = 0
        this.error = ''
      }
    }
    this.refreshPreview()
    this.invalidate()
  }

  /**
   * The scope line under the search box: the active scope with the current
   * workspace it means, and the inactive scope with the count Tab would reveal.
   */
  private renderScopeLine(): string {
    const candidates = this.candidates ?? []
    const inWorkspace = candidates.filter(candidate => candidate.currentWorkspace).length
    const strings = messages().resume
    const active = this.scope === 'workspace'
      ? `${strings.thisWorkspace} ${displayText(this.workspaceLabel)}`
      : `${strings.allWorkspaces} (${candidates.length})`
    const other = this.scope === 'workspace'
      ? `${strings.allWorkspaces} (${candidates.length})`
      : `${strings.thisWorkspace} (${inWorkspace})`
    return `${this.palette.accent(active)}${this.palette.dim(`  ⇥ ${other}`)}`
  }

  render(width: number): string[] {
    this.search.focused = this.focused
    const height = Math.max(1, this.viewportRows())
    const horizontalPadding = width >= 12 ? 2 : 0
    const contentWidth = Math.max(1, width - horizontalPadding * 2)
    const indent = ' '.repeat(horizontalPadding)
    const strings = messages().resume
    const filtered = this.filtered()
    if (this.selectedIndex >= filtered.length) this.selectedIndex = Math.max(0, filtered.length - 1)
    const selected = filtered[this.selectedIndex]
    const position = selected === undefined ? 0 : this.selectedIndex + 1
    const title = this.candidates === undefined
      ? strings.title
      : strings.titlePosition(position, filtered.length)
    const rule = this.palette.dim('─'.repeat(width))
    const clipIndent = (line: string): string => `${indent}${truncateToWidth(line, contentWidth)}`
    const lines: string[] = [
      clipIndent(this.palette.bold(this.palette.accent(`⬢ ${title}`))),
      rule,
    ]
    const searchLine = renderFilterRow(
      this.palette,
      this.search,
      strings.searchLabel,
      strings.count(filtered.length, this.scoped().length),
      contentWidth,
    )
    lines.push(
      clipIndent(searchLine),
      clipIndent(this.renderScopeLine()),
      '',
    )

    const paging = this.previewMode && this.previewLines.length > ResumePicker.PREVIEW_ROWS
    const footerParts = this.previewMode
      ? [
          strings.footer.move,
          strings.footer.previewHide,
          strings.footer.refresh,
          ...paging ? [strings.footer.page] : [],
          ...this.previewOffset > 0 ? [strings.footer.latest] : [],
          ...this.togglePin === undefined ? [] : [strings.footer.pin],
          strings.footer.enterResume,
          strings.footer.escape,
        ]
      : [
          strings.footer.search,
          strings.footer.move,
          strings.footer.scope,
          ...this.preview === undefined ? [] : [strings.footer.preview],
          ...this.togglePin === undefined ? [] : [strings.footer.pin],
          strings.footer.enterResume,
          strings.footer.escapeClear,
        ]
    const footerLines = wrapTextWithAnsi(this.palette.dim(footerParts.join(' · ')), contentWidth)
    const errorLines = this.error === ''
      ? []
      : wrapTextWithAnsi(this.palette.error(displayText(this.error)), contentWidth)
    this.footerRows = footerLines.length + (errorLines.length === 0 ? 0 : errorLines.length + 1)

    const visibleCount = this.visibleCandidateCount()
    const start = Math.max(0, Math.min(
      this.selectedIndex - Math.floor(visibleCount / 2),
      filtered.length - visibleCount,
    ))
    const end = Math.min(filtered.length, start + visibleCount)
    const push = (line: string): void => {
      lines.push(clipIndent(line))
    }
    for (let index = start; index < end; index += 1) {
      const candidate = filtered[index] as ResumeCandidate
      const active = index === this.selectedIndex
      const zh = currentLocale() === 'zh'
      const status = [
        candidate.isCurrent === true ? (zh ? '当前' : 'current') : undefined,
        candidate.record.live ? (zh ? '活跃' : 'live') : undefined,
        candidate.record.persisted ? (zh ? '已保存' : 'persisted') : undefined,
      ].filter((value): value is string => value !== undefined).join(' · ')
      const lead = `${candidate.pinned === true ? '★ ' : ''}${displayText(candidate.title)}`
      push(`${active ? this.palette.accent(`${this.cursor.glyph('❯')} `) : '  '}${active ? this.palette.bold(lead) : lead}`)
      push(this.palette.dim(`  ${formatResumeTimestamp(candidate.lastActivityAt)} · ${status} · ${displayText(candidate.record.header.id)}`))
      // Only the all-workspaces scope mixes directories, so the per-row
      // workspace is redundant in the scope that already names one.
      if (this.scope === 'all') {
        push(this.palette.dim(`  ${messages().resume.workspace(displayText(candidate.workspaceLabel))}`))
      }
      if (candidate.disabledReason !== undefined) {
        push(this.palette.warning(`  ${messages().resume.unavailable(displayText(candidate.disabledReason))}`))
      }
    }
    if (this.candidates === undefined) push(this.palette.dim(strings.loading))
    else if (filtered.length === 0) push(this.palette.warning(strings.noMatches))
    if (this.previewMode) lines.push(...this.renderPreview(contentWidth, indent))
    if (errorLines.length > 0) {
      lines.push('')
      for (const line of errorLines) lines.push(clipIndent(line))
    }
    const footerStart = height - footerLines.length - 1
    if (lines.length > footerStart) lines.length = Math.max(2, footerStart)
    while (lines.length < footerStart) lines.push('')
    lines.push(rule)
    for (const line of footerLines) lines.push(clipIndent(line))
    return lines.slice(0, height)
  }

  /** The fixed-height preview pane under the candidate list. */
  private renderPreview(contentWidth: number, indent: string): string[] {
    const width = Math.max(1, contentWidth)
    const body: string[] = []
    const total = this.previewLines.length
    const start = Math.max(0, total - ResumePicker.PREVIEW_ROWS - this.previewOffset)
    const end = Math.min(total, start + ResumePicker.PREVIEW_ROWS)
    if (this.previewLoading) body.push(this.palette.dim(messages().resume.loadingPreview))
    else if (this.previewError !== '') body.push(this.palette.warning(displayText(this.previewError)))
    else if (this.previewId === undefined) body.push(this.palette.dim(messages().resume.noSelection))
    else if (total === 0) body.push(this.palette.dim(messages().resume.noMessages))
    else body.push(...this.previewLines.slice(start, end).map(line => displayText(line)))
    while (body.length < ResumePicker.PREVIEW_ROWS) body.push('')
    const range = total > ResumePicker.PREVIEW_ROWS && this.previewError === '' && !this.previewLoading
      ? ` · ${String(start + 1)}–${String(end)}/${String(total)}`
      : ''
    const workspace = this.scope === 'all' && this.previewWorkspace !== ''
      ? ` · ${displayText(this.previewWorkspace)}`
      : ''
    const heading = truncateToWidth(
      displayText(`${this.previewTitle === '' ? messages().resume.preview : messages().resume.previewTitle(this.previewTitle)}${range}${workspace}`),
      width,
    )
    const lines = [`${indent}${this.palette.bold(heading)}`]
    for (const line of body.slice(0, ResumePicker.PREVIEW_ROWS)) {
      lines.push(`${indent}${truncateToWidth(line, width)}`)
    }
    return lines
  }
}

/** Centered yes/no confirmation for destructive commands. */
export class ConfirmPrompt implements Component, Focusable {
  focused = false

  constructor(
    private readonly palette: Palette,
    private readonly title: string,
    private readonly detail: string,
    private readonly confirm: () => void,
    private readonly cancel: () => void,
    private readonly confirmLabel = 'overwrite',
  ) {}

  invalidate(): void {}

  render(width: number): string[] {
    const innerWidth = Math.max(1, width - 4)
    const body = [
      ...wrapTextWithAnsi(displayText(this.detail), innerWidth),
      '',
      ...wrapTextWithAnsi(this.palette.dim(`y/Enter ${this.confirmLabel} · n/Esc cancel`), innerWidth),
    ]
    return renderDialog(displayText(this.title), body, width, this.palette)
  }

  handleInput(data: string): void {
    const key = data.toLowerCase()
    if (key === 'y' || matchesKey(data, Key.enter)) {
      this.confirm()
      return
    }
    if (key === 'n' || matchesKey(data, Key.escape) || matchesKey(data, Key.ctrl('c'))) {
      this.cancel()
    }
  }
}

/** Centered search box for the session transcript (`/find`, `Ctrl+F`). */
export class FindPrompt implements Component, Focusable {
  private readonly cursor = new DialogCursor()
  private readonly input = new DialogInput(this.cursor)
  private error = ''
  focused = false

  constructor(
    private readonly palette: Palette,
    private readonly done: (query: string) => void,
    private readonly cancel: () => void,
    initial = '',
    private readonly title = messages().pickers.find.title,
    private readonly footer = messages().pickers.find.footer,
    private readonly allowEmpty = false,
    private readonly marker = '⌕ ',
  ) {
    if (initial !== '') {
      this.input.setValue(initial)
      // Input.setValue keeps the old cursor; move it to the end for editing.
      this.input.handleInput('\x1b[F')
    }
    this.input.onSubmit = (value) => {
      const query = value.trim()
      if (query === '' && !this.allowEmpty) {
        this.error = messages().pickers.find.empty
        return
      }
      this.done(query)
    }
    this.input.onEscape = () => { this.cancel() }
  }

  invalidate(): void {
    this.input.invalidate()
  }

  /** Bind the overlay host's repaint and lifetime to the shared dialog cursor. */
  attachDialogCursor(redraw: () => void, signal: AbortSignal): void {
    this.cursor.attach(redraw, signal)
  }

  render(width: number): string[] {
    this.input.focused = this.focused
    const innerWidth = Math.max(1, width - 4)
    const searchContent = this.input.render(innerWidth).join('').replace(/^> /u, this.marker)
    const clipped = truncateToWidth(searchContent, innerWidth, '')
    const body: string[] = [clipped]
    if (this.error !== '') {
      for (const line of wrapTextWithAnsi(this.palette.warning(this.error), innerWidth)) body.push(line)
    }
    body.push('')
    for (const line of wrapTextWithAnsi(this.palette.dim(this.footer), innerWidth)) body.push(line)
    return renderDialog(this.title, body, width, this.palette)
  }

  handleInput(data: string): void {
    if (matchesKey(data, Key.escape) || matchesKey(data, Key.ctrl('c'))) {
      this.cancel()
      return
    }
    const previous = this.input.getValue()
    this.input.focused = this.focused
    this.input.handleInput(data)
    if (this.input.getValue() !== previous) this.error = ''
  }
}

interface SelectedBlockPage {
  offset: number
  size: number
  maxOffset: number
}

/** Countdown and hold action for a Host-enforced blocking-question deadline. */
export interface QuestionTimeoutView {
  /** Remaining whole seconds before auto-rejection, or `undefined` while held/inactive. */
  remainingSeconds(): number | undefined
  /** Permanently disable the Host deadline. */
  hold(): void
}

/** Inline dialog for one user question with option or custom-answer modes. */
export class QuestionDialog implements Component, Focusable {
  private selectedIndex = 0
  private selected = new Set<number>()
  private headerPage: SelectedBlockPage = { offset: 0, size: 1, maxOffset: 0 }
  private selectedBlockPage: SelectedBlockPage = { offset: 0, size: 1, maxOffset: 0 }
  private mode: 'options' | 'custom'
  private error = ''
  private readonly cursor = new DialogCursor()
  private readonly input = new DialogInput(this.cursor)
  private readonly options: NonNullable<AskUserQuestionItem['options']>
  focused = false

  constructor(
    private readonly question: AskUserQuestionItem,
    private readonly position: number,
    private readonly total: number,
    private readonly unanswered: number,
    private readonly maxVisible: number,
    private readonly maxHeight: () => number,
    private readonly palette: Palette,
    private readonly done: (selection: QuestionSelection) => void,
    private readonly cancel: () => void,
    private readonly timeout?: QuestionTimeoutView,
    private readonly sessionId?: string,
    private readonly dismissible = false,
  ) {
    this.options = question.options ?? []
    this.mode = this.options.length > 0 ? 'options' : 'custom'
    this.input.onSubmit = (value) => { this.submitCustom(value) }
    this.input.onEscape = () => {
      if (this.options.length > 0) {
        this.mode = 'options'
        this.error = ''
      } else {
        this.cancel()
      }
    }
  }

  invalidate(): void {
    this.input.invalidate()
  }

  /** Bind the overlay host's repaint and lifetime to the shared dialog cursor. */
  attachDialogCursor(redraw: () => void, signal: AbortSignal): void {
    this.cursor.attach(redraw, signal)
  }

  handleInput(data: string): void {
    // Any key press in the card is user interaction, mirroring the Web/Desktop
    // card's pointer/focus/key hold: stop the Host auto-reject before handling it.
    this.timeout?.hold()
    this.invalidate()
    if (matchesKey(data, Key.pageUp)) {
      this.pageBackward()
      return
    }
    if (matchesKey(data, Key.pageDown)) {
      this.pageForward()
      return
    }
    if (this.mode === 'custom') {
      if (matchesKey(data, Key.ctrl('c'))) {
        this.cancel()
        return
      }
      this.input.focused = this.focused
      this.input.handleInput(data)
      return
    }
    const options = this.options
    if (matchesKey(data, Key.up)) {
      this.selectedBlockPage = { offset: 0, size: 1, maxOffset: 0 }
      this.selectedIndex = this.selectedIndex === 0 ? options.length - 1 : this.selectedIndex - 1
    } else if (matchesKey(data, Key.down)) {
      this.selectedBlockPage = { offset: 0, size: 1, maxOffset: 0 }
      this.selectedIndex = this.selectedIndex === options.length - 1 ? 0 : this.selectedIndex + 1
    } else if (matchesKey(data, Key.space) && this.question.multiSelect) {
      if (this.selected.has(this.selectedIndex)) this.selected.delete(this.selectedIndex)
      else this.selected.add(this.selectedIndex)
    } else if (matchesKey(data, Key.enter)) {
      const selected = this.question.multiSelect
        ? this.selectedOptionLabels()
        : [options[this.selectedIndex]?.label].filter((label): label is string => label !== undefined)
      const custom = this.question.multiSelect ? this.input.getValue().trim() : ''
      if (selected.length === 0 && custom === '') {
        this.error = messages().pickers.question.selectOne
        return
      }
      this.complete(selected, custom)
    } else if (matchesKey(data, Key.tab) || data.toLowerCase() === 'c') {
      this.mode = 'custom'
      this.selectedBlockPage = { offset: 0, size: 1, maxOffset: 0 }
      this.error = ''
    } else if (matchesKey(data, Key.escape) || matchesKey(data, Key.ctrl('c'))) {
      this.cancel()
    }
  }

  private submitCustom(value: string): void {
    const custom = value.trim()
    if (custom === '') {
      this.error = messages().pickers.question.enterAnswer
      return
    }
    this.complete(this.question.multiSelect ? this.selectedOptionLabels() : [], custom)
  }

  private complete(selected: string[], value: string): void {
    let custom: string
    try {
      custom = protectChatText(value, this.sessionId)
    } catch (error) {
      this.error = (error as Error).message
      return
    }
    this.done({ selected, ...(custom ? { custom } : {}) })
  }

  private renderAnswer(width: number): readonly string[] {
    const draft = this.input.getValue()
    const masked = maskSecretDraft(draft)
    if (draft === masked) return this.input.render(width)
    return this.input.renderMaskedPreview(masked, width)
  }

  private selectedOptionLabels(): string[] {
    return [...this.selected]
      .sort((a, b) => a - b)
      .map(index => this.options[index]?.label)
      .filter((label): label is string => label !== undefined)
  }

  /** Page backward through an oversized option, then through question detail. */
  private pageBackward(): void {
    if (this.mode === 'options' && this.selectedBlockPage.offset > 0) {
      this.selectedBlockPage = {
        ...this.selectedBlockPage,
        offset: Math.max(0, this.selectedBlockPage.offset - this.selectedBlockPage.size),
      }
      return
    }
    this.headerPage = {
      ...this.headerPage,
      offset: Math.max(0, this.headerPage.offset - this.headerPage.size),
    }
  }

  /** Page forward through question detail, then through an oversized option. */
  private pageForward(): void {
    if (this.headerPage.offset < this.headerPage.maxOffset) {
      this.headerPage = {
        ...this.headerPage,
        offset: Math.min(
          this.headerPage.maxOffset,
          this.headerPage.offset + this.headerPage.size,
        ),
      }
      return
    }
    if (this.mode === 'custom') return
    this.selectedBlockPage = {
      ...this.selectedBlockPage,
      offset: Math.min(
        this.selectedBlockPage.maxOffset,
        this.selectedBlockPage.offset + this.selectedBlockPage.size,
      ),
    }
  }

  render(width: number): string[] {
    this.input.focused = this.focused
    const horizontalPadding = Math.min(2, Math.max(0, Math.floor((width - 1) / 2)))
    const innerWidth = Math.max(1, width - horizontalPadding * 2)
    const remainingSeconds = this.timeout?.remainingSeconds()
    const questionHeader = messages().pickers.question.header(
      this.position,
      this.total,
      this.unanswered,
      this.question.header === undefined ? undefined : displayText(this.question.header),
    )
    const header = remainingSeconds === undefined
      ? questionHeader
      : `${questionHeader} · ${messages().pickers.question.rejectCountdown(Math.max(0, remainingSeconds))}`
    const questionLines = wrapTextWithAnsi(
      this.palette.text(displayText(this.question.question)),
      innerWidth,
    )
    const headerLabelLines = wrapTextWithAnsi(this.palette.dim(header), innerWidth)
    const contentLines = [...headerLabelLines, ...questionLines]
    const headerLines: string[] = [...contentLines]
    // Supporting detail (e.g. the full plan under review) renders between the
    // question and the answer surface, kept out of option labels.
    if (this.question.detail !== undefined) {
      headerLines.push('')
      contentLines.push('')
      for (const line of wrapTextWithAnsi(displayText(this.question.detail), innerWidth)) {
        headerLines.push(line)
        contentLines.push(line)
      }
    }
    headerLines.push('')

    const customControls = [
      ...(this.options.length > 0 && this.question.multiSelect ? [messages().pickers.question.selected(this.selected.size)] : []),
      messages().pickers.question.submit,
      this.options.length > 0
        ? messages().pickers.question.escOptions
        : this.dismissible ? messages().pickers.question.dismiss : messages().pickers.question.escCancel,
    ]
    const customHint = this.palette.dim(customControls.join(' · '))
    const footerLines: string[] = []
    if (this.mode === 'custom') {
      for (const line of this.renderAnswer(innerWidth)) footerLines.push(line)
      for (const line of wrapTextWithAnsi(customHint, innerWidth)) footerLines.push(line)
    } else {
      const controls = [
        messages().pickers.question.tabCustom,
        ...(this.options.length > 1 ? [messages().pickers.question.navigate] : []),
        ...(this.question.multiSelect ? [messages().pickers.question.toggle] : []),
        messages().pickers.question.submit,
        this.dismissible ? messages().pickers.question.dismiss : messages().pickers.question.interrupt,
      ]
      const hint = this.palette.dim(controls.join(' · '))
      for (const line of wrapTextWithAnsi(hint, innerWidth)) footerLines.push(line)
    }
    if (this.error) {
      for (const line of wrapTextWithAnsi(this.palette.error(this.error), innerWidth)) footerLines.push(line)
    }
    const positionLines = this.mode === 'options' && this.options.length > this.maxVisible
      ? [this.palette.dim(`${this.selectedIndex + 1}/${this.options.length}`)]
      : []

    // Options receive only the rows left after fixed chrome and outer padding.
    // The final height window handles fixed chrome that cannot fit even alone.
    const paddingRows = 2
    const maxHeight = this.maxHeight()
    const availableForOptions = Math.max(
      this.mode === 'options' ? 4 : 1,
      maxHeight - paddingRows - headerLines.length - positionLines.length - footerLines.length,
    )

    const body: string[] = [...headerLines]
    const optionLines: string[] = []
    if (this.mode === 'custom') {
      for (const line of footerLines) body.push(line)
    } else {
      const optionBlocks = this.options.map((option, index) => this.renderOptionBlock(option, index, innerWidth))
      const { visibleBlocks, hiddenBefore, hiddenAfter } = this.windowBlocks(optionBlocks, availableForOptions, innerWidth)
      if (hiddenBefore > 0) optionLines.push(this.palette.dim(`↑ ${hiddenBefore} more`))
      for (const block of visibleBlocks) {
        for (const line of block) optionLines.push(line)
      }
      if (hiddenAfter > 0) optionLines.push(this.palette.dim(`↓ ${hiddenAfter} more`))
      for (const line of optionLines) body.push(line)
      for (const line of positionLines) body.push(line)
      for (const line of footerLines) body.push(line)
    }

    const rows = ['', ...body, '']
    let visibleRows = rows
    if (rows.length <= maxHeight) this.headerPage = { offset: 0, size: 1, maxOffset: 0 }
    if (rows.length > maxHeight && this.mode === 'options' && maxHeight >= 6) {
      const headerBudget = Math.max(
        0,
        maxHeight - optionLines.length - (this.error === '' ? 1 : 2),
      )
      const compactFooter = [
        ...this.error === ''
          ? []
          : [truncateToWidth(this.palette.error(this.error), innerWidth)],
        this.compactOptionControls(
          innerWidth,
          headerBudget === 1 && contentLines.length > headerBudget,
        ),
      ]
      const compactHeader = this.compactQuestionHeader(contentLines, headerBudget, innerWidth)
      visibleRows = [...compactHeader, ...optionLines, ...compactFooter]
    } else if (rows.length > maxHeight && this.mode === 'custom' && maxHeight >= 2) {
      const compactFooterSource = [
        ...this.renderAnswer(innerWidth),
        this.compactCustomControls(innerWidth),
        ...this.error === ''
          ? []
          : [truncateToWidth(this.palette.error(this.error), innerWidth)],
      ]
      const footerBudget = Math.max(1, maxHeight - 1)
      const compactFooter = compactFooterSource.length <= footerBudget
        ? compactFooterSource
        : footerBudget === 1
          ? compactFooterSource.slice(0, 1)
          : [
            ...compactFooterSource.slice(0, 1),
            ...compactFooterSource.slice(-(footerBudget - 1)),
          ]
      const compactHeader = this.compactQuestionHeader(
        contentLines,
        Math.max(0, maxHeight - compactFooter.length),
        innerWidth,
      )
      visibleRows = [...compactHeader, ...compactFooter]
    }
    if (visibleRows.length > maxHeight) {
      visibleRows = maxHeight === 1
        ? [this.palette.dim(`↑ ${visibleRows.length} lines hidden`)]
        : [
          this.palette.dim(`↑ ${visibleRows.length - maxHeight + 1} lines hidden`),
          ...visibleRows.slice(-(maxHeight - 1)),
        ]
    }
    return visibleRows.map((line) => {
      const bounded = truncateToWidth(line, innerWidth)
      const pad = ' '.repeat(Math.max(0, innerWidth - visibleWidth(bounded)))
      const outerPad = ' '.repeat(horizontalPadding)
      return `${outerPad}${bounded}${pad}${outerPad}`
    })
  }

  /** Render one option as wrapped label and indented description lines. */
  private renderOptionBlock(
    option: NonNullable<AskUserQuestionItem['options']>[number],
    index: number,
    innerWidth: number,
  ): string[] {
    const cursor = index === this.selectedIndex ? this.cursor.glyph('›') : ' '
    const number = `${index + 1}. `
    const mark = this.question.multiSelect
      ? this.selected.has(index) ? '[x] ' : '[ ] '
      : ''
    const labelPrefixPlain = ` ${cursor} ${number}${mark}`
    const labelPrefixWidth = visibleWidth(labelPrefixPlain)
    const labelBodyWidth = Math.max(1, innerWidth - labelPrefixWidth)
    const labelLines = wrapTextWithAnsi(displayText(option.label), labelBodyWidth)
    const continuation = ' '.repeat(labelPrefixWidth)
    const lines: string[] = []
    for (const [lineIndex, labelLine] of labelLines.entries()) {
      const prefix = lineIndex === 0 ? labelPrefixPlain : continuation
      const composed = `${prefix}${labelLine}`
      lines.push(index === this.selectedIndex ? this.palette.bold(this.palette.accent(composed)) : composed)
    }
    if (option.description !== undefined) {
      const descIndent = ' '.repeat(labelPrefixWidth)
      const descBodyWidth = Math.max(1, innerWidth - labelPrefixWidth)
      const descLines = wrapTextWithAnsi(displayText(option.description), descBodyWidth)
      for (const descLine of descLines) lines.push(`${descIndent}${this.palette.dim(descLine)}`)
    }
    return lines
  }

  /** Keep the question visible when fixed chrome must be compacted. */
  private compactQuestionHeader(
    contentLines: readonly string[],
    budget: number,
    innerWidth: number,
  ): string[] {
    if (budget <= 0) return []
    if (contentLines.length <= budget) {
      this.headerPage = { offset: 0, size: 1, maxOffset: 0 }
      return [...contentLines]
    }
    const pageSize = Math.max(1, budget - 1)
    const maxOffset = Math.max(0, contentLines.length - pageSize)
    const offset = Math.min(this.headerPage.offset, maxOffset)
    this.headerPage = { offset, size: pageSize, maxOffset }
    const keptLines = contentLines.slice(offset, offset + pageSize)
    if (budget === 1) {
      // A page is non-empty because pageSize is one and offset is clamped inside contentLines.
      return [keptLines[0] as string]
    }
    return [
      ...keptLines,
      this.pagerStatus(offset + 1, offset + keptLines.length, contentLines.length, innerWidth),
    ]
  }

  /** Keep Page Up / Page Down discoverable when a full pager status cannot fit. */
  private pagerStatus(first: number, last: number, total: number, innerWidth: number): string {
    const full = `… lines ${first}-${last}/${total} · PgUp/PgDn`
    const compact = `PgUp/PgDn ${first}/${total}`
    return this.palette.dim(truncateToWidth(
      visibleWidth(full) <= innerWidth ? full : compact,
      innerWidth,
    ))
  }

  /** Render custom-mode controls on one row when the header must compact. */
  private compactCustomControls(innerWidth: number): string {
    const q = messages().pickers.question
    const controls = this.options.length > 0
      ? `${q.submit} · ${q.escOptions}`
      : `${q.submit} · ${this.dismissible ? q.dismiss : q.escCancel}`
    const fallback = '↵ Esc'
    const line = visibleWidth(controls) <= innerWidth ? controls : fallback
    return this.palette.dim(truncateToWidth(line, innerWidth))
  }

  /** Render a one-row option footer that retains every mode-specific control. */
  private compactOptionControls(innerWidth: number, showPager = false): string {
    const q = messages().pickers.question
    const controls = [
      ...(this.options.length > 1 ? [q.navigate] : []),
      q.tabCustom,
      ...(this.question.multiSelect ? [q.toggle] : []),
      q.submit,
      this.dismissible ? q.dismiss : q.interrupt,
      ...(showPager ? ['PgUp/PgDn'] : []),
    ].join(' · ')
    const optionNavigation = this.options.length > 1 ? '↑↓ ' : ''
    const fallback = showPager
      ? `P↑↓ ${optionNavigation}Tab${this.question.multiSelect ? ' S' : ''}↵Esc`
      : this.question.multiSelect ? `${optionNavigation}Tab Sp ↵Esc` : `${optionNavigation}Tab ↵ Esc`
    const line = visibleWidth(controls) <= innerWidth ? controls : fallback
    return this.palette.dim(truncateToWidth(line, innerWidth))
  }

  /**
   * Choose option blocks that fit while keeping the selected option visible.
   * Omitted blocks are counted at each end for explicit overflow markers.
   */
  private windowBlocks(
    blocks: readonly string[][],
    budget: number,
    innerWidth: number,
  ): { visibleBlocks: string[][]; hiddenBefore: number; hiddenAfter: number } {
    const totalLines = blocks.reduce((sum, block) => sum + block.length, 0)
    if (totalLines <= budget && blocks.length <= this.maxVisible) {
      return { visibleBlocks: [...blocks], hiddenBefore: 0, hiddenAfter: 0 }
    }
    // `blocks` is dense and selectedIndex is derived from the same options.
    let start = this.selectedIndex
    let end = this.selectedIndex + 1
    /* v8 ignore next -- selectedIndex stays inside [0, options.length). */
    let used = blocks[this.selectedIndex]?.length ?? 0
    const markerLines = (before: number, after: number): number =>
      (before > 0 ? 1 : 0) + (after > 0 ? 1 : 0)
    const fits = (nextStart: number, nextEnd: number, nextUsed: number): boolean =>
      nextEnd - nextStart <= this.maxVisible
      && nextUsed + markerLines(nextStart, blocks.length - nextEnd) <= budget
    const selectedMarkers = markerLines(start, blocks.length - end)
    if (used + selectedMarkers > budget) {
      /* v8 ignore next -- selectedIndex stays inside [0, options.length). */
      const selectedBlock = blocks[this.selectedIndex] ?? []
      const hiddenBefore = start
      const hiddenAfter = blocks.length - end
      const pageSize = budget - selectedMarkers - 1
      const maxOffset = Math.max(0, selectedBlock.length - pageSize)
      const offset = Math.min(this.selectedBlockPage.offset, maxOffset)
      this.selectedBlockPage = { offset, size: pageSize, maxOffset }
      const keptLines = selectedBlock.slice(offset, offset + pageSize)
      const first = offset + 1
      const last = offset + keptLines.length
      const overflow = this.pagerStatus(first, last, selectedBlock.length, innerWidth)
      return {
        visibleBlocks: [[...keptLines, overflow]],
        hiddenBefore,
        hiddenAfter,
      }
    }
    this.selectedBlockPage = { offset: 0, size: 1, maxOffset: 0 }
    let expanded = true
    while (expanded && (start > 0 || end < blocks.length)) {
      expanded = false
      if (end < blocks.length) {
        /* v8 ignore next -- guarded by `end < blocks.length` above. */
        const next = blocks[end]?.length ?? 0
        if (fits(start, end + 1, used + next)) {
          used += next
          end += 1
          expanded = true
          continue
        }
      }
      if (start > 0) {
        /* v8 ignore next -- guarded by `start > 0` above. */
        const previous = blocks[start - 1]?.length ?? 0
        if (fits(start - 1, end, used + previous)) {
          used += previous
          start -= 1
          expanded = true
        }
      }
    }
    return {
      visibleBlocks: blocks.slice(start, end),
      hiddenBefore: start,
      hiddenAfter: blocks.length - end,
    }
  }
}
