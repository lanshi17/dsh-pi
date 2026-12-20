import { credentialRef, isCredentialRefName } from '@deepseek-ai/dsh-credentials'
import {
  DEFAULT_WEB_SEARCH_ENDPOINT,
  WEB_SEARCH_ENGINES,
  WEB_SEARCH_MODES,
  type WebSearchEngineId,
} from '../../config.js'
import {
  WEB_SEARCH_ENGINE_SPECS,
  type WebSearchEngineSpec,
  type WebSearchSettingsValues,
} from '../../web-search.js'
import { CredentialInput } from '../components/credential-input.js'
import { FindPrompt } from '../components/dialogs.js'
import { displayInlineText } from '../components/text.js'
import { currentLocale, messages } from '../i18n.js'
import { openRowsPanel, type PanelRow, type PiPanelDeps } from '../pi.js'
import { validProviderUrl } from './provider-add.js'

type Confirm = (title: string, detail: string, accept: () => void, cancel: () => void, label: string) => void

interface KeyDescribe {
  readonly configured?: boolean
  readonly source?: string
  readonly writable?: boolean
}

function nextInCycle<T>(list: readonly T[], current: T): T {
  const index = list.indexOf(current)
  return list[(index + 1) % list.length]!
}

/** Compact one-line summary for `/settings` and `/provider` entry rows. */
export function formatWebSearchSummary(values: WebSearchSettingsValues, zh: boolean): string {
  const provider = values.searchProvider || (zh ? '自动' : 'auto')
  if (!values.webSearch && !values.searchProvider) return zh ? '已关闭公开回退' : 'fallback off'
  return zh
    ? `${provider} · ${String(values.webSearchEngines.length)} 引擎`
    : `${provider} · ${String(values.webSearchEngines.length)} engines`
}

function engineKeyLabel(
  spec: WebSearchEngineSpec,
  info: KeyDescribe | undefined,
  t: (en: string, cn: string) => string,
): { readonly label: string, readonly tone?: PanelRow['tone'] } {
  if (!spec.apiKeyEnv) return { label: t('Keyless', '无密钥'), tone: 'dim' }
  if (info?.configured) {
    return {
      label: info.source === 'file' ? t('Encrypted', '已加密') : t('Environment', '环境变量'),
      tone: 'success',
    }
  }
  return {
    label: spec.requiresKey ? t('Key required', '需配置密钥') : t('Optional key', '可选密钥'),
    tone: spec.requiresKey ? 'warning' : 'dim',
  }
}

