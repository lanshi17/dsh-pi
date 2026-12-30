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
import { normalizeModelModalities } from '../../../shared/providers/model-modalities.js'
import { PI_AI_NAMESPACE } from '../../../shared/config/provider-namespaces.js'
import { getService } from '../../../shared/contracts/services.js'
import type { ProvidersBridge } from '../../../shared/contracts/bridges.js'
import type { TuiOverlayManager } from '../../extension/overlay-manager.ts'
import type { Palette } from '../../core/theme.ts'
import {
  ProviderKeyPrompt,
  ProviderModelPicker,
  ProviderPresetPicker,
} from '../../components/dialogs/provider-wizard.ts'
import type { ProviderKeyPreset, ProviderModelOption } from '../../components/dialogs/provider-wizard.ts'
import { ProviderSheet, type ProviderSheetItem, type ProviderSheetTone } from '../../components/dialogs/provider-sheet.ts'
import { lazyModule } from '../../core/lazy.ts'
import { currentLocale, messages, panelName } from '../../core/i18n.ts'
import type { PiPanelDeps } from '../../components/panels.ts'
import { formatOcrSummary, openOcrSettings } from '../settings/ocr-settings.ts'
import { formatWebSearchSummary, openWebSearchSettings } from '../settings/web-search-settings.ts'
import { mergeProviderDirectory, PROVIDER_PRESETS, selectPresetModel, type ProviderPreset } from '../../core/provider-presets.ts'
import type { ProviderAddProfile } from '../providers/provider-add.ts'
import { declaredModelCount } from '../settings/provider-view.ts'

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
  editProvider(name: string, profile: Record<string, unknown>): void
  /** Open the key prompt for one concrete route preset. */
  openProviderKeyPrompt(preset: ProviderKeyPreset, editing?: boolean): void
  /** Resolve one configured route's display/edit preset. */
  presetForRoute(name: string, profile: Record<string, unknown>): ProviderKeyPreset
  /** Configured catalog presets, including runtime-discovered providers. */
  configuredProviderPresets(): readonly ProviderPreset[]
}

