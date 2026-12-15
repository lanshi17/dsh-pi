/**
 * Custom tools: `.dsh-pi/tools/*.js` modules registered through `ctx.tools`.
 *
 * oh-my-pi loads JS extension factories that register tools with `pi.on`/SDK
 * helpers. dsh-pi keeps the same idea inside DSH's extension unit: a file
 * default-exports one plain tool object (or an array of them) matching the
 * registry's definition shape — `name`, `description`, `parameters` (JSON
 * Schema), `output.schema`/`output.render`, and `execute`. No host import is
 * needed, so the file runs without resolving the profile's dependency tree.
 *
 * A repository file is arbitrary code, so loading is gated twice: the
 * `customTools` config flag, and a per-file hash recorded by `/tools trust`.
 * Editing a file revokes its trust.
 *
 * @module dsh-pi/custom-tools
 */

import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { ResolvedConfig } from './config.js'
import type { LoggerLike, ToolDefinitionLike, ToolsLike } from './contracts.js'
import { whenService } from './services.js'
import { expandHome } from './rules.js'

/** Most tool files loaded from both roots. */
export const MAX_TOOL_FILES = 20

/** Largest tool module accepted, in bytes. */
export const MAX_TOOL_FILE_BYTES = 128 * 1024

let activeMaxFiles = MAX_TOOL_FILES
let activeMaxBytes = MAX_TOOL_FILE_BYTES
let activeToolsTrustPath: string | undefined

/** Project tools directory. */
export function toolsDir(cwd: string): string {
  return join(cwd, '.dsh-pi', 'tools')
}

/** User tools directory. */
export function userToolsDir(home: string = homedir()): string {
  return join(home, '.dsh-pi', 'tools')
}

/** Legacy OMP/Pi extension roots, project first. */
export function legacyPiExtensionDirs(cwd: string, home: string = homedir()): readonly string[] {
  return [join(cwd, '.omp', 'extensions'), join(home, '.omp', 'agent', 'extensions')]
}

/**
 * Discover legacy OMP/Pi extension modules under `.omp/extensions` and
 * `~/.omp/agent/extensions`: direct `.js`/`.mjs` files, `<dir>/index.js`, and
 * `package.json` with an `omp`/`pi` manifest declaring `extensions`.
 */
export function listLegacyPiExtensionFiles(
  cwd: string,
  home: string = homedir(),
  limits: { readonly maxFiles?: number; readonly maxBytes?: number } = {},
): ToolFile[] {
  const maxFiles = limits.maxFiles ?? activeMaxFiles
  const maxBytes = limits.maxBytes ?? activeMaxBytes
  const files: ToolFile[] = []
  const seen = new Set<string>()
  const add = (path: string): void => {
    if (files.length >= maxFiles || seen.has(path)) return
    try {
      const stat = statSync(path)
      if (!stat.isFile() || stat.size > maxBytes) return
      seen.add(path)
      files.push({ path, size: stat.size })
    } catch {
      // Unreadable entries are skipped like any other tool candidate.
    }
  }
  const resolveEntry = (base: string, entry: string): string | undefined => {
    const target = resolve(base, entry)
    try {
      const stat = statSync(target)
      if (stat.isFile()) return target
      if (stat.isDirectory()) {
        for (const index of ['index.js', 'index.mjs']) {
          const candidate = join(target, index)
          try { if (statSync(candidate).isFile()) return candidate } catch { /* keep trying */ }
        }
      }
    } catch {
      return undefined
    }
    return undefined
  }
  for (const root of legacyPiExtensionDirs(cwd, home)) {
    let entries: string[]
    try {
      entries = readdirSync(root).sort()
    } catch {
      continue
    }
    for (const entry of entries) {
      if (files.length >= maxFiles) break
      if (entry.startsWith('.')) continue
      const path = join(root, entry)
      let stat
      try { stat = statSync(path) } catch { continue }
      if (stat.isFile()) {
        if (/\.(?:js|mjs)$/u.test(entry)) add(path)
        continue
      }
      if (!stat.isDirectory()) continue
      let manifestEntries: string[] | undefined
      try {
        const manifest = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8')) as Record<string, unknown>
        const declared = manifest['omp'] ?? manifest['pi']
        if (typeof declared === 'object' && declared !== null) {
          const list = (declared as Record<string, unknown>)['extensions']
          if (Array.isArray(list)) manifestEntries = list.filter((item): item is string => typeof item === 'string')
        }
      } catch {
        manifestEntries = undefined
      }
      if (manifestEntries !== undefined && manifestEntries.length > 0) {
        for (const entryPath of manifestEntries) {
          if (files.length >= maxFiles) break
          if (extname(entryPath) === '.ts') continue
          const resolved = resolveEntry(path, entryPath)
          if (resolved !== undefined) add(resolved)
        }
        continue
      }
      for (const index of ['index.js', 'index.mjs']) {
        const candidate = join(path, index)
        try {
          if (statSync(candidate).isFile()) add(candidate)
        } catch { /* no index */ }
      }
    }
  }
  return files
}

