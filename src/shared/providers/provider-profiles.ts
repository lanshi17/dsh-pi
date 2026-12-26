/**
 * Provider profile reader shared by host domains.
 *
 * Reads the live `llm-pi-ai` settings namespace once and returns the configured
 * provider profiles. Model catalog, failover, judge auto-selection and OCR all
 * consume the same view; keeping the reader in `shared/providers/` avoids a
 * security-to-providers or tool-to-providers dependency for one settings read.
 *
 * @module dsh-pi/shared/providers/provider-profiles
 */

import type { Context } from '@deepseek-ai/cordis'
import { PI_AI_NAMESPACE } from '../config/provider-namespaces.js'
import { getService } from '../contracts/services.js'
import { isRecord } from '../contracts/guards.js'

/** The slice of the settings service this module reads. */
interface SettingsLike {
  describe(options?: { readonly redactSecrets?: boolean }): readonly { readonly ns: string; readonly value: unknown }[]
}

/**
 * Walk one namespace's live value along a provider's settings path.
 * @param root - settings namespace value.
 * @param path - path segments to follow.
 * @returns the value at the path, or undefined when absent.
 */
export function settingsValueAt(root: unknown, path: readonly string[]): unknown {
  let current = root
  for (const key of path) {
    if (!isRecord(current)) return undefined
    current = current[key]
  }
  return current
}

/** One provider/model route identity. */
export interface ProviderRouteLike {
  readonly provider: string
  readonly model: string
}

/** Whether two provider/model routes name the same route. */
export function sameRoute(left: ProviderRouteLike | undefined, right: ProviderRouteLike | undefined): boolean {
  return left !== undefined && right !== undefined
    && left.provider === right.provider && left.model === right.model
}

/**
 * Read the effective pi-ai provider profiles from the live settings service.
 * @param ctx - host context carrying the optional settings service.
 * @returns profiles keyed by provider route.
 */
export function readProviderProfiles(ctx: Context): Map<string, Record<string, unknown>> {
  const root = getService<SettingsLike>(ctx, 'settings')?.describe({ redactSecrets: true })
    .find(entry => entry.ns === PI_AI_NAMESPACE)?.value
  const providers = settingsValueAt(root, ['providers'])
  const result = new Map<string, Record<string, unknown>>()
  if (isRecord(providers)) {
    for (const [name, profile] of Object.entries(providers)) {
      if (isRecord(profile)) result.set(name, profile)
    }
  }
  return result
}
