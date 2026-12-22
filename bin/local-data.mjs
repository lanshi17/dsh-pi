import { chmodSync, lstatSync, mkdirSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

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
  return root.split('/').includes('node_modules') || root.split('\\').includes('node_modules')
}

function generalSkillsDir() {
  const configured = process.env.DSH_PI_GENERAL_SKILLS_DIR?.trim()
  if (configured !== undefined && configured !== '') return resolve(configured)
  const hostHome = process.env.HOME?.trim() || process.env.USERPROFILE?.trim() || homedir()
  return resolve(hostHome, '.agents', 'skills')
}

export function localEnvironment(root, hostHome) {
  const home = packaged(root)
    ? privateDirectory(privateDirectory(hostHome, '.dsh-pi'), 'data')
    : privateDirectory(root, 'data')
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
