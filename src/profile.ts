/**
 * Profile facts for `/dsh doctor`, read through DSH's `profileContext` service.
 *
 * The in-TUI doctor otherwise sees only the plugin's own services. The profile
 * context names the running profile directory, which is enough to report which
 * bundles the profile composes and which version of dsh-pi it installed.
 * Everything is read-only and best-effort.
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
  /** Installed dsh-pi version, when the profile declares it. */
  readonly dshPiVersion?: string
}

const PACKAGE_NAME = '@deepseek-harness-pi/dsh-pi'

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
  const dshPiVersion = readDshPiVersion(dir)
  return Object.freeze({
    dir,
    bundles,
    ...(dshPiVersion === undefined ? {} : { dshPiVersion }),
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

function readDshPiVersion(dir: string): string | undefined {
  try {
    const parsed = JSON.parse(readFileSync(join(dir, 'node_modules', ...PACKAGE_NAME.split('/'), 'package.json'), 'utf8')) as { version?: unknown }
    return typeof parsed.version === 'string' ? parsed.version : undefined
  } catch {
    return undefined
  }
}
