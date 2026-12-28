/** DSH edits a YAML projection. Index each committed change and recover a missing projection from SQLite. */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import { parseDocument } from 'yaml'
import { openDatabase } from '../../shared/runtime/database.js'
import { isRecord } from '../../shared/contracts/guards.js'
import { checkedDataPath, writeAtomic } from '../../shared/config/data-paths.js'
import { loadProviderConfigFile } from '../../shared/config/provider-config-file.js'
import { getService } from '../../shared/contracts/services.js'
import { DEEPSEEK_NAMESPACE, DEFAULT_MODEL_NAMESPACE, PI_AI_NAMESPACE } from '../../shared/config/provider-namespaces.js'

export const name = 'dsh-pi-catalog'
export const inject = ['profileContext', 'configEditor']
type Config = Record<string, unknown>
type Patch = { id: string; config: Config }
const sections = [PI_AI_NAMESPACE, DEFAULT_MODEL_NAMESPACE, DEEPSEEK_NAMESPACE]

interface ConfigEditorLike {
  readonly documentPath: string
  entries(): readonly { readonly options: { readonly id: string } }[]
  synchronize(entry: unknown): Promise<unknown>
}

function documentAt(file: string) {
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '[]'
  const parsed = parseDocument(text, { prettyErrors: false, customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: (value: string) => ({ __jsExpr: value }) }] })
  if (parsed.errors.length) throw new Error(`Invalid DSH profile patch: ${file}`)
  const doc = parsed.contents === null ? parseDocument('[]') : parsed
  const entries: unknown = doc.toJS()
  if (!Array.isArray(entries)) throw new Error(`Expected a list of DSH patches in ${file}`)
  return { doc, entries: entries.filter((row): row is Patch => row && sections.includes(row.id) && row.config && !row.insert) }
}

/** Secrets belong to credential references. Never copy inline auth or executable YAML into the catalog. */
function validate(config: unknown): void {
  if (Array.isArray(config)) return config.forEach(validate)
  if (!isRecord(config)) return
  for (const [key, value] of Object.entries(config)) {
    if (/^(?:__jsExpr|api[-_]?key|access[-_]?token|authorization|password|secret|token|cookie|x-api-key)$/iu.test(key)
      || (key === 'headers' && isRecord(value) && Object.keys(value).length > 0)) {
      throw new Error('Use static provider settings and apiKeyEnv references. Inline secrets, custom headers and expressions cannot be imported.')
    }
    if (key === 'baseURL' && typeof value === 'string') {
      const url = new URL(value)
      if (url.username || url.password || url.search || url.hash) throw new Error('Provider URLs cannot include credentials, query parameters or fragments.')
    }
    validate(value)
  }
}

