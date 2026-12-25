import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { credentialRef, isCredentialRefName } from '@deepseek-ai/dsh-credentials'
import { errorChain } from '@deepseek-ai/dsh-llm'
import type {} from '../../../shared/contracts/events.js'
import type { DataBackupInfo, DataHistoryItem } from '../../../shared/contracts/bridges.js'
import { DEEPSEEK_API_KEY_REF, DEEPSEEK_PROVIDER_ID, PI_AI_NAMESPACE } from '../../../shared/config/provider-namespaces.js'
import { getService } from '../../../shared/contracts/services.js'
import { OCR_SERVICE_SPECS, WEB_SEARCH_ENGINE_SPECS } from '../../../shared/contracts/provider-options.js'
import { CredentialInput } from '../../components/dialogs/credential-input.js'
import { FindPrompt } from '../../components/dialogs/dialogs.js'
import { displayInlineText } from '../../core/text.js'
import { currentLocale } from '../../core/i18n.js'
import { FULL_PAGE_OVERLAY, openRowsPanel, shortSession, type PanelRow, type PiPanelDeps } from '../../components/panels.js'
import { handoffFileFromEnv } from '../session/handoff.js'
import { modelProviderRow, providerSectionRow } from './provider-view.js'

type Action = () => void | Promise<void>
type Choice = PanelRow & { run?: Action }
type Route = { provider: string; model: string }
interface DataActions {
  notice(text: string, tone?: 'error' | 'warning'): void
  confirm(title: string, detail: string, confirm: () => void, cancel: () => void, label: string): void
  resume(id: string): Promise<void>
  restore(id: string): Promise<CommandResult>
  model(route: string): void
  addProvider(): void
  editProvider(name: string, profile: Record<string, unknown>, model?: string): void
}

