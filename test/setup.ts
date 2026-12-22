/**
 * Isolate tests from the developer's active dsh-pi runtime environment.
 *
 * Launches from inside dsh-pi export DSH_HOME/HOME/XDG paths pointing at the
 * live installation, and process PWD may be a symlink to the checkout. Tests
 * expect an unset DSH_HOME and writable temporary locations.
 */

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function createRoot(): string {
  const bases = process.platform === 'win32'
    ? [process.env.TEMP, process.env.TMP, tmpdir()]
    : ['/tmp', '/var/tmp', tmpdir()]
  for (const base of bases) {
    if (base === undefined || base === '') continue
    try {
      return mkdtempSync(join(base, 'dsh-pi-test-env-'))
    } catch {
      // Try the next temporary location.
    }
  }
  throw new Error('No writable temporary directory for the test environment')
}

const root = createRoot()
const dirs = {
  home: join(root, 'home'),
  tmp: join(root, 'tmp'),
  cache: join(root, 'cache'),
  config: join(root, 'config'),
  data: join(root, 'data'),
  state: join(root, 'state'),
  run: join(root, 'run'),
}
for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true })

const env = process.env
for (const key of [
  'DSH_HOME',
  'DSH_INSTALL_DIR',
  'DSH_NODE_EXECUTABLE',
  'DSH_PROFILE',
  'DSH_PROFILE_DIR',
  'DSH_SESSION_ID',
  'DSH_SHELL',
  'DSH_AGENTS_HOME',
  'DSH_PI_DATA',
  'DSH_PI_HOST_HOME',
  'DSH_PI_HANDOFF_FILE',
  'DSH_RESUME_SESSION',
  'DSH_PI_GENERAL_SKILLS_DIR',
]) delete env[key]

Object.assign(env, {
  HOME: dirs.home,
  USERPROFILE: dirs.home,
  TMPDIR: dirs.tmp,
  TMP: dirs.tmp,
  TEMP: dirs.tmp,
  SQLITE_TMPDIR: dirs.tmp,
  XDG_CONFIG_HOME: dirs.config,
  XDG_DATA_HOME: dirs.data,
  XDG_STATE_HOME: dirs.state,
  XDG_CACHE_HOME: dirs.cache,
  XDG_RUNTIME_DIR: dirs.run,
  BUN_INSTALL_CACHE_DIR: join(dirs.cache, 'bun'),
  PWD: process.cwd(),
})

process.once('exit', () => {
  rmSync(root, { recursive: true, force: true })
})
