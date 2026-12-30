import { join } from 'node:path'
import { openDatabase } from '../../shared/runtime/database.js'
import { archiveHistory, labelHistory, listHistory, previewHistory } from './data-history.js'
import { createBackup, deleteBackup, listBackups, restoreBackup, verifyBackup } from './data-backups.js'
import { runMaintenance } from './maintenance.js'
import { editCatalog, prepareCatalog } from '../sqlite/sqlite-catalog.js'
import { listStoredCredentials, removeStoredCredential, setStoredKey } from '../sqlite/sqlite-credentials.js'
import { parseProviderAdd, providerSettingsValue } from '../../shared/providers/provider-add.js'
import { DEFAULT_MODEL_NAMESPACE, PI_AI_NAMESPACE } from '../../shared/config/provider-namespaces.js'

const help = `dsh-pi data [command]   ·   /data opens the terminal data center
  summary                                Show database location, size and counts
  sessions [--archived] [--offset N] [query]
  preview ID | label ID [title] | archive ID | unarchive ID
  providers | models                     Show saved routes and default
  provider set NAME --base-url URL --model ID [--api API] [--api-key-env REF] [--input text,image] [--default]
  provider remove NAME --yes
  model set NAME ID [contextWindow] | model default NAME ID | model remove NAME ID --yes
  keys | key set REF --stdin | key remove REF --yes
  backup | backups | verify ID | restore ID --yes | delete-backup ID --yes
  maintain                               Check SQLite, truncate the WAL and remove orphan blobs

Close other instances before CLI route changes or restore. Use dsh-pi --resume ID to open a session.
Backups include SQLite only. Keep the original credentials.key, attachments and blobs/ separately.`

export function dataSummary() {
  const db = openDatabase()
  try {
    const tables = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row => row.name))
    const count = (name: string) => tables.has(name) ? Number(db.prepare(`SELECT count(*) AS n FROM ${name}`).get()!.n) : 0
    return {
      database: join(process.env.DSH_HOME!, 'dsh-pi.sqlite'),
      bytes: Number(db.prepare('PRAGMA page_size').get()!.page_size) * Number(db.prepare('PRAGMA page_count').get()!.page_count),
      sessions: count('sessions'), providers: count('providers'), models: count('models'), credentials: count('credentials'),
      presets: count('model_presets'), backups: listBackups().length,
    }
  } finally { db.close() }
}

