import { credentialRef, isCredentialRefName } from '@deepseek-ai/dsh-credentials'
import { resolveRouteKey } from '../../model-catalog.js'
import {
  buildTestNotification,
  DEFAULT_NOTIFY_WEBHOOK_TOKEN_ENV,
  isValidNotifyWebhookUrl,
  sendNotifyWebhook,
  type NotifyWebhookSettingsValues,
} from '../../notify-webhook.js'
import { messageOf } from '../../utils.js'
import { CredentialInput } from '../components/credential-input.js'
import { FindPrompt } from '../components/dialogs.js'
import { displayInlineText } from '../components/text.js'
import { currentLocale, messages } from '../i18n.js'
import { openRowsPanel, type PanelRow, type PiPanelDeps } from '../pi.js'

type Confirm = (title: string, detail: string, accept: () => void, cancel: () => void, label: string) => void
type Notice = (text: string, tone?: 'info' | 'warning' | 'error') => void

/** Compact one-line summary for the `/settings` entry row. */
export function formatNotifyWebhookSummary(values: NotifyWebhookSettingsValues, zh: boolean): string {
  return values.url === '' ? (zh ? '未配置' : 'not configured') : values.url
}

/** Interactive task-completion webhook panel backed by `dsh-pi/notify-webhook-settings`. */
export async function openNotifyWebhookSettings(
  deps: PiPanelDeps,
  confirm: Confirm,
  notice: Notice,
  selected = 0,
): Promise<void> {
  const { ctx, palette, overlayManager } = deps
  const zh = currentLocale() === 'zh'
  const t = (en: string, cn: string) => zh ? cn : en
  const bridge = ctx.bail('dsh-pi/notify-webhook-settings')
  if (!bridge) {
    notice(t('Webhook settings are unavailable in this profile.', '当前配置未加载 Webhook 设置。'), 'error')
    return
  }
  const { values, save } = bridge
  const ref = values.tokenEnv.trim() || DEFAULT_NOTIFY_WEBHOOK_TOKEN_ENV
  const store = ctx.get('credentials', false)
  const info = store && isCredentialRefName(ref)
    ? await store.describe(credentialRef(ref)).catch(() => undefined)
    : undefined
  if (deps.isDisposed()) return

  const source = info?.configured
    ? info.source === 'file' ? t('Encrypted', '已加密') : t('Environment', '环境变量')
    : store && !info ? t('Unavailable', '不可用') : t('Not set', '未配置')
  const rows: (PanelRow & { activate: () => void })[] = []
  const reopen = (index = selected) => { void openNotifyWebhookSettings(deps, confirm, notice, index) }
  const persist = async (operation: () => Promise<void>, index = selected) => {
    try {
      await operation()
    } catch {
      notice(t(
        'Could not save webhook settings. Check the DSH profile and credential store.',
        '无法保存 Webhook 设置，请检查 DSH 配置和凭据库。',
      ), 'error')
    }
    reopen(index)
  }

  rows.push({
    text: `Webhook URL  ${values.url === '' ? t('Not set', '未配置') : displayInlineText(values.url)}`,
    tone: values.url === '' ? 'warning' : 'success',
    activate() {
      const currentIndex = selected
      const overlay = overlayManager.open({
        create: () => new FindPrompt(palette, text => {
          void overlay.close()
          const trimmed = text.trim()
          if (trimmed === values.url) return reopen(currentIndex)
          if (trimmed === '') {
            void persist(() => save({ notifyWebhookUrl: '' }), currentIndex)
            return
          }
          if (!isValidNotifyWebhookUrl(trimmed)) {
            notice(t(
              'Invalid webhook URL. Use HTTPS (or loopback HTTP) without credentials, query or fragment.',
              'Webhook 地址无效。请使用 HTTPS（或本机回环 HTTP），且不含凭据、查询参数或锚点。',
            ), 'error')
            return reopen(currentIndex)
          }
          confirm(
            t('Send task notifications to this webhook?', '将任务通知发送到此 Webhook？'),
            displayInlineText(trimmed),
            () => { void persist(() => save({ notifyWebhookUrl: trimmed }), currentIndex) },
            () => reopen(currentIndex),
            t('save', '保存'),
          )
        }, () => { void overlay.close(); reopen(currentIndex) }, values.url, t('Webhook URL', 'Webhook 地址'), t('Enter save · empty clears · Esc cancel', 'Enter 保存 · 留空清除 · Esc 取消')),
        options: { anchor: 'center', width: '78%', minWidth: 44, maxHeight: 12, margin: 1 },
      })
    },
  })

  rows.push({
    text: `${t('Webhook token', 'Webhook 令牌')}  ${source} · ${displayInlineText(ref)}`,
    tone: info?.configured ? 'success' : 'warning',
    activate() {
      const currentIndex = selected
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

  rows.push({
    text: `${t('Token reference', '令牌引用')}  ${displayInlineText(ref)}`,
    tone: 'dim',
    activate() {
      const currentIndex = selected
      const overlay = overlayManager.open({
        create: () => new FindPrompt(palette, text => {
          void overlay.close()
          const trimmed = text.trim()
          if (trimmed === ref) return reopen(currentIndex)
          if (!isCredentialRefName(trimmed)) {
            notice(t(
              `Invalid credential reference. Use an env var name like ${DEFAULT_NOTIFY_WEBHOOK_TOKEN_ENV}.`,
              `密钥引用无效。请输入类似 ${DEFAULT_NOTIFY_WEBHOOK_TOKEN_ENV} 的环境变量名。`,
            ), 'error')
            return reopen(currentIndex)
          }
          void persist(() => save({ notifyWebhookTokenEnv: trimmed }), currentIndex)
        }, () => { void overlay.close(); reopen(currentIndex) }, ref, t('Webhook token reference', 'Webhook 令牌引用'), t('Enter save · Esc cancel', 'Enter 保存 · Esc 取消')),
        options: { anchor: 'center', width: '74%', minWidth: 44, maxHeight: 12, margin: 1 },
      })
    },
  })

  rows.push({
    text: t('Send test notification', '发送测试通知'),
    tone: 'accent',
    activate() {
      const currentIndex = selected
      if (values.url === '') {
        notice(t('Set the webhook URL first.', '请先设置 Webhook 地址。'), 'warning')
        return reopen(currentIndex)
      }
      void (async () => {
        try {
          const token = (await resolveRouteKey(ctx, ref))?.trim() ?? ''
          if (token === '') {
            notice(t('Set the webhook token first.', '请先设置 Webhook 令牌。'), 'warning')
            return reopen(currentIndex)
          }
          const delivery = await sendNotifyWebhook({
            url: values.url,
            token,
            timeoutMs: values.timeoutMs,
            message: buildTestNotification(),
          })
          notice(t(
            `Test notification delivered (HTTP ${String(delivery.status)}${delivery.requestId === undefined ? '' : ` · ${delivery.requestId}`}).`,
            `测试通知已送达（HTTP ${String(delivery.status)}${delivery.requestId === undefined ? '' : ` · ${delivery.requestId}`}）。`,
          ), 'info')
        } catch (error: unknown) {
          notice(t(`Test notification failed: ${messageOf(error)}`, `测试通知失败：${messageOf(error)}`), 'error')
        }
        reopen(currentIndex)
      })()
    },
  })

  openRowsPanel(deps, t('Webhook notifications', 'Webhook 通知'), rows, { anchor: 'center', width: '82%', minWidth: 46, maxHeight: '94%', margin: 1 }, {
    initialIndex: Math.min(selected, Math.max(0, rows.length - 1)),
    actionLabel: t('edit', '编辑'),
    activate(controller) {
      selected = controller.index
      controller.close()
      rows[selected]?.activate()
    },
  })
}
