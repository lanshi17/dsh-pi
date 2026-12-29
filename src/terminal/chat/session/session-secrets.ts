import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { errorChain } from '@deepseek-ai/dsh-llm'
import {
  addSessionSecret,
  clearSessionSecrets,
  isSessionSecretName,
  listSessionSecrets,
  removeSessionSecret,
  type SessionSecretInfo,
} from '../../../shared/runtime/session-secrets.js'
import type { SecretKind } from '../../../shared/runtime/secrets.js'
import { CredentialInput } from '../../components/dialogs/credential-input.js'
import { FindPrompt } from '../../components/dialogs/dialogs.js'
import { displayInlineText } from '../../core/text.js'
import { currentLocale } from '../../core/i18n.js'
import { FULL_PAGE_OVERLAY, openRowsPanel, type PanelRow, type PiPanelDeps } from '../../components/panels.js'

type Action = () => void
type Choice = PanelRow & { run?: Action }

export interface SessionSecretsActions {
  notice(text: string, tone?: 'error' | 'warning'): void
  confirm(title: string, detail: string, confirm: () => void, cancel: () => void, label: string): void
}

function stamp(time: number): string {
  const date = new Date(time)
  const two = (value: number): string => String(value).padStart(2, '0')
  return `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`
}

function kindLabel(kind: SecretKind, zh: boolean): string {
  switch (kind) {
    case 'key': return zh ? '密钥' : 'key'
    case 'token': return zh ? '令牌' : 'token'
    case 'private key': return zh ? '私钥' : 'private key'
    case 'credential': return zh ? '密码或凭据' : 'password / credential'
  }
}

function formatEntry(entry: SessionSecretInfo, zh: boolean): string {
  const label = zh ? '当前会话' : 'current session'
  return [
    `[secret ${entry.ref}]`,
    ...entry.name === undefined ? [] : [entry.name],
    kindLabel(entry.kind, zh),
    `${label} ${stamp(entry.createdAt)}`,
  ].join(' · ')
}

/** Compact label for selecting a saved session secret in another prompt. */
export function sessionSecretChoiceLabel(entry: SessionSecretInfo, zh: boolean): string {
  const parts = [entry.name ?? `[secret ${entry.ref}]`]
  if (entry.name !== undefined) parts.push(`[secret ${entry.ref}]`)
  parts.push(kindLabel(entry.kind, zh))
  return parts.join(' · ')
}

function savedNotice(entry: SessionSecretInfo, zh: boolean): string {
  const named = entry.name === undefined ? '' : zh ? `（${entry.name}）` : ` as ${entry.name}`
  return zh
    ? `已保存到当前会话：[secret ${entry.ref}]${named}。`
    : `Stored [secret ${entry.ref}]${named} in this session.`
}

interface SessionSecretsUi {
  open(): CommandResult
  promptAdd(initialName: string | undefined, onSaved: (entry: SessionSecretInfo) => void, onCancel: Action): void
}