async function openEnginesPanel(
  deps: PiPanelDeps,
  confirm: Confirm,
  notice: (text: string, tone: 'error') => void,
  returnToParent: () => void,
  selected = 0,
): Promise<void> {
  const { ctx, palette, overlayManager } = deps
  const zh = currentLocale() === 'zh'
  const t = (en: string, cn: string) => zh ? cn : en
  const bridge = ctx.bail('dsh-pi/web-search-settings')
  if (!bridge) return returnToParent()
  const { values, save } = bridge
  const store = ctx.get('credentials', false)

  const keyInfo = new Map<WebSearchEngineId, KeyDescribe | undefined>()
  await Promise.all(WEB_SEARCH_ENGINE_SPECS.map(async spec => {
    if (!spec.apiKeyEnv || !store || !isCredentialRefName(spec.apiKeyEnv)) return
    keyInfo.set(spec.id, await store.describe(credentialRef(spec.apiKeyEnv)).catch(() => undefined))
  }))
  if (deps.isDisposed()) return

  const reopen = (index = selected) => { void openEnginesPanel(deps, confirm, notice, returnToParent, index) }
  const persist = async (operation: () => Promise<void>, index = selected) => {
    try {
      await operation()
    } catch {
      notice(t('Could not save web search engine settings.', '无法保存搜索引擎设置。'), 'error')
    }
    reopen(index)
  }

  const active = [...values.webSearchEngines]
  const disabled = WEB_SEARCH_ENGINES.filter(id => !active.includes(id))
  const ordered: { readonly id: WebSearchEngineId, readonly enabled: boolean, readonly rank: number }[] = [
    ...active.map((id, idx) => ({ id, enabled: true, rank: idx + 1 })),
    ...disabled.map(id => ({ id, enabled: false, rank: 0 })),
  ]

  const rows: (PanelRow & { activate: () => void })[] = ordered.map(entry => {
    const spec = WEB_SEARCH_ENGINE_SPECS.find(item => item.id === entry.id)!
    const info = keyInfo.get(entry.id)
    const status = engineKeyLabel(spec, info, t)
    const prefix = entry.enabled ? `${String(entry.rank)}.` : t('Off', '关')
    const keySuffix = spec.apiKeyEnv ? ` · ${spec.apiKeyEnv}` : ''
    return {
      text: `${prefix} ${spec.title} (${spec.id})  ${status.label}${keySuffix}`,
      tone: entry.enabled ? status.tone : 'dim',
      activate() {
        const currentIndex = selected
        const actions: (PanelRow & { activate: () => void })[] = []
        if (spec.apiKeyEnv) {
          const ref = spec.apiKeyEnv
          actions.push({
            text: info?.configured && info.source === 'file'
              ? t(`Rotate API key (${ref})`, `更换密钥 (${ref})`)
              : t(`Store encrypted API key (${ref})`, `保存加密密钥 (${ref})`),
            tone: 'accent',
            activate() {
              if (!store || !isCredentialRefName(ref) || info?.writable === false) {
                notice(messages().notices.providerCredentialUnavailable, 'error')
                return reopen(currentIndex)
              }
              const overlay = overlayManager.open({
                create: () => new CredentialInput(ref, value => {
                  void overlay.close()
                  void persist(() => store.set(credentialRef(ref), value), currentIndex)
                }, () => { void overlay.close(); reopen(currentIndex) }, zh, palette),
                options: { width: '64%', minWidth: 38, maxHeight: 10, margin: 1 },
              })
            },
          })
          if (info?.configured && info.source === 'file' && typeof store?.unset === 'function') {
            actions.push({
              text: t(`Delete encrypted key (${ref})`, `删除已加密密钥 (${ref})`),
              tone: 'warning',
              activate() {
                confirm(
                  t('Delete encrypted search key?', '删除已加密的搜索密钥？'),
                  `${ref} · ${t('Environment variable fallback may still apply.', '环境变量中的密钥仍可能生效。')}`,
                  () => { void persist(() => store.unset!(credentialRef(ref)), currentIndex) },
                  () => reopen(currentIndex),
                  t('delete', '删除'),
                )
              },
            })
          }
        }
        if (entry.enabled) {
          if (entry.rank > 1) {
            actions.push({
              text: t('Move to #1 priority', '置顶为第 1 优先级'),
              tone: 'accent',
              activate() {
                const next = [entry.id, ...active.filter(id => id !== entry.id)]
                void persist(() => save({ webSearchEngines: next }), 0)
              },
            })
          }
          if (active.length > 1) {
            actions.push({
              text: t('Disable engine', '禁用此引擎'),
              tone: 'warning',
              activate() {
                const next = active.filter(id => id !== entry.id)
                void persist(() => save({ webSearchEngines: next }), Math.max(0, currentIndex - 1))
              },
            })
          }
        } else {
          actions.push({
            text: t('Enable engine (top priority)', '启用并置顶为第 1 优先级'),
            tone: 'accent',
            activate() {
              void persist(() => save({ webSearchEngines: [entry.id, ...active] }), 0)
            },
          })
          actions.push({
            text: t('Enable engine (append)', '启用并追加到末尾'),
            activate() {
              void persist(() => save({ webSearchEngines: [...active, entry.id] }), active.length)
            },
          })
        }
        actions.push({ text: t('Back', '返回'), tone: 'dim', activate: () => reopen(currentIndex) })
        openRowsPanel(deps, `${spec.title} · ${spec.id}`, actions, { anchor: 'center', width: '70%', minWidth: 42, maxHeight: 16, margin: 1 }, {
          actionLabel: t('select', '选择'),
          activate(controller) {
            const idx = controller.index
            controller.close()
            actions[idx]?.activate()
          },
        })
      },
    }
  })

  rows.push({
    text: t('Reset engine order to default', '恢复默认引擎顺序'),
    tone: 'warning',
    activate() {
      void persist(() => save({ webSearchEngines: [...WEB_SEARCH_ENGINES] }), 0)
    },
  })
  rows.push({
    text: t('Back to Web Search settings', '返回 Web Search 设置'),
    tone: 'dim',
    activate: returnToParent,
  })

  openRowsPanel(deps, t('Web Search Engines · Priority & Keys', 'Web Search 引擎顺序与密钥'), rows, { anchor: 'center', width: '84%', minWidth: 48, maxHeight: '94%', margin: 1 }, {
    initialIndex: Math.min(selected, Math.max(0, rows.length - 1)),
    actionLabel: t('manage', '管理'),
    activate(controller) {
      selected = controller.index
      controller.close()
      rows[selected]?.activate()
    },
  })
}

