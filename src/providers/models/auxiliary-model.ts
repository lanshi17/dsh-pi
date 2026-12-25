/**
 * Auxiliary model preferences over the DSH profile rows introduced in 0.4:
 * one shared default (`auxiliary-model`) and one independent row for each
 * built-in task (`auxiliary-model-<task>`). Titles, translation and Timeline
 * reports default to the shared auxiliary model; Auto review defaults to the
 * primary model.
 *
 * @module dsh-pi/auxiliary-model
 */

import type { Context } from '@deepseek-ai/cordis'
import { getService } from '../../shared/contracts/services.js'
import {
  AUXILIARY_MODEL_NAMESPACE,
  AUXILIARY_SLOT_PREFIX,
  AUXILIARY_TASKS,
  parseAuxiliarySelection,
  type AuxiliaryModelOverview,
  type AuxiliaryRoute,
  type AuxiliarySelection,
  type AuxiliarySharedSelection,
  type AuxiliaryTaskId,
  type AuxiliaryTaskState,
} from '../../shared/contracts/provider-options.js'
import { isRecord } from '../../shared/contracts/guards.js'

interface SettingsDescriptorLike {
  readonly ns: string
  readonly value: unknown
}

interface SettingsLike {
  describe(options?: { readonly redactSecrets?: boolean }): readonly SettingsDescriptorLike[]
  mutate(ns: string, ops: readonly AuxiliarySettingOp[]): Promise<void>
}

type AuxiliarySettingOp =
  | { readonly op: 'set'; readonly path: string[]; readonly value: unknown }
  | { readonly op: 'unset'; readonly path: string[] }

function routeOf(value: unknown): AuxiliaryRoute | undefined {
  if (!isRecord(value)) return undefined
  const provider = value['provider']
  const model = value['model']
  if (typeof provider !== 'string' || provider.trim() === '' || typeof model !== 'string' || model.trim() === '') return undefined
  return { provider, model }
}


function valueOf(descriptors: readonly SettingsDescriptorLike[], ns: string): unknown {
  return descriptors.find(row => row.ns === ns)?.value
}

/**
 * Read the live auxiliary model rows.
 * @param ctx - context carrying the optional settings service.
 * @returns the overview, or undefined when the DSH auxiliary-model rows are not mounted.
 */
export function readAuxiliaryModels(ctx: Context): AuxiliaryModelOverview | undefined {
  const settings = getService<SettingsLike>(ctx, 'settings')
  if (settings === undefined) return undefined
  let descriptors: readonly SettingsDescriptorLike[]
  try {
    descriptors = settings.describe({ redactSecrets: true })
  } catch {
    return undefined
  }
  const sharedRow = descriptors.find(row => row.ns === AUXILIARY_MODEL_NAMESPACE)
  if (sharedRow === undefined) return undefined
  const sharedValue = isRecord(sharedRow.value) ? sharedRow.value : undefined
  const parsedShared = parseAuxiliarySelection(sharedValue?.['model'])
  const shared: AuxiliarySharedSelection = parsedShared !== undefined && parsedShared !== 'primary' && parsedShared !== 'auxiliary'
    ? parsedShared
    : 'automatic'
  const tasks = AUXILIARY_TASKS.map((task): AuxiliaryTaskState => {
    const row = descriptors.find(entry => entry.ns === `${AUXILIARY_SLOT_PREFIX}${task.id}`)
    const value = row === undefined ? undefined : isRecord(row.value) ? row.value : undefined
    return {
      id: task.id,
      available: row !== undefined,
      defaultModel: task.defaultModel,
      selection: row === undefined ? undefined : parseAuxiliarySelection(value?.['model']),
    }
  })
  return { shared, tasks }
}

/**
 * Persist one shared or per-task selection to the active DSH profile.
 * @param ctx - context carrying the settings service.
 * @param task - task id, or undefined for the shared default.
 * @param selection - desired model selection; undefined resets a task to its declared default.
 */
export async function setAuxiliaryModel(
  ctx: Context,
  task: AuxiliaryTaskId | undefined,
  selection: AuxiliarySelection | undefined,
): Promise<void> {
  const settings = getService<SettingsLike>(ctx, 'settings')
  if (settings === undefined) throw new Error('DSH settings are unavailable in this profile')
  if (task === undefined) {
    if (selection === 'primary' || selection === 'auxiliary' || selection === undefined) {
      throw new Error('The shared auxiliary model accepts automatic or a provider/model route')
    }
  } else {
    if (!AUXILIARY_TASKS.some(entry => entry.id === task)) throw new Error(`Unknown auxiliary task "${task}"`)
    if (selection === 'automatic') throw new Error('A task cannot follow automatic directly; choose primary, auxiliary or a route')
    if (selection !== undefined && selection !== 'primary' && selection !== 'auxiliary' && routeOf(selection) === undefined) {
      throw new Error('Auxiliary task selection must be primary, auxiliary or a provider/model route')
    }
  }
  const normalized: AuxiliarySelection | undefined = typeof selection === 'object' ? routeOf(selection) : selection
  const ns = task === undefined ? AUXILIARY_MODEL_NAMESPACE : `${AUXILIARY_SLOT_PREFIX}${task}`
  await settings.mutate(ns, [
    normalized === undefined
      ? { op: 'unset', path: ['model'] }
      : { op: 'set', path: ['model'], value: normalized },
  ])
}
