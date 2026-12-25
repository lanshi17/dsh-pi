/**
 * Evolution target discovery, base snapshots and safe file helpers for
 * system prompts, prompt commands and skill library bundles.
 *
 * @module dsh-pi/evolution/targets
 */

import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { ResolvedConfig } from '../shared/config/config.js'
import { loadPromptCommandsDetailed } from '../tools/custom-commands.js'
import { writeAtomic } from '../shared/config/data-paths.js'
import { loadPrompt, listBuiltinPromptNames, promptOverlayDirs, resolvePromptAsset } from '../shared/text/prompts.js'
import { homeDirectory } from '../shared/text/utils.js'
import { expandHomePath } from './skill-registry.js'
import {
  PROMPT_CANDIDATE_FILE,
  type EvolutionScope,
  type EvolutionTarget,
  type EvolutionTargetKind,
} from './types.js'

/** Soft logger used while listing prompt commands for targets. */
const QUIET_LOGGER = Object.freeze({ warn: () => {} })

/** Limits for one candidate bundle or base snapshot. */
export interface EvolutionFileLimits {
  readonly maxFiles: number
  readonly maxBytes: number
  readonly maxFileBytes: number
}

/** Build file limits from resolved plugin config. */
export function fileLimits(config: ResolvedConfig): EvolutionFileLimits {
  return {
    maxFiles: config.evolutionMaxFiles,
    maxBytes: config.evolutionMaxBytes,
    maxFileBytes: config.evolutionMaxFileBytes,
  }
}

/** Shared library root used when `evolutionSkillsRoot` is empty. */
function sharedSkillsRoot(): string {
  const configured = process.env['DSH_PI_GENERAL_SKILLS_DIR']?.trim()
  if (configured !== undefined && configured !== '') return resolve(expandHomePath(configured))
  return resolve(homeDirectory(), '.agents', 'skills')
}

/** Skill roots with precedence order: workspace first, then shared. */
export function skillRoots(config: ResolvedConfig, cwd: string): readonly { readonly scope: EvolutionScope; readonly root: string }[] {
  const configured = config.evolutionSkillsRoot.trim()
  if (configured !== '') {
    const root = isAbsolute(expandHomePath(configured)) ? expandHomePath(configured) : resolve(cwd, expandHomePath(configured))
    return [{ scope: 'user', root }]
  }
  const seen = new Set<string>()
  const roots: { scope: EvolutionScope; root: string }[] = []
  for (const entry of [
    { scope: 'project' as const, root: resolve(cwd, '.agents', 'skills') },
    { scope: 'user' as const, root: sharedSkillsRoot() },
  ]) {
    const canonical = resolve(entry.root)
    if (seen.has(canonical) || !existsSync(canonical)) continue
    seen.add(canonical)
    roots.push(entry)
  }
  return roots
}

function safeStat(path: string): ReturnType<typeof lstatSync> | undefined {
  try {
    return lstatSync(path)
  } catch {
    return undefined
  }
}

