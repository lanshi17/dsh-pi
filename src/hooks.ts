/**
 * Shell hooks: `.dsh-pi/hooks.json` commands around the agent's lifecycle.
 *
 * oh-my-pi's modern hooks are JS extension modules; the older, portable half
 * is a JSON file of shell commands. dsh-pi runs those commands through DSH's
 * own seams: `agent/created` (session-start), `tools/pre-execute` (pre-tool,
 * exit 2 denies), `tools/result` (post-tool) and `agent/turn-stopping`
 * (turn-end). The hook gets a JSON payload on stdin and `DSH_HOOK_*` env vars.
 *
 * A repository file executes arbitrary shell, so nothing runs until the user
 * trusts the current file hash with `/hooks trust`; editing the file revokes
 * that trust. Hook execution is additionally gated by the `hooks` config flag.
 *
 * @module dsh-pi/hooks
 */

import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { PreToolDecision } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-tools'
import { scrubbedParentEnv } from '@deepseek-ai/dsh-subprocess'
import type { ResolvedConfig } from './config.js'
import type { LoggerLike } from './contracts.js'
import { HOOK_EVENT_NAMES } from './hook-events.js'
import { expandHome } from './rules.js'
import { readTrustFile, sha256Text, writeTrustFile } from './trust-store.js'
import { getService } from './services.js'
import { homeDirectory, messageOf } from './utils.js'

/** Events a hook file may register. */
export const HOOK_EVENTS = HOOK_EVENT_NAMES

/** One hook event name. */
export type HookEvent = (typeof HOOK_EVENTS)[number]

/** Default and maximum command timeout. */
export const HOOK_TIMEOUT_MS = 10_000
export const MAX_HOOK_TIMEOUT_MS = 60_000

/** Longest stdout/stderr kept from one hook. */
export const MAX_HOOK_OUTPUT_CHARS = 64_000

let activeHookTimeoutMs = HOOK_TIMEOUT_MS
let activeHookMaxTimeoutMs = MAX_HOOK_TIMEOUT_MS
let activeHookMaxOutputChars = MAX_HOOK_OUTPUT_CHARS
let activeHookDenyExitCode = 2
let activeHookEvents: ReadonlySet<string> = new Set(HOOK_EVENTS)
let activeHooksTrustPath: string | undefined
let activeProjectHooksPath: string | undefined
let activeUserHooksPath: string | undefined

/** One hook command. */
export interface HookEntry {
  readonly command: string
  /** Tool names the hook applies to; omitted means every tool. */
  readonly match?: readonly string[]
  readonly timeoutMs?: number
}

/** Validated hooks per event. */
export type HooksConfig = { readonly [K in HookEvent]?: readonly HookEntry[] }

/** Parse result: valid hooks plus a human-readable problem list. */
export interface ParsedHooks {
  readonly hooks: HooksConfig
  readonly errors: readonly string[]
}

/** One hook file as loaded from disk. */
export interface HooksFileState {
  readonly path: string
  readonly exists: boolean
  readonly sha256?: string
  readonly hooks: HooksConfig
  readonly errors: readonly string[]
}

/** Result of one hook command. */
export interface HookRunResult {
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
  readonly timedOut: boolean
}

/** Facts one hook payload carries. */
export interface HookPayloadFacts {
  readonly event: HookEvent
  readonly sessionId: string
  readonly cwd: string
  readonly tool?: { readonly name: string; readonly callId: string; readonly arguments: unknown }
  readonly result?: { readonly ok: boolean; readonly text?: string }
  readonly turn?: number
}

/** Project hook file path for one workspace. */
export function hooksFilePath(cwd: string): string {
  if (activeProjectHooksPath === undefined) return join(cwd, '.dsh-pi', 'hooks.json')
  return isAbsolute(activeProjectHooksPath) ? activeProjectHooksPath : join(cwd, activeProjectHooksPath)
}

/** User hook file path. */
export function userHooksFilePath(home: string = homeDirectory()): string {
  return activeUserHooksPath ?? join(home, '.dsh-pi', 'hooks.json')
}

/** Trust record path. */
export function trustFilePath(home: string = homeDirectory()): string {
  return activeHooksTrustPath ?? join(home, '.dsh-pi', 'hooks-trust.json')
}

/** SHA-256 of one text, used to bind trust to file contents. */
export const sha256 = sha256Text

/**
 * Parse one hooks file.
 * @param text - JSON text.
 * @returns validated hooks and any per-entry problems.
 */
