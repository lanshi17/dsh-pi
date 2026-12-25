/**
 * `/provider` command family: list routes, add/edit/remove routes, manage API
 * key slots and open the OCR / Web Search settings owned by the same flow.
 *
 * Extracted from `terminal/index.ts` so the composition root only wires the
 * controller into command registration and the settings center.
 *
 * @module dsh-pi/terminal/chat/provider-command
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { errorChain } from '@deepseek-ai/dsh-llm'
import { providerDefaults } from '../../../shared/providers/provider-catalog.js'
import { PI_AI_NAMESPACE } from '../../../shared/config/provider-namespaces.js'
import { getService } from '../../../shared/contracts/services.js'
import type { ProvidersBridge } from '../../../shared/contracts/bridges.js'
import type { TuiOverlayManager } from '../../extension/overlay-manager.ts'
import type { Palette } from '../../core/theme.ts'
import { ProviderKeyPrompt, ProviderPresetPicker } from '../../components/dialogs/provider-wizard.ts'
import type { ProviderKeyPreset } from '../../components/dialogs/provider-wizard.ts'
import { lazyModule } from '../../core/lazy.ts'
import { currentLocale, messages, panelName } from '../../core/i18n.ts'
import { FULL_PAGE_OVERLAY, openRowsPanel, type PanelRow, type PiPanelDeps } from '../../components/panels.ts'
import { formatOcrSummary, openOcrSettings } from '../settings/ocr-settings.ts'
import { formatWebSearchSummary, openWebSearchSettings } from '../settings/web-search-settings.ts'
import { mergeProviderDirectory, PROVIDER_PRESETS, selectPresetModel, type ProviderPreset } from '../../core/provider-presets.ts'
import type { ProviderAddProfile } from '../providers/provider-add.ts'
import { modelProviderRow, providerSectionRow } from '../settings/provider-view.ts'

const providerAddModule = lazyModule(() => import('../providers/provider-add.ts'))

/** Open a yes/no confirmation overlay. */
export type ConfirmPromptOpener = (
  title: string,
  detail: string,
  confirm: () => void,
  cancel: () => void,
  confirmLabel?: string,
) => void

/** Collaborators the provider command family needs from the mounted terminal. */
export interface ProviderCommandsDeps {
  readonly ctx: Context
  readonly agent: Agent
  readonly palette: Palette
  readonly overlayManager: TuiOverlayManager
  readonly piPanelDeps: PiPanelDeps
  readonly providers: ProvidersBridge | undefined
  readonly openConfirm: ConfirmPromptOpener
  readonly appendNotice: (text: string, tone?: 'info' | 'warning' | 'error') => void
  readonly requestRender: () => void
  readonly selectRoute: (provider: string, model: string) => Promise<void>
}

/** Provider command callbacks shared with the settings center and data center. */
export interface ProviderCommands {
  /** `/provider [add|edit|remove|ocr|search]`. */
  runProvider(rawInput: string): Promise<CommandResult>
  /** Provider list panel used by bare `/provider`. */
  showProviders(): CommandResult
  /** Open the preset picker used by `/provider add` and data-center entry points. */
  openProviderPicker(): void
  /** Reopen the key prompt for a stored profile. */
  editProvider(name: string, profile: Record<string, unknown>, modelId?: string): void
  /** Open the key prompt for one concrete route preset. */
  openProviderKeyPrompt(preset: ProviderKeyPreset, editing?: boolean): void
  /** Resolve one configured route's display/edit preset. */
  presetForRoute(name: string, profile: Record<string, unknown>): ProviderKeyPreset
  /** Configured catalog presets, including runtime-discovered providers. */
  configuredProviderPresets(): readonly ProviderPreset[]
}

/**
 * Build the provider command family for one mounted terminal.
 * @param deps - terminal services, overlays and host provider bridge.
 * @returns command handlers and callbacks reused by other management panels.
 */
