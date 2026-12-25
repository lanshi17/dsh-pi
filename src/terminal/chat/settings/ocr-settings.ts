import { credentialRef, isCredentialRefName } from '@deepseek-ai/dsh-credentials'
import {
  FILE_PURPOSES,
  MEDIA_MODES,
  OCR_MINERU_PRESETS,
  OCR_PADDLE_PRESETS,
  OCR_PROVIDERS,
  type FilePurpose,
  type MediaMode,
  type OcrMineruPreset,
  type OcrPaddlePreset,
  type OcrProvider,
} from '../../../shared/config/config.js'
import type {} from '../../../shared/contracts/events.js'
import {
  isValidOcrEndpoint,
  mineruConfigured,
  mineruEffectiveEndpoint,
  mineruKeyRef,
  OCR_SERVICE_SPECS,
  paddleConfigured,
  paddleEffectiveEndpoint,
  paddleKeyRef,
  type OcrServiceSpec,
  type OcrSettingsValues,
} from '../../../shared/contracts/provider-options.js'
import { CredentialInput } from '../../components/dialogs/credential-input.js'
import { FindPrompt } from '../../components/dialogs/dialogs.js'
import { displayInlineText } from '../../core/text.js'
import { currentLocale, messages } from '../../core/i18n.js'
import { FULL_PAGE_OVERLAY, openRowsPanel, type PanelRow, type PiPanelDeps } from '../../components/panels.js'

type Confirm = (title: string, detail: string, accept: () => void, cancel: () => void, label: string) => void

function nextInCycle<T>(list: readonly T[], current: T): T {
  const index = list.indexOf(current)
  return list[(index + 1) % list.length]!
}

/** Compact one-line summary for `/settings` and `/provider` entry rows. */
export function formatOcrSummary(values: OcrSettingsValues, zh: boolean): string {
  if (values.ocrProvider === 'off') return zh ? '已关闭' : 'off'
  const external: string[] = []
  if (mineruConfigured(values)) external.push(values.ocrMineruPreset === 'custom' ? 'MinerU' : `MinerU (${values.ocrMineruPreset})`)
  if (paddleConfigured(values)) external.push(values.ocrPaddlePreset === 'custom' ? 'PaddleOCR' : `PaddleOCR (${values.ocrPaddlePreset})`)
  return external.length > 0 ? `${values.ocrProvider} · ${external.join(' + ')}` : values.ocrProvider
}

function describeSource(
  ref: string,
  info: { readonly configured?: boolean, readonly source?: string } | undefined,
  hasStore: boolean,
  t: (en: string, cn: string) => string,
): { readonly label: string, readonly tone?: PanelRow['tone'] } {
  if (!ref) return { label: t('Keyless', '无密钥'), tone: 'dim' }
  if (info?.configured) {
    return {
      label: info.source === 'file' ? t('Encrypted', '已加密') : t('Environment', '环境变量'),
      tone: 'success',
    }
  }
  if (hasStore && !info) return { label: t('Unavailable', '不可用'), tone: 'warning' }
  return { label: t('Not set', '未配置'), tone: 'warning' }
}

/** Format the API key status row text for an external OCR service. */
export function formatOcrKeyRow(
  spec: Pick<OcrServiceSpec, 'title' | 'defaultApiKeyEnv'>,
  keyRef: string,
  info: { readonly configured?: boolean, readonly source?: string } | undefined,
  hasStore: boolean,
  zh: boolean,
): { readonly text: string, readonly tone?: PanelRow['tone'] } {
  const t = (en: string, cn: string) => zh ? cn : en
  const status = describeSource(keyRef, info, hasStore, t)
  const detail = keyRef
    ? displayInlineText(keyRef)
    : `${t('default', '默认')} ${spec.defaultApiKeyEnv}`
  return {
    text: `${spec.title} API key  ${status.label} · ${detail}`,
    tone: status.tone,
  }
}

