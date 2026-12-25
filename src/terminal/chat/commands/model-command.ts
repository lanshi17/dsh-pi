/**
 * Model-selection sub-controller for the interactive chat channel: the queued
 * `/model` command, the keyboard model selector overlay with reasoning-effort
 * selection, and resolution of the selected model's context window. Owns the
 * context-window cache the prompt and status views read; selection is recorded
 * on the agent's durable model state so later steps use it.
 * @module dsh-pi/terminal/chat/model-command
 */

import type { AutocompleteItem } from '#omp-tui'
import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { errorChain, LlmError, type ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type { TuiOverlaySession } from '../../extension/types.ts'
import type {} from '../../../shared/contracts/events.js'
import { displayText } from '../../core/text.ts'
import { getService } from '../../../shared/contracts/services.js'
import {
  ModelDialog,
  readModelChoices,
  targetLabel,
  targetReasoningLabel,
  type ModelChoice,
  type ModelDialogSelection,
} from '../../components/dialogs/dialogs.ts'
import type { ChannelNotice, ChatChannelDeps } from '../shared/channel.ts'
import { createModelOptions, matchModelChoice, type ModelOptionName } from '../providers/model-options.ts'
import { rankModelChoices } from '../../core/search-rank.ts'

/** Collaborators the model controller needs from the chat channel. */
export interface ModelControllerDeps extends ChatChannelDeps, ChannelNotice {
  /** Agent whose durable model selection this controller reads and records. */
  readonly agent: Agent
}

/** Model-selection controller for one chat channel. */
export interface ModelController {
  /** Resolved context window of the selected model, or `undefined` if unknown. */
  contextWindow(): number | undefined
  /** Queue a `/model` command; empty argument opens the selector. */
  queueModelCommand(raw: string): void
  /** Queue an `/effort` command; empty argument lists the advertised levels. */
  setEffort(raw: string): void
  /** Serialize presets, session sampling and one-turn handoffs with model changes. */
  runModelOption(name: ModelOptionName, raw: string): Promise<CommandResult>
  /** Complete a typed `/model` route from the cached provider catalog. */
  argumentCompletions(prefix: string): Promise<AutocompleteItem[]>
  /** Select one known route and persist it as the default model. */
  selectRoute(provider: string, model: string, reasoningEffort?: ReasoningEffortId): Promise<void>
  /** Drop the pending context-window resolution (shutdown). */
  resetContextResolution(): void
  /** Forget the tracked selector overlay (shutdown). */
  clearOverlay(): void
  /** Release model listeners and restore any temporary route (channel detach). */
  detach(): void
}

type ContextResolution =
  | { readonly kind: 'resolved'; readonly contextWindow: number | undefined }
  | { readonly kind: 'error'; readonly error: unknown }

/** Rank the advertised catalog for a typed `/model` route token. */
export function modelArgumentCompletions(
  choices: readonly ModelChoice[],
  prefix: string,
): AutocompleteItem[] {
  const argument = prefix.trim()
  // `/model` accepts at most one route token; a second token is free text.
  if (/\s/u.test(argument)) return []
  const needle = argument.toLowerCase()
  const offered = choices.filter((choice) => {
    const qualified = `${choice.provider}/${choice.model}`.toLowerCase()
    // A route the user already typed in full leaves nothing to complete:
    // offering it would make Enter accept a no-op instead of running the
    // command. `/model <provider>/<model>` is the exact-match form the
    // command resolves, so only that form suppresses the suggestion.
    return qualified !== needle
  })
  return rankModelChoices(offered, argument)
    .map(choice => ({
      value: targetLabel(choice),
      label: choice.modelName === '' ? choice.model : choice.modelName,
      description: `${choice.provider}/${choice.model}`,
    }))
}

/**
 * The host's durable default-model service, when the profile mounts it.
 * dsh-pi reads it structurally: the terminal has no dependency on the plugin
 * that owns it, and a deployment without one keeps session-local selection.
 */
interface AgentDefaultModelLike {
  /** The stored default route, or `undefined` when none was ever saved. */
  currentSelection(): ModelSelection | undefined
  /** Persist a route for later sessions; resolves once the profile write settles. */
  saveSelection(next: ModelSelection): Promise<void>
}

/**
 * Match one advertised reasoning level by id, then by name (case-insensitive).
 * @param efforts - levels advertised by the current model.
 * @param argument - what the user typed.
 * @returns the matching level, or undefined.
 */
export function matchEffort<T extends { readonly id: string; readonly name: string }>(
  efforts: readonly T[],
  argument: string,
): T | undefined {
  const needle = argument.trim().toLowerCase()
  return efforts.find(effort => effort.id === needle) ?? efforts.find(effort => effort.name.toLowerCase() === needle)
}

/**
 * Build the model-selection controller for one chat channel.
 * @param deps - channel collaborators and the driven agent.
 * @returns the controller wired to the channel's overlay and prompt views.
 */
export function createModelController(deps: ModelControllerDeps): ModelController {
  const { ctx, agent, resolved, palette, overlayManager } = deps
  const current = (): ModelSelection | undefined => agent.model.current()
  /* v8 ignore next 3 -- profiles without the default-model plugin keep session-local selection */
  const defaultModel = (): AgentDefaultModelLike | undefined => getService<AgentDefaultModelLike>(ctx, 'agentDefaultModel')
  // A brand-new session has no recorded route, and the host never applies its
  // stored default on this front door's behalf: without this seed every new
  // conversation starts unset and its first prompt is rejected for having no
  // provider/model. A resumed session already carries its own route.
  if (current() === undefined) {
    const seed = defaultModel()?.currentSelection()
    if (seed !== undefined) agent.model.select(seed)
  }
  let contextWindow: number | undefined
  let resolvedSelectionKey: string | undefined
  const selectionKey = (selection: ModelSelection | undefined): string => (
    selection === undefined ? '' : JSON.stringify([selection.provider, selection.model])
  )
  // One catalog read backs every keystroke of `/model <Tab>`; it is dropped
  // when adapters or the route change so a stale route is never suggested.
  let choiceCache: Promise<ModelChoice[]> | undefined
  let contextResolution: Promise<ContextResolution> | undefined
  let modelOverlay: TuiOverlaySession | undefined
  let modelCommands = Promise.resolve()

  // A route whose adapter has not registered yet. Loader activation order is
  // service-driven, so the TUI can mount before a configured adapter plugin
  // activates; that transient NO_ADAPTER is not an error — the resolution
  // waits for the next `llm/adapters-updated` commit instead of surfacing it.
  let awaitingAdapter = false

  const resolveContextWindow = (selected: ModelSelection | undefined): void => {
    contextWindow = undefined
    awaitingAdapter = false
    resolvedSelectionKey = selectionKey(selected)
    const resolution: Promise<ContextResolution> = selected === undefined
      ? Promise.resolve({ kind: 'resolved', contextWindow: undefined } as const)
      : ctx.llm.resolveModelInfo(selected.provider, selected.model).then(
        info => ({ kind: 'resolved', contextWindow: info.context?.contextWindow } as const),
        (error: unknown) => ({ kind: 'error', error } as const),
      )
    contextResolution = resolution
    void resolution.then((result) => {
      if (contextResolution !== resolution) return
      if (result.kind === 'error') {
        if (selected !== undefined && result.error instanceof LlmError && result.error.code === 'NO_ADAPTER') {
          awaitingAdapter = true
          return
        }
        deps.appendNotice(`Could not resolve model context: ${errorChain(result.error)}`, 'error')
        return
      }
      contextWindow = result.contextWindow
      deps.requestRender()
    })
  }
  // The wait cannot go stale against the current selection: every change
  // re-enters resolveContextWindow, which clears it. A commit that still
  // lacks the route parks the resolution again rather than erroring, so
  // unrelated topology changes stay silent. The disposer rides the channel's
  // detachListeners() through detach(), matching the sibling listeners.
  const disposeAdapterListener = ctx.on('llm/adapters-updated', () => {
    choiceCache = undefined
    if (deps.isDisposed() || !awaitingAdapter) return
    resolveContextWindow(current())
  })
  const disposeSelectionListener = ctx.on('session/event', (session, event) => {
    if (session !== agent.session || event.type !== 'model/selection') return
    choiceCache = undefined
    queueMicrotask(() => {
      if (deps.isDisposed()) return
      const selected = current()
      if (selectionKey(selected) === resolvedSelectionKey) return
      resolveContextWindow(selected)
    })
  })
  resolveContextWindow(current())

  // Selection is durable only when the host exposes its default-model store:
  // `/model` must survive a restart, otherwise every new conversation starts
  // unset again. A failure is a notice, never a failed selection.
  const persistSelection = (selection: ModelSelection): void => {
    const store = defaultModel()
    if (store === undefined) return
    void store.saveSelection(selection).catch((error: unknown) => {
      if (!deps.isDisposed()) deps.appendNotice(`Could not save the default model: ${errorChain(error)}`, 'warning')
    })
  }

  const applySelection = (selection: ModelSelection, persist: boolean): void => {
    agent.model.select(selection)
    if (persist) persistSelection(selection)
    choiceCache = undefined
    if (deps.isDisposed()) return
    resolveContextWindow(current())
    deps.requestRender()
  }

  const options = createModelOptions({
    ctx, agent, select: applySelection, appendNotice: deps.appendNotice, isDisposed: deps.isDisposed,
  })

  const selectModel = (
    selected: ModelChoice,
    explicitReasoning?: { effort: ReasoningEffortId | undefined },
  ): void => {
    const prior = current()
    const sameRoute = prior?.provider === selected.provider && prior.model === selected.model
    const reasoningEffort = explicitReasoning === undefined
      ? (sameRoute ? prior?.reasoningEffort ?? selected.reasoning?.defaultEffort : selected.reasoning?.defaultEffort)
      : explicitReasoning.effort
    if (sameRoute && prior?.reasoningEffort === reasoningEffort) {
      const reasoning = targetReasoningLabel(selected, reasoningEffort)
      deps.appendNotice(`Model is already ${targetLabel(selected)}${reasoning === undefined ? '' : ` with reasoning effort ${displayText(reasoning)}`}.`)
      return
    }
    const selection: ModelSelection = {
      provider: selected.provider,
      model: selected.model,
      ...reasoningEffort === undefined ? {} : { reasoningEffort },
    }
    applySelection(selection, true)
    const reasoning = targetReasoningLabel(selected, reasoningEffort)
    deps.appendNotice([
      `Model selected: ${targetLabel(selected)}.`,
      ...reasoning === undefined ? [] : [`Reasoning effort: ${displayText(reasoning)}.`],
      'New steps will use it.',
    ].join(' '))
  }

  const showModelSelector = (
    choices: readonly ModelChoice[],
    refreshing = false,
  ): {
    readonly session: TuiOverlaySession
    update(nextChoices: readonly ModelChoice[], nextCurrent: ModelSelection | undefined, nextRefreshing: boolean): void
    finishRefreshing(): void
  } | undefined => {
    const selected = current()
    const label = selected === undefined ? 'unset' : targetLabel(selected)
    if (choices.length === 0) {
      deps.appendNotice(`Current model: ${label}\nNo models are advertised by registered providers.`, 'warning')
      return undefined
    }
    void modelOverlay?.close()
    let dialog: ModelDialog | undefined
    let latestChoices: readonly ModelChoice[] = choices
    let latestCurrent: ModelSelection | undefined = selected
    let latestRefreshing = refreshing
    const session = overlayManager.open({
      create: host => {
        dialog = new ModelDialog(
          latestChoices,
          latestCurrent,
          resolved.maxModelOptions,
          palette,
          (selection: ModelDialogSelection) => {
            void session.close()
            selectModel(selection.choice, { effort: selection.reasoningEffort })
          },
          () => { void session.close() },
          () => Math.min(resolved.modelDialogMaxHeight, host.viewport.rows - 2),
          latestRefreshing,
        )
        return dialog
      },
      options: {
        width: resolved.modelDialogWidth,
        maxHeight: resolved.modelDialogMaxHeight,
        anchor: 'center',
        margin: 1,
      },
    })
    modelOverlay = session
    void session.closed.then(() => {
      if (modelOverlay === session) modelOverlay = undefined
    })
    deps.requestRender()
    return {
      session,
      update(nextChoices, nextCurrent, nextRefreshing) {
        latestChoices = nextChoices
        latestCurrent = nextCurrent
        latestRefreshing = nextRefreshing
        dialog?.updateChoices(nextChoices, nextCurrent, nextRefreshing)
      },
      finishRefreshing() {
        latestRefreshing = false
        dialog?.setRefreshing(false)
      },
    }
  }

  const refreshCatalog = async (): Promise<void> => {
    try {
      const failed = (await ctx.bail('dsh-pi/providers')?.refreshModels()) ?? []
      if (failed.length > 0 && !deps.isDisposed()) deps.appendNotice(`Could not refresh: ${failed.join(', ')}. Showing saved models.`, 'warning')
    } catch (error: unknown) {
      // A gateway that cannot answer must not block the picker: the stored
      // catalog is still worth showing, with the reason kept in the notice.
      if (!deps.isDisposed()) deps.appendNotice(`Could not refresh the model catalog: ${errorChain(error)}. Showing saved models.`, 'warning')
    } finally {
      choiceCache = undefined
    }
  }

  const handleModelCommand = async (raw: string): Promise<void> => {
    const argument = raw.trim()
    const localChoices = await readModelChoices(ctx, current())
    if (deps.isDisposed()) return
    if (argument === '') {
      if (localChoices.length > 0) {
        const opened = showModelSelector(localChoices, true)
        void refreshCatalog().then(async () => {
          if (deps.isDisposed()) return
          const freshChoices = await readModelChoices(ctx, current())
          if (deps.isDisposed() || opened === undefined || modelOverlay !== opened.session) return
          opened.update(freshChoices, current(), false)
          deps.requestRender()
        }, () => {
          if (deps.isDisposed() || opened === undefined || modelOverlay !== opened.session) return
          opened.finishRefreshing()
          deps.requestRender()
        })
        return
      }
      await refreshCatalog()
      const choices = await readModelChoices(ctx, current())
      if (deps.isDisposed()) return
      showModelSelector(choices, false)
      return
    }
    const localMatch = matchModelChoice(localChoices, argument, 'model')
    if (typeof localMatch !== 'string') {
      selectModel(localMatch)
      return
    }
    await refreshCatalog()
    const choices = await readModelChoices(ctx, current())
    if (deps.isDisposed()) return
    const selected = matchModelChoice(choices, argument, 'model')
    if (typeof selected === 'string') deps.appendNotice(selected, 'warning')
    else selectModel(selected)
  }

  const handleEffortCommand = async (raw: string): Promise<void> => {
    const selected = current()
    if (selected === undefined) {
      deps.appendNotice('No model is selected; run /model first.', 'warning')
      return
    }
    const choices = await readModelChoices(ctx, selected)
    if (deps.isDisposed()) return
    const choice = choices.find(candidate => candidate.provider === selected.provider && candidate.model === selected.model)
    if (choice === undefined) {
      deps.appendNotice(`No catalog entry for ${targetLabel(selected)}; pick it with /model first.`, 'warning')
      return
    }
    const efforts = choice.reasoning?.efforts ?? []
    if (efforts.length === 0) {
      deps.appendNotice(`Model ${targetLabel(selected)} advertises no reasoning levels.`, 'warning')
      return
    }
    const argument = raw.trim()
    if (argument === '') {
      const lines = [`Reasoning effort for ${targetLabel(selected)}: ${selected.reasoningEffort ?? 'default'}`]
      for (const effort of efforts) {
        lines.push(`${effort.id === selected.reasoningEffort ? '●' : ' '} ${effort.id} · ${effort.name}`)
      }
      lines.push('Set with /effort <id>.')
      deps.appendNotice(lines.join('\n'))
      return
    }
    const match = matchEffort(efforts, argument)
    if (match === undefined) {
      deps.appendNotice(`Unknown effort "${argument}". Available: ${efforts.map(effort => effort.id).join(', ')}.`, 'warning')
      return
    }
    selectModel(choice, { effort: match.id as never })
  }

  return {
    contextWindow: () => contextWindow,
    async argumentCompletions(prefix: string): Promise<AutocompleteItem[]> {
      try {
        choiceCache ??= readModelChoices(ctx, current()).catch((error: unknown) => {
          choiceCache = undefined
          throw error
        })
        return modelArgumentCompletions(await choiceCache, prefix)
      } catch {
        // Completion is advisory: an unavailable catalog leaves the typed text alone.
        return []
      }
    },
    async selectRoute(provider: string, model: string, reasoningEffort?: ReasoningEffortId): Promise<void> {
      const prior = current()
      let effort = reasoningEffort
      if (effort === undefined && prior?.provider === provider && prior.model === model) {
        effort = prior.reasoningEffort
      }
      if (effort === undefined) {
        try {
          const choices = await readModelChoices(ctx, prior)
          effort = choices.find(choice => choice.provider === provider && choice.model === model)
            ?.reasoning?.defaultEffort
        } catch {
          // A catalog outage keeps the route selectable without an explicit effort.
        }
      }
      const selection: ModelSelection = {
        provider,
        model,
        ...effort === undefined ? {} : { reasoningEffort: effort },
      }
      applySelection(selection, false)
      const store = defaultModel()
      if (store === undefined) return
      try {
        await store.saveSelection(selection)
      } catch (error: unknown) {
        if (!deps.isDisposed()) deps.appendNotice(`Could not save the default model: ${errorChain(error)}`, 'warning')
        throw error
      }
    },
    queueModelCommand(raw: string): void {
      modelCommands = modelCommands.then(async () => {
        await handleModelCommand(raw)
      }).catch((error: unknown) => {
        if (!deps.isDisposed()) deps.appendNotice(`Could not read the model catalog: ${errorChain(error)}`, 'error')
      })
    },
    setEffort(raw: string): void {
      modelCommands = modelCommands.then(async () => {
        await handleEffortCommand(raw)
      }).catch((error: unknown) => {
        if (!deps.isDisposed()) deps.appendNotice(`Could not set the reasoning effort: ${errorChain(error)}`, 'error')
      })
    },
    runModelOption(name, raw) {
      const result = modelCommands.then(() => options.run(name, raw)).catch((error: unknown): CommandResult => ({
        kind: 'error', text: `/${name} failed: ${errorChain(error)}`,
      }))
      modelCommands = result.then(() => undefined)
      return result
    },
    resetContextResolution(): void {
      contextResolution = undefined
    },
    clearOverlay(): void {
      modelOverlay = undefined
    },
    detach(): void {
      disposeAdapterListener()
      disposeSelectionListener()
      options.detach()
    },
  }
}