export function parseHooksJson(text: string): ParsedHooks {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error: unknown) {
    return { hooks: {}, errors: [`hooks.json is not valid JSON: ${messageOf(error)}`] }
  }
  const record = typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : undefined
  const raw = record?.['hooks']
  if (typeof raw !== 'object' || raw === null) return { hooks: {}, errors: ['hooks.json needs a "hooks" object'] }
  const hooks: { -readonly [K in HookEvent]?: HookEntry[] } = {}
  const errors: string[] = []
  for (const event of HOOK_EVENTS) {
    const value = (raw as Record<string, unknown>)[event]
    if (value === undefined) continue
    if (!Array.isArray(value)) {
      errors.push(`"${event}" must be an array of hook entries`)
      continue
    }
    const entries: HookEntry[] = []
    for (const [index, item] of value.entries()) {
      const entry = parseEntry(item, `${event}[${String(index)}]`, errors)
      if (entry !== undefined) entries.push(entry)
    }
    if (entries.length > 0) hooks[event] = entries
  }
  return { hooks, errors }
}

/** Validate one entry. */
function parseEntry(value: unknown, label: string, errors: string[]): HookEntry | undefined {
  const errorCount = errors.length
  if (typeof value !== 'object' || value === null) {
    errors.push(`${label} must be an object`)
    return undefined
  }
  const record = value as Record<string, unknown>
  const command = record['command']
  if (typeof command !== 'string' || command.trim() === '') {
    errors.push(`${label} needs a non-empty "command"`)
    return undefined
  }
  let match: readonly string[] | undefined
  const rawMatch = record['match']
  if (typeof rawMatch === 'string' && rawMatch.trim() !== '') match = [rawMatch.trim()]
  else if (Array.isArray(rawMatch)) {
    match = rawMatch.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map(item => item.trim())
    if (match.length === 0) {
      errors.push(`${label} "match" is empty; omit it to match every tool`)
      match = undefined
    }
  } else if (rawMatch !== undefined) {
    errors.push(`${label} "match" must be a tool name or an array of names`)
  }
  let timeoutMs = activeHookTimeoutMs
  const rawTimeout = record['timeoutMs']
  if (rawTimeout !== undefined) {
    if (typeof rawTimeout !== 'number' || !Number.isFinite(rawTimeout) || rawTimeout <= 0) {
      errors.push(`${label} "timeoutMs" must be a positive number`)
    } else {
      timeoutMs = Math.min(activeHookMaxTimeoutMs, Math.max(100, Math.round(rawTimeout)))
    }
  }
  // A misconfigured entry is dropped rather than run with defaults: an empty
  // `match` would otherwise widen a tool-specific hook to every tool.
  if (errors.length > errorCount) return undefined
  return { command: command.trim(), ...match === undefined ? {} : { match }, timeoutMs }
}

/**
 * Load one hooks file, tolerating absence and corruption.
 * @param path - absolute hooks file path.
 * @returns the loaded state.
 */
export function loadHooksFile(path: string): HooksFileState {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    return { path, exists: false, hooks: {}, errors: [] }
  }
  const parsed = parseHooksJson(text)
  return { path, exists: true, sha256: sha256(text), hooks: parsed.hooks, errors: parsed.errors }
}

/** Read the trust record. */
export function readTrust(home: string = homeDirectory()): Record<string, string> {
  return readTrustFile(trustFilePath(home))
}

/** Whether one loaded file is trusted as-is. */
export function isFileTrusted(state: HooksFileState, trust: Record<string, string>): boolean {
  return state.exists && state.sha256 !== undefined && trust[state.path] === state.sha256
}

/** Record the current hashes of both hook files. */
export function trustHooks(cwd: string, home: string = homeDirectory()): { readonly trusted: readonly string[], readonly missing: readonly string[] } {
  const trust = readTrust(home)
  const trusted: string[] = []
  const missing: string[] = []
  for (const path of [hooksFilePath(cwd), userHooksFilePath(home)]) {
    const state = loadHooksFile(path)
    if (!state.exists || state.sha256 === undefined) {
      missing.push(path)
      continue
    }
    trust[path] = state.sha256
    trusted.push(path)
  }
  writeTrustFile(trustFilePath(home), trust)
  return { trusted, missing }
}

/** Clear every recorded trust hash. */
export function untrustHooks(home: string = homeDirectory()): void {
  const file = trustFilePath(home)
  if (!existsSync(file)) return
  writeTrustFile(file, {})
}