/** Every tool module candidate: dsh-pi roots followed by legacy OMP/Pi roots. */
function allToolModuleFiles(cwd: string, home: string): ToolFile[] {
  return [
    ...listToolFiles(toolsDir(cwd)),
    ...listToolFiles(userToolsDir(home)),
    ...listLegacyPiExtensionFiles(cwd, home),
  ]
}

/** Trust record path for tool modules. */
export function toolsTrustFilePath(home: string = homedir()): string {
  return activeToolsTrustPath ?? join(home, '.dsh-pi', 'tools-trust.json')
}

/** SHA-256 of one module's text. */
export function toolFileHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** One module candidate on disk. */
export interface ToolFile {
  readonly path: string
  readonly size: number
}

/**
 * List loadable tool modules under one directory.
 * @param dir - tools directory.
 * @returns sorted `.js`/`.mjs` files within the size cap, capped by count.
 */
export function listToolFiles(
  dir: string,
  limits: { readonly maxFiles?: number; readonly maxBytes?: number } = {},
): ToolFile[] {
  const maxFiles = limits.maxFiles ?? activeMaxFiles
  const maxBytes = limits.maxBytes ?? activeMaxBytes
  let entries: string[]
  try {
    entries = readdirSync(dir).sort()
  } catch {
    return []
  }
  const files: ToolFile[] = []
  for (const entry of entries) {
    if (files.length >= maxFiles) break
    if (!/\.(?:js|mjs)$/u.test(entry)) continue
    const path = join(dir, entry)
    try {
      const stat = statSync(path)
      if (!stat.isFile() || stat.size > maxBytes) continue
      files.push({ path, size: stat.size })
    } catch {
      continue
    }
  }
  return files
}

/** Validation result for one module's exports. */
export interface ParsedToolModule {
  readonly tools: ToolDefinitionLike[]
  readonly errors: readonly string[]
}

/**
 * Validate one module's default export.
 * @param value - exported value: one tool definition or an array.
 * @returns accepted definitions and per-entry errors.
 */
export function parseToolModule(value: unknown): ParsedToolModule {
  const items = Array.isArray(value) ? value : [value]
  const tools: ToolDefinitionLike[] = []
  const errors: string[] = []
  for (const [index, item] of items.entries()) {
    const label = `tool[${String(index)}]`
    if (typeof item !== 'object' || item === null) {
      errors.push(`${label} must be an object`)
      continue
    }
    const record = item as Record<string, unknown>
    const name = record['name']
    if (typeof name !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/u.test(name)) {
      errors.push(`${label} needs a name of 1-64 letters, digits, "_" or "-"`)
      continue
    }
    const description = record['description']
    if (typeof description !== 'string' || description.trim() === '') {
      errors.push(`${label} (${name}) needs a non-empty description`)
      continue
    }
    const parameters = record['parameters']
    if (typeof parameters !== 'object' || parameters === null || Array.isArray(parameters)) {
      errors.push(`${label} (${name}) needs a JSON Schema "parameters" object`)
      continue
    }
    const output = record['output']
    const outputRecord = typeof output === 'object' && output !== null ? output as Record<string, unknown> : undefined
    if (outputRecord === undefined
      || typeof outputRecord['schema'] !== 'object' || outputRecord['schema'] === null
      || typeof outputRecord['render'] !== 'function') {
      errors.push(`${label} (${name}) needs "output.schema" and "output.render"`)
      continue
    }
    const execute = record['execute']
    if (typeof execute !== 'function') {
      errors.push(`${label} (${name}) needs an "execute" function`)
      continue
    }
    tools.push({
      name,
      description,
      parameters: parameters as Record<string, unknown>,
      output: {
        schema: outputRecord['schema'] as Record<string, unknown>,
        render: outputRecord['render'] as (args: unknown, value: unknown) => readonly { readonly type: 'text', readonly text: string }[],
      },
      execute: execute as (args: unknown, exec?: unknown) => Promise<unknown>,
    })
  }
  return { tools, errors }
}