function readSkillDescription(directory: string): string {
  let head: string
  try {
    head = readFileSync(join(directory, 'SKILL.md'), 'utf8').slice(0, 4_000)
  } catch {
    return 'skill'
  }
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(head)
  const description = frontmatter === null ? undefined : /^description:\s*(.+)$/mu.exec(frontmatter[1] ?? '')?.[1]
  const text = description?.trim().replace(/^['"]|['"]$/gu, '')
  return text === undefined || text === '' ? 'skill' : text.slice(0, 120)
}

function listSkillTargets(config: ResolvedConfig, cwd: string): EvolutionTarget[] {
  const targets: EvolutionTarget[] = []
  const claimed = new Set<string>()
  for (const lane of skillRoots(config, cwd)) {
    let entries: readonly import('node:fs').Dirent[]
    try {
      entries = readdirSync(lane.root, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of [...entries].sort((left, right) => left.name.localeCompare(right.name))) {
      if (entry.name.startsWith('.') || claimed.has(entry.name)) continue
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
      const directory = join(lane.root, entry.name)
      const stat = safeStat(directory)
      if (stat === undefined) continue
      if (!stat.isDirectory()) continue
      if (!existsSync(join(directory, 'SKILL.md'))) continue
      claimed.add(entry.name)
      targets.push({
        id: `skill:${entry.name}`,
        kind: 'skill',
        name: entry.name,
        scope: lane.scope,
        path: directory,
        description: readSkillDescription(directory),
      })
    }
  }
  return targets
}

/**
 * List every target the service can evolve.
 * @param config - resolved plugin config.
 * @param cwd - session workspace.
 * @returns deterministic target list.
 */
export function listEvolutionTargets(config: ResolvedConfig, cwd: string): readonly EvolutionTarget[] {
  const targets: EvolutionTarget[] = []
  const overlays = promptOverlayDirs(config, cwd)
  for (const name of listBuiltinPromptNames()) {
    const asset = resolvePromptAsset(name, overlays)
    if (asset === undefined) continue
    const scope: EvolutionScope = asset.source === 'user' ? 'user' : 'project'
    const source = asset.source === 'project'
      ? 'project override'
      : asset.source === 'user' ? 'user override' : 'packaged'
    targets.push({
      id: `prompt:${name}`,
      kind: 'prompt',
      name,
      scope,
      ...(asset.path === undefined ? {} : { path: asset.path }),
      description: `system prompt · ${source}`,
    })
  }
  const commands = loadPromptCommandsDetailed(config, QUIET_LOGGER, cwd).items
  for (const command of commands) {
    targets.push({
      id: `command:${command.scope}:${command.name}`,
      kind: 'command',
      name: command.name,
      scope: command.scope,
      path: command.path,
      description: `prompt command /${command.command}`,
    })
  }
  targets.push(...listSkillTargets(config, cwd))
  return Object.freeze(targets)
}

/**
 * Resolve one target id.
 * @param config - resolved plugin config.
 * @param cwd - session workspace.
 * @param id - `prompt:<name>`, `command:<scope>:<name>` or `skill:<name>`.
 * @returns the matching target.
 * @throws with close ids when no target matches.
 */
export function resolveEvolutionTarget(config: ResolvedConfig, cwd: string, id: string): EvolutionTarget {
  const target = listEvolutionTargets(config, cwd).find(item => item.id === id)
  if (target !== undefined) return target
  const available = listEvolutionTargets(config, cwd).slice(0, 12).map(item => item.id)
  const hint = available.length === 0 ? 'no targets are discoverable' : `available: ${available.join(', ')}`
  throw new Error(`unknown evolution target ${JSON.stringify(id)} (${hint})`)
}

function readTextFile(path: string): string {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    throw new Error(`could not read ${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function skillBundleDirectory(target: EvolutionTarget): string {
  if (target.path === undefined) throw new Error(`skill target ${target.id} has no directory`)
  const stat = safeStat(target.path)
  if (stat === undefined || !stat.isDirectory()) throw new Error(`skill target ${target.id} directory is missing: ${target.path}`)
  if (stat.isSymbolicLink()) throw new Error(`refusing to evolve symlinked skill directory ${target.path}`)
  return target.path
}

/**
 * Read a skill directory's text bundle within limits.
 * @param directory - skill root directory.
 * @param limits - count and byte caps.
 * @returns relative POSIX path to UTF-8 content.
 */
export function readSkillFiles(directory: string, limits: EvolutionFileLimits): Record<string, string> {
  const files: Record<string, string> = {}
  let totalBytes = 0
  const walk = (current: string): void => {
    let entries: readonly import('node:fs').Dirent[]
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch (error) {
      throw new Error(`could not read skill directory ${current}: ${error instanceof Error ? error.message : String(error)}`)
    }
    for (const entry of [...entries].sort((left, right) => left.name.localeCompare(right.name))) {
      if (entry.name.startsWith('.')) continue
      const full = join(current, entry.name)
      const stat = safeStat(full)
      if (stat === undefined) continue
      if (stat.isSymbolicLink()) continue
      if (stat.isDirectory()) {
        walk(full)
        continue
      }
      if (!stat.isFile()) continue
      const relativePath = relative(directory, full).split(sep).join('/')
      if (Buffer.byteLength(relativePath, 'utf8') > 512) throw new Error(`skill file path is too long: ${relativePath}`)
      if (stat.size > limits.maxFileBytes) {
        throw new Error(`skill file ${relativePath} is ${String(stat.size)} bytes, above the ${String(limits.maxFileBytes)}-byte limit`)
      }
      const bytes = readFileSync(full)
      if (bytes.includes(0)) {
        throw new Error(`skill file ${relativePath} is binary; the evolution optimizer protocol supports UTF-8 text bundles only`)
      }
      const content = bytes.toString('utf8')
      if (content.includes('\uFFFD')) {
        throw new Error(`skill file ${relativePath} is not valid UTF-8; the evolution optimizer protocol supports UTF-8 text bundles only`)
      }
      if (Object.keys(files).length >= limits.maxFiles) {
        throw new Error(`skill bundle ${directory} has more than ${String(limits.maxFiles)} text files`)
      }
      totalBytes += bytes.length
      if (totalBytes > limits.maxBytes) {
        throw new Error(`skill bundle ${directory} exceeds the ${String(limits.maxBytes)}-byte limit`)
      }
      files[relativePath] = content
    }
  }
  walk(directory)
  return files
}

/**
 * Snapshot the base content for one target.
 * @param target - discovered target.
 * @param config - resolved plugin config.
 * @param cwd - session workspace.
 * @returns candidate-shaped file map.
 */
export function readTargetBaseFiles(target: EvolutionTarget, config: ResolvedConfig, cwd: string): Record<string, string> {
  if (target.kind === 'prompt') {
    const asset = resolvePromptAsset(target.name, promptOverlayDirs(config, cwd))
    if (asset === undefined) throw new Error(`prompt asset prompts/${target.name}.md is missing`)
    return { [PROMPT_CANDIDATE_FILE]: asset.content }
  }
  if (target.kind === 'command') {
    if (target.path === undefined) throw new Error(`prompt command target ${target.id} has no file`)
    return { [PROMPT_CANDIDATE_FILE]: readTextFile(target.path) }
  }
  const files = readSkillFiles(skillBundleDirectory(target), fileLimits(config))
  if (!('SKILL.md' in files)) throw new Error(`skill ${target.name} has no readable SKILL.md`)
  return files
}

/** Validate a relative POSIX file path for a candidate bundle. */
export function isSafeRelativeFile(path: string): boolean {
  if (path === '' || path.length > 512 || path.startsWith('/') || path.includes('\\') || /[\u0000-\u001f\u007f]/u.test(path)) return false
  const segments = path.split('/')
  if (segments.some(segment => segment === '' || segment === '.' || segment === '..')) return false
  return !/^[A-Za-z]:/u.test(path)
}

/**
 * Validate and normalize a proposed file map for one target kind.
 * @param kind - target kind.
 * @param raw - proposal files value.
 * @param limits - caps from config.
 * @returns normalized file map.
 */
export function validateCandidateFiles(
  kind: EvolutionTargetKind,
  raw: unknown,
  limits: EvolutionFileLimits,
): Record<string, string> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('candidate files must be a JSON object mapping paths to UTF-8 strings')
  }
  const entries = Object.entries(raw as Record<string, unknown>)
  if (entries.length === 0) throw new Error('candidate files must not be empty')
  if (entries.length > limits.maxFiles) {
    throw new Error(`candidate has ${String(entries.length)} files, above the ${String(limits.maxFiles)}-file limit`)
  }
  const files: Record<string, string> = {}
  let totalBytes = 0
  for (const [rawPath, value] of entries) {
    if (typeof value !== 'string') throw new Error(`candidate file ${rawPath} must be a string`)
    if (kind === 'prompt' || kind === 'command') {
      if (rawPath !== PROMPT_CANDIDATE_FILE) {
        throw new Error(`${kind} candidates must use the single file key "${PROMPT_CANDIDATE_FILE}"`)
      }
      if (value.trim() === '') throw new Error('candidate prompt text must not be empty')
    } else if (!isSafeRelativeFile(rawPath)) {
      throw new Error(`candidate path ${JSON.stringify(rawPath)} is not a safe relative POSIX path`)
    }
    const bytes = Buffer.byteLength(value, 'utf8')
    if (bytes > limits.maxFileBytes) {
      throw new Error(`candidate file ${rawPath} is ${String(bytes)} bytes, above the ${String(limits.maxFileBytes)}-byte limit`)
    }
    totalBytes += bytes
    if (totalBytes > limits.maxBytes) {
      throw new Error(`candidate bundle exceeds the ${String(limits.maxBytes)}-byte limit`)
    }
    files[rawPath] = value
  }
  if (kind === 'skill' && !('SKILL.md' in files)) {
    throw new Error('skill candidates must include SKILL.md')
  }
  return files
}

/** SHA-256 over a complete file map. */
export function hashFileMap(files: Readonly<Record<string, string>>): string {
  const hash = createHash('sha256')
  for (const path of Object.keys(files).sort()) {
    hash.update(path)
    hash.update('\0')
    hash.update(files[path] ?? '')
    hash.update('\0')
  }
  return hash.digest('hex')
}

/** SHA-256 over one text value. */
export function hashText(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** Safe absolute path for applying a prompt or command override. */
export function promptApplyPath(
  config: ResolvedConfig,
  cwd: string,
  target: EvolutionTarget,
  scope: EvolutionScope,
): string {
  if (target.kind === 'command') {
    if (target.path === undefined) throw new Error(`prompt command target ${target.id} has no file`)
    if (scope !== target.scope) throw new Error(`prompt command target ${target.id} belongs to the ${target.scope} scope`)
    return target.path
  }
  if (target.kind !== 'prompt') throw new Error(`target ${target.id} is not a prompt`)
  const dirs = promptOverlayDirs(config, cwd)
  const dir = scope === 'project' ? dirs.project : dirs.user
  const safeName = target.name.trim().replaceAll('\\', '/')
  if (safeName === '' || isAbsolute(safeName) || safeName.split('/').some(part => part === '' || part === '.' || part === '..')) {
    throw new Error(`prompt target ${target.id} has an unsafe name`)
  }
  const path = resolve(dir, `${safeName}.md`)
  const relativePath = relative(resolve(dir), path)
  if (relativePath === '' || relativePath.startsWith('..') || isAbsolute(relativePath)) {
    throw new Error(`prompt target ${target.id} escapes the prompt overlay directory`)
  }
  return path
}

/** Write one prompt or command file atomically. */
export function writeTextFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeAtomic(path, content)
}

/** Remove one prompt or command file if present. */
export function removeTextFile(path: string): void {
  const stat = safeStat(path)
  if (stat === undefined) return
  if (stat.isDirectory()) throw new Error(`refusing to remove directory ${path}`)
  rmSync(path, { force: true })
}

/** Read one prompt or command file; undefined when absent. */
export function readTextFileIfPresent(path: string): string | undefined {
  const stat = safeStat(path)
  if (stat === undefined || !stat.isFile()) return undefined
  return readFileSync(path, 'utf8')
}

/** Check whether a skill directory is a real directory (not a symlink). */
export function assertRealSkillDirectory(path: string): void {
  const stat = safeStat(path)
  if (stat === undefined || !stat.isDirectory()) throw new Error(`skill directory is missing: ${path}`)
  if (stat.isSymbolicLink()) throw new Error(`refusing to write through symlinked skill directory ${path}`)
}

/** Resolve a skill file path inside its directory; throws on escapes. */
export function skillFilePath(directory: string, relativePath: string): string {
  if (!isSafeRelativeFile(relativePath)) throw new Error(`unsafe skill file path ${JSON.stringify(relativePath)}`)
  const root = resolve(directory)
  const path = resolve(root, relativePath)
  const rel = relative(root, path)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`skill file path escapes ${directory}`)
  return path
}

/** Load one packaged prompt with the active overlay context (for tests/tools). */
export function readEffectivePrompt(name: string, config: ResolvedConfig, cwd: string): string {
  return loadPrompt(name, promptOverlayDirs(config, cwd))
}
