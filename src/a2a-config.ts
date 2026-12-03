/**
 * A2A endpoints configured for this machine: `~/.dsh-pi/a2a.json`.
 *
 * Agent2Agent has no local discovery mechanism of its own, so the list of
 * candidates is a user file (or {@link A2A_ENDPOINTS_ENV} for tests and
 * scripts). Nothing in that file is trusted: {@link discoverA2aAgents} only
 * reports endpoints whose Agent Card actually answers, and every dispatch goes
 * to the card's own `url`, never to a URL a caller invented.
 *
 * Shape:
 * ```json
 * {
 *   "agents": [
 *     { "url": "http://127.0.0.1:8080", "name": "local-reviewer", "tokenEnv": "REVIEWER_TOKEN" }
 *   ]
 * }
 * ```
 *
 * @module dsh-pi/a2a-config
 */

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Environment override; JSON with the same shape as the file, or a bare array. */
export const A2A_ENDPOINTS_ENV = 'DSH_PI_A2A_AGENTS'

/** Most endpoints one configuration may carry. */
export const MAX_A2A_ENDPOINTS = 32

/** One configured A2A endpoint. */
export interface A2aEndpoint {
  /** Base URL (an agent card path is appended) or the card URL's origin. */
  readonly url: string
  /** Optional label shown instead of the card's own name. */
  readonly name?: string
  /** Environment variable holding a bearer token for this endpoint. */
  readonly tokenEnv?: string
}

/**
 * Default configuration path, beside the user's pins and settings.
 * @param home - home directory override (tests).
 * @returns the absolute config file path.
 */
export function a2aConfigPath(home: string = homedir()): string {
  return join(home, '.dsh-pi', 'a2a.json')
}

function parseEntries(value: unknown): A2aEndpoint[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === 'object' && value !== null && Array.isArray((value as { agents?: unknown }).agents)
      ? (value as { agents: unknown[] }).agents
      : []
  const endpoints: A2aEndpoint[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    if (endpoints.length >= MAX_A2A_ENDPOINTS) break
    if (typeof entry === 'string') {
      if (!isHttpUrl(entry)) continue
      const url = stripTrailingSlash(entry)
      if (seen.has(url)) continue
      seen.add(url)
      endpoints.push({ url })
      continue
    }
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as { url?: unknown; name?: unknown; tokenEnv?: unknown }
    if (typeof record.url !== 'string' || !isHttpUrl(record.url)) continue
    const url = stripTrailingSlash(record.url)
    if (seen.has(url)) continue
    seen.add(url)
    endpoints.push({
      url,
      ...typeof record.name === 'string' && record.name.trim() !== '' ? { name: record.name.trim() } : {},
      ...typeof record.tokenEnv === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/u.test(record.tokenEnv)
        ? { tokenEnv: record.tokenEnv }
        : {},
    })
  }
  return endpoints
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/u, '')
}

/** Whether a string is an absolute http(s) URL. */
export function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * Read the configured A2A endpoints.
 *
 * A missing or corrupt file yields no endpoints (the supervisor falls back to
 * DSH workers); it never throws into a command. The environment override wins
 * over the file, so a test or a wrapper can inject endpoints without writing
 * to the home directory.
 *
 * @param options - config path, environment, and whether to read the env.
 * @returns validated endpoints in configuration order.
 */
export function readA2aEndpoints(options: {
  readonly home?: string
  readonly env?: NodeJS.ProcessEnv
  readonly configPath?: string
} = {}): A2aEndpoint[] {
  const env = options.env ?? process.env
  const override = env[A2A_ENDPOINTS_ENV]
  if (override !== undefined && override.trim() !== '') {
    try {
      return parseEntries(JSON.parse(override))
    } catch {
      return []
    }
  }
  const file = options.configPath ?? a2aConfigPath(options.home ?? homedir())
  try {
    return parseEntries(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return []
  }
}
