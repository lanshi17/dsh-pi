import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkedDataPath, workspaceDataDir } from '../lib/types/data-paths.js'
import { importSessions } from '../lib/types/sqlite-sessions.js'
import { importCredentials } from '../lib/types/sqlite-credentials.js'
import { prepareCatalog } from '../lib/types/sqlite-catalog.js'
import { importPresets } from '../lib/types/terminal/chat/model-options.js'
import { PromptHistory } from '../lib/types/terminal/chat/prompt-history.js'

// Use the exact JSONL format reader and credential parser bundled with the selected host.
function legacyModules(command) {
  const executable = isAbsolute(command) ? command : process.env.PATH.split(delimiter)
    .map(dir => join(dir, process.platform === 'win32' ? `${command}.cmd` : command)).find(file => existsSync(file))
  if (!executable) throw new Error('Install DSH before importing old data.')
  const host = createRequire(realpathSync(executable))
  const base = createRequire(host.resolve('@deepseek-ai/dsh-base'))
  return name => import(pathToFileURL(base.resolve(`@deepseek-ai/${name}`)).href)
}

function copyMissing(source, dest, root) {
  const info = lstatSync(source, { throwIfNoEntry: false })
  if (!info) return 0
  checkedDataPath(root, dest, root)
  if (info.isDirectory()) {
    const nested = relative(realpathSync(source), dest)
    if (!isAbsolute(nested) && nested !== '..' && !nested.startsWith(`..${sep}`)) throw new Error('Import source overlaps destination')
    let count = 0
    for (const child of readdirSync(source)) count += copyMissing(join(source, child), join(dest, child), root)
    return count
  }
  if (!info.isFile()) throw new Error(`Cannot import linked or special file: ${source}`)
  const dir = dirname(dest)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (existsSync(dest)) return 0
  const temporary = join(dir, `.import-${randomUUID()}.tmp`)
  try {
    copyFileSync(source, temporary)
    linkSync(temporary, dest)
    return 1
  } catch (error) {
    if (error.code === 'EEXIST') return 0
    throw error
  } finally {
    rmSync(temporary, { force: true })
  }
}

async function migrateSessions(load, root) {
  const { Context } = await load('cordis')
  const reader = await load('dsh-session-persistence-jsonl')
  const ctx = new Context()
  try {
    const plain = readdirSync(root, { recursive: true }).some(file => /session\.v\d+\.jsonl$/u.test(file))
    await ctx.plugin(reader, { root, compression: plain ? 'none' : 'zstd' })
    return await importSessions(ctx.sessionPersistence)
  } finally {
    await ctx.fiber.dispose()
  }
}

export async function importData(args, command) {
  const [old, preferences, workspace] = args.map(path => realpathSync(path))
  const root = process.env.HOME
  const home = process.env.DSH_HOME
  if (old === home || !lstatSync(old).isDirectory()) throw new Error('Specify a different, existing DSH home to import.')
  const source = join(old, 'sessions')
  const credentials = join(old, '.credentials.yaml')
  const summary = { files: 0, credentials: 0, presets: 0 }
  if (existsSync(credentials)) {
    const parser = await legacyModules(command)('dsh-credentials-local')
    const text = readFileSync(credentials, 'utf8')
    let document
    try {
      document = parser.parseCredentialsDocument(parser.renderFlatLayoutMigration(text) ?? text, credentials)
      if (document.ignoredKeys.length) throw new Error()
    } catch {
      throw new Error('Invalid or unsupported legacy credential document. Original left unchanged.')
    }
    summary.credentials = importCredentials(document)
  }
  summary.sections = prepareCatalog('dsh-pi', old).length
  summary.files += copyMissing(join(old, 'attachments'), join(home, 'attachments'), root)
  if (existsSync(source)) summary.sessions = await migrateSessions(legacyModules(command), source)
  if (preferences) {
    const presets = join(preferences, 'model-presets.json')
    if (existsSync(presets)) summary.presets = importPresets(JSON.parse(readFileSync(presets, 'utf8')))
    for (const file of ['settings.json', 'pins.json', 'pricing.json', 'rules.md', 'memory.jsonl', 'recordings', 'bg']) {
      summary.files += copyMissing(join(preferences, file), join(root, '.dsh-pi', file), root)
    }
  }
  if (workspace) {
    const prompts = join(workspace, '.dsh-pi', 'history.jsonl')
    if (existsSync(prompts)) {
      const history = new PromptHistory(workspace)
      try { summary.prompts = history.importLegacy(readFileSync(prompts, 'utf8')) } finally { history.close() }
    }
    for (const file of ['rules.md', 'memory.jsonl', 'exports', 'notes.md', 'handoff.md']) {
      summary.files += copyMissing(join(workspace, '.dsh-pi', file), join(workspaceDataDir(resolve(workspace)), file), root)
    }
  }
  return summary
}