function createSessionSecretsUi(deps: PiPanelDeps, actions: SessionSecretsActions): SessionSecretsUi {
  const { overlayManager, palette } = deps
  const sessionId = String(deps.agent.session.id)
  const zh = currentLocale() === 'zh'
  const t = (en: string, cn: string) => zh ? cn : en
  const detail = (text: string): Choice => ({ text, tone: 'dim', selectable: false })
  const action = (text: string, run: Action, tone?: PanelRow['tone']): Choice => ({ text, run, tone })
  const back = (run: Action): Choice => action(t('‹ Back', '‹ 返回'), run, 'dim')
  const execute = (fn: Action): void => {
    if (deps.isDisposed()) return
    try {
      fn()
    } catch (error) {
      actions.notice(displayInlineText(errorChain(error)), 'error')
    }
    deps.requestRender()
  }
  const panel = (name: string, choices: Choice[]) => {
    openRowsPanel(deps, displayInlineText(name), choices.map(({ text, run, ...format }) => ({
      ...format, text: displayInlineText(text), selectable: !!run,
    })), FULL_PAGE_OVERLAY, {
      actionLabel: t('open', '打开'),
      activate: controller => {
        const run = choices[controller.index]?.run
        if (!run) return
        controller.close()
        execute(run)
      },
    })
  }
  const confirm = (label: string, subject: string, run: Action, cancel: Action) => {
    actions.confirm(label, displayInlineText(subject), () => execute(run), () => execute(cancel), label)
  }
  const promptName = (initial: string | undefined, onName: (name: string | undefined) => void, onCancel: Action) => {
    const overlay = overlayManager.open({
      create: () => new FindPrompt(
        palette,
        value => {
          void overlay.close()
          const name = value.trim()
          if (name !== '' && !isSessionSecretName(name)) {
            actions.notice(t(
              'Invalid temporary variable name. Use letters, digits and underscore; start with a letter or underscore.',
              '临时变量名无效：请使用字母、数字和下划线，并以字母或下划线开头。',
            ), 'error')
            deps.requestRender()
            promptName(name, onName, onCancel)
            return
          }
          onName(name === '' ? undefined : name)
        },
        () => {
          void overlay.close()
          if (!deps.isDisposed()) onCancel()
        },
        initial ?? '',
        t('Temporary variable name (optional)', '临时变量名（可选）'),
        t('Enter confirm · empty to skip · Esc cancel', 'Enter 确认 · 留空跳过 · Esc 取消'),
        true,
        '❯ ',
      ),
      options: { anchor: 'center', width: '72%', minWidth: 40, maxHeight: 12, margin: 1 },
    })
  }
  const promptSecret = (
    name: string | undefined,
    onSaved: (entry: SessionSecretInfo) => void,
    onCancel: Action,
  ) => {
    const overlay = overlayManager.open({
      create: () => new CredentialInput(
        name ?? t('(unnamed)', '（未命名）'),
        value => {
          void overlay.close()
          if (deps.isDisposed()) return
          try {
            const entry = addSessionSecret(value, sessionId, name)
            onSaved(entry)
            deps.requestRender()
          } catch (error) {
            actions.notice(displayInlineText(errorChain(error)), 'error')
            deps.requestRender()
            onCancel()
          }
        },
        () => {
          void overlay.close()
          if (!deps.isDisposed()) onCancel()
        },
        zh,
        palette,
        {
          title: t('Session secret', '会话临时密钥'),
          label: t('Variable', '变量名'),
          hint: t('Enter save to this session · Esc cancel', 'Enter 保存到当前会话 · Esc 取消'),
          error: t('Enter a non-empty, single-line secret', '请输入非空的单行密钥或密码'),
        },
      ),
      options: { width: '68%', minWidth: 42, maxHeight: 10, margin: 1 },
    })
  }
  const promptAdd = (
    initialName: string | undefined,
    onSaved: (entry: SessionSecretInfo) => void,
    onCancel: Action,
  ) => {
    if (initialName !== undefined) {
      promptSecret(initialName, onSaved, onCancel)
      return
    }
    promptName(undefined, name => promptSecret(name, onSaved, onCancel), onCancel)
  }
  const inspect = (entry: SessionSecretInfo) => {
    panel(`[secret ${entry.ref}]`, [
      detail(`[secret ${entry.ref}]`),
      ...entry.name === undefined ? [] : [detail(`${t('Variable', '变量名')} · ${entry.name}`)],
      detail(`${t('Kind', '类型')} · ${kindLabel(entry.kind, zh)} · ${t('Created', '创建')} ${stamp(entry.createdAt)}`),
      action(t('Delete secret', '删除密钥'), () => confirm(
        t('Delete secret', '删除密钥'),
        `${entry.ref} · ${t('Removed from this session only.', '仅从当前会话移除。')}`,
        () => {
          removeSessionSecret(entry.ref, sessionId)
          main()
        },
        main,
      ), 'warning'),
      back(main),
    ])
  }
  const main = () => {
    const entries = listSessionSecrets(sessionId)
    const choices: Choice[] = [
      detail(t(
        'Temporary · kept in memory for this conversation only and cleared when the session ends.',
        '临时保存 · 仅存在于当前会话内存中，结束会话后清空。',
      )),
      detail(t(
        'Pasted keys, private keys and passwords are recognized and stored here automatically.',
        '对话中粘贴的密钥、私钥和密码会自动识别并保存在这里。',
      )),
      detail(t(
        'Named entries are exported as environment variables into shell children only: this session\'s ! lines and the model\'s shell tool calls.',
        '带变量名的条目仅导出到 shell 子进程的环境变量：当前会话的 ! 命令行和模型调用的 shell 工具。',
      )),
      action(t('Add secret', '添加密钥或密码'), () => promptAdd(undefined, () => main(), () => main()), 'accent'),
    ]
    if (entries.length === 0) choices.push(detail(t('No session secrets yet.', '当前会话还没有临时密钥。')))
    for (const entry of entries) {
      choices.push(action(formatEntry(entry, zh), () => inspect(entry)))
    }
    if (entries.length > 0) {
      choices.push(action(t('Clear all session secrets', '清空当前会话密钥'), () => confirm(
        t('Clear session secrets', '清空当前会话密钥'),
        `${String(entries.length)} · ${t('Removed from this session only.', '仅从当前会话移除。')}`,
        () => {
          clearSessionSecrets(sessionId)
          main()
        },
        main,
      ), 'warning'))
    }
    choices.push(action(t('Close', '关闭'), () => {}, 'dim'))
    panel(t('Session secrets', '会话临时密钥'), choices)
  }
  return {
    open() {
      main()
      return { kind: 'success' }
    },
    promptAdd,
  }
}

