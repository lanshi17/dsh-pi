/**
 * `/security` command execution extracted from the interactive terminal controller.
 * @module dsh-pi/terminal/chat/security-command
 */

import type { CommandResult } from '@deepseek-ai/dsh-commands'
import type { PanelRow } from '../../contracts.js'
import {
  createScannerRunner,
  isSecurityEnabled,
  listScans,
  planLines,
  readScan,
  readSecurityConfig,
  runScanner,
  saveScan,
  scanPlan,
  scanRows,
  type Finding,
  type ScannerRunner,
  type SecurityConfig,
} from '../../security.js'
import { closestMatches, joinChoices } from '../../suggest.js'
import { messages, panelName } from '../i18n.ts'

export interface SecurityCommandDeps {
  readonly cwd: string
  readonly runner?: ScannerRunner
  readonly readConfig?: () => SecurityConfig
  readonly isEnabled?: () => boolean
  readonly openScanPanel: (title: string, rows: readonly PanelRow[]) => void
  readonly openScanListPanel: (
    title: string,
    rows: readonly PanelRow[],
    onSelect: (index: number) => void,
  ) => void
  readonly appendNotice: (text: string, tone?: 'info' | 'warning' | 'error') => void
}

async function handleScan(
  only: string | undefined,
  config: SecurityConfig,
  runner: ScannerRunner,
  deps: SecurityCommandDeps,
): Promise<CommandResult> {
  const selected = only === undefined
    ? Object.entries(config.scanners)
    : [[only, config.scanners[only]]] as [string, typeof config.scanners[string] | undefined][]
  if (only !== undefined && config.scanners[only] === undefined) {
    return { kind: 'error', text: `Unknown scanner "${only}". Configured: ${Object.keys(config.scanners).join(', ') || 'none'}.` }
  }
  deps.appendNotice(messages().notices.securityScanning(selected.map(([name]) => name).join(', ')))
  const findings: Finding[] = []
  const errors: string[] = []
  for (const [name, scanner] of selected) {
    if (scanner === undefined) continue
    const result = await runScanner(name, scanner, deps.cwd, runner)
    findings.push(...result.findings)
    errors.push(...result.errors)
  }
  const scan = saveScan(deps.cwd, findings, errors)
  deps.openScanPanel(`⬢ ${panelName('security')} · ${String(scan.findings.length)}`, scanRows(scan))
  return { kind: 'success' }
}

function handleList(deps: SecurityCommandDeps): CommandResult {
  const ids = listScans(deps.cwd)
  if (ids.length === 0) return { kind: 'success', text: messages().notices.securityNoScans }
  deps.openScanListPanel(
    `⬢ ${panelName('securityScans')} · ${String(ids.length)}`,
    ids.map(id => ({ text: id })),
    index => {
      const id = ids[index]
      if (id === undefined) return
      const scan = readScan(deps.cwd, id)
      if (scan === undefined) {
        deps.appendNotice(`Scan ${id} could not be read.`, 'error')
        return
      }
      deps.openScanPanel(`⬢ ${panelName('security')} · ${id}`, scanRows(scan))
    },
  )
  return { kind: 'success' }
}

function handleShow(requestedId: string | undefined, deps: SecurityCommandDeps): CommandResult {
  const id = requestedId ?? listScans(deps.cwd)[0]
  if (id === undefined) return { kind: 'success', text: messages().notices.securityNoScans }
  const scan = readScan(deps.cwd, id)
  if (scan === undefined) return { kind: 'error', text: `No stored scan "${id}".` }
  deps.openScanPanel(`⬢ ${panelName('security')} · ${id}`, scanRows(scan))
  return { kind: 'success' }
}

/** Execute `/security` with injected scanner and terminal collaborators. */
export async function executeSecurityCommand(rawInput: string, deps: SecurityCommandDeps): Promise<CommandResult> {
  const tokens = rawInput.trim().split(/\s+/u).filter(token => token !== '')
  const verb = (tokens[0] ?? 'plan').toLowerCase()
  const enabled = deps.isEnabled ?? isSecurityEnabled
  if (!enabled()) return { kind: 'success', text: messages().notices.securityDisabled }

  const config = (deps.readConfig ?? readSecurityConfig)()
  const runner = deps.runner ?? createScannerRunner()
  if (verb === 'plan') {
    const entries = await scanPlan(config, deps.cwd, runner)
    return { kind: 'success', text: planLines(entries).join('\n\n') }
  }
  if (verb === 'scan') return handleScan(tokens[1], config, runner, deps)
  if (verb === 'list') return handleList(deps)
  if (verb === 'show') return handleShow(tokens[1], deps)

  const suggestions = closestMatches(verb, ['plan', 'scan', 'list', 'show'])
  const hint = suggestions.length === 0 ? '' : ` Did you mean ${joinChoices(suggestions.map(name => `"${name}"`))}?`
  return { kind: 'error', text: `Unknown /security subcommand "${verb}".${hint} Usage: /security [plan|scan [scanner]|list|show [id]]` }
}