/** Build the provider command family for one mounted terminal; deps supplies terminal services, overlays and host provider bridge; returns command handlers and callbacks reused by other management panels. */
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
        void saveProviderRoute(parsed.profile).then(async (error) => {
          if (error !== undefined) {
            appendNotice(error, 'error')
          } else {
            try {
              if (parsed.profile.asDefault === true) {
                await deps.selectRoute(parsed.profile.name, parsed.profile.model)
                appendNotice(messages().notices.providerAddSavedDefault(parsed.profile.name, parsed.profile.model))
              } else {
                appendNotice(messages().notices.providerAddSaved(parsed.profile.name))
              }
            } catch (selectionError: unknown) {
              appendNotice(messages().notices.providerAddFailed(errorChain(selectionError)), 'error')
            }
          }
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
    } catch (error: unknown) {
      const detail = errorChain(error)
      return messages().notices.providerAddFailed(apiKey === undefined ? detail : detail.replaceAll(apiKey, '[redacted]'))
    }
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
    let cancelConnectivityCheck: (() => void) | undefined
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
            ...slot.preview === undefined ? {} : { preview: slot.preview },
          })),
        render: requestRender,
        availableRows: () => Math.min(22, host.viewport.rows - 2),
        skipConnectivity: () => { cancelConnectivityCheck?.() },
        close: () => { void overlay.close() },
        cancel: () => {
          void overlay.close()
          appendNotice(messages().notices.providerAddCancelled)
        },
        submit: async (apiKey, replaceIndex, reportCheck) => {
          const ref = preset.apiKeyEnv
          const catalogRoute = isCatalogRoute(preset.id)
          const packagedPreset = PROVIDER_PRESETS.some(entry => entry.id === preset.id)
          // Installed catalog routes can persist a credential reference alone;
          // packaged presets absent from the installed pi-ai catalog must spell
          // out their endpoint, protocol and models in configuration.
          const settingsRoute = catalogRoute || packagedPreset
          const configured = providerBridge?.readProfiles().get(preset.id)
          const canonical = catalogRoute && configured !== undefined
            && Object.keys(configured).every(key => key === 'apiKeyEnv' || key === 'displayName')
          // A models.yml override of a catalog route carries custom endpoint,
          // protocol or model fields; preserve them instead of replacing the
          // whole route with a canonical API-key-only catalog entry.
          const customizedCatalog = settingsRoute && configured !== undefined && !canonical
          let keyForRoute = apiKey
          let addedSlot: number | undefined
          let replacedSlot: number | undefined
          if (apiKey !== undefined && ref !== '') {
            if (replaceIndex !== undefined) {
              try {
                if (providerBridge === undefined) throw new Error('Provider settings are unavailable in this profile.')
                await providerBridge.setKey(ref, replaceIndex, apiKey)
                replacedSlot = replaceIndex
                keyForRoute = undefined
              } catch (error: unknown) {
                const detail = errorChain(error)
                return messages().notices.providerAddFailed(detail.replaceAll(apiKey, '[redacted]'))
              }
            } else {
              const slots = (await providerBridge?.describeKeySlots(ref)) ?? []
              if (slots.length > 0 || !settingsRoute || canonical) {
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
          }
          if (!settingsRoute) {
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
          if (replacedSlot !== undefined && configured !== undefined) {
            appendNotice(messages().notices.providerAddSaved(preset.id))
            requestRender()
            return undefined
          }
          const defaults = providerDefaults(preset.api, preset.baseUrl)
          const discoveryKey = keyForRoute ?? (ref === '' ? undefined : await providerBridge?.resolveRouteKey(ref))
          const options: ProviderModelOption[] = []
          const seen = new Set<string>()
          const addOption = (entry: {
            readonly id: string
            readonly name?: unknown
            readonly contextWindow?: unknown
            readonly maxTokens?: unknown
            readonly input?: unknown
            readonly inputModalities?: unknown
          }): void => {
            if (entry.id.trim() === '' || seen.has(entry.id)) return
            seen.add(entry.id)
            const input = normalizeModelModalities(entry.input ?? entry.inputModalities)
            options.push({
              id: entry.id,
              ...typeof entry.name === 'string' && entry.name.trim() !== '' ? { name: entry.name.trim() } : {},
              ...typeof entry.contextWindow === 'number' && entry.contextWindow > 0
                ? { contextWindow: entry.contextWindow }
                : {},
              ...typeof entry.maxTokens === 'number' && entry.maxTokens > 0 ? { maxTokens: entry.maxTokens } : {},
              ...input === undefined ? {} : { input },
            })
          }
          let discoveryError: unknown
          if (Array.isArray(configured?.models)) {
            for (const entry of configured.models) {
              if (typeof entry !== 'object' || entry === null) continue
              const record = entry as Record<string, unknown>
              const id = record['id']
              if (typeof id === 'string') {
                addOption({
                  id,
                  name: record['name'],
                  contextWindow: record['contextWindow'],
                  maxTokens: record['maxTokens'],
                  input: record['input'],
                })
              }
            }
          }
          if (options.length === 0) {
            if (defaults !== undefined) {
              for (const entry of defaults.models) addOption(entry)
            } else {
              const controller = new AbortController()
              cancelConnectivityCheck = () => { controller.abort() }
              reportCheck?.(true)
              try {
                const discovered = await ctx.llm.discoverModels(PI_AI_NAMESPACE, {
                  provider: preset.id,
                  ...preset.baseUrl === '' ? {} : { baseURL: preset.baseUrl },
                  ...preset.api === '' ? {} : { api: preset.api },
                  ...discoveryKey === undefined ? {} : { apiKey: discoveryKey },
                }, AbortSignal.any([AbortSignal.timeout(15_000), controller.signal]))
                for (const entry of discovered) addOption(entry)
              } catch (error: unknown) {
                if (!controller.signal.aborted) discoveryError = error
              } finally {
                cancelConnectivityCheck = undefined
                reportCheck?.(false)
              }
            }
          }
          if (options.length === 0 && preset.defaultModel !== undefined) addOption({ id: preset.defaultModel })
          if (options.length === 0) {
            if (addedSlot !== undefined) {
              try { if (providerBridge !== undefined) await providerBridge.removeKey(ref, addedSlot) } catch { /* best-effort rollback */ }
            }
            if (discoveryError === undefined) return messages().notices.providerDiscoveryEmpty
            const detail = errorChain(discoveryError)
            return messages().notices.providerAddFailed(
              discoveryKey === undefined ? detail : detail.replaceAll(discoveryKey, '[redacted]'),
            )
          }
          const initial = selectPresetModel(preset, options.map(option => option.id)) ?? options[0]!.id
          const initialOption = options.find(option => option.id === initial)
          const redact = (text: string): string => {
            let result = text
            for (const secret of [apiKey, discoveryKey, keyForRoute]) {
              if (secret !== undefined && secret !== '') result = result.replaceAll(secret, '[redacted]')
            }
            return result
          }
          const error = await saveProviderRoute({
            name: preset.id,
            api: preset.api,
            baseURL: preset.baseUrl,
            ...ref === '' ? {} : { apiKeyEnv: ref },
            model: initial,
            ...initialOption?.contextWindow === undefined ? {} : { contextWindow: initialOption.contextWindow },
            ...initialOption?.maxTokens === undefined ? {} : { maxTokens: initialOption.maxTokens },
            ...initialOption?.input === undefined ? {} : { input: initialOption.input },
            ...catalogRoute && !defaults && !customizedCatalog ? { catalog: true } : {},
            ...defaults ? { presetModels: true } : {},
            asDefault: false,
          }, keyForRoute)
          if (error !== undefined) {
            if (addedSlot !== undefined) {
              try { if (providerBridge !== undefined) await providerBridge.removeKey(ref, addedSlot) } catch { /* best-effort rollback */ }
            }
            return error
          }
          if (editing) {
            appendNotice(messages().notices.providerAddSaved(preset.id))
            requestRender()
            return undefined
          }
          const chooseDefault = async (model: string): Promise<void> => {
            try {
              await deps.selectRoute(preset.id, model)
              appendNotice(messages().notices.providerAddSavedDefault(preset.id, model))
            } catch (selectionError: unknown) {
              appendNotice(messages().notices.providerAddFailed(redact(errorChain(selectionError))), 'error')
            }
            requestRender()
          }
          if (options.length === 1) {
            await chooseDefault(initial)
            return undefined
          }
          const picker = overlayManager.open({
            create: host => new ProviderModelPicker({
              palette,
              strings: messages().notices.providerModelPicker,
              providerLabel: preset.label,
              models: options,
              initialId: initial,
              choose: (model) => {
                void picker.close()
                void chooseDefault(model)
              },
              cancel: () => {
                void picker.close()
                appendNotice(messages().notices.providerAddSaved(preset.id))
                requestRender()
              },
              availableRows: () => Math.min(22, host.viewport.rows - 2),
            }),
            options: { anchor: 'center', width: '72%', minWidth: 52, maxHeight: 22, margin: 1 },
          })
          requestRender()
          return undefined
        },
        remove: async (index) => {
          if (preset.apiKeyEnv === '') return messages().notices.providerCredentialUnavailable
          try {
            if (providerBridge === undefined) throw new Error('Provider settings are unavailable in this profile.')
            await providerBridge.removeKey(preset.apiKeyEnv, index)
            appendNotice(messages().notices.providerKeyRemoved(index, preset.apiKeyEnv))
            requestRender()
            return undefined
          } catch (error: unknown) {
            return messages().notices.providerAddFailed(errorChain(error))
          }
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
  const editProvider = (name: string, profile: Record<string, unknown>): void => {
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
    const items: ProviderSheetItem[] = []
    const listed = new Set<string>()
    const modelSection = t('Model providers', '模型供应商')

    const profileLabel = (profile: Record<string, unknown> | undefined): string | undefined => {
      const value = profile?.['displayName']
      return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
    }
    const addProvider = (
      id: string,
      label: string | undefined,
      profile: Record<string, unknown> | undefined,
      registered: boolean,
    ): void => {
      listed.add(id)
      const configurableRoute = configurable.has(id)
      const editable = profile !== undefined && presetForRoute(id, profile).apiKeyEnv !== ''
      const activate = profile !== undefined
        ? editable ? () => editProvider(id, profile) : undefined
        : configurableRoute ? () => openProviderKeyPrompt(presetForRoute(id, {})) : undefined
      const display = profileLabel(profile) ?? label ?? id
      const status: string[] = []
      if (current?.provider === id) status.push(`● ${t('current', '当前')}`)
      else if (defaults?.provider === id) status.push(`● ${t('default', '默认')}`)
      else if (profile !== undefined) status.push(`✓ ${t('configured', '已配置')}`)
      else status.push(configurableRoute ? `○ ${t('not configured', '未配置')}` : `○ ${t('built-in', '内置')}`)
      const meta: string[] = []
      if (display !== id) meta.push(id)
      if (profile !== undefined) {
        const count = declaredModelCount(profile)
        if (Array.isArray(profile['models'])) {
          meta.push(count === 1
            ? t('1 model', '1 个模型')
            : count === 0 ? t('no models', '无模型') : t(`${String(count)} models`, `${String(count)} 个模型`))
        }
        const key = profile['apiKeyEnv']
        if (typeof key === 'string' && key.trim() !== '') meta.push(`${t('key', '密钥')} ${key.trim()}`)
        if (!registered) meta.push(t('adapter not registered', '适配器未注册'))
      }
      const tone: ProviderSheetTone = profile !== undefined && !registered
        ? 'warning'
        : current?.provider === id || defaults?.provider === id
          ? 'success'
          : 'dim'
      items.push({
        id: `provider:${id}`,
        section: modelSection,
        label: display,
        detail: [...status, ...meta].join(' · '),
        tone,
        ...activate === undefined ? { disabled: true } : { activate },
      })
    }

    items.push({
      id: 'provider:add',
      section: modelSection,
      label: `＋ ${t('Add model provider', '添加模型供应商')}…`,
      detail: t('choose a gateway or route', '选择网关或自定义路由'),
      tone: 'accent',
      activate: () => openProviderPicker(),
    })
    for (const provider of providers) {
      addProvider(provider.id, provider.name, profiles.get(provider.id), true)
    }
    for (const [name, profile] of profiles) {
      if (listed.has(name)) continue
      addProvider(name, undefined, profile, false)
    }
    const ocr = ctx.bail('dsh-pi/ocr-settings')
    if (ocr) {
      items.push({
        id: 'provider:ocr',
        section: t('OCR providers', 'OCR 供应商'),
        label: t('OCR service', 'OCR 服务'),
        detail: formatOcrSummary(ocr.values, zh),
        tone: 'accent',
        activate: () => { void openOcrSettings(piPanelDeps, openConfirm, appendNotice) },
      })
    }
    const search = ctx.bail('dsh-pi/web-search-settings')
    if (search) {
      items.push({
        id: 'provider:search',
        section: t('Web Search providers', 'Web Search 供应商'),
        label: t('Search service', '搜索服务'),
        detail: formatWebSearchSummary(search.values, zh),
        tone: 'accent',
        activate: () => { void openWebSearchSettings(piPanelDeps, openConfirm, appendNotice) },
      })
    }
    const title = `⬢ ${panelName('providers')} · ${String(listed.size)}`
    const initialId = current !== undefined && listed.has(current.provider) ? `provider:${current.provider}` : undefined
    const overlay = overlayManager.open({
      create: host => new ProviderSheet({
        palette,
        strings: {
          title,
          searchHint: t('Type to search providers…', '输入以搜索供应商…'),
          searchLabel: t('Search: ', '搜索：'),
          noMatch: t('No providers match.', '没有匹配的供应商。'),
          footer: t(
            '↑/↓ choose · Enter open · Type to search · Esc close',
            '↑/↓ 选择 · Enter 打开 · 输入搜索 · Esc 关闭',
          ),
        },
        items,
        ...initialId === undefined ? {} : { initialId },
        choose: (item) => {
          void overlay.close()
          item.activate?.()
        },
        cancel: () => { void overlay.close() },
        availableRows: () => Math.min(22, host.viewport.rows - 2),
      }),
      options: { anchor: 'center', width: '72%', minWidth: 52, maxHeight: 22, margin: 1 },
    })
    requestRender()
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
