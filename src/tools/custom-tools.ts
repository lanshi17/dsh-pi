/**
 * Custom tools: `.dsh-pi/tools/*.js` modules registered through `ctx.tools`.
 *
 * A file default-exports one plain tool object (or an array of them) matching
 * the registry's definition shape — `name`, `description`, `parameters` (JSON
 * Schema), `output.schema`/`output.render`, and `execute`. No host import is
 * needed, so the file runs without resolving the profile's dependency tree.
 *
 * A repository file is arbitrary code, so loading is gated twice: the
 * `customTools` config flag, and a per-file hash recorded by `/tools trust`.
 * Editing a file revokes its trust.
 *
 * @module dsh-pi/custom-tools
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { ResolvedConfig } from '../shared/config/config.js'
import type { LoggerLike, ToolDefinitionLike, ToolsLike } from '../shared/contracts/contracts.js'
import { whenService } from '../shared/contracts/services.js'
import { expandHome } from '../shared/text/rule-text.js'
import { readTrustFile, sha256Text, writeTrustFile } from '../security/trust-store.js'
import { homeDirectory, messageOf } from '../shared/text/utils.js'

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
export function userToolsDir(home: string = homeDirectory()): string {
  return join(home, '.dsh-pi', 'tools')
}

/** Every tool module candidate under both dsh-pi roots. */
function allToolModuleFiles(cwd: string, home: string): ToolFile[] {
  return [
    ...listToolFiles(toolsDir(cwd)),
    ...listToolFiles(userToolsDir(home)),
  ]
}

/** Trust record path for tool modules. */
export function toolsTrustFilePath(home: string = homeDirectory()): string {
  return activeToolsTrustPath ?? join(home, '.dsh-pi', 'tools-trust.json')
}

/** SHA-256 of one module's text. */
export const toolFileHash = sha256Text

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
export function readToolsTrust(home: string = homeDirectory()): Record<string, string> {
  return readTrustFile(toolsTrustFilePath(home))
}

/** Record the current hash of every tool file under both roots. */
export function trustCustomTools(cwd: string, home: string = homeDirectory()): { readonly trusted: readonly string[], readonly missing: readonly string[] } {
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
  writeTrustFile(toolsTrustFilePath(home), trust)
  return { trusted, missing }
}

/** Clear every recorded tool trust hash. */
export function untrustCustomTools(home: string = homeDirectory()): void {
  writeTrustFile(toolsTrustFilePath(home), {})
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
let currentHome = homeDirectory()
let disposers: { readonly file: string, readonly dispose: () => void }[] = []
let registeredNames: string[] = []
let errors: string[] = []
let reloadQueue: Promise<void> = Promise.resolve()
let lifecycleGeneration = 0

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
 * Serializes concurrent calls so dynamic imports cannot interleave disposal and registration.
 * @param nextCwd - session workspace; defaults to the previous one.
 * @returns the resulting status.
 */
export function reloadCustomTools(nextCwd?: string): Promise<CustomToolsStatus> {
  const task = reloadQueue.then(() => runReloadCustomTools(nextCwd))
  reloadQueue = task.then(() => {}, () => {})
  return task
}

async function runReloadCustomTools(nextCwd?: string): Promise<CustomToolsStatus> {
  if (nextCwd !== undefined && nextCwd.trim() !== '') currentCwd = nextCwd
  disposeAll()
  errors = []
  if (!enabled || toolsService === undefined) return customToolsStatus(currentCwd, currentHome)
  const generation = lifecycleGeneration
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
        if (process.versions.bun !== undefined) {
          // Bun's dynamic import cache ignores query strings; its CommonJS
          // loader can be evicted so /tools reload sees the edited module.
          const loader = createRequire(import.meta.url)
          delete loader.cache[file.path]
          const module = loader(file.path) as { default?: unknown, tools?: unknown }
          exported = module.default ?? module.tools
        } else {
          const module = await import(`${pathToFileURL(file.path).href}?v=${hash}`) as { default?: unknown, tools?: unknown }
          exported = module.default ?? module.tools
        }
      } catch (error: unknown) {
        if (generation !== lifecycleGeneration) return customToolsStatus(currentCwd, currentHome)
        errors.push(`${label}: import failed: ${messageOf(error)}`)
        continue
      }
      if (generation !== lifecycleGeneration) return customToolsStatus(currentCwd, currentHome)
      const parsed = parseToolModule(exported)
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
  currentHome = options.home ?? homeDirectory()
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
    lifecycleGeneration++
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