/** Readiness facts for `/hooks`. */
export interface HooksStatus {
  readonly enabled: boolean
  readonly project: HooksFileState
  readonly user: HooksFileState
  readonly projectTrusted: boolean
  readonly userTrusted: boolean
}

/** Gather the `/hooks` status. */
export function hooksStatus(cwd: string, home: string = homeDirectory(), enabled = isHooksEnabled()): HooksStatus {
  const trust = readTrust(home)
  const project = loadHooksFile(hooksFilePath(cwd))
  const user = loadHooksFile(userHooksFilePath(home))
  return {
    enabled,
    project,
    user,
    projectTrusted: isFileTrusted(project, trust),
    userTrusted: isFileTrusted(user, trust),
  }
}

/** Render the `/hooks` status text. */
export function hooksStatusText(status: HooksStatus): string {
  const describe = (label: string, state: HooksFileState, trusted: boolean): string => {
    if (!state.exists) return `${label.padEnd(8)} ${state.path} · missing`
    const count = Object.values(state.hooks).reduce((sum, entries) => sum + (entries?.length ?? 0), 0)
    const stateText = trusted ? 'trusted' : 'untrusted'
    const errors = state.errors.length === 0 ? '' : ` · ${String(state.errors.length)} problem(s): ${state.errors[0] ?? ''}`
    return `${label.padEnd(8)} ${state.path} · ${stateText} · ${String(count)} hook(s)${errors}`
  }
  return [
    `Hooks: ${status.enabled ? 'enabled' : 'disabled (set hooks: true in the profile patch)'}`,
    describe('project', status.project, status.projectTrusted),
    describe('user', status.user, status.userTrusted),
    '',
    'Trust binds to the file contents: /hooks trust records the current hashes,',
    'and editing a hooks file requires trusting it again. pre-tool hooks deny a',
    'tool call by exiting 2; stdout/stderr becomes the denial reason.',
    'Payload: JSON on stdin (event, sessionId, cwd, tool?, result?, turn?).',
    'Env: DSH_HOOK_EVENT, DSH_HOOK_SESSION, DSH_HOOK_CWD, DSH_HOOK_TOOL.',
  ].join('\n')
}

/** Build the JSON payload one hook receives on stdin. */
export function hookPayload(facts: HookPayloadFacts): string {
  return JSON.stringify({
    event: facts.event,
    sessionId: facts.sessionId,
    cwd: facts.cwd,
    ...facts.tool === undefined ? {} : { tool: facts.tool },
    ...facts.result === undefined ? {} : { result: facts.result },
    ...facts.turn === undefined ? {} : { turn: facts.turn },
    at: new Date().toISOString(),
  })
}

/**
 * Run one hook command with the payload on stdin.
 * @param command - shell command.
 * @param payload - JSON payload.
 * @param cwd - working directory.
 * @param timeoutMs - kill bound.
 * @param extraEnv - hook identity variables.
 * @returns exit status and bounded output.
 */
export function runHookCommand(
  command: string,
  payload: string,
  cwd: string,
  timeoutMs: number,
  extraEnv: Record<string, string>,
): Promise<HookRunResult> {
  return new Promise<HookRunResult>((resolve) => {
    const shell = process.platform === 'win32' ? 'cmd' : 'sh'
    const args = process.platform === 'win32' ? ['/c', command] : ['-c', command]
    const child = spawn(shell, args, {
      cwd,
      env: { ...scrubbedParentEnv(), ...extraEnv },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const append = (current: string, chunk: Buffer): string =>
      current.length >= activeHookMaxOutputChars ? current : (current + chunk.toString('utf8')).slice(0, activeHookMaxOutputChars)
    child.stdout.on('data', (chunk: Buffer) => { stdout = append(stdout, chunk) })
    child.stderr.on('data', (chunk: Buffer) => { stderr = append(stderr, chunk) })
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, Math.min(activeHookMaxTimeoutMs, Math.max(100, timeoutMs)))
    child.on('error', (error: Error) => {
      clearTimeout(timer)
      resolve({ code: null, stdout, stderr: `${stderr}${error.message}`, timedOut })
    })
    child.on('close', (code: number | null) => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr, timedOut })
    })
    // A hook that never reads stdin makes this write fail with EPIPE.
    child.stdin.on('error', () => {})
    child.stdin.end(payload)
  })
}

