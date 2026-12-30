/**
 * `/dsh diagnostics` command handler.
 * @module dsh-pi/diagnostics/command
 */

import type { CommandResultLike } from '../shared/contracts/contracts.js'
import type { DiagnosticsControl } from './index.js'

const USAGE = 'Usage: /dsh diagnostics [status|show [n]|export <path>|clear]'

/**
 * Execute one `/dsh diagnostics` invocation.
 * @param rest - text after the `diagnostics` verb.
 * @param control - local diagnostics runtime, or undefined when the plugin is disabled.
 * @param cwd - working directory for relative export paths.
 * @returns a transcript-visible success or error result.
 */
export function diagnosticsCommand(
  rest: string,
  control: DiagnosticsControl | undefined,
  cwd: string,
): CommandResultLike {
  if (control === undefined) {
    return {
      kind: 'error',
      text: 'The Diagnostics plugin is disabled. Enable it from /marketplace, or set diagnostics: true in the profile patch (cordis.patch.yml).',
    }
  }
  const trimmed = rest.trim()
  const verb = (/^\S+/u.exec(trimmed)?.[0] ?? 'status').toLowerCase()
  const args = trimmed.slice(verb.length).trim()
  try {
    switch (verb) {
      case 'status':
        return { kind: 'success', text: control.statusText() }
      case 'show': {
        if (args !== '' && !/^\d+$/u.test(args)) return { kind: 'error', text: USAGE }
        const requested = args === '' ? 20 : Number(args)
        if (!Number.isSafeInteger(requested) || requested < 1) return { kind: 'error', text: 'Show count must be a positive integer.' }
        return { kind: 'success', text: control.show(Math.min(requested, 500)) }
      }
      case 'export': {
        if (args === '') return { kind: 'error', text: 'Specify an export path: /dsh diagnostics export <path>' }
        return { kind: 'success', text: control.exportTo(args, cwd) }
      }
      case 'clear':
        if (args !== '') return { kind: 'error', text: USAGE }
        return { kind: 'success', text: control.clear() }
      default:
        return { kind: 'error', text: `Unknown /dsh diagnostics subcommand "${verb}". ${USAGE}` }
    }
  } catch (error) {
    return { kind: 'error', text: error instanceof Error ? error.message : String(error) }
  }
}