/** Interactive Web Search provider & engine configuration panel backed by `dsh-pi/web-search-settings`. */
export async function openWebSearchSettings(
  deps: PiPanelDeps,
  confirm: Confirm,
  notice: (text: string, tone: 'error') => void,
  selected = 0,
): Promise<void> {
  const { ctx, palette, overlayManager } = deps
  const zh = currentLocale() === 'zh'
  const t = (en: string, cn: string) => zh ? cn : en
  const bridge = ctx.bail('dsh-pi/web-search-settings')
  if (!bridge) return notice(t('Web Search settings are unavailable in this profile.', '当前配置未加载 Web Search 设置。'), 'error')
  const { values, save } = bridge

  const rows: (PanelRow & { activate: () => void })[] = []
  const reopen = (index = selected) => { void openWebSearchSettings(deps, confirm, notice, index) }
  const persist = async (operation: () => Promise<void>, index = selected) => {
    try {
      await operation()
    } catch {
      notice(t('Could not save Web Search settings. Check the DSH profile and credential store.', '无法保存 Web Search 设置，请检查 DSH 配置和凭据库。'), 'error')
    }
    reopen(index)
  }

  const providerIds: string[] = ['']
  for (const mounted of values.mountedProviders) {
    if (!providerIds.includes(mounted.id)) providerIds.push(mounted.id)
  }
  if (values.searchProvider && !providerIds.includes(values.searchProvider)) {
    providerIds.push(values.searchProvider)
  }
  const mountedHint = values.mountedProviders.length > 0
    ? ` · ${t('mounted', '已挂载')}: ${values.mountedProviders.map(p => p.id).join(', ')}`
    : ''
  rows.push({
    text: `${t('DSH search provider', 'DSH 搜索供应商')}  ${values.searchProvider || t('auto', '自动')}${mountedHint}`,
    tone: 'accent',
    activate() {
      const next = nextInCycle(providerIds, values.searchProvider)
      void persist(() => save({ searchProvider: next }))
    },
  })

  rows.push({
    text: `${t('Public fallback (dsh-pi-public)', '公开搜索回退 (dsh-pi-public)')}  ${values.webSearch ? messages().values.on : messages().values.off}`,
    tone: values.webSearch ? 'success' : 'dim',
    activate() {
      void persist(() => save({ webSearch: !values.webSearch }))
    },
  })

  rows.push({
    text: `${t('Search prompt guidance', '搜索提示词引导')}  ${values.webSearchGuidance ? messages().values.on : messages().values.off}`,
    activate() {
      void persist(() => save({ webSearchGuidance: !values.webSearchGuidance }))
    },
  })

  rows.push({
    text: `${t('Responses web search', 'Responses 原生搜索')}  ${values.responsesWebSearch}`,
    activate() {
      const next = nextInCycle(WEB_SEARCH_MODES, values.responsesWebSearch)
      void persist(() => save({ responsesWebSearch: next }))
    },
  })

  rows.push({
    text: `${t('Anthropic web search', 'Anthropic 原生搜索')}  ${values.anthropicWebSearch}`,
    activate() {
      const next = nextInCycle(WEB_SEARCH_MODES, values.anthropicWebSearch)
      void persist(() => save({ anthropicWebSearch: next }))
    },
  })

  const preview = values.webSearchEngines.slice(0, 3).join(' → ')
  const ellipsis = values.webSearchEngines.length > 3 ? ` … (${String(values.webSearchEngines.length)})` : ''
  rows.push({
    text: `${t('Engines & API keys', '搜索引擎顺序与密钥')}  ${preview}${ellipsis}  ›`,
    tone: 'accent',
    activate() {
      void openEnginesPanel(deps, confirm, notice, () => reopen(selected))
    },
  })

  rows.push({
    text: `${t('Bing RSS endpoint', 'Bing RSS 地址')}  ${displayInlineText(values.webSearchEndpoint)}`,
    tone: 'dim',
    activate() {
      const currentIndex = selected
      const overlay = overlayManager.open({
        create: () => new FindPrompt(palette, text => {
          void overlay.close()
          const trimmed = text.trim()
          const next = trimmed === '' ? DEFAULT_WEB_SEARCH_ENDPOINT : trimmed
          if (next === values.webSearchEndpoint) return reopen(currentIndex)
          if (!validProviderUrl(next)) {
            notice(t('Invalid Bing RSS endpoint URL.', 'Bing RSS 地址无效。'), 'error')
            return reopen(currentIndex)
          }
          void persist(() => save({ webSearchEndpoint: next }), currentIndex)
        }, () => { void overlay.close(); reopen(currentIndex) }, values.webSearchEndpoint, t('Bing RSS endpoint', 'Bing RSS 接口地址'), t('Enter save · empty resets default · Esc cancel', 'Enter 保存 · 留空恢复默认 · Esc 取消')),
        options: { anchor: 'center', width: '78%', minWidth: 44, maxHeight: 12, margin: 1 },
      })
    },
  })

  rows.push({
    text: `${t('OpenAlex polite mailto', 'OpenAlex 联系邮箱 (mailto)')}  ${values.webSearchOpenAlexMailto ? displayInlineText(values.webSearchOpenAlexMailto) : t('Not set', '未配置')}`,
    tone: 'dim',
    activate() {
      const currentIndex = selected
      const overlay = overlayManager.open({
        create: () => new FindPrompt(palette, text => {
          void overlay.close()
          const trimmed = text.trim()
          if (trimmed === values.webSearchOpenAlexMailto) return reopen(currentIndex)
          if (trimmed !== '' && (!trimmed.includes('@') || /[\s\p{Cc}]/u.test(trimmed))) {
            notice(t('Enter a valid email address or leave empty to clear.', '请输入有效邮箱地址，或留空清除。'), 'error')
            return reopen(currentIndex)
          }
          void persist(() => save({ webSearchOpenAlexMailto: trimmed }), currentIndex)
        }, () => { void overlay.close(); reopen(currentIndex) }, values.webSearchOpenAlexMailto, t('OpenAlex mailto (optional polite pool)', 'OpenAlex mailto（可选礼貌池邮箱）'), t('Enter save · empty clears · Esc cancel', 'Enter 保存 · 留空清除 · Esc 取消')),
        options: { anchor: 'center', width: '76%', minWidth: 44, maxHeight: 12, margin: 1 },
      })
    },
  })

  openRowsPanel(deps, t('Web Search Providers', 'Web Search 供应商配置'), rows, { anchor: 'center', width: '82%', minWidth: 46, maxHeight: '94%', margin: 1 }, {
    initialIndex: Math.min(selected, Math.max(0, rows.length - 1)),
    actionLabel: t('edit', '编辑'),
    activate(controller) {
      selected = controller.index
      controller.close()
      rows[selected]?.activate()
    },
  })
}