export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`
  return size < 1048576 ? `${(size / 1024).toFixed(1)} KiB` : `${(size / 1048576).toFixed(1)} MiB`
}

type Config = Record<string, unknown>
type Route = { provider: string; model: string }

/** Keep provider-specific fields (e.g. costs and modalities) through a model edit. */
export function updateModels(profile: Config, id: string, patch?: Config): Config[] {
  const models: Config[] = Array.isArray(profile.models) ? profile.models : []
  const index = models.findIndex(entry => entry.id === id)
  if (!patch) {
    if (index < 0) throw new Error('Model no longer exists.')
    if (models.length === 1) throw new Error('Remove the provider to delete its last model.')
    return models.filter(entry => entry.id !== id)
  }
  return index < 0 ? [...models, { ...patch, id }] : models.map((entry, i) => i === index ? { ...entry, ...patch, id } : entry)
}

export function assertRemovable(provider: string, model: string | undefined, ...selections: Array<Partial<Route> | undefined>): void {
  if (selections.some(route => route?.provider === provider && (!model || route.model === model))) {
    throw new Error('Switch away from the active or default route before removing it.')
  }
}

function listRoutes() {
  const entries = prepareCatalog()
  const profiles = entries.find(section => section.id === PI_AI_NAMESPACE)?.config.providers as Record<string, Config> | undefined
  const selection = entries.find(section => section.id === DEFAULT_MODEL_NAMESPACE)?.config
  const providers = Object.entries(profiles ?? {}).map(([name, profile]) => ({
    name, api: profile.api, baseURL: profile.baseURL, key: profile.apiKeyEnv,
    models: (Array.isArray(profile.models) ? profile.models : []).map(({ id, contextWindow, maxTokens }) => ({ id, contextWindow, maxTokens })),
  }))
  return { providers, default: selection && { provider: selection.provider, model: selection.model } }
}

function editRoute(kind: string, args: string[]): void {
  const [verb, name, id, option] = args
  if (!name || !/^[a-z0-9][a-z0-9-]*$/u.test(name)) throw new Error('Specify a valid provider name.')
  editCatalog((profiles, selection) => {
    const current = Object.hasOwn(profiles, name) ? profiles[name] : undefined
    if (kind === 'provider' && verb === 'set') {
      const parsed = parseProviderAdd(args.slice(1))
      if ('error' in parsed) throw new Error('Invalid provider options. See dsh-pi data --help.')
      const profile = parsed.profile
      const value = providerSettingsValue(profile)
      profiles[name] = { ...current, ...value, models: updateModels(current ?? {}, profile.model, (value.models as Config[])[0]!) }
      if (profile.asDefault) setDefault(selection, name, profile.model)
      return
    }
    if (!current) throw new Error('Unknown provider.')
    if (kind === 'provider') {
      if (verb !== 'remove' || id !== '--yes' || args.length !== 3) throw new Error(help)
      assertRemovable(name, undefined, selection)
      delete profiles[name]
      return
    }
    if (!id || /[\s\p{Cc}]/u.test(id) || args.length > 4) throw new Error(help)
    if (verb === 'set') {
      const size = Number(option)
      if (option !== undefined && (!Number.isSafeInteger(size) || size <= 0)) throw new Error('Invalid context window.')
      current.models = updateModels(current, id, option === undefined ? {} : { contextWindow: size })
    } else if (verb === 'default' && !option) {
      if (!Array.isArray(current.models) || !current.models.some(model => model.id === id)) throw new Error('Unknown model.')
      setDefault(selection, name, id)
    } else if (verb === 'remove' && option === '--yes') {
      assertRemovable(name, id, selection)
      current.models = updateModels(current, id)
    } else throw new Error(help)
  })
}

function setDefault(selection: Config, provider: string, model: string): void {
  selection.provider = provider
  selection.model = model
  delete selection.reasoningEffort
}

async function readSecret(): Promise<string> {
  if (process.stdin.isTTY) throw new Error('Use /data keys for masked entry or pipe one key on stdin.')
  let value = ''
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) {
    value += chunk
    if (value.length > 65536) throw new Error('Key too long.')
  }
  value = value.trim()
  if (!value || /\p{Cc}/u.test(value)) throw new Error('Expected one non-empty API key on stdin.')
  return value
}

type Exclusive = <T>(action: () => T | Promise<T>) => Promise<T>

function parseSessionsCommand(rawArgs: readonly string[]) {
  let archived = false
  let offset = 0
  const query: string[] = []
  for (let i = 0; i < rawArgs.length; i++) {
    const token = rawArgs[i]
    if (token === '--archived') {
      archived = true
    } else if (token === '--offset') {
      offset = Number(rawArgs[++i])
      if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Invalid offset.')
    } else if (token !== undefined) {
      query.push(token)
    }
  }
  return listHistory({ archived, query: query.join(' '), offset })
}

async function handleKeyCommand(args: readonly string[]): Promise<{ readonly updated: true }> {
  const [, sub, ref, option] = args
  if (args.length !== 4 || !ref) throw new Error(help)
  if (sub === 'set' && option === '--stdin') setStoredKey(ref, await readSecret())
  else if (sub === 'remove' && option === '--yes') removeStoredCredential(ref)
  else throw new Error('Use key set REF --stdin or key remove REF --yes.')
  return { updated: true }
}

async function handleRestoreCommand(id: string, exclusive: Exclusive): Promise<{ readonly restored: string, readonly rollback: string }> {
  return exclusive(async () => {
    const { rollback } = await restoreBackup(id)
    try { prepareCatalog() } catch {
      throw new Error(`Database restored, but the model profile needs repair. Rollback backup: ${rollback.id}`)
    }
    return { restored: id, rollback: rollback.id }
  })
}

export async function dataCommand(args: string[], exclusive: Exclusive): Promise<unknown> {
  const [cmd, id, flag] = args
  switch (cmd) {
    case '--help':
    case 'help':
      return help
    case 'summary':
      if (!id) return dataSummary()
      break
    case 'sessions':
      return parseSessionsCommand(args.slice(1))
    case 'preview':
      if (id && !flag) return previewHistory(id)
      break
    case 'label':
      if (id) { labelHistory(id, args.slice(2).join(' ')); return { id, updated: true } }
      break
    case 'archive':
    case 'unarchive':
      if (id && !flag) { archiveHistory(id, cmd === 'archive'); return { id, archived: cmd === 'archive' } }
      break
    case 'providers':
    case 'models':
      if (!id) {
        const routes = listRoutes()
        return cmd === 'providers'
          ? routes
          : routes.providers.flatMap(route => route.models.map(model => ({
              ...model,
              provider: route.name,
              default: route.name === routes.default?.provider && model.id === routes.default?.model,
            })))
      }
      break
    case 'provider':
    case 'model':
      return exclusive(() => { editRoute(cmd, args.slice(1)); return listRoutes() })
    case 'keys':
      if (!id) return listStoredCredentials()
      break
    case 'key':
      return handleKeyCommand(args)
    case 'backups':
      if (!id) return listBackups()
      break
    case 'backup':
      if (!id) { prepareCatalog(); return createBackup() }
      break
    case 'verify':
      if (id && !flag) return verifyBackup(id)
      break
    case 'delete-backup':
      if (id && flag === '--yes' && args.length === 3) { deleteBackup(id); return { deleted: id } }
      break
    case 'restore':
      if (id && flag === '--yes' && args.length === 3) return handleRestoreCommand(id, exclusive)
      break
    case 'maintain':
      if (!id) return exclusive(() => runMaintenance())
      break
  }
  throw new Error(help)
}