/** Read the tools trust record. */
export function readToolsTrust(home: string = homedir()): Record<string, string> {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(toolsTrustFilePath(home), 'utf8'))
  } catch {
    return {}
  }
  const files = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>)['files'] : undefined
  if (typeof files !== 'object' || files === null) return {}
  const trust: Record<string, string> = {}
  for (const [path, hash] of Object.entries(files as Record<string, unknown>)) {
    if (typeof hash === 'string') trust[path] = hash
  }
  return trust
}

/** Record the current hash of every tool file under both roots. */
export function trustCustomTools(cwd: string, home: string = homedir()): { readonly trusted: readonly string[], readonly missing: readonly string[] } {
  const trust = readToolsTrust(home)
  const trusted: string[] = []
  const missing: string[] = []
  for (const dir of [toolsDir(cwd), userToolsDir(home)]) {
    const files = listToolFiles(dir)
    if (files.length === 0) {
      missing.push(dir)
      continue
    }
    for (const file of files) {
      try {
        trust[file.path] = toolFileHash(readFileSync(file.path, 'utf8'))
        trusted.push(file.path)
      } catch {
        missing.push(file.path)
      }
    }
  }
  for (const file of listLegacyPiExtensionFiles(cwd, home)) {
    try {
      trust[file.path] = toolFileHash(readFileSync(file.path, 'utf8'))
      trusted.push(file.path)
    } catch {
      missing.push(file.path)
    }
  }
  const path = toolsTrustFilePath(home)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify({ version: 1, files: trust }, null, 2)}\n`, 'utf8')
  return { trusted, missing }
}

/** Clear every recorded tool trust hash. */
export function untrustCustomTools(home: string = homedir()): void {
  const path = toolsTrustFilePath(home)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify({ version: 1, files: {} }, null, 2)}\n`, 'utf8')
}

/** Loaded/registration state for `/tools`. */
export interface CustomToolsStatus {
  readonly enabled: boolean
  readonly projectDir: string
  readonly userDir: string
  readonly files: readonly { readonly path: string, readonly trusted: boolean }[]
  readonly registered: readonly string[]
  readonly errors: readonly string[]
}

/** Module-level state shared by the bundle and the terminal row. */
let enabled = false
let toolsService: ToolsLike | undefined
let logger: LoggerLike | undefined
let currentCwd = process.cwd()
let currentHome = homedir()
let disposers: { readonly file: string, readonly dispose: () => void }[] = []
let registeredNames: string[] = []
let errors: string[] = []

/** Whether custom tools are enabled in this process. */
export function customToolsEnabled(): boolean {
  return enabled
}

/** The `/tools` status for one workspace. */
export function customToolsStatus(cwd: string = currentCwd, home: string = currentHome, enabledOverride = enabled): CustomToolsStatus {
  const trust = readToolsTrust(home)
  const files: { path: string, trusted: boolean }[] = []
  for (const dir of [toolsDir(cwd), userToolsDir(home)]) {
    for (const file of listToolFiles(dir)) {
      let trusted = false
      try {
        trusted = trust[file.path] === toolFileHash(readFileSync(file.path, 'utf8'))
      } catch {
        trusted = false
      }
      files.push({ path: file.path, trusted })
    }
  }
  for (const file of listLegacyPiExtensionFiles(cwd, home)) {
    let trusted = false
    try {
      trusted = trust[file.path] === toolFileHash(readFileSync(file.path, 'utf8'))
    } catch {
      trusted = false
    }
    files.push({ path: file.path, trusted })
  }
  return {
    enabled: enabledOverride,
    projectDir: toolsDir(cwd),
    userDir: userToolsDir(home),
    files,
    registered: [...registeredNames],
    errors: [...errors],
  }
}

