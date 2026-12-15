import { cpSync, existsSync, mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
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
