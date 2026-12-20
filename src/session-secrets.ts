import { randomBytes } from 'node:crypto'
import { replaceSecrets, type SecretKind } from './secrets.js'

/** Metadata shown by `/secrets`; values never leave the in-memory vault. */
export interface SessionSecretInfo {
  readonly ref: string
  readonly kind: SecretKind
  readonly createdAt: number
  readonly name?: string
}

interface StoredSecret {
  readonly value: string
  readonly kind: SecretKind
  readonly createdAt: number
  readonly name?: string
}

interface SessionVault {
  readonly entries: Map<string, StoredSecret>
  readonly refs: Map<string, string>
}

const DEFAULT_SESSION = 'default'
const NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/u
const vaults = new Map<string, SessionVault>()

function getVault(sessionId: string): SessionVault {
  let vault = vaults.get(sessionId)
  if (vault === undefined) {
    vault = { entries: new Map(), refs: new Map() }
    vaults.set(sessionId, vault)
  }
  return vault
}

function createRef(sessionId: string): string {
  for (;;) {
    const ref = `DSH_CHAT_${randomBytes(8).toString('hex').toUpperCase()}`
    if (!vaults.get(sessionId)?.entries.has(ref)) return ref
  }
}

/** Whether a temporary variable name uses the conventional identifier grammar. */
export function isSessionSecretName(name: string): boolean {
  return NAME_PATTERN.test(name)
}

function normalizeName(name: string | undefined): string | undefined {
  if (name === undefined) return undefined
  if (typeof name !== 'string') throw new TypeError('Invalid temporary variable name.')
  const trimmed = name.trim()
  if (trimmed === '') return undefined
  if (!isSessionSecretName(trimmed)) throw new TypeError('Invalid temporary variable name.')
  return trimmed
}

function info(ref: string, stored: StoredSecret): SessionSecretInfo {
  return {
    ref, kind: stored.kind, createdAt: stored.createdAt,
    ...stored.name === undefined ? {} : { name: stored.name },
  }
}

function storeValue(
  sessionId: string,
  value: string,
  kind: SecretKind,
  rawName?: string,
): SessionSecretInfo {
  const vault = getVault(sessionId)
  const name = normalizeName(rawName)
  const existing = vault.refs.get(value)
  if (existing !== undefined) {
    const stored = vault.entries.get(existing)!
    if (name === undefined || stored.name === name) return info(existing, stored)
    if (stored.name !== undefined) throw new TypeError('Temporary variable name conflict.')
    for (const [ref, entry] of vault.entries) {
      if (ref !== existing && entry.name === name) throw new TypeError('Temporary variable name conflict.')
    }
    const renamed = { ...stored, name }
    vault.entries.set(existing, renamed)
    return info(existing, renamed)
  }
  if (name !== undefined) {
    for (const [ref, stored] of vault.entries) {
      if (stored.name !== name) continue
      vault.entries.delete(ref)
      if (vault.refs.get(stored.value) === ref) vault.refs.delete(stored.value)
      break
    }
  }
  const ref = createRef(sessionId)
  const createdAt = Date.now()
  vault.refs.set(value, ref)
  const stored: StoredSecret = { value, kind, createdAt, ...name === undefined ? {} : { name } }
  vault.entries.set(ref, stored)
  return info(ref, stored)
}

/**
 * Replace recognized secrets with opaque references and retain their values
 * only in memory for the current session. Never touches the durable credential
 * store or environment-backed provider keys.
 */
export function protectChatText(text: string, sessionId: string = DEFAULT_SESSION): string {
  return replaceSecrets(text, (value, kind) => `[secret ${storeValue(sessionId, value, kind).ref}]`)
}

/**
 * Temporarily store one manually entered secret for the current session.
 * @throws TypeError for empty or control-bearing values without echo.
 */
export function addSessionSecret(
  value: string,
  sessionId: string = DEFAULT_SESSION,
  name?: string,
): SessionSecretInfo {
  if (typeof value !== 'string' || !value.trim() || /\p{Cc}/u.test(value)) {
    throw new TypeError('Expected a non-empty, single-line secret.')
  }
  return storeValue(sessionId, value, 'credential', name)
}

/** List metadata for the current session, oldest first. */
export function listSessionSecrets(sessionId: string = DEFAULT_SESSION): readonly SessionSecretInfo[] {
  const vault = vaults.get(sessionId)
  if (vault === undefined) return []
  return [...vault.entries].map(([ref, entry]) => info(ref, entry))
}

/** Remove one session secret by reference or optional variable name. */
export function removeSessionSecret(target: string, sessionId: string = DEFAULT_SESSION): boolean {
  const vault = vaults.get(sessionId)
  if (vault === undefined) return false
  let ref = vault.entries.has(target) ? target : undefined
  if (ref === undefined) {
    for (const [candidate, entry] of vault.entries) {
      if (entry.name === target) {
        ref = candidate
        break
      }
    }
  }
  if (ref === undefined) return false
  const stored = vault.entries.get(ref)!
  vault.entries.delete(ref)
  if (vault.refs.get(stored.value) === ref) vault.refs.delete(stored.value)
  return true
}

/** Drop every temporary secret for one session. */
export function clearSessionSecrets(sessionId: string = DEFAULT_SESSION): void {
  vaults.delete(sessionId)
}

/** Resolve a reference within its own session; references are never expanded automatically. */
export function resolveSessionSecret(ref: string, sessionId: string = DEFAULT_SESSION): string | undefined {
  return vaults.get(sessionId)?.entries.get(ref)?.value
}

/**
 * Named session secrets exported as environment variables for child processes.
 * Unnamed secrets stay private to the masked password prompt.
 */
export function sessionSecretEnvironment(sessionId: string = DEFAULT_SESSION): Record<string, string> {
  const vault = vaults.get(sessionId)
  if (vault === undefined) return {}
  const entries: [string, string][] = []
  for (const stored of vault.entries.values()) {
    if (stored.name !== undefined) entries.push([stored.name, stored.value])
  }
  return Object.fromEntries(entries)
}

/** Variable names (never values) a session makes available to its shell children. */
export function sessionSecretVariableNames(sessionId: string = DEFAULT_SESSION): string[] {
  const vault = vaults.get(sessionId)
  if (vault === undefined) return []
  return [...vault.entries.values()].flatMap(stored => stored.name === undefined ? [] : [stored.name])
}

/**
 * Model-facing guidance for the current session's named secret variables.
 * Lists variable names only so the model can reference shell environment
 * variables without receiving their values.
 */
export function formatSessionSecretVariables(sessionId: string | undefined): string {
  if (sessionId === undefined) return ''
  const names = sessionSecretVariableNames(sessionId)
  if (names.length === 0) return ''
  const variables = names.map(name => `\`$${name}\``).join(', ')
  return `Session secret variables available in your shell tool child environments: ${variables}. `
    + 'Use them directly in your own shell tool commands as `$NAME`; do not ask the user to run a `!` command for these variables. '
    + 'Their values are injected into shell child environments only; reference them by variable name and never print or echo them.'
}