/** Module-level flag the terminal reads for `/hooks` status. */
let hooksEnabled = false

/** Record whether the bundle installed the hook listeners. */
export function setHooksEnabled(enabled: boolean): void {
  hooksEnabled = enabled
}

/** Whether hooks are enabled in this process. */
export function isHooksEnabled(): boolean {
  return hooksEnabled
}

/** Runtime hook control. */
export interface HooksControl {
  statusText(cwd: string): string
  dispose(): void
}

/** Editable hooks settings exposed to `/settings events`. */
export interface HooksSettingsValues {
  readonly hooks: boolean
  readonly hookEvents: readonly string[]
}

/** Profile config keys the hooks settings panel may persist. */
export interface HooksSettingsPatch {
  readonly hooks?: boolean
  readonly hookEvents?: string[]
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    'dsh-pi/hooks-settings'(): {
      readonly values: HooksSettingsValues
      readonly save: (patch: HooksSettingsPatch) => Promise<void>
    }
  }
}

/** Session facts a hook needs. */
interface HookSessionLike {
  readonly session: { readonly id: unknown; readonly header: { readonly cwd?: string } }
}

/**
 * Install the hook listeners. Nothing runs unless `hooks` is enabled and the
 * file is trusted; every failure is logged, never thrown into the agent.
 * @param ctx - host row activation.
 * @param config - resolved plugin config.
 * @param logger - host logger.
 * @param options - home override for tests.
 * @returns the control surface plus its disposer.
 */
