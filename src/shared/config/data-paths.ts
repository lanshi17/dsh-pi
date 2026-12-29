/** Install-local storage, keyed by the session's workspace rather than process.cwd(). */
import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { isRecord } from '../contracts/guards.js'
import { sessionCwdOf } from '../runtime/session-cwd.js'
import { homeDirectory } from '../text/utils.js'

/** The launcher always sets DSH_HOME. Standalone plugin hosts use their cwd sandbox. */
export function workspaceDataDir(cwd: string, dshHome = process.env['DSH_HOME']): string {
  if (!dshHome) return resolve(cwd, '.dsh-pi')
  const key = createHash('sha256').update(resolve(cwd)).digest('hex')
  return resolve(dshHome, 'workspaces', key)
}

/** Tools can be invoked by a different session than the one that registered them. */
export function cwdFromExec(exec: unknown): string | undefined {
  return isRecord(exec) ? sessionCwdOf(exec['agent']) : undefined
}

function escapes(path: string): boolean {
  return isAbsolute(path) || path === '..' || path.startsWith(`..${sep}`)
}

/** Check the lexical boundary first, then every existing component from the install data root, including dangling links that realpath/exists would miss; resolve just before I/O: a queued history write can outlive its original path. */
export function checkedDataPath(root: string, name: string, anchor = process.env['DSH_HOME'] || root): string {
  const file = resolve(root, name)
  const rel = relative(root, file)
  if (!rel || escapes(rel) || escapes(relative(anchor, root)) || /^~(?:[\\/]|$)|(?:^|[\\/])\.\.(?:[\\/]|$)/u.test(name)) {
    throw new Error(`Path must stay inside the data directory: ${root}`)
  }
  let current = resolve(anchor)
  const parts = relative(current, file).split(sep)
  for (let i = 0; ; i++) {
    const stat = lstatSync(current, { throwIfNoEntry: false })
    if (!stat) break
    if (stat.isSymbolicLink() || (stat.isFile() && stat.nlink > 1)) {
      throw new Error(`Refusing linked data path: ${current}`)
    }
    if (!stat.isDirectory() || i === parts.length) break
    current = join(current, parts[i]!)
  }
  return file
}

/** Resolve both named outputs and generated names inside one workspace's data. */
export function workspaceDataPath(cwd: string, name: string, dshHome: string | undefined = process.env['DSH_HOME']): string {
  const base = workspaceDataDir(cwd, dshHome)
  return checkedDataPath(base, name, dshHome || base)
}

/** Configurable rule and memory stores; user paths are rooted in the launcher's private HOME. */
export function storePath(
  scope: 'project' | 'user',
  cwd: string,
  path: string,
  dshHome: string | undefined = process.env['DSH_HOME'],
  home: string = homeDirectory(),
): string {
  if (!dshHome && isAbsolute(path)) return checkedDataPath(dirname(path), path)
  if (scope === 'project') return workspaceDataPath(cwd, path, dshHome)
  return checkedDataPath(home, path, home)
}

/** Replace a data file without following a link at the destination or temporary file. */
export function writeAtomic(file: string, content: string | Buffer): void {
  const dir = dirname(file)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const temporary = join(dir, `${randomUUID()}.tmp`)
  writeFileSync(temporary, content, { flag: 'wx', mode: 0o600, flush: true })
  try {
    renameSync(temporary, file)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
}
