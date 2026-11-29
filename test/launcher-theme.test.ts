import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const LAUNCHER = fileURLToPath(new URL('../bin/dsh-pi', import.meta.url))
const WINDOWS = process.platform === 'win32'

interface Launch {
  readonly status: number | null
  readonly env: Record<string, string> | undefined
}

/**
 * Boot the launcher against a fake `dsh` that records its environment. The
 * temp HOME keeps `~/.dsh-tui` and the profile lookup isolated.
 */
function launch(options: { theme?: string; themeFile?: string; env?: Record<string, string> } = {}): Launch {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-launch-'))
  const bin = join(home, 'bin')
  const out = join(home, 'env.json')
  mkdirSync(bin)
  const fakeDsh = join(bin, 'dsh')
  writeFileSync(
    fakeDsh,
    `#!/usr/bin/env node\nrequire('node:fs').writeFileSync(${JSON.stringify(out)}, JSON.stringify(process.env))\n`,
  )
  chmodSync(fakeDsh, 0o755)
  if (options.theme !== undefined) {
    mkdirSync(join(home, '.dsh-tui'))
    writeFileSync(join(home, '.dsh-tui', 'theme.json'), JSON.stringify({ theme: options.theme }))
  }
  if (options.themeFile !== undefined) {
    mkdirSync(join(home, '.dsh-tui'))
    writeFileSync(join(home, '.dsh-tui', 'theme.json'), options.themeFile)
  }
  const childEnv: Record<string, string | undefined> = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    PATH: `${bin}:${process.env.PATH ?? ''}`,
    ...options.env,
  }
  delete childEnv.DSH_TUI_THEME
  Object.assign(childEnv, options.env)
  const result = spawnSync(process.execPath, [LAUNCHER], { encoding: 'utf8', timeout: 30_000, env: childEnv })
  return {
    status: result.status,
    env: existsSync(out) ? (JSON.parse(readFileSync(out, 'utf8')) as Record<string, string>) : undefined,
  }
}

test('the launcher boots the pi brand without pinning a theme', { skip: WINDOWS }, () => {
  const { status, env } = launch()
  assert.equal(status, 0)
  assert.ok(env !== undefined)
  assert.equal(env.DSH_TUI_BRAND, 'pi')
  assert.equal(env.DSH_TUI_NO_LAUNCHPAD, '1')
  assert.equal(env.DSH_TUI_THEME, undefined)
})

test('a persisted /theme choice is passed through so the brand cannot override it', { skip: WINDOWS }, () => {
  const { status, env } = launch({ theme: 'pi' })
  assert.equal(status, 0)
  assert.equal(env?.DSH_TUI_THEME, 'pi')
})

test('an explicit DSH_TUI_THEME wins over the persisted choice', { skip: WINDOWS }, () => {
  const { env } = launch({ theme: 'pi', env: { DSH_TUI_THEME: 'dark' } })
  assert.equal(env?.DSH_TUI_THEME, 'dark')
})

test('an unsafe or malformed persisted theme is ignored', { skip: WINDOWS }, () => {
  assert.equal(launch({ theme: 'not a theme!' }).env?.DSH_TUI_THEME, undefined)
  assert.equal(launch({ themeFile: '{' }).env?.DSH_TUI_THEME, undefined)
})
