import { isRecord } from '../contracts/guards.js'

/** Extract the session workspace from an agent or prompt-assembly context. */
export function sessionCwdOf(value: unknown): string | undefined {
  try {
    if (!isRecord(value)) return undefined
    const session = value['session']
    if (!isRecord(session)) return undefined
    const header = session['header']
    if (!isRecord(header)) return undefined
    const cwd = header['cwd']
    return typeof cwd === 'string' && cwd.trim() !== '' ? cwd : undefined
  } catch {
    return undefined
  }
}

/** Session workspace, falling back to the process directory. */
export function sessionCwd(value: unknown, cwd: string = process.cwd()): string {
  return sessionCwdOf(value) ?? cwd
}
