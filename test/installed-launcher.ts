import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

/** A real launcher rooted in the temporary install. No production data-directory override. */
export function installedLauncher(dir: string): string {
  const executable = join(dir, 'bin', 'dsh-pi')
  if (!existsSync(executable)) {
    mkdirSync(dir, { recursive: true })
    cpSync(join(root, 'bin'), join(dir, 'bin'), { recursive: true })
    cpSync(join(root, 'package.json'), join(dir, 'package.json'))
    for (const path of ['lib', 'node_modules', 'omp', 'scripts']) {
      symlinkSync(join(root, path), join(dir, path), process.platform === 'win32' ? 'junction' : 'dir')
    }
  }
  return executable
}

export function installedHome(dir: string) { return join(dir, 'data', 'dsh') }

/** Locate the DSH package behind DSH_PI_DSH or the `dsh` executable on PATH. */
function installedDshPackage(): string {
  const configured = process.env.DSH_PI_DSH
  const bin = configured !== undefined && configured !== '' && existsSync(configured)
    ? configured
    : (() => {
      const lookup = spawnSync('sh', ['-c', 'command -v dsh'], { encoding: 'utf8' })
      if (lookup.status !== 0 || lookup.stdout.trim() === '') throw new Error('cannot locate the installed dsh executable')
      return lookup.stdout.trim().split('\n')[0] ?? ''
    })()
  let directory = dirname(realpathSync(bin))
  for (;;) {
    const manifest = join(directory, 'package.json')
    if (existsSync(manifest)) {
      const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { name?: unknown }
      if (parsed.name === '@deepseek-ai/dsh') return directory
    }
    const parent = dirname(directory)
    if (parent === directory) throw new Error(`cannot locate the @deepseek-ai/dsh package for ${bin}`)
    directory = parent
  }
}

/**
 * Build a private DSH installation whose install anchor contains no
 * `@deepseek-harness-pi/dsh-pi`. DSH resolves bundles from its installation
 * before the profile, so a globally installed copy of dsh-pi would otherwise
 * shadow the checkout these tests are meant to exercise.
 */
export function isolatedDshEnv(dir: string, options: { shadowBundle?: string } = {}): { DSH_PI_DSH: string, PATH: string } {
  const runtime = join(dir, 'isolated-dsh')
  const pkg = join(runtime, 'node_modules', '@deepseek-ai', 'dsh')
  const script = join(pkg, 'lib', 'bin.js')
  if (!existsSync(script)) {
    const source = installedDshPackage()
    const globalModules = dirname(dirname(source))
    const modules = join(runtime, 'node_modules')
    mkdirSync(join(modules, '@deepseek-ai'), { recursive: true })
    for (const entry of readdirSync(globalModules, { withFileTypes: true })) {
      if (entry.name === '@deepseek-ai' || entry.name === '@deepseek-harness-pi' || entry.name.startsWith('.')) continue
      symlinkSync(join(globalModules, entry.name), join(modules, entry.name))
    }
    for (const entry of readdirSync(join(globalModules, '@deepseek-ai'))) {
      if (entry === 'dsh') continue
      symlinkSync(join(globalModules, '@deepseek-ai', entry), join(modules, '@deepseek-ai', entry))
    }
    mkdirSync(join(pkg, 'lib'), { recursive: true })
    cpSync(join(source, 'lib'), join(pkg, 'lib'), { recursive: true })
    cpSync(join(source, 'package.json'), join(pkg, 'package.json'))
    if (existsSync(join(source, 'node_modules'))) symlinkSync(join(source, 'node_modules'), join(pkg, 'node_modules'))
    chmodSync(script, 0o755)
    mkdirSync(join(runtime, 'bin'), { recursive: true })
    symlinkSync(script, join(runtime, 'bin', 'dsh'))
  }
  if (options.shadowBundle !== undefined) {
    const scope = join(runtime, 'node_modules', '@deepseek-harness-pi')
    mkdirSync(scope, { recursive: true })
    const shadow = join(scope, 'dsh-pi')
    if (!existsSync(shadow)) symlinkSync(options.shadowBundle, shadow, process.platform === 'win32' ? 'junction' : 'dir')
  }
  return { DSH_PI_DSH: script, PATH: `${join(runtime, 'bin')}:${process.env.PATH ?? ''}` }
}
