/**
 * Static prompt assets: model-facing instructions live in `prompts/*.md` and
 * are loaded from the package root so edits stay in one place. `{{name}}`
 * placeholders are filled by {@link renderPrompt}.
 *
 * @module dsh-pi/prompts
 */

import { readFileSync } from 'node:fs'
import { findPackageFile } from './package-files.js'

const cache = new Map<string, string>()

/**
 * Load one packaged prompt file.
 * @param name - path below `prompts/`, without the `.md` suffix.
 * @returns the trimmed prompt text.
 * @throws when the packaged prompt is missing or empty.
 */
export function loadPrompt(name: string): string {
  const cached = cache.get(name)
  if (cached !== undefined) return cached
  const path = findPackageFile(`prompts/${name}.md`)
  if (path === undefined) throw new Error(`dsh-pi: packaged prompt prompts/${name}.md is missing`)
  const text = readFileSync(path, 'utf8').trim()
  if (text === '') throw new Error(`dsh-pi: packaged prompt prompts/${name}.md is empty`)
  cache.set(name, text)
  return text
}

/**
 * Render one packaged prompt with simple `{{name}}` substitutions.
 * @param name - path below `prompts/`, without the `.md` suffix.
 * @param values - placeholder values; every placeholder in the file is expected.
 * @returns the rendered prompt.
 */
export function renderPrompt(name: string, values: Readonly<Record<string, string>>): string {
  let text = loadPrompt(name)
  for (const [key, value] of Object.entries(values)) text = text.replaceAll(`{{${key}}}`, value)
  return text
}
