/**
 * Static prompt assets: model-facing instructions live in `prompts/*.md` and
 * are loaded from the package root so edits stay in one place. `{{name}}`
 * placeholders are filled by {@link renderPrompt}. Workspace and user overlay
 * directories (`projectPromptsDir`, `userPromptsDir`) can override any prompt
 * by name; the package file remains the fallback.
 *
 * @module dsh-pi/prompts
 */

import { readFileSync, readdirSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import type { ResolvedConfig } from '../config/config.js'
import { findPackageFile } from '../config/package-files.js'
import { homeDirectory } from './utils.js'

const cache = new Map<string, string>()

/** Where one prompt asset was resolved from. */
export type PromptAssetSource = 'project' | 'user' | 'packaged'

/** Overlay directories in precedence order. */
export interface PromptOverlayDirs {
  readonly project?: string
  readonly user?: string
}

/** One resolved prompt asset with provenance. */
export interface PromptAsset {
  readonly name: string
  readonly content: string
  readonly path: string | undefined
  readonly source: PromptAssetSource
}

let activeOverlays: PromptOverlayDirs = {}

function expandHomePath(path: string): string {
  if (path === '~') return homeDirectory()
  if (path.startsWith('~/') || path.startsWith('~\\')) return resolve(homeDirectory(), path.slice(2))
  return path
}

/**
 * Resolve the workspace and user prompt override directories.
 * @param config - resolved plugin config.
 * @param cwd - session workspace for the relative project directory.
 * @returns absolute overlay directories in precedence order.
 */
export function promptOverlayDirs(config: ResolvedConfig, cwd: string = process.cwd()): Required<PromptOverlayDirs> {
  const user = expandHomePath(config.userPromptsDir)
  return {
    project: resolve(cwd, expandHomePath(config.projectPromptsDir)),
    user: isAbsolute(user) ? user : resolve(homeDirectory(), user),
  }
}

/**
 * Update the overlay directories consulted by {@link loadPrompt}.
 * @param dirs - overlay directories; an undefined lane is skipped.
 */
export function setPromptOverlayDirs(dirs: PromptOverlayDirs): void {
  activeOverlays = { ...dirs }
}

/** Validate a prompt name before joining it into an overlay path. */
function safePromptName(name: string): string {
  const normalized = name.trim().replaceAll('\\', '/')
  if (normalized === '' || isAbsolute(normalized) || normalized.split('/').some(part => part === '' || part === '.' || part === '..')) {
    throw new Error(`dsh-pi: invalid prompt name ${JSON.stringify(name)}`)
  }
  return normalized
}

function readPromptFile(path: string): string | undefined {
  try {
    const text = readFileSync(path, 'utf8').trim()
    return text === '' ? undefined : text
  } catch {
    return undefined
  }
}

function packagedPrompt(name: string): PromptAsset | undefined {
  const path = findPackageFile(`prompts/${name}.md`)
  if (path === undefined) return undefined
  const cached = cache.get(name)
  const content = cached ?? readPromptFile(path)
  if (content === undefined) return undefined
  if (cached === undefined) cache.set(name, content)
  return { name, content, path, source: 'packaged' }
}

/**
 * Resolve one prompt through project override, user override, then package.
 * @param name - path below `prompts/`, without the `.md` suffix.
 * @param dirs - overlay directories; defaults to the active activation context.
 * @returns the winning asset, or undefined when no lane provides it.
 */
export function resolvePromptAsset(name: string, dirs: PromptOverlayDirs = activeOverlays): PromptAsset | undefined {
  const safe = safePromptName(name)
  for (const lane of ['project', 'user'] as const) {
    const dir = dirs[lane]
    if (dir === undefined) continue
    const path = join(dir, `${safe}.md`)
    const content = readPromptFile(path)
    if (content !== undefined) return { name: safe, content, path, source: lane }
  }
  return packagedPrompt(safe)
}

/**
 * Load one packaged prompt file.
 * @param name - path below `prompts/`, without the `.md` suffix.
 * @param dirs - overlay directories; defaults to the active activation context.
 * @returns the trimmed prompt text.
 * @throws when the packaged prompt is missing or empty.
 */
export function loadPrompt(name: string, dirs: PromptOverlayDirs = activeOverlays): string {
  const asset = resolvePromptAsset(name, dirs)
  if (asset === undefined) throw new Error(`dsh-pi: packaged prompt prompts/${name}.md is missing`)
  return asset.content
}

/**
 * Render one packaged prompt with simple `{{name}}` substitutions.
 * @param name - path below `prompts/`, without the `.md` suffix.
 * @param values - placeholder values; every placeholder in the file is expected.
 * @param dirs - overlay directories; defaults to the active activation context.
 * @returns the rendered prompt.
 */
export function renderPrompt(name: string, values: Readonly<Record<string, string>>, dirs?: PromptOverlayDirs): string {
  let text = dirs === undefined ? loadPrompt(name) : loadPrompt(name, dirs)
  for (const [key, value] of Object.entries(values)) text = text.replaceAll(`{{${key}}}`, value)
  return text
}

function collectPromptNames(dir: string, prefix = '', names: string[] = []): string[] {
  let entries: readonly import('node:fs').Dirent[]
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return names
  }
  for (const entry of [...entries].sort((left, right) => left.name.localeCompare(right.name))) {
    if (entry.name.startsWith('.')) continue
    const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) collectPromptNames(join(dir, entry.name), relative, names)
    else if (entry.isFile() && entry.name.endsWith('.md')) names.push(relative.slice(0, -3))
  }
  return names
}

/**
 * List the prompt names packaged under `prompts/`.
 * @returns sorted names without the `.md` suffix, slash-separated for nested files.
 */
export function listBuiltinPromptNames(): readonly string[] {
  const dir = findPackageFile('prompts')
  return dir === undefined ? [] : collectPromptNames(dir)
}