/** Masked manager for temporary secrets scoped to the live conversation. */
export function openSessionSecrets(deps: PiPanelDeps, actions: SessionSecretsActions): CommandResult {
  return createSessionSecretsUi(deps, actions).open()
}

/** Handle `/secrets [list|add [name]|rm <ref|name>]`. */
export function runSessionSecretsCommand(
  deps: PiPanelDeps,
  actions: SessionSecretsActions,
  rawInput: string,
): CommandResult {
  const trimmed = rawInput.trim()
  if (trimmed === '') return openSessionSecrets(deps, actions)
  const zh = currentLocale() === 'zh'
  const t = (en: string, cn: string) => zh ? cn : en
  const usage = t(
    'Usage: /secrets [list|add [name]|rm <ref|name>]',
    '用法：/secrets [list|add [变量名]|rm <引用或变量名>]',
  )
  const match = /^(\S+)(?:\s+([\s\S]*))?$/u.exec(trimmed)!
  const verb = match[1]!.toLowerCase()
  const arg = match[2]?.trim()
  const extraTokens = arg !== undefined && /\s/u.test(arg)
  if (extraTokens) return { kind: 'error', text: usage }
  const sessionId = String(deps.agent.session.id)
  if (verb === 'list') {
    if (arg !== undefined) return { kind: 'error', text: usage }
    const entries = listSessionSecrets(sessionId)
    if (entries.length === 0) return { kind: 'success', text: t('No session secrets.', '当前会话没有临时密钥。') }
    return { kind: 'success', text: entries.map(entry => formatEntry(entry, zh)).join('\n') }
  }
  if (verb === 'rm') {
    if (arg === undefined) return { kind: 'error', text: usage }
    const entry = listSessionSecrets(sessionId).find(item => item.ref === arg || item.name === arg)
    if (!removeSessionSecret(arg, sessionId)) {
      return { kind: 'error', text: t('Session secret not found.', '当前会话没有该临时密钥。') }
    }
    const subject = entry === undefined ? '' : ` ${formatEntry(entry, zh)}`
    return { kind: 'success', text: t(`Removed${subject}`, `已删除${subject}`) }
  }
  if (verb === 'add') {
    if (arg !== undefined && !isSessionSecretName(arg)) {
      return {
        kind: 'error',
        text: t(
          'Invalid temporary variable name. Enter the secret only in the masked field.',
          '临时变量名无效。请只在遮罩输入框中输入密钥值。',
        ),
      }
    }
    const ui = createSessionSecretsUi(deps, actions)
    ui.promptAdd(arg, entry => {
      actions.notice(savedNotice(entry, zh))
      deps.requestRender()
    }, () => {})
    return { kind: 'success' }
  }
  return { kind: 'error', text: usage }
}