/** Render the `/tools` status text. */
export function customToolsStatusText(status: CustomToolsStatus): string {
  const files = status.files.length === 0
    ? '  none'
    : status.files.map(file => `  ${file.trusted ? 'trusted  ' : 'untrusted'} ${file.path}`).join('\n')
  return [
    `Custom tools: ${status.enabled ? 'enabled' : 'disabled (set customTools: true in the profile patch)'}`,
    `project dir  ${status.projectDir}`,
    `user dir     ${status.userDir}`,
    'files',
    files,
    `registered   ${status.registered.length === 0 ? 'none' : status.registered.join(', ')}`,
    ...status.errors.length === 0 ? [] : ['errors', ...status.errors.map(error => `  ${error}`)],
    '',
    'Trust binds to the file contents: /tools trust records the current hashes,',
    'and editing a module requires trusting it again. Each module default-exports',
    'one tool object or an array: { name, description, parameters, output: { schema, render }, execute }.',
  ].join('\n')
}

/** Dispose every registration made by the previous load. */
function disposeAll(): void {
  for (const entry of disposers.splice(0)) {
    try {
      entry.dispose()
    } catch (error: unknown) {
      logger?.warn?.(`dsh-pi: custom tool dispose failed for ${entry.file}: ${messageOf(error)}`)
    }
  }
  registeredNames = []
}

/**
 * Load and register every trusted tool module for the workspace.
 * @param nextCwd - session workspace; defaults to the previous one.
 * @returns the resulting status.
 */
export async function reloadCustomTools(nextCwd?: string): Promise<CustomToolsStatus> {
  if (nextCwd !== undefined && nextCwd.trim() !== '') currentCwd = nextCwd
  disposeAll()
  errors = []
  if (!enabled || toolsService === undefined) return customToolsStatus(currentCwd, currentHome)
  const service = toolsService
  const trust = readToolsTrust(currentHome)
  for (const file of allToolModuleFiles(currentCwd, currentHome)) {
    {
      const label = basename(file.path)
      let text: string
      try {
        text = readFileSync(file.path, 'utf8')
      } catch (error: unknown) {
        errors.push(`${label}: unreadable: ${messageOf(error)}`)
        continue
      }
      const hash = toolFileHash(text)
      if (trust[file.path] !== hash) {
        errors.push(`${label}: untrusted (run /tools trust)`)
        continue
      }
      let exported: unknown
      try {
        const module = await import(`${pathToFileURL(file.path).href}?v=${hash}`) as { default?: unknown, tools?: unknown }
        exported = module.default ?? module.tools
      } catch (error: unknown) {
        errors.push(`${label}: import failed: ${messageOf(error)}`)
        continue
      }
      if (isExtensionFactory(exported)) {
        try {
          exported = await collectLegacyPiTools(exported, logger)
        } catch (error: unknown) {
          errors.push(`${label}: extension factory failed: ${messageOf(error)}`)
          continue
        }
      }
      const parsed = parseToolModule(adaptLegacyTools(exported))
      for (const message of parsed.errors) errors.push(`${label}: ${message}`)
      for (const definition of parsed.tools) {
        try {
          const dispose = service.register(definition)
          disposers.push({ file: file.path, dispose })
          registeredNames.push(definition.name)
        } catch (error: unknown) {
          errors.push(`${label} (${definition.name}): ${messageOf(error)}`)
        }
      }
    }
  }
  return customToolsStatus(currentCwd, currentHome)
}

function isExtensionFactory(value: unknown): value is (pi: unknown) => unknown {
  return typeof value === 'function'
}

