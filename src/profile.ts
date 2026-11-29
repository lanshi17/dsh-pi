/**
 * Profile facts for `/pi doctor`, read through DSH's `profileContext` service.
 *
 * The in-TUI doctor otherwise sees only the plugin's own services. The profile
 * context names the running profile directory, which is enough to report the
 * dsh-TUI version, whether the omp brand patch is applied, and which bundles the
 * profile composes. Everything is read-only and best-effort.
 *
 * @module dsh-pi/profile
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { getService } from './services.js'

/** Minimal shape of DSH's `profileContext` service. */
interface ProfileContextLike {
  readonly dir?: string
}

/** Read-only profile facts for the in-TUI doctor. */
export interface ProfileProbe {
  readonly dir: string
  readonly bundles: readonly string[]
  /** Installed dsh-TUI version, when the package is present. */
  readonly tuiVersion?: string
  /** Whether the installed dsh-TUI carries the omp brand patch. */
  readonly patchApplied?: boolean
}

const TUI_RELATIVE = join('node_modules', '@deepseek-harness-tui', 'dsh-tui')

/**
 * Probe the running profile.
 * @param ctx - host row activation.
 * @returns profile facts, or undefined when the process is not profile-launched.
 */
export function probeProfile(ctx: Context): ProfileProbe | undefined {
  const profile = getService<ProfileContextLike>(ctx, 'profileContext')
  const dir = typeof profile?.dir === 'string' ? profile.dir : ''
  if (dir === '') return undefined

  const bundles = readBundles(dir)
  const tuiVersion = readTuiVersion(dir)
  const patchApplied = readPatchApplied(dir)
  return Object.freeze({
    dir,
    bundles,
    ...(tuiVersion === undefined ? {} : { tuiVersion }),
    ...(patchApplied === undefined ? {} : { patchApplied }),
  })
}

function readBundles(dir: string): readonly string[] {
  try {
    const parsed = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dsh?: { profile?: { bundles?: unknown } }
    }
    const bundles = parsed.dsh?.profile?.bundles
    return Array.isArray(bundles) ? Object.freeze(bundles.filter((entry): entry is string => typeof entry === 'string')) : Object.freeze([])
  } catch {
    return Object.freeze([])
  }
}

function readTuiVersion(dir: string): string | undefined {
  try {
    const parsed = JSON.parse(readFileSync(join(dir, TUI_RELATIVE, 'package.json'), 'utf8')) as { version?: unknown }
    return typeof parsed.version === 'string' ? parsed.version : undefined
  } catch {
    return undefined
  }
}

function readPatchApplied(dir: string): boolean | undefined {
  try {
    const branding = readFileSync(join(dir, TUI_RELATIVE, 'lib', 'types', 'branding.js'), 'utf8')
    return branding.includes("'pi'") || branding.includes('"pi"')
  } catch {
    return undefined
  }
}
