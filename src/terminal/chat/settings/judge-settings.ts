import { credentialRef, isCredentialRefName } from '@deepseek-ai/dsh-credentials'
import type {} from '../../../shared/contracts/events.js'
import { CredentialInput } from '../../components/dialogs/credential-input.js'
import { FindPrompt } from '../../components/dialogs/dialogs.js'
import { displayInlineText } from '../../core/text.js'
import { currentLocale, messages } from '../../core/i18n.js'
import { FULL_PAGE_OVERLAY, openRowsPanel, type PanelRow, type PiPanelDeps } from '../../components/panels.js'
import { validProviderUrl } from '../providers/provider-add.js'

type Confirm = (title: string, detail: string, accept: () => void, cancel: () => void, label: string) => void

/** The host owns the live profile. Only the masked dialog touches a key. */
export async function openJudgeSettings(
  deps: PiPanelDeps, confirm: Confirm, notice: (text: string, tone: 'error') => void, selected = 0,
): Promise<void> {
  const { ctx, palette, overlayManager } = deps
  const zh = currentLocale() === 'zh'
  const t = (en: string, cn: string) => zh ? cn : en
  const judge = ctx.bail('dsh-pi/judge-settings')
  if (!judge) return notice(t('TypeSafe is unavailable in this profile.', '当前配置未加载 TypeSafe。'), 'error')
  const { values, save } = judge
  const ref = values.typesafeApiKeyEnv
  const store = ctx.get('credentials', false)
  const info = store && isCredentialRefName(ref) ? await store.describe(credentialRef(ref)).catch(() => undefined) : undefined
  if (deps.isDisposed()) return
  const source = info?.configured ? info.source === 'file' ? t('Encrypted', '已加密') : t('Environment', '环境变量')
    : store && !info ? t('Unavailable', '不可用') : t('Not set', '未配置')
  const rows: (PanelRow & { activate: () => void })[] = []
  const reopen = () => { void openJudgeSettings(deps, confirm, notice, selected) }
  const persist = async (operation: () => Promise<void>) => {
    try {
      await operation()
    } catch {
      notice(t('Could not save TypeSafe settings. Check the DSH profile and credential store.', '无法保存 TypeSafe 设置，请检查 DSH 配置和凭据库。'), 'error')
    }
    reopen()
  }
  const toggle = (key: 'typesafe' | 'typesafeApprovals' | 'typesafeQuestions', label: string) => {
    const on = values[key]
    const mode = values.typesafeMode === 'auto' && values.typesafe
      ? ` (${t('auto', '自动')}${values.typesafeAutoProvider === '' ? '' : ` · ${values.typesafeAutoProvider}`})`
      : ''
    rows.push({ text: `${label}  ${on ? `${messages().values.on}${mode}` : messages().values.off}`, activate() {
      const next: boolean | 'auto' = key === 'typesafe' && !on
        ? (values.typesafeAutoAvailable ? 'auto' : true)
        : !on
      const apply = () => {
        if (key === 'typesafe') void persist(() => save({ typesafe: next }))
        else if (key === 'typesafeApprovals') void persist(() => save({ typesafeApprovals: !on }))
        else void persist(() => save({ typesafeQuestions: !on }))
      }
      if (key === 'typesafe' && !on) {
        confirm(t('Enable TypeSafe?', '启用 TypeSafe？'), `${t('Sends requests and tool arguments for automatic decisions to', '将请求与工具参数发送到以下服务进行自动判断')} ${displayInlineText(values.typesafeBaseUrl)}`, apply, reopen, t('enable', '启用'))
      } else apply()
    } })
  }
  toggle('typesafe', t('Judge', '自动判断'))
  toggle('typesafeApprovals', t('Approvals', '权限审批'))
  toggle('typesafeQuestions', t('Choice questions', '选择题'))
  rows.push({ text: `API key  ${source} · ${displayInlineText(ref)}`, tone: info?.configured ? 'success' : 'warning', activate() {
    if (!store || !info?.writable || !isCredentialRefName(ref)) {
      notice(messages().notices.providerCredentialUnavailable, 'error')
      return reopen()
    }
    const overlay = overlayManager.open({
      create: () => new CredentialInput(ref, value => {
        void overlay.close()
        void persist(() => store.set(credentialRef(ref), value))
      }, () => { void overlay.close(); reopen() }, zh, palette),
      options: { width: '64%', minWidth: 38, maxHeight: 10, margin: 1 },
    })
  } })
  const fields = [
    ['typesafeModel', t('Model', '模型')],
    ['typesafeBaseUrl', t('Base URL', '服务地址')],
    ['typesafeApiKeyEnv', t('Key reference', '密钥引用')],
    ['typesafeApprovalThreshold', t('Approval confidence (0–1]', '审批置信度 (0–1]')],
    ['typesafeQuestionThreshold', t('Question confidence (0–1]', '选择题置信度 (0–1]')],
    ['typesafeTimeoutMs', t('Timeout (ms)', '超时（毫秒）')],
  ] as const
  for (const [key, label] of fields) {
    const initial = String(values[key])
    rows.push({ text: `${label}  ${displayInlineText(initial)}`, activate() {
      const overlay = overlayManager.open({
        create: () => new FindPrompt(palette, text => {
          void overlay.close()
          if (text === initial) return reopen()
          const value = typeof values[key] === 'number' ? Number(text) : text
          const valid = typeof value === 'number' ? value > 0 && (key === 'typesafeTimeoutMs'
            ? Number.isSafeInteger(value) && value <= 2_147_483_647 : value <= 1)
            : key === 'typesafeBaseUrl' ? validProviderUrl(text)
            : key === 'typesafeApiKeyEnv' ? isCredentialRefName(text) : !/\s|\p{Cc}/u.test(text)
          if (!valid) {
            notice(`${t('Invalid value for', '无效设置')} ${label}`, 'error')
            return reopen()
          }
          const apply = () => { void persist(() => save({ [key]: value })) }
          if (key === 'typesafeBaseUrl' || key === 'typesafeApiKeyEnv') {
            const endpoint = key === 'typesafeBaseUrl' ? text : values.typesafeBaseUrl
            confirm(t('Change TypeSafe connection?', '更改 TypeSafe 连接？'),
              `${key === 'typesafeApiKeyEnv' ? text : ref} → ${displayInlineText(endpoint)}`, apply, reopen, t('save', '保存'))
          } else apply()
        }, () => { void overlay.close(); reopen() }, initial, label, t('Enter save · Esc cancel', 'Enter 保存 · Esc 取消')),
        options: { anchor: 'center', width: '76%', minWidth: 44, maxHeight: 12, margin: 1 },
      })
    } })
  }
  openRowsPanel(deps, 'TypeSafe · System One', rows, FULL_PAGE_OVERLAY, {
    initialIndex: selected, actionLabel: t('edit', '编辑'), activate(controller) {
      selected = controller.index
      controller.close()
      rows[selected]?.activate()
    },
  })
}