export function createProviderCommands(deps: ProviderCommandsDeps): ProviderCommands {
  const { ctx, agent, palette, overlayManager, piPanelDeps, providers: providerBridge, openConfirm, appendNotice, requestRender } = deps

  /** `/provider`: registered LLM adapters and where they are configured. */
  /** `/provider add`: declare one route in the llm-pi-ai user settings. */
  const runProvider = async (rawInput: string): Promise<CommandResult> => {
    const argument = rawInput.trim()
    // The subcommand word is matched case-insensitively; every value after it
    // keeps its case: credential variables and model ids are case-sensitive.
    const [firstWord = ''] = argument.split(/\s+/u)
    const subcommand = firstWord.toLowerCase()
    const rest = argument.slice(firstWord.length).trim()
    if (subcommand === 'ocr') {
      void openOcrSettings(piPanelDeps, openConfirm, appendNotice)
      return { kind: 'success' }
    }
    if (subcommand === 'search' || subcommand === 'web-search') {
      void openWebSearchSettings(piPanelDeps, openConfirm, appendNotice)
      return { kind: 'success' }
    }
    if (subcommand === 'edit') {
      const profile = providerBridge?.readProfiles().get(rest)
      if (rest === '') return showProviders()
      if (profile === undefined) return { kind: 'error', text: messages().notices.providerNotEditable(rest) }
      editProvider(rest, profile)
      return { kind: 'success' }
    }
    if (subcommand === 'remove') {
      const { parseProviderRemove } = await providerAddModule()
      const target = parseProviderRemove(rest)
      if ('error' in target) return { kind: 'error', text: target.error }
      const settings = getService<{
        mutate(ns: string, ops: readonly { op: 'unset', path: string[] }[]): Promise<void>
      }>(ctx, 'settings')
      if (settings === undefined) return { kind: 'error', text: messages().notices.providerAddNoSettings }
      openConfirm(
        messages().notices.providerRemoveTitle(target.name),
        `${PI_AI_NAMESPACE}.providers.${target.name}`,
        () => {
          void (async () => {
            try {
              await settings.mutate(PI_AI_NAMESPACE, [{ op: 'unset', path: ['providers', target.name] }])
              const defaults = getService<{
                currentSelection(): { provider: string }
              }>(ctx, 'agentDefaultModel')
              const wasDefault = defaults?.currentSelection().provider === target.name
              appendNotice(wasDefault
                ? messages().notices.providerRemovedDefault(target.name)
                : messages().notices.providerRemoved(target.name), wasDefault ? 'warning' : 'info')
            } catch (error: unknown) {
              appendNotice(messages().notices.providerAddFailed(errorChain(error)), 'error')
            }
            requestRender()
          })()
        },
        () => { appendNotice(messages().notices.providerRemoveCancelled) },
        'remove',
      )
      return { kind: 'success' }
    }
    if (subcommand !== 'add') return showProviders()
    if (rest === '') {
      openProviderPicker()
      return { kind: 'success' }
    }
    const { parseProviderAdd, providerSettingsValue } = await providerAddModule()
    const parsed = parseProviderAdd(rest)
    if ('error' in parsed) return { kind: 'error', text: parsed.error }
    const settings = getService<{
      mutate(ns: string, ops: readonly { op: 'set', path: string[], value: unknown }[]): Promise<void>
    }>(ctx, 'settings')
    if (settings === undefined) {
      return { kind: 'error', text: messages().notices.providerAddNoSettings }
    }
    const value = providerSettingsValue(parsed.profile)
    openConfirm(
      messages().notices.providerAddTitle(parsed.profile.name),
      JSON.stringify(value, null, 2),
      () => {
        void saveProviderRoute(parsed.profile).then(error => {
          if (error !== undefined) appendNotice(error, 'error')
          requestRender()
        })
      },
      () => { appendNotice(messages().notices.providerAddCancelled) },
      'add',
    )
    return { kind: 'success' }
  }

  /** Persist one route through the settings service; shared by the flag form and the wizard. */
  const saveProviderRoute = async (profile: ProviderAddProfile, apiKey?: string): Promise<string | undefined> => {
    const settings = getService<{
      mutate(ns: string, ops: readonly ({ op: 'set', path: string[], value: unknown } | { op: 'unset', path: string[] })[]): Promise<void>
    }>(ctx, 'settings')
    if (settings === undefined) return messages().notices.providerAddNoSettings
    try {
      const credentials = ctx.get('credentials', false)
      const reference = apiKey === undefined || !profile.apiKeyEnv ? undefined : credentialRef(profile.apiKeyEnv)
      if (apiKey !== undefined && (reference === undefined || credentials === undefined)) return messages().notices.providerCredentialUnavailable
      const { providerSettingsValue, validProviderUrl } = await providerAddModule()
      if (profile.catalog !== true && !validProviderUrl(profile.baseURL)) {
        return messages().notices.providerAddFailed('Use a base URL without credentials, query or fragment.')
      }
      const value = providerSettingsValue(profile)
      const path = ['providers', profile.name]
      const existing = providerBridge?.readProfiles().get(profile.name)
      // Store the secret first: a route pointing at a reference with no key is
      // worse than a stored key with no route, because the write would have
      // reported failure while the config already changed.
      if (apiKey !== undefined && reference !== undefined && credentials !== undefined) {
        try {
          await credentials.set(reference, apiKey)
        } catch {
          return messages().notices.providerCredentialUnavailable
        }
      }
      if (existing === undefined || profile.catalog === true) {
        await settings.mutate(PI_AI_NAMESPACE, [{ op: 'set', path, value }])
      } else {
        const previous: { id: string }[] = Array.isArray(existing.models) ? existing.models : []
        if (Array.isArray(value.models)) {
          const model = (value.models as readonly { id: string }[])[0]!
          value.models = previous.some(entry => entry.id === model.id)
            ? previous.map(entry => entry.id === model.id ? { ...entry, ...model } : entry) : [...previous, model]
        }
        await settings.mutate(PI_AI_NAMESPACE, [
          ...Object.entries(value).map(([field, fieldValue]) => ({ op: 'set' as const, path: [...path, field], value: fieldValue })),
          ...!profile.apiKeyEnv && existing.apiKeyEnv ? [{ op: 'unset' as const, path: [...path, 'apiKeyEnv'] }] : [],
        ])
      }
      if (profile.asDefault === true) await deps.selectRoute(profile.name, profile.model)
      appendNotice(profile.asDefault === true
        ? messages().notices.providerAddSavedDefault(profile.name, profile.model)
        : messages().notices.providerAddSaved(profile.name))
    } catch (error: unknown) {
      const detail = errorChain(error)
      return messages().notices.providerAddFailed(apiKey === undefined ? detail : detail.replaceAll(apiKey, '[redacted]'))
    }
    requestRender()
  }

  /** `/provider add` with no flags: pick a known gateway, or start blank. */
  const configurableProviders = () => {
    try {
      return ctx.llm.listConfigurableProviders().filter(entry => entry.settingsNs === PI_AI_NAMESPACE)
    } catch {
      return []
    }
  }

  const configuredProviderPresets = (): readonly ProviderPreset[] => {
    const directory = configurableProviders()
    return directory.length === 0 ? PROVIDER_PRESETS : mergeProviderDirectory(PROVIDER_PRESETS, directory)
  }

  const isCatalogRoute = (name: string): boolean => {
    return configurableProviders().some(entry => entry.provider === name && entry.declared === false)
  }

  const presetForRoute = (name: string, profile: Record<string, unknown>): ProviderKeyPreset => {
    const preset = configuredProviderPresets().find(entry => entry.id === name)
    const baseUrl = typeof profile.baseURL === 'string' && profile.baseURL !== '' ? profile.baseURL : preset?.baseUrl
    const api = typeof profile.api === 'string' && profile.api !== '' ? profile.api : preset?.api
    const apiKeyEnv = typeof profile.apiKeyEnv === 'string' && profile.apiKeyEnv !== ''
      ? profile.apiKeyEnv : preset?.apiKeyEnv
    return {
      id: name,
      label: preset?.label ?? name,
      baseUrl: baseUrl ?? '',
      api: api ?? '',
      apiKeyEnv: apiKeyEnv ?? '',
      ...preset?.defaultModel === undefined ? {} : { defaultModel: preset.defaultModel },
    }
  }

  /** Built-in providers only manage keys; custom routes are injected from models.yml. */
  const openProviderKeyPrompt = (preset: ProviderKeyPreset, editing = false): void => {
    const overlay = overlayManager.open({
      create: host => new ProviderKeyPrompt({
        palette,
        strings: editing
          ? { ...messages().notices.providerKey, title: () => messages().notices.providerEditTitle(preset.id) }
          : messages().notices.providerKey,
        preset,
        editing,
        envPresent: variable => (process.env[variable] ?? '') !== '',
        listKeys: async () => preset.apiKeyEnv === ''
          ? []
          : ((await providerBridge?.describeKeySlots(preset.apiKeyEnv)) ?? []).map(slot => ({
            index: slot.index,
            ref: slot.ref,
            ...slot.source === undefined ? {} : { source: slot.source },
          })),
        render: requestRender,
        availableRows: () => Math.min(22, host.viewport.rows - 2),
        close: () => { void overlay.close() },
        cancel: () => {
          void overlay.close()
          appendNotice(messages().notices.providerAddCancelled)
        },
        submit: async (apiKey) => {
          const ref = preset.apiKeyEnv
          const catalog = isCatalogRoute(preset.id) || PROVIDER_PRESETS.some(entry => entry.id === preset.id)
          const configured = providerBridge?.readProfiles().get(preset.id)
          const canonical = configured !== undefined
            && Object.keys(configured).every(key => key === 'apiKeyEnv' || key === 'displayName')
          // A models.yml override of a catalog route carries custom endpoint,
          // protocol or model fields; preserve them instead of replacing the
          // whole route with a canonical API-key-only catalog entry.
          const customizedCatalog = catalog && configured !== undefined && !canonical
          let keyForRoute = apiKey
          let addedSlot: number | undefined
          if (apiKey !== undefined && ref !== '') {
            const slots = (await providerBridge?.describeKeySlots(ref)) ?? []
            if (slots.length > 0 || !catalog || canonical) {
              try {
                if (providerBridge === undefined) throw new Error('Provider settings are unavailable in this profile.')
                const added = await providerBridge.addKey(ref, apiKey)
                addedSlot = added.index
                keyForRoute = undefined
              } catch (error: unknown) {
                const detail = errorChain(error)
                return messages().notices.providerAddFailed(detail.replaceAll(apiKey, '[redacted]'))
              }
            }
          }
          if (!catalog) {
            // models.yml custom routes keep their file-defined route config; the prompt only manages keys.
            if (ref === '' && apiKey !== undefined) return messages().notices.providerCredentialUnavailable
            if (apiKey !== undefined) appendNotice(messages().notices.providerAddSaved(preset.id))
            requestRender()
            return undefined
          }
          if (canonical) {
            if (apiKey !== undefined) appendNotice(messages().notices.providerAddSaved(preset.id))
            requestRender()
            return undefined
          }
          const defaults = providerDefaults(preset.api, preset.baseUrl)
          let model = preset.defaultModel ?? ''
          const discoveryKey = keyForRoute ?? (ref === '' ? undefined : await providerBridge?.resolveRouteKey(ref))
          try {
            const discovered = defaults?.models ?? await ctx.llm.discoverModels(PI_AI_NAMESPACE, {
              provider: preset.id,
              ...preset.baseUrl === '' ? {} : { baseURL: preset.baseUrl },
              ...preset.api === '' ? {} : { api: preset.api },
              ...discoveryKey === undefined ? {} : { apiKey: discoveryKey },
            }, AbortSignal.timeout(15_000))
            const chosen = selectPresetModel(preset, discovered.map(entry => entry.id))
            if (chosen !== undefined) model = chosen
          } catch (error: unknown) {
            if (model === '') {
              const detail = errorChain(error)
              if (addedSlot !== undefined) {
                try { if (providerBridge !== undefined) await providerBridge.removeKey(ref, addedSlot) } catch { /* best-effort rollback */ }
              }
              return messages().notices.providerAddFailed(
                discoveryKey === undefined ? detail : detail.replaceAll(discoveryKey, '[redacted]'),
              )
            }
          }
          if (model === '') return messages().notices.providerDiscoveryEmpty
          const error = await saveProviderRoute({
            name: preset.id,
            api: preset.api,
            baseURL: preset.baseUrl,
            ...ref === '' ? {} : { apiKeyEnv: ref },
            model,
            ...catalog && !defaults && !customizedCatalog ? { catalog: true } : {},
            ...defaults ? { presetModels: true } : {},
            asDefault: !editing,
          }, keyForRoute)
          if (error !== undefined && addedSlot !== undefined) {
            try { if (providerBridge !== undefined) await providerBridge.removeKey(ref, addedSlot) } catch { /* best-effort rollback */ }
          }
          return error
        },
      }),
      options: { anchor: 'center', width: '72%', minWidth: 52, maxHeight: 22, margin: 1 },
    })
    requestRender()
  }

  const openProviderPicker = (): void => {
    const presets = configuredProviderPresets()
    const overlay = overlayManager.open({
      create: host => new ProviderPresetPicker({
        palette,
        strings: messages().notices.providerPicker,
        presets,
        choose: (preset: ProviderPreset) => {
          void overlay.close()
          openProviderKeyPrompt(presetForRoute(preset.id, providerBridge?.readProfiles().get(preset.id) ?? {}))
        },
        cancel: () => {
          void overlay.close()
          appendNotice(messages().notices.providerAddCancelled)
        },
        availableRows: () => Math.min(22, host.viewport.rows - 2),
      }),
      options: { anchor: 'center', width: '72%', minWidth: 52, maxHeight: 22, margin: 1 },
    })
    requestRender()
  }

  /** Open API-key management on one stored profile; built-in endpoints stay immutable. */
  const editProvider = (name: string, profile: Record<string, unknown>, modelId?: string): void => {
    if (modelId !== undefined) {
      appendNotice(messages().notices.providerNotEditable(name), 'warning')
      return
    }
    const preset = presetForRoute(name, profile)
    if (preset.apiKeyEnv === '') {
      appendNotice(messages().notices.providerNotEditable(name), 'warning')
      return
    }
    openProviderKeyPrompt(preset, true)
  }

  const showProviders = (): CommandResult => {
    const providers = ctx.llm.listProviders()
    const current = agent.model.current()
    const profiles = providerBridge?.readProfiles() ?? new Map<string, Record<string, unknown>>()
    const defaults = getService<{ currentSelection(): { provider: string, model: string } | undefined }>(ctx, 'agentDefaultModel')
      ?.currentSelection()
    const zh = currentLocale() === 'zh'
    const t = (en: string, cn: string) => zh ? cn : en
    const configurable = new Set(configuredProviderPresets().map(preset => preset.id))
    const entries: { readonly row: PanelRow, readonly activate?: () => void }[] = []
    let initialIndex: number | undefined
    const push = (row: PanelRow, activate?: () => void, preferred = false) => {
      const index = entries.length
      entries.push({ row: activate === undefined ? { ...row, selectable: false } : row, activate })
      if (preferred && activate !== undefined && initialIndex === undefined) initialIndex = index
    }
    const section = (title: string) => {
      entries.push({ row: providerSectionRow(title) })
    }

    section(t('Model providers', '模型供应商'))
    push({ text: `＋ ${t('Add model provider', '添加模型供应商')}…`, tone: 'accent' }, () => openProviderPicker())
    const listed = new Set<string>()
    for (const provider of providers) {
      listed.add(provider.id)
      const profile = profiles.get(provider.id)
      const configurableRoute = configurable.has(provider.id)
      const activate = profile !== undefined
        ? () => editProvider(provider.id, profile)
        : configurableRoute ? () => openProviderKeyPrompt(presetForRoute(provider.id, {})) : undefined
      push(modelProviderRow({
        name: provider.id,
        label: provider.name,
        ...profile === undefined ? {} : { profile },
        registered: true,
        current: current?.provider === provider.id,
        isDefault: defaults?.provider === provider.id,
        configurable: configurableRoute,
        actionable: activate !== undefined,
      }, t), activate, current?.provider === provider.id)
    }
    for (const [name, profile] of profiles) {
      if (listed.has(name)) continue
      listed.add(name)
      push(modelProviderRow({
        name,
        profile,
        registered: false,
        current: current?.provider === name,
        isDefault: defaults?.provider === name,
        configurable: configurable.has(name),
        actionable: true,
      }, t), () => editProvider(name, profile), current?.provider === name)
    }
    const ocr = ctx.bail('dsh-pi/ocr-settings')
    if (ocr) {
      section(t('OCR providers', 'OCR 供应商'))
      push(
        { text: `${t('OCR service', 'OCR 服务')}  ${formatOcrSummary(ocr.values, zh)}  ›` },
        () => { void openOcrSettings(piPanelDeps, openConfirm, appendNotice) },
      )
    }
    const search = ctx.bail('dsh-pi/web-search-settings')
    if (search) {
      section(t('Web Search providers', 'Web Search 供应商'))
      push(
        { text: `${t('Search service', '搜索服务')}  ${formatWebSearchSummary(search.values, zh)}  ›` },
        () => { void openWebSearchSettings(piPanelDeps, openConfirm, appendNotice) },
      )
    }
    openRowsPanel(piPanelDeps, `⬢ ${panelName('providers')} · ${String(listed.size)}`, entries.map(entry => entry.row),
      FULL_PAGE_OVERLAY, {
        actionLabel: messages().notices.providerOpenAction,
        initialIndex: initialIndex ?? 0,
        activate: controller => {
          const entry = entries[controller.index]
          controller.close()
          entry?.activate?.()
        },
      })
    return { kind: 'success' }
  }

  return {
    runProvider,
    showProviders,
    openProviderPicker,
    editProvider,
    openProviderKeyPrompt,
    presetForRoute,
    configuredProviderPresets,
  }
}