function schema(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS catalog_projection (profile TEXT PRIMARY KEY, digest TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS model_settings (id TEXT PRIMARY KEY, config TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS providers (name TEXT PRIMARY KEY, config TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS models (provider TEXT REFERENCES providers(name) ON DELETE CASCADE,
      id TEXT NOT NULL, config TEXT NOT NULL, PRIMARY KEY(provider, id)) STRICT;
    CREATE TABLE IF NOT EXISTS catalog_file_providers (profile TEXT NOT NULL, name TEXT NOT NULL,
      previous TEXT, PRIMARY KEY(profile, name)) STRICT`)
}

function load(db: DatabaseSync): Patch[] {
  const entries = db.prepare('SELECT id, config FROM model_settings').all().map(({ id, config }) => ({
    id: String(id), config: JSON.parse(String(config)) as Config,
  }))
  const pi = entries.find(row => row.id === PI_AI_NAMESPACE)
  if (pi) {
    const providers = Object.create(null) as Record<string, Config>
    for (const row of db.prepare('SELECT name, config FROM providers ORDER BY rowid').iterate()) {
      providers[String(row.name)] = JSON.parse(String(row.config)) as Config
    }
    for (const row of db.prepare('SELECT provider, config FROM models ORDER BY rowid').iterate()) {
      const profile = providers[String(row.provider)]!
      const models = profile.models as unknown[]
      models.push(JSON.parse(String(row.config)))
    }
    pi.config.providers = providers
  }
  for (const row of entries) validate(row.config)
  return entries
}

function store(db: DatabaseSync, entries: Patch[]): void {
  db.exec('DELETE FROM providers; DELETE FROM model_settings')
  const settings = db.prepare('INSERT INTO model_settings VALUES (?, ?)')
  const provider = db.prepare('INSERT INTO providers VALUES (?, ?)')
  const model = db.prepare('INSERT INTO models VALUES (?, ?, ?)')
  for (const [id, config] of new Map(entries.map(entry => [entry.id, entry.config]))) {
    validate(config)
    if (id !== PI_AI_NAMESPACE) {
      settings.run(id, JSON.stringify(config))
      continue
    }
    const { providers, ...options } = config
    settings.run(id, JSON.stringify(options))
    for (const [name, route] of Object.entries(providers ?? {})) {
      if (!isRecord(route)) throw new Error('Invalid provider settings')
      const { models, ...metadata } = route
      provider.run(name, JSON.stringify(models === undefined ? metadata : { ...metadata, models: [] }))
      if (models === undefined) continue
      if (!Array.isArray(models)) throw new Error('Invalid provider model list')
      for (const definition of models) {
        if (!isRecord(definition) || typeof definition.id !== 'string') throw new Error('Missing provider model id')
        model.run(name, definition.id, JSON.stringify(definition))
      }
    }
  }
}

function digest(entries: Patch[]): string {
  return createHash('sha256').update(JSON.stringify(entries.map(({ id, config }) => ({ id, config })))).digest('hex')
}

/** Mark a staged backup so an intervening YAML edit cannot displace the restored routes. */
export function stageCatalogRestore(db: DatabaseSync): void {
  schema(db)
  const patches = load(db)
  for (const patch of patches) {
    if (!sections.includes(patch.id) || !isRecord(patch.config)) throw new Error('Invalid catalog in backup')
  }
  db.exec(`UPDATE catalog_projection SET digest = 'restore';
    INSERT OR REPLACE INTO catalog_projection VALUES ('dsh-pi', 'restore')`)
}

function writeProjection(db: DatabaseSync, profile: string, path: string, result: Patch[]): void {
  const { doc } = documentAt(path)
  const rows = doc.toJS() as Patch[]
  for (let index = rows.length - 1; index >= 0; index--) {
    const row = rows[index]
    if (row && sections.includes(row.id) && row.config && !result.some(entry => entry.id === row.id)) doc.delete(index)
  }
  for (const row of result) {
    const index = (doc.toJS() as Patch[]).findLastIndex(entry => entry?.id === row.id && entry.config)
    if (index < 0) doc.add(row)
    else doc.setIn([index, 'config'], doc.createNode(row.config))
  }
  writeAtomic(path, String(doc))
  const saved = digest(documentAt(path).entries)
  db.prepare('INSERT OR REPLACE INTO catalog_projection VALUES (?, ?)').run(profile, saved)
}

function syncCatalog(db: DatabaseSync, home: string, profile: string): { readonly path: string, readonly result: Patch[] } {
  const path = checkedDataPath(home, join('profiles', profile, 'cordis.patch.yml'))
  const exists = existsSync(path)
  const { entries } = documentAt(path)
  const before = load(db)
  const last = db.prepare('SELECT digest FROM catalog_projection WHERE profile = ?').get(profile)?.digest
  const current = digest(entries)
  // A changed host projection is an edit. Otherwise SQLite owns the data.
  const restore = last === 'restore'
  if (restore) {
    for (const name of ['session_projcache', 'session_projcache.json']) {
      rmSync(checkedDataPath(home, join('storages', name)), { recursive: true, force: true })
    }
  }
  if (restore || !exists || last === current) entries.splice(0, entries.length, ...structuredClone(before))
  const changed = digest(before) !== digest(entries)
  if (changed) store(db, entries)
  let result = changed ? load(db) : before
  if ((restore || !exists || current === last) && current !== digest(result)) {
    writeProjection(db, profile, path, result)
  } else if (current !== last) {
    db.prepare('INSERT OR REPLACE INTO catalog_projection VALUES (?, ?)').run(profile, current)
  }
  result = mergeProviderConfigFile(db, home, profile, path, result)
  return { path, result }
}

/**
 * Layer `~/.dsh-pi/agent/models.yml` providers over the saved catalog. File
 * providers replace their previous injected version while keeping any saved
 * profile fields the file does not mention; removing a file provider restores
 * the profile it shadowed, or deletes a route the file alone created.
 */
function mergeProviderConfigFile(
  db: DatabaseSync,
  home: string,
  profile: string,
  path: string,
  entries: Patch[],
): Patch[] {
  const file = loadProviderConfigFile()
  const previousRows = new Map<string, string | null>()
  for (const row of db.prepare('SELECT name, previous FROM catalog_file_providers WHERE profile = ?').all(profile)) {
    previousRows.set(String(row.name), row.previous === null ? null : String(row.previous))
  }
  const fileProviders = file.providers
  const nextRows = new Map<string, string | null>()
  const merged = structuredClone(entries)
  let pi = merged.find(entry => entry.id === PI_AI_NAMESPACE)
  const hasFile = Object.keys(fileProviders).length > 0
  if ((hasFile || previousRows.size > 0) && pi === undefined) {
    pi = { id: PI_AI_NAMESPACE, config: {} }
    merged.push(pi)
  }
  if (pi !== undefined) {
    const config = pi.config
    const providers = (config['providers'] ??= Object.create(null)) as Record<string, Config>
    for (const [name, previous] of previousRows) {
      if (Object.hasOwn(fileProviders, name)) continue
      if (previous === null) delete providers[name]
      else providers[name] = JSON.parse(previous) as Config
    }
    for (const [name, provider] of Object.entries(fileProviders)) {
      const seen = previousRows.get(name)
      const base = seen !== undefined
        ? seen === null ? {} : JSON.parse(seen) as Config
        : isRecord(providers[name]) ? providers[name] as Config : undefined
      if (seen === undefined) nextRows.set(name, base === undefined ? null : JSON.stringify(base))
      else nextRows.set(name, seen)
      providers[name] = { ...base ?? {}, ...provider }
    }
  }
  if (!isDeepStrictEqual(merged, entries)) {
    store(db, merged)
    const stored = load(db)
    writeProjection(db, profile, path, stored)
    updateFileRows(db, profile, nextRows)
    return stored
  }
  updateFileRows(db, profile, nextRows)
  return entries
}

function updateFileRows(db: DatabaseSync, profile: string, rows: ReadonlyMap<string, string | null>): void {
  db.prepare('DELETE FROM catalog_file_providers WHERE profile = ?').run(profile)
  const insert = db.prepare('INSERT INTO catalog_file_providers (profile, name, previous) VALUES (?, ?, ?)')
  for (const [name, previous] of rows) insert.run(profile, name, previous)
}

/** Offline maintenance runs under the launcher's exclusive installation lock. */
export function editCatalog(change: (providers: Record<string, Config>, selection: Config) => void, profile = 'dsh-pi'): void {
  const home = process.env.DSH_HOME
  if (!home) throw new Error('DSH_HOME is not initialized')
  const db = openDatabase()
  try {
    schema(db)
    db.exec('BEGIN IMMEDIATE')
    const { path, result: entries } = syncCatalog(db, home, profile)
    const section = (id: string): Config => {
      const found = entries.find(row => row.id === id)
      if (found) return found.config
      const config = {}
      entries.push({ id, config })
      return config
    }
    const pi = section(PI_AI_NAMESPACE)
    const providers = (pi.providers ??= Object.create(null)) as Record<string, Config>
    const selection = section(DEFAULT_MODEL_NAMESPACE)
    change(providers, selection)
    store(db, entries.filter(entry => Object.keys(entry.config).length > 0))
    writeProjection(db, profile, path, load(db))
    db.exec('COMMIT')
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  } finally {
    db.close()
  }
}

/** Each host write is atomic. Always read under the writer lock so a slow client cannot resurrect removed routes. */
export function prepareCatalog(profile = 'dsh-pi'): Patch[] {
  const home = process.env.DSH_HOME
  if (!home) throw new Error('DSH_HOME is not initialized')
  const db = openDatabase()
  try {
    schema(db)
    db.exec('BEGIN IMMEDIATE')
    const { result } = syncCatalog(db, home, profile)
    db.exec('COMMIT')
    return result
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  } finally {
    db.close()
  }
}

interface CatalogEntry {
  readonly id: string
  readonly config: Record<string, unknown>
}

interface CatalogSelection {
  readonly provider: string
  readonly model: string
}

/** The complete saved default provider/model selection in prepared catalog entries. */
export function catalogSelection(
  entries: readonly CatalogEntry[],
): CatalogSelection | undefined {
  const config = entries.find(entry => entry.id === DEFAULT_MODEL_NAMESPACE)?.config
  const provider = config?.provider
  const model = config?.model
  return typeof provider === 'string' && provider.trim() !== ''
    && typeof model === 'string' && model.trim() !== ''
    ? { provider, model }
    : undefined
}

export function apply(ctx: Context): void {
  const profile = getService<{ name: string }>(ctx, 'profileContext')?.name
  if (!profile) return
  const logger = (ctx as unknown as { logger?: { warn?: (...args: unknown[]) => void } }).logger
  setTimeout(() => {
    void (async () => {
      const loader = getService<{ await(): Promise<void> }>(ctx, 'loader')
      await loader?.await()
      const editor = getService<ConfigEditorLike>(ctx, 'configEditor')
      const read = (): string | undefined => editor === undefined || !existsSync(editor.documentPath)
        ? undefined
        : readFileSync(editor.documentPath, 'utf8')
      const before = read()
      prepareCatalog(profile)
      if (editor === undefined || before === read()) return
      const entry = editor.entries().find(candidate => candidate.options.id === PI_AI_NAMESPACE)
      if (entry !== undefined) await editor.synchronize(entry)
    })().catch((error: unknown) => {
      logger?.warn?.(`dsh-pi-catalog: profile reload failed: ${error instanceof Error ? error.message : String(error)}`)
    })
  }, 0)
}