/**
 * Run one legacy Pi/OMP extension factory with the minimal registration API
 * dsh-pi can honour: `registerTool` definitions become ordinary tool modules;
 * lifecycle hooks and commands have no bridge here and stay inert.
 */
async function collectLegacyPiTools(
  factory: (pi: unknown) => unknown,
  logger: LoggerLike | undefined,
): Promise<unknown[]> {
  const tools: unknown[] = []
  const pi = {
    registerTool: (definition: unknown) => { tools.push(definition) },
    on: () => () => {},
    registerCommand: () => () => {},
    registerFlag: () => {},
    registerProvider: () => {},
    logger: {
      info: () => {},
      debug: () => {},
      warn: (...args: unknown[]) => { logger?.warn?.(args.map(String).join(' ')) },
      error: (...args: unknown[]) => { logger?.warn?.(args.map(String).join(' ')) },
    },
  }
  const returned = await Promise.resolve(factory(pi))
  if (Array.isArray(returned)) tools.push(...returned)
  else if (returned !== undefined) tools.push(returned)
  return tools
}

/** Give legacy tool definitions the output contract DSH expects. */
function adaptLegacyTools(value: unknown): unknown {
  const items = Array.isArray(value) ? value : [value]
  return items.map(item => {
    if (typeof item !== 'object' || item === null) return item
    const record = item as Record<string, unknown>
    if (record['output'] !== undefined || typeof record['execute'] !== 'function') return item
    const original = record['execute'] as (...args: unknown[]) => unknown
    return {
      ...record,
      output: {
        schema: { type: 'string' },
        render: (_args: unknown, result: unknown) => [{
          type: 'text' as const,
          text: typeof result === 'string' ? result : JSON.stringify(result ?? ''),
        }],
      },
      execute: async (args: unknown, exec?: unknown) => {
        const signal = typeof exec === 'object' && exec !== null && 'signal' in exec && exec.signal instanceof AbortSignal
          ? exec.signal
          : undefined
        return original.length >= 3
          ? await original(randomUUID(), args, signal, undefined, exec)
          : await original(args, exec)
      },
    }
  })
}

/**
 * Install the custom-tool loader. Registration waits for `ctx.tools`; a
 * disabled loader touches nothing.
 * @param ctx - host row activation.
 * @param config - resolved plugin config.
 * @param logger - host logger.
 * @param options - home override for tests.
 * @returns a disposer removing every registration.
 */
export function registerCustomTools(
  ctx: Context,
  config: ResolvedConfig,
  loggerLike: LoggerLike,
  options: { readonly home?: string } = {},
): () => void {
  enabled = config.customTools
  logger = loggerLike
  currentHome = options.home ?? homedir()
  activeMaxFiles = config.customToolMaxFiles
  activeMaxBytes = config.customToolMaxBytes
  activeToolsTrustPath = config.toolsTrustPath === '' ? undefined : expandHome(config.toolsTrustPath)
  if (!enabled) return () => {}
  whenService<ToolsLike>(ctx, 'tools', service => {
    toolsService = service
    void reloadCustomTools(currentCwd)
  })
  // The process directory is only a placeholder: the first session decides
  // which project's `.dsh-pi/tools` are loaded.
  ctx.on('agent/created', (payload: { readonly agent?: unknown }): undefined => {
    const cwd = sessionCwdOf(payload.agent)
    if (cwd !== undefined) void reloadCustomTools(cwd)
    return undefined
  })
  return () => {
    disposeAll()
    toolsService = undefined
  }
}

/** The session workspace one agent reports. */
function sessionCwdOf(agent: unknown): string | undefined {
  const record = typeof agent === 'object' && agent !== null ? agent as Record<string, unknown> : undefined
  const session = typeof record?.['session'] === 'object' && record['session'] !== null
    ? record['session'] as Record<string, unknown>
    : undefined
  const header = typeof session?.['header'] === 'object' && session['header'] !== null
    ? session['header'] as Record<string, unknown>
    : undefined
  const cwd = header?.['cwd']
  return typeof cwd === 'string' && cwd.trim() !== '' ? cwd : undefined
}

/** Error text for one thrown value. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