/** Interactive OCR & provider-media configuration panel backed by `dsh-pi/ocr-settings`. */
export async function openOcrSettings(
  deps: PiPanelDeps,
  confirm: Confirm,
  notice: (text: string, tone: 'error') => void,
  selected = 0,
): Promise<void> {
  const { ctx, palette, overlayManager } = deps
  const zh = currentLocale() === 'zh'
  const t = (en: string, cn: string) => zh ? cn : en
  const bridge = ctx.bail('dsh-pi/ocr-settings')
  if (!bridge) return notice(t('OCR settings are unavailable in this profile.', '当前配置未加载 OCR 设置。'), 'error')
  const { values, save } = bridge
  const store = ctx.get('credentials', false)
  const describe = async (ref: string) => (
    store && isCredentialRefName(ref)
      ? store.describe(credentialRef(ref)).catch(() => undefined)
      : undefined
  )
  const [mineruInfo, paddleInfo] = await Promise.all([
    describe(mineruKeyRef(values)),
    describe(paddleKeyRef(values)),
  ])
  if (deps.isDisposed()) return

  const rows: (PanelRow & { activate: () => void })[] = []
  const reopen = (index = selected) => { void openOcrSettings(deps, confirm, notice, index) }
  const persist = async (operation: () => Promise<void>, index = selected) => {
    try {
      await operation()
    } catch {
      notice(t('Could not save OCR settings. Check the DSH profile and credential store.', '无法保存 OCR 设置，请检查 DSH 配置和凭据库。'), 'error')
    }
    reopen(index)
  }

  const providerDescriptions: Readonly<Record<OcrProvider, string>> = {
    auto: t('auto (DeepSeek → MinerU → PaddleOCR)', 'auto（优先 DeepSeek，再回退 MinerU / PaddleOCR）'),
    native: t('native (DeepSeek OCR only)', 'native（仅使用 DeepSeek 原生 OCR）'),
    mineru: t('mineru (MinerU only)', 'mineru（仅使用 MinerU）'),
    paddle: t('paddle (PaddleOCR only)', 'paddle（仅使用 PaddleOCR）'),
    off: t('off (dsh_ocr tool disabled)', 'off（关闭 dsh_ocr 工具）'),
  }
  const mineruPresetDescriptions: Readonly<Record<OcrMineruPreset, string>> = {
    custom: t('custom (self-hosted /file_parse)', '自定义（自建 /file_parse）'),
    precise: t('precise (MinerU Cloud · token · ≤200 MB)', '精准解析（MinerU 云 · 需 Token · ≤200 MB）'),
    agent: t('agent (MinerU Cloud lightweight · keyless · ≤10 MB)', 'Agent 轻量（MinerU 云 · 免 Token · ≤10 MB）'),
  }
  const paddlePresetDescriptions: Readonly<Record<OcrPaddlePreset, string>> = {
    custom: t('custom (self-hosted /layout-parsing or /ocr)', '自定义（自建 /layout-parsing 或 /ocr）'),
    cloud: t('cloud (PaddleOCR-VL · token · jobs API)', '云端（PaddleOCR-VL · 需 Token · 任务接口）'),
  }
  rows.push({
    text: `${t('OCR provider', 'OCR 供应商')}  ${providerDescriptions[values.ocrProvider]}`,
    tone: values.ocrProvider === 'off' ? 'warning' : undefined,
    activate() {
      const next = nextInCycle(OCR_PROVIDERS, values.ocrProvider)
      void persist(() => save({ ocrProvider: next }))
    },
  })

  const openKeyPrompt = (
    ref: string,
    extraPatch: Partial<OcrSettingsValues> | undefined,
    index: number,
  ) => {
    if (!store || !isCredentialRefName(ref)) {
      notice(messages().notices.providerCredentialUnavailable, 'error')
      return reopen(index)
    }
    const overlay = overlayManager.open({
      create: () => new CredentialInput(ref, value => {
        void overlay.close()
        void persist(async () => {
          await store.set(credentialRef(ref), value)
          if (extraPatch) await save(extraPatch)
        }, index)
      }, () => { void overlay.close(); reopen(index) }, zh, palette),
      options: { width: '64%', minWidth: 38, maxHeight: 10, margin: 1 },
    })
  }

  const addServiceRows = (
    spec: OcrServiceSpec,
    endpoint: string,
    keyRef: string,
    info: { readonly configured?: boolean, readonly source?: string, readonly writable?: boolean } | undefined,
    preset?: OcrMineruPreset,
    paddlePreset?: OcrPaddlePreset,
  ) => {
    const isMineru = spec.id === 'mineru'
    const isPaddle = spec.id === 'paddle'
    const activePreset: OcrMineruPreset = preset ?? 'custom'
    const activePaddle: OcrPaddlePreset = paddlePreset ?? 'custom'
    const endpointField = spec.id === 'mineru' ? 'ocrMineruEndpoint' : 'ocrPaddleEndpoint'
    const keyField = spec.id === 'mineru' ? 'ocrMineruApiKeyEnv' : 'ocrPaddleApiKeyEnv'
    const effectiveEndpoint = isMineru
      ? mineruEffectiveEndpoint({ ocrMineruPreset: activePreset, ocrMineruEndpoint: endpoint })
      : isPaddle
        ? paddleEffectiveEndpoint({ ocrPaddlePreset: activePaddle, ocrPaddleEndpoint: endpoint })
        : endpoint
    const effectiveKeyRef = isMineru
      ? mineruKeyRef({ ocrMineruPreset: activePreset, ocrMineruEndpoint: endpoint, ocrMineruApiKeyEnv: keyRef })
      : isPaddle
        ? paddleKeyRef({ ocrPaddlePreset: activePaddle, ocrPaddleEndpoint: endpoint, ocrPaddleApiKeyEnv: keyRef })
        : keyRef

    if (isMineru) {
      rows.push({
        text: `${spec.title} ${t('preset', '预设')}  ${mineruPresetDescriptions[activePreset]}`,
        activate() {
          const next = nextInCycle(OCR_MINERU_PRESETS, activePreset)
          const patch: { -readonly [K in keyof OcrSettingsValues]?: OcrSettingsValues[K] } = { ocrMineruPreset: next, ocrMineruEndpoint: '' }
          if (next === 'precise' && !keyRef) patch.ocrMineruApiKeyEnv = spec.defaultApiKeyEnv
          void persist(() => save(patch))
        },
      })
    }
    if (isPaddle) {
      rows.push({
        text: `${spec.title} ${t('preset', '预设')}  ${paddlePresetDescriptions[activePaddle]}`,
        activate() {
          const next = nextInCycle(OCR_PADDLE_PRESETS, activePaddle)
          const patch: { -readonly [K in keyof OcrSettingsValues]?: OcrSettingsValues[K] } = { ocrPaddlePreset: next, ocrPaddleEndpoint: '' }
          if (next === 'cloud' && !keyRef) patch.ocrPaddleApiKeyEnv = spec.defaultApiKeyEnv
          void persist(() => save(patch))
        },
      })
    }

    rows.push({
      text: `${spec.title} ${t('endpoint', '接口地址')}  ${effectiveEndpoint ? displayInlineText(effectiveEndpoint) : t('Not set', '未配置')}`,
      tone: effectiveEndpoint ? 'success' : 'dim',
      activate() {
        const currentIndex = selected
        const initial = endpoint || effectiveEndpoint
        const endpointHint = (isMineru && activePreset !== 'custom') || (isPaddle && activePaddle !== 'custom')
          ? initial
          : spec.endpointHint
        const overlay = overlayManager.open({
          create: () => new FindPrompt(palette, text => {
            void overlay.close()
            const trimmed = text.trim()
            if (trimmed === initial) return reopen(currentIndex)
            if (trimmed === '') {
              void persist(() => save({ [endpointField]: '' }), currentIndex)
              return
            }
            if (!isValidOcrEndpoint(trimmed)) {
              notice(t(
                `Invalid ${spec.title} endpoint. Use HTTPS (or localhost HTTP) without credentials, query, or fragment.`,
                `${spec.title} 接口地址无效。请使用 HTTPS（或本机 localhost HTTP），且不含凭据、查询参数或锚点。`,
              ), 'error')
              return reopen(currentIndex)
            }
            confirm(
              t(`Set ${spec.title} OCR endpoint?`, `设置 ${spec.title} OCR 接口地址？`),
              `${t('dsh_ocr will upload requested workspace documents to', 'dsh_ocr 将向此地址上传请求识别的工作区文档')} ${displayInlineText(trimmed)}`,
              () => { void persist(() => save({ [endpointField]: trimmed }), currentIndex) },
              () => reopen(currentIndex),
              t('save', '保存'),
            )
          }, () => { void overlay.close(); reopen(currentIndex) }, initial, `${spec.title} ${t('endpoint', '接口地址')} (${endpointHint})`, t('Enter save · empty clears · Esc cancel', 'Enter 保存 · 留空清除 · Esc 取消')),
          options: { anchor: 'center', width: '78%', minWidth: 44, maxHeight: 12, margin: 1 },
        })
      },
    })

    if (isMineru && activePreset === 'agent') return

    const tokenRequiredPreset = (isMineru && activePreset === 'precise') || (isPaddle && activePaddle === 'cloud')
    const keyRow = formatOcrKeyRow(spec, effectiveKeyRef, info, Boolean(store), zh)
    rows.push({
      text: keyRow.text,
      tone: keyRow.tone,
      activate() {
        const currentIndex = selected
        const targetRef = effectiveKeyRef || spec.defaultApiKeyEnv
        const extraPatch = keyRef ? undefined : { [keyField]: spec.defaultApiKeyEnv }
        if (!store || !isCredentialRefName(targetRef)) {
          notice(messages().notices.providerCredentialUnavailable, 'error')
          return reopen(currentIndex)
        }
        if (info?.configured && info.source === 'file') {
          const actions: (PanelRow & { activate: () => void })[] = [
            {
              text: t(`Rotate API key (${targetRef})`, `更换密钥 (${targetRef})`),
              tone: 'accent',
              activate: () => openKeyPrompt(targetRef, extraPatch, currentIndex),
            },
            ...(typeof store.unset === 'function' ? [{
              text: t(`Delete encrypted key (${targetRef})`, `删除已加密密钥 (${targetRef})`),
              tone: 'warning' as const,
              activate: () => confirm(
                t('Delete encrypted OCR key?', '删除已加密的 OCR 密钥？'),
                `${targetRef} · ${t('Environment variable fallback may still apply.', '环境变量中的密钥仍可能生效。')}`,
                () => { void persist(() => store.unset!(credentialRef(targetRef)), currentIndex) },
                () => reopen(currentIndex),
                t('delete', '删除'),
              ),
            }] : []),
            { text: t('Back', '返回'), tone: 'dim', activate: () => reopen(currentIndex) },
          ]
          openRowsPanel(deps, `${spec.title} · ${targetRef}`, actions, FULL_PAGE_OVERLAY, {
            actionLabel: t('select', '选择'),
            activate(controller) {
              const idx = controller.index
              controller.close()
              actions[idx]?.activate()
            },
          })
          return
        }
        if (info && info.writable === false) {
          notice(messages().notices.providerCredentialUnavailable, 'error')
          return reopen(currentIndex)
        }
        openKeyPrompt(targetRef, extraPatch, currentIndex)
      },
    })

    rows.push({
      text: `${spec.title} ${t('key ref', '密钥引用')}  ${effectiveKeyRef ? displayInlineText(effectiveKeyRef) : t('Keyless', '无密钥')}`,
      tone: 'dim',
      activate() {
        const currentIndex = selected
        const overlay = overlayManager.open({
          create: () => new FindPrompt(palette, text => {
            void overlay.close()
            const trimmed = text.trim()
            if (trimmed === effectiveKeyRef) return reopen(currentIndex)
            if (trimmed === '' && tokenRequiredPreset) {
              notice(t(
                `${spec.title} ${isMineru ? activePreset : activePaddle} preset requires a token credential reference, for example ${spec.defaultApiKeyEnv}.`,
                `${spec.title} ${isMineru ? activePreset : activePaddle} 预设需要 Token 密钥引用，例如 ${spec.defaultApiKeyEnv}。`,
              ), 'error')
              return reopen(currentIndex)
            }
            if (trimmed !== '' && !isCredentialRefName(trimmed)) {
              notice(t(
                `Invalid credential reference. Use an env var name like ${spec.defaultApiKeyEnv}.`,
                `密钥引用无效。请输入类似 ${spec.defaultApiKeyEnv} 的环境变量名。`,
              ), 'error')
              return reopen(currentIndex)
            }
            void persist(() => save({ [keyField]: trimmed }), currentIndex)
          }, () => { void overlay.close(); reopen(currentIndex) }, effectiveKeyRef, `${spec.title} ${t('key reference', '密钥引用')} (${spec.defaultApiKeyEnv})`, tokenRequiredPreset
            ? t('Enter save · Esc cancel', 'Enter 保存 · Esc 取消')
            : t('Enter save · empty = keyless · Esc cancel', 'Enter 保存 · 留空为无密钥 · Esc 取消')),
          options: { anchor: 'center', width: '74%', minWidth: 44, maxHeight: 12, margin: 1 },
        })
      },
    })
  }

  addServiceRows(OCR_SERVICE_SPECS[0]!, values.ocrMineruEndpoint, values.ocrMineruApiKeyEnv, mineruInfo, values.ocrMineruPreset)
  addServiceRows(OCR_SERVICE_SPECS[1]!, values.ocrPaddleEndpoint, values.ocrPaddleApiKeyEnv, paddleInfo, undefined, values.ocrPaddlePreset)

  const addCycle = <K extends 'responsesMedia' | 'responsesFilePurpose' | 'anthropicMedia' | 'anthropicFilePurpose'>(
    key: K,
    label: string,
    choices: readonly (MediaMode | FilePurpose)[],
  ) => {
    const current = values[key]
    rows.push({
      text: `${label}  ${current}`,
      activate() {
        const next = nextInCycle(choices, current)
        void persist(() => save({ [key]: next }))
      },
    })
  }
  addCycle('responsesMedia', t('Responses media mode', 'Responses 附件/媒体模式'), MEDIA_MODES)
  addCycle('responsesFilePurpose', t('Responses OCR purpose', 'Responses OCR 用途'), FILE_PURPOSES)
  addCycle('anthropicMedia', t('Anthropic media mode', 'Anthropic 附件/媒体模式'), MEDIA_MODES)
  addCycle('anthropicFilePurpose', t('Anthropic OCR purpose', 'Anthropic OCR 用途'), FILE_PURPOSES)

  openRowsPanel(deps, t('OCR Providers', 'OCR 供应商配置'), rows, FULL_PAGE_OVERLAY, {
    initialIndex: Math.min(selected, Math.max(0, rows.length - 1)),
    actionLabel: t('edit', '编辑'),
    activate(controller) {
      selected = controller.index
      controller.close()
      rows[selected]?.activate()
    },
  })
}