export function registerHooks(
  ctx: Context,
  config: ResolvedConfig,
  logger: LoggerLike,
  options: { readonly home?: string } = {},
): HooksControl {
  const home = options.home ?? homeDirectory()
  activeHookTimeoutMs = config.hookTimeoutMs
  activeHookMaxTimeoutMs = config.hookMaxTimeoutMs
  activeHookMaxOutputChars = config.hookMaxOutputChars
  activeHookDenyExitCode = config.hookDenyExitCode
  activeHookEvents = new Set(config.hookEvents.filter(event => (HOOK_EVENTS as readonly string[]).includes(event)))
  activeHooksTrustPath = config.hooksTrustPath === '' ? undefined : expandHome(config.hooksTrustPath)
  activeProjectHooksPath = config.projectHooksPath === '' ? undefined : config.projectHooksPath
  activeUserHooksPath = config.userHooksPath === '' ? undefined : resolve(expandHome(config.userHooksPath))
  setHooksEnabled(config.hooks)
  if (!config.hooks) return { statusText: cwd => hooksStatusText(hooksStatus(cwd, home, false)), dispose: () => {} }

  const hooksFor = (cwd: string, event: HookEvent, toolName?: string): readonly HookEntry[] => {
    if (!activeHookEvents.has(event)) return []
    const trust = readTrust(home)
    const entries: HookEntry[] = []
    for (const state of [loadHooksFile(hooksFilePath(cwd)), loadHooksFile(userHooksFilePath(home))]) {
      if (!isFileTrusted(state, trust)) continue
      for (const entry of state.hooks[event] ?? []) {
        if (toolName !== undefined && entry.match !== undefined && !entry.match.includes(toolName)) continue
        entries.push(entry)
      }
    }
    return entries
  }

  const runEntries = async (
    entries: readonly HookEntry[],
    payload: string,
    cwd: string,
    event: HookEvent,
    extraEnv: Record<string, string>,
  ): Promise<HookRunResult[]> => {
    const results: HookRunResult[] = []
    for (const entry of entries) {
      try {
        const result = await runHookCommand(entry.command, payload, cwd, entry.timeoutMs ?? activeHookTimeoutMs, {
          DSH_HOOK_EVENT: event,
          DSH_HOOK_CWD: cwd,
          ...extraEnv,
        })
        results.push(result)
        if (result.code !== 0 && result.code !== activeHookDenyExitCode) {
          logger.warn?.(`dsh-pi: ${event} hook exited ${String(result.code ?? 'null')}${result.timedOut ? ' (timed out)' : ''}: ${result.stderr.trim().slice(0, 200)}`)
        }
      } catch (error: unknown) {
        logger.warn?.(`dsh-pi: ${event} hook could not run: ${messageOf(error)}`)
      }
    }
    return results
  }

  const cwdOf = (agent: unknown): string => {
    const candidate = typeof agent === 'object' && agent !== null ? agent as HookSessionLike : undefined
    return candidate?.session.header.cwd ?? process.cwd()
  }
  const sessionIdOf = (agent: unknown): string => {
    const candidate = typeof agent === 'object' && agent !== null ? agent as HookSessionLike : undefined
    return candidate === undefined ? '' : String(candidate.session.id)
  }

  const disposeCreated = ctx.on('agent/created', (payload: { readonly agent?: unknown }): undefined => {
    const cwd = cwdOf(payload.agent)
    const entries = hooksFor(cwd, 'session-start')
    if (entries.length === 0) return undefined
    const body = hookPayload({ event: 'session-start', sessionId: sessionIdOf(payload.agent), cwd })
    void runEntries(entries, body, cwd, 'session-start', { DSH_HOOK_SESSION: sessionIdOf(payload.agent) })
    return undefined
  })

  const disposePre = ctx.on('tools/pre-execute', async (exec, next: () => Promise<PreToolDecision>) => {
    const decision = await next()
    if (decision.kind !== 'allow') return decision
    const cwd = cwdOf(exec.agent)
    const entries = hooksFor(cwd, 'pre-tool', exec.name)
    if (entries.length === 0) return decision
    const body = hookPayload({
      event: 'pre-tool',
      sessionId: sessionIdOf(exec.agent),
      cwd,
      tool: { name: exec.name, callId: String(exec.callId), arguments: exec.arguments },
    })
    const results = await runEntries(entries, body, cwd, 'pre-tool', {
      DSH_HOOK_SESSION: sessionIdOf(exec.agent),
      DSH_HOOK_TOOL: exec.name,
    })
    const denial = results.find(result => result.code === activeHookDenyExitCode)
    if (denial === undefined) return decision
    return {
      kind: 'deny',
      reason: (denial.stderr.trim() || denial.stdout.trim() || `blocked by a ${exec.name} hook`).slice(0, 2_000),
    }
  })

  const disposeResult = ctx.on('tools/result', (exec, result): undefined => {
    const cwd = cwdOf(exec.agent)
    const entries = hooksFor(cwd, 'post-tool', exec.name)
    if (entries.length === 0) return undefined
    const ok = (result as { readonly ok?: boolean }).ok !== false
    const body = hookPayload({
      event: 'post-tool',
      sessionId: sessionIdOf(exec.agent),
      cwd,
      tool: { name: exec.name, callId: String(exec.callId), arguments: exec.arguments },
      result: { ok },
    })
    void runEntries(entries, body, cwd, 'post-tool', {
      DSH_HOOK_SESSION: sessionIdOf(exec.agent),
      DSH_HOOK_TOOL: exec.name,
    })
    return undefined
  })

  const disposeTurn = ctx.on('agent/turn-stopping', (payload: { readonly agent?: unknown; readonly turn?: unknown }): undefined => {
    const cwd = cwdOf(payload.agent)
    const entries = hooksFor(cwd, 'turn-end')
    if (entries.length === 0) return undefined
    const body = hookPayload({
      event: 'turn-end',
      sessionId: sessionIdOf(payload.agent),
      cwd,
      ...typeof payload.turn === 'number' ? { turn: payload.turn } : {},
    })
    void runEntries(entries, body, cwd, 'turn-end', { DSH_HOOK_SESSION: sessionIdOf(payload.agent) })
    return undefined
  })

  return {
    statusText: cwd => hooksStatusText(hooksStatus(cwd, home, true)),
    dispose(): void {
      disposeCreated()
      disposePre()
      disposeResult()
      disposeTurn()
    },
  }
}

/**
 * Register the host-side `dsh-pi/hooks-settings` bridge for `/settings events`.
 * Kept outside registerHooks so a disabled hooks feature installs no host-seam
 * listeners while the settings panel can still enable it.
 */
export function registerHooksSettings(ctx: Context, config: ResolvedConfig): void {
  ctx.on('dsh-pi/hooks-settings', () => ({
    values: {
      hooks: config.hooks,
      hookEvents: [...config.hookEvents],
    },
    save: async (patch: HooksSettingsPatch) => {
      const settings = getService<{
        mutate(ns: string, ops: readonly { op: 'set', path: string[], value: unknown }[]): Promise<void>
      }>(ctx, 'settings')
      if (!settings) throw new Error('Settings service unavailable')
      const ops = Object.entries(patch)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => ({ op: 'set' as const, path: [key], value }))
      if (ops.length === 0) return
      await settings.mutate('dsh-pi', ops)
    },
  }))
}
