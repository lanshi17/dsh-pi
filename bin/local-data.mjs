import { chmodSync, constants, cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { copyOffline } from './installation-lock.mjs'

/** Never follow a redirected data directory, including a dangling link. */
export function privateDirectory(parent, name) {
  const dir = join(parent, name)
  try { mkdirSync(dir, { mode: 0o700 }) } catch (error) {
    if (error.code !== 'EEXIST') throw error
    const stat = lstatSync(dir)
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Expected a private directory at ${dir}`)
    if (process.platform !== 'win32' && (stat.mode & 0o077)) chmodSync(dir, 0o700)
  }
  return dir
}

/** Plugin packages can be linked. Mutable state and config files must be local. */
function checkLinks(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isSymbolicLink()) throw new Error(`Refusing redirected program data: ${path}`)
    if (entry.isDirectory() && entry.name !== 'node_modules') checkLinks(path)
  }
}

/** A package manager can replace the entire package tree, including untracked files. */
export function packaged(root) {
  return root.split(sep).includes('node_modules')
}

function directoryExists(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return false
  if (!stat.isDirectory()) throw new Error(`Expected a private directory at ${path}`)
  return true
}

// Copy the database and its committed WAL together while old launchers are excluded.
// Only the private copy is opened for recovery; never checkpoint the source database.
function copyData(source, stage, verifyCredentialKey, ensureDatabaseSchema) {
  const skip = new Set(['cache', 'tmp', 'pnpm', join('dsh', 'dsh-pi.sqlite-shm')])
  const lock = join('dsh', 'state', 'instance.sqlite')
  cpSync(source, stage, {
    recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE,
    filter(path) {
      const name = relative(source, path)
      if (skip.has(name) || name === lock || name.startsWith(`${lock}-`)) return false
      // Package-manager stores and the managed runtime contain package links. Never dereference them.
      if (name.split(sep).includes('node_modules')) return true
      const stat = lstatSync(path)
      if (!stat.isDirectory() && !(stat.isFile() && stat.nlink === 1)) {
        throw new Error(`Refusing linked or special program data: ${path}`)
      }
      return true
    },
  })
  const file = join(stage, 'dsh', 'dsh-pi.sqlite')
  if (lstatSync(file, { throwIfNoEntry: false })) {
    const db = new DatabaseSync(file)
    try {
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY')
      if (db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw new Error('Failed SQLite integrity check')
      verifyCredentialKey(db, join(stage, 'dsh'))
      ensureDatabaseSchema(db, file)
    } finally { db.close() }
  }
}

/** Publish only a complete copy. An existing per-user store always wins over stale package data. */
export async function migrateData(hostHome, source, explicit = false) {
  const parent = privateDirectory(hostHome, '.dsh-pi')
  const destination = join(parent, 'data')
  if (directoryExists(destination)) {
    if (explicit) throw new Error(`Refusing to overwrite ${destination}. Close all instances and move it aside first.`)
    return privateDirectory(parent, 'data')
  }
  if (!directoryExists(source) && !explicit) return privateDirectory(parent, 'data')
  const dsh = join(source, 'dsh')
  if (!directoryExists(dsh)) throw new Error(`Expected a dsh-pi data directory containing dsh/ at ${source}`)
  directoryExists(join(dsh, 'state')) // Reject a redirected lock directory before opening it.
  const { verifyCredentialKey } = await import('../lib/types/sqlite-credentials.js')
  const { ensureDatabaseSchema } = await import('../lib/types/database.js')
  copyOffline(dsh, () => {
    const stage = mkdtempSync(join(parent, '.migrating-'))
    try {
      copyData(source, stage, verifyCredentialKey, ensureDatabaseSchema)
      renameSync(stage, destination)
    } catch (error) {
      rmSync(stage, { recursive: true, force: true })
      throw error
    }
  })
  process.stderr.write(`dsh-pi: copied ${source} to ${destination}; the original was retained.\n`)
  return destination
}

function generalSkillsDir() {
  const configured = process.env.DSH_PI_GENERAL_SKILLS_DIR?.trim()
  if (configured !== undefined && configured !== '') return resolve(configured)
  const hostHome = process.env.HOME?.trim() || process.env.USERPROFILE?.trim() || homedir()
  return resolve(hostHome, '.agents', 'skills')
}

export async function localEnvironment(root, hostHome) {
  const home = packaged(root) ? await migrateData(hostHome, join(root, 'data')) : privateDirectory(root, 'data')
  const dsh = privateDirectory(home, 'dsh')
  const tmp = privateDirectory(home, 'tmp')
  const cache = privateDirectory(home, 'cache')
  const config = privateDirectory(home, 'config')
  const state = privateDirectory(home, 'state')
  const user = privateDirectory(home, '.dsh-pi')
  const profiles = privateDirectory(dsh, 'profiles')
  for (const dir of ['state', 'workspaces', 'attachments', 'storages', 'cache']) privateDirectory(dsh, dir)
  privateDirectory(join(dsh, 'state'), 'dsh-pi-runtime')
  for (const dir of ['npm', 'pnpm', 'corepack', 'bun']) privateDirectory(cache, dir)
  checkLinks(profiles)
  for (const file of readdirSync(user, { withFileTypes: true })) {
    if (file.isSymbolicLink()) throw new Error(`Refusing redirected preference: ${file.name}`)
  }
  const generalSkills = generalSkillsDir()
  Object.assign(process.env, {
    HOME: home, USERPROFILE: home, DSH_HOME: dsh, DSH_AGENTS_HOME: privateDirectory(home, '.agents'),
    DSH_PI_GENERAL_SKILLS_DIR: generalSkills,
    DSH_TELEMETRY_DISABLED: '1', DSH_PI_DATA: home,
    XDG_CONFIG_HOME: config, XDG_DATA_HOME: home, XDG_STATE_HOME: state, XDG_CACHE_HOME: cache,
    APPDATA: config, LOCALAPPDATA: home, TMPDIR: tmp, TEMP: tmp, TMP: tmp, SQLITE_TMPDIR: tmp,
    npm_config_cache: join(cache, 'npm'), npm_config_store_dir: join(cache, 'pnpm'),
    PNPM_HOME: privateDirectory(home, 'pnpm'), COREPACK_HOME: join(cache, 'corepack'),
    BUN_INSTALL_CACHE_DIR: join(cache, 'bun'), NODE_REPL_HISTORY: join(state, 'node_repl_history'),
  })
  for (const key of ['NODE_COMPILE_CACHE', 'NODE_V8_COVERAGE', 'NPM_CONFIG_CACHE', 'NPM_CONFIG_STORE_DIR']) {
    if (process.platform !== 'win32' || key.startsWith('NODE_')) delete process.env[key]
  }
  return dsh
}