function stamp(time: number): string {
  const date = new Date(time)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`
}

/** The hub re-reads data on navigation, not every paint. Only the selected view reads conversation text. */
export async function openDataCenter(deps: PiPanelDeps, actions: DataActions, raw: string): Promise<CommandResult> {
  const { ctx, agent, overlayManager, palette } = deps
  const zh = currentLocale() === 'zh'
  const t = (en: string, cn: string) => zh ? cn : en
  const data = ctx.bail('dsh-pi/data-center')
  const providerBridge = ctx.bail('dsh-pi/providers')
  if (data === undefined || providerBridge === undefined) {
    return { kind: 'error', text: t('The data center is unavailable in this profile.', '当前配置未加载数据中心。') }
  }
  const title = t('Data center', '数据中心')
  const detail = (text: string): Choice => ({ text, tone: 'dim', selectable: false })
  const action = (text: string, run: Action, tone?: PanelRow['tone']): Choice => ({ text, run, tone })
  const back = (run: Action): Choice => action(t('‹ Back', '‹ 返回'), run, 'dim')
  const execute = async (fn: Action) => {
    if (deps.isDisposed()) return
    try { await fn() } catch (error) { actions.notice(displayInlineText(errorChain(error)), 'error') }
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
        void execute(run)
      },
    })
  }
  const confirm = (label: string, subject: string, run: Action, cancel: Action) => {
    actions.confirm(label, displayInlineText(subject), () => { void execute(run) }, () => { void execute(cancel) }, label)
  }
  const prompt = (label: string, accept: (value: string) => void, cancel: Action, initial = '') => {
    const overlay = overlayManager.open({
      create: () => new FindPrompt(palette, value => {
        void overlay.close()
        void execute(() => accept(value))
      }, () => { void overlay.close(); void execute(cancel) }, initial, label),
      options: { anchor: 'center', width: '72%', minWidth: 40, maxHeight: 12, margin: 1 },
    })
  }
  const home = () => {
    const stats = data.summary()
    panel(title, [
      detail(`SQLite · ${data.formatBytes(stats.bytes)} · ${stats.database}`),
      action(`${t('Conversations', '历史对话')}  ${stats.sessions}`, () => history()),
      action(`${t('Providers', '供应商')}  ${stats.providers}`, providers),
      action(`${t('Models', '模型')}  ${stats.models}  ·  ${t('Presets', '预设')} ${stats.presets}`, () => models()),
      action(`${t('Credentials', '密钥')}  ${stats.credentials}`, keys),
      action(`${t('Database backups', '数据库备份')}  ${stats.backups}`, backups),
      action(t('Run maintenance', '运行维护'), () => {
        const report = data.runMaintenance()
        actions.notice(displayInlineText(data.formatMaintenance(report)), report.ok ? undefined : 'warning')
      }),
    ])
  }
  const history = (query = '', archived = false, offset = 0) => {
    const size = 20
    const rows = data.listHistory({ query, archived, offset, limit: size + 1 })
    const reload = () => history(query, archived, offset)
    const choices: Choice[] = [
      action(t('Search conversations', '搜索对话'), () => prompt(t('Search by title, workspace or message', '搜索标题、工作区或消息'), value => history(value, archived), reload, query), 'accent'),
      action(archived ? t('Show current list', '查看未归档') : t('Show archived', '查看已归档'), () => history(query, !archived)),
    ]
    if (query) choices.push(action(t('Clear search', '清除搜索'), () => history('', archived)))
    if (!rows.length) choices.push(detail(t('No matching conversations', '没有匹配的对话')))
    if (offset) choices.push(action(t('Previous page', '上一页'), () => history(query, archived, offset - size)))
    for (const item of rows.slice(0, size)) {
      const live = item.id === agent.session.id ? t('Current · ', '当前 · ') : item.active ? t('Live · ', '占用中 · ') : ''
      choices.push(action(`${live}${item.title || shortSession(item.id)}  ·  ${stamp(item.updatedAt)}  ·  ${item.cwd}`, () => conversation(item, reload)))
    }
    if (rows.length > size) choices.push(action(t('Next page', '下一页'), () => history(query, archived, offset + size)))
    panel(`${archived ? t('Archived conversations', '已归档对话') : t('Conversations', '历史对话')}${query ? ` · ${query}` : ''}`, [...choices, back(home)])
  }
  const conversation = (item: DataHistoryItem, reload: Action) => {
    const rows: Choice[] = [detail(item.id), detail(item.cwd)]
    if (item.id !== agent.session.id) rows.push(action(t('Open conversation', '打开对话'), () => actions.resume(item.id), 'accent'))
    rows.push(action(t('Rename in data center', '修改管理名称'), () => prompt(t('Conversation label', '对话名称'), label => {
      data.labelHistory(item.id, label)
      void execute(reload)
    }, reload)))
    rows.push(action(t('Use original title', '使用原标题'), () => { data.labelHistory(item.id, ''); return reload() }))
    if (!item.active || item.archived) rows.push(action(item.archived ? t('Unarchive', '取消归档') : t('Archive', '归档'), () => {
      data.archiveHistory(item.id, !item.archived)
      return reload()
    }))
    rows.push(action(t('Preview recent messages', '预览最近消息'), () => {
      const messages = data.previewHistory(item.id)
      openRowsPanel(deps, displayInlineText(item.title), messages.length ? messages.map(message => ({
        text: `${message.role}  ${displayInlineText(message.text)}`, tone: message.role === 'user' ? 'accent' : undefined,
      })) : [detail(t('No text messages', '暂无文本消息'))], FULL_PAGE_OVERLAY )
    }))
    panel(item.title, [...rows, back(reload)])
  }

  const defaults = getService<{
    currentSelection(): Route | undefined; saveSelection(route: Route): Promise<void>
  }>(ctx, 'agentDefaultModel')
  const mutate = async (provider: string, model?: string) => {
    const settings = getService<{ mutate(ns: string, ops: unknown[]): Promise<void> }>(ctx, 'settings')
    if (!settings) throw new Error(t('Provider settings unavailable.', '无法访问供应商配置。'))
    data.assertRemovable(provider, model, defaults?.currentSelection(), ...ctx.agents.list().map(item => item.model.current()))
    const profile = providerBridge.readProfiles().get(provider)
    if (!profile) throw new Error(t('Provider no longer exists.', '供应商已不存在。'))
    const path = ['providers', provider]
    await settings.mutate(PI_AI_NAMESPACE, [model === undefined ? { op: 'unset', path }
      : { op: 'set', path: [...path, 'models'], value: data.updateModels(profile, model) }])
  }
  const providers = () => {
    const profiles = providerBridge.readProfiles()
    const registered = ctx.llm.listProviders()
    const registeredIds = new Set(registered.map(provider => provider.id))
    const registeredNames = new Map(registered.map(provider => [provider.id, provider.name]))
    const current = agent.model.current()
    const defaultRoute = defaults?.currentSelection()
    const rows: Choice[] = [
      providerSectionRow(t('Configured routes', '已配置路由')),
      action(t('Add provider', '添加供应商'), actions.addProvider, 'accent'),
    ]
    for (const [name, profile] of profiles) {
      const source = String(profile.baseURL ?? profile.api ?? '')
      const row = modelProviderRow({
        name,
        label: registeredNames.get(name),
        profile,
        registered: registeredIds.has(name),
        current: current?.provider === name,
        isDefault: defaultRoute?.provider === name,
        configurable: true,
        actionable: true,
      }, t)
      rows.push(action(row.text, () => {
        const ref = typeof profile.apiKeyEnv === 'string' ? profile.apiKeyEnv : undefined
        const choices = [detail(source), action(t('Edit provider', '编辑供应商'), () => actions.editProvider(name, profile)),
          action(t('Manage models', '管理模型'), () => models(name))]
        if (ref) choices.push(action(`${t('API key', '密钥')} · ${ref}`, () => keyDetail(ref)))
        choices.push(action(t('Remove provider', '移除供应商'), () => confirm(t('Remove provider', '移除供应商'),
          `${name} · ${t('Remove all its models; keep the credential.', '同时移除该供应商的全部模型，保留密钥。')}`, async () => {
            await mutate(name)
            providers()
          }, providers), 'warning'))
        panel(name, [...choices, back(providers)])
      }, row.tone))
    }
    const builtins = registered.filter(provider => !profiles.has(provider.id))
    if (builtins.length > 0) {
      rows.push(providerSectionRow(t('Built-in adapters', '内置适配器')))
      for (const provider of builtins) {
        rows.push(modelProviderRow({
          name: provider.id,
          label: provider.name,
          registered: true,
          current: current?.provider === provider.id,
          isDefault: defaultRoute?.provider === provider.id,
          configurable: false,
          actionable: false,
        }, t))
      }
    }
    panel(`${t('Providers', '供应商')} · ${String(profiles.size + builtins.length)}`, [...rows, back(home)])
  }
  const models = (filter?: string) => {
    const profiles = providerBridge.readProfiles()
    const rows: Choice[] = []
    const selected = defaults?.currentSelection()
    const current = agent.model.current()
    const reload = () => models(filter)
    if (!filter) rows.push(action(t('Open model selector', '打开模型选择器'), () => actions.model(''), 'accent'))
    for (const [name, profile] of profiles) {
      if (filter && name !== filter) continue
      const entries: { id: string; contextWindow?: number }[] = Array.isArray(profile.models) ? profile.models : []
      for (const entry of entries) {
        const id = entry.id
        const route = `${name}/${id}`
        const tags = [route]
        if (entry.contextWindow) tags.push(`${entry.contextWindow} ctx`)
        if (name === current?.provider && id === current.model) tags.push(t('current', '当前'))
        if (name === selected?.provider && id === selected.model) tags.push(t('default', '默认'))
        rows.push(action(tags.join(' · '), () => {
          const choices = [action(t('Use in this chat and save as default', '切换并设为默认模型'), () => actions.model(route))]
          if (defaults) choices.push(action(t('Set default for new chats', '仅设为新对话默认模型'), async () => {
            await defaults.saveSelection({ provider: name, model: id })
            reload()
          }))
          choices.push(action(t('Edit model', '编辑模型'), () => actions.editProvider(name, profile, id)))
          if (entries.length > 1) choices.push(action(t('Remove model', '移除模型'), () => confirm(t('Remove model', '移除模型'), route, async () => {
            await mutate(name, id)
            reload()
          }, reload), 'warning'))
          panel(route, [...choices, back(reload)])
        }))
      }
      rows.push(action(`+ ${name} · ${t('Add model', '添加模型')}`, () => actions.editProvider(name, profile, '')))
    }
    if (!profiles.size) rows.push(action(t('Add provider', '添加供应商'), actions.addProvider))
    panel(filter ?? t('Models', '模型'), [...rows, back(filter ? providers : home)])
  }

  const keyDetail = (ref: string, record = false) => {
    if (!record && !isCredentialRefName(ref)) throw new Error(t('Expected an environment variable name.', '请输入环境变量名。'))
    const stored = data.listStoredCredentials().some(item => item.name === ref)
    const choices: Choice[] = []
    if (!record) choices.push(action(stored ? t('Rotate API key', '更换密钥') : t('Store API key', '保存密钥'), () => {
      const overlay = overlayManager.open({
        create: () => new CredentialInput(ref, value => {
          void overlay.close()
          void execute(async () => { data.setStoredKey(ref, value); await keys() })
        }, () => { void overlay.close(); void execute(keys) }, zh, palette),
        options: { width: '64%', minWidth: 38, maxHeight: 10, margin: 1 },
      })
    }, 'accent'))
    if (stored) choices.push(action(t('Delete credential', '删除凭据'), () => confirm(t('Delete credential', '删除凭据'),
      `${ref} · ${t('Environment fallback may still apply.', '环境变量中的密钥仍可能生效。')}`, async () => {
        data.removeStoredCredential(ref)
        await keys()
      }, keys), 'warning'))
    panel(ref, [...choices, back(keys)])
  }
  const keys = async () => {
    const refs = new Map<string, string[]>()
    const addRef = (ref: unknown, label: string) => {
      if (typeof ref === 'string' && isCredentialRefName(ref)) {
        const list = refs.get(ref) ?? []
        if (!list.includes(label)) list.push(label)
        refs.set(ref, list)
      }
    }
    for (const [name, profile] of providerBridge.readProfiles()) addRef(profile.apiKeyEnv, name)
    if (!refs.has(DEEPSEEK_API_KEY_REF)) addRef(DEEPSEEK_API_KEY_REF, DEEPSEEK_PROVIDER_ID)
    const ocr = ctx.bail('dsh-pi/ocr-settings')?.values
    for (const spec of OCR_SERVICE_SPECS) {
      const configuredRef = spec.id === 'mineru' ? ocr?.ocrMineruApiKeyEnv : ocr?.ocrPaddleApiKeyEnv
      addRef(configuredRef || spec.defaultApiKeyEnv, `ocr:${spec.id}`)
    }
    for (const spec of WEB_SEARCH_ENGINE_SPECS) {
      if (spec.apiKeyEnv) addRef(spec.apiKeyEnv, `search:${spec.id}`)
    }
    const stored = new Map(data.listStoredCredentials().map(item => [item.name, item.kind]))
    for (const ref of stored.keys()) if (!refs.has(ref)) refs.set(ref, [])
    const rows = [action(t('Add API key', '添加密钥'), () => prompt(t('Reference name only · e.g. API_KEY', '仅输入引用名称，例如 API_KEY'), value => keyDetail(value), keys), 'accent')]
    for (const [ref, routes] of refs) {
      const kind = stored.get(ref)
      const source = kind === 'record' ? t('Stored record', '凭据记录') : kind === 'ref' ? t('Encrypted', '已加密')
        : (await ctx.get('credentials', false)?.describe(credentialRef(ref)))?.configured ? t('Environment', '环境变量') : t('Not set', '未配置')
      rows.push(action([ref, source, ...routes].join(' · '), () => keyDetail(ref, kind === 'record')))
    }
    panel(t('Credentials', '密钥管理'), [...rows, back(home)])
  }

  const backupView = (info: DataBackupInfo) => {
    const choices = [detail(info.id), detail(`${stamp(info.createdAt)} · ${data.formatBytes(info.bytes)}`)]
    choices.push(action(t('Verify integrity', '校验完整性'), async () => {
      await data.verifyBackup(info.id)
      actions.notice(`${t('Backup verified', '备份校验通过')} · ${info.id}`)
    }))
    if (handoffFileFromEnv()) choices.push(action(t('Restore and exit', '恢复并退出'), async () => {
      await data.verifyBackup(info.id)
      confirm(t('Restore', '恢复'), t('Replace all database content and exit? A rollback backup will be saved.', '替换整个数据库并退出？恢复前将自动创建回退备份。'), async () => {
        const result = await actions.restore(info.id)
        if (result.kind === 'error') actions.notice(result.text, 'error')
      }, backups)
    }, 'warning'))
    else choices.push(detail(`dsh-pi data restore ${info.id} --yes`))
    choices.push(action(t('Delete backup', '删除备份'), () => confirm(t('Delete backup', '删除备份'), info.id, () => { data.deleteBackup(info.id); backups() }, backups), 'warning'))
    panel(t('Database snapshot', '数据库快照'), [...choices, back(backups)])
  }
  const backups = () => {
    const rows = [detail(t('SQLite only. Keep credentials.key, attachments and blobs/ separately.', '仅备份 SQLite。请另行保管 credentials.key、附件和 blobs/。')),
      action(t('Create backup', '创建备份'), async () => {
        if (!await ctx.sessions.flush(agent.session)) throw new Error(t('Cannot save current session.', '当前会话无法持久化。'))
        backupView(await data.createBackup())
      }, 'accent')]
    for (const info of data.listBackups()) rows.push(action(`${info.createdAt ? stamp(info.createdAt) : t('Damaged', '损坏')} · ${data.formatBytes(info.bytes)} · ${info.id.slice(0, 10)}`, () => backupView(info)))
    panel(t('Database backups', '数据库备份'), [...rows, back(home)])
  }
  const [section = '', ...rest] = raw.trim().split(/\s+/u)
  const query = rest.join(' ')
  if (section === 'sessions') history(query)
  else if (section === 'archived') history(query, true)
  else if (query) return { kind: 'error', text: t('Only sessions accepts a search phrase.', '仅会话列表接受搜索词。') }
  else if (!section) home()
  else if (section === 'providers') providers()
  else if (section === 'models') models()
  else if (section === 'keys') await keys()
  else if (section === 'backups') backups()
  else if (section === 'maintain') {
    const report = data.runMaintenance()
    return { kind: report.ok ? 'success' : 'error', text: data.formatMaintenance(report) }
  }
  else return { kind: 'error', text: '/data [sessions|archived|providers|models|keys|backups|maintain]' }
  return { kind: 'success' }
}
