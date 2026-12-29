/**
 * `/security`: local scanner runs with stored, normalized findings.
 *
 * oh-my-pi ships a native security engine with immutable plans and SARIF
 * import/export. dsh-pi's honest subset runs the scanners the user already has
 * (`semgrep`, `trivy` by default) over the workspace, normalizes their JSON
 * into one finding shape, and stores each run in workspace data so a
 * later `/security show` works without the scanner. Scanner commands come from
 * the user's `~/.dsh-pi/security.json`, never from the repository.
 *
 * @module dsh-pi/security
 */

import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { scrubbedParentEnv } from '@deepseek-ai/dsh-subprocess'
import { checkedDataPath, workspaceDataPath } from '../shared/config/data-paths.js'
import type { PanelRow } from '../shared/contracts/contracts.js'
import { homeDirectory, messageOf } from '../shared/text/utils.js'

/** Longest one scanner run may take. */
export const SECURITY_SCAN_TIMEOUT_MS = 300_000

/** Most findings kept per scan. */
export const MAX_FINDINGS = 2_000

/** One configured scanner. */
export interface ScannerConfig {
  readonly command: string
  readonly args?: readonly string[]
}

/** Validated security configuration. */
export interface SecurityConfig {
  readonly scanners: Readonly<Record<string, ScannerConfig>>
}

/** Built-in scanners; users override the command or arguments per scanner. */
export const DEFAULT_SCANNERS: Readonly<Record<string, ScannerConfig>> = Object.freeze({
  semgrep: { command: 'semgrep', args: ['scan', '--json', '--quiet', '--config', 'p/default', '.'] },
  trivy: { command: 'trivy', args: ['fs', '--format', 'json', '--quiet', '--scanners', 'vuln,misconfig', '.'] },
})

/** One normalized finding. */
export interface Finding {
  readonly scanner: string
  readonly ruleId: string
  readonly severity: 'critical' | 'high' | 'medium' | 'low' | 'info'
  readonly message: string
  readonly file?: string
  readonly line?: number
}

/** One stored scan. */
export interface SecurityScan {
  readonly id: string
  readonly startedAt: string
  readonly cwd: string
  readonly findings: readonly Finding[]
  readonly errors: readonly string[]
}

/** User configuration path. */
export function securityConfigPath(home: string = homeDirectory()): string {
  return join(home, '.dsh-pi', 'security.json')
}

/** Parse one security configuration file; text is JSON text; returns validated scanners plus problems. */
export function parseSecurityConfig(text: string): { readonly config: SecurityConfig; readonly errors: readonly string[] } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error: unknown) {
    return { config: { scanners: {} }, errors: [`security.json is not valid JSON: ${messageOf(error)}`] }
  }
  const record = typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : undefined
  const raw = record?.['scanners']
  if (typeof raw !== 'object' || raw === null) {
    return { config: { scanners: {} }, errors: ['security.json needs a "scanners" object'] }
  }
  const scanners: Record<string, ScannerConfig> = {}
  const errors: string[] = []
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== 'object' || value === null) {
      errors.push(`scanners.${name} must be an object`)
      continue
    }
    const entry = value as Record<string, unknown>
    const command = entry['command']
    if (typeof command !== 'string' || command.trim() === '') {
      errors.push(`scanners.${name} needs a non-empty "command"`)
      continue
    }
    const args = entry['args']
    if (args !== undefined && (!Array.isArray(args) || args.some(arg => typeof arg !== 'string'))) {
      errors.push(`scanners.${name} "args" must be an array of strings`)
      continue
    }
    scanners[name] = { command: command.trim(), ...args === undefined ? {} : { args: args as string[] } }
  }
  return { config: { scanners }, errors }
}

/** Read the user configuration merged over the built-in scanners. */
export function readSecurityConfig(home: string = homeDirectory()): SecurityConfig {
  const path = securityConfigPath(home)
  const scanners: Record<string, ScannerConfig> = { ...DEFAULT_SCANNERS }
  if (!existsSync(path)) return { scanners }
  try {
    const parsed = parseSecurityConfig(readFileSync(path, 'utf8'))
    return { scanners: { ...scanners, ...parsed.config.scanners } }
  } catch {
    return { scanners }
  }
}

/** Result of running one command. */
export interface CommandResult {
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
  readonly error?: string
}

/** Runs one scanner command; injected so tests never need a real scanner. */
export type ScannerRunner = (command: string, args: readonly string[], cwd: string, timeoutMs: number) => Promise<CommandResult>

/** The production runner: scrubbed environment, bounded output. */
export function createScannerRunner(): ScannerRunner {
  return (command, args, cwd, timeoutMs) => new Promise<CommandResult>((resolve) => {
    execFile(command, [...args], {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      env: scrubbedParentEnv(),
      windowsHide: true,
    }, (error, stdout, stderr) => {
      if (error === null) {
        resolve({ code: 0, stdout, stderr })
        return
      }
      const code = (error as { readonly code?: unknown }).code
      resolve({
        code: typeof code === 'number' ? code : null,
        stdout,
        stderr,
        error: typeof code === 'number' ? undefined : error.message,
      })
    })
  })
}

/** Whether one scanner command is runnable. */
export async function scannerAvailable(runner: ScannerRunner, scanner: ScannerConfig, cwd: string): Promise<boolean> {
  const result = await runner(scanner.command, ['--version'], cwd, 5_000)
  return result.code === 0
}

/** One planned scanner. */
export interface ScanPlanEntry {
  readonly name: string
  readonly command: string
  readonly args: readonly string[]
  readonly available: boolean
}

/**
 * Build the `/security plan` entries.
 * @param config - effective scanners.
 * @param cwd - workspace root.
 * @param runner - command runner.
 * @returns one entry per scanner, with availability.
 */
export async function scanPlan(config: SecurityConfig, cwd: string, runner: ScannerRunner): Promise<ScanPlanEntry[]> {
  const entries: ScanPlanEntry[] = []
  for (const [name, scanner] of Object.entries(config.scanners)) {
    entries.push({
      name,
      command: scanner.command,
      args: scanner.args ?? [],
      available: await scannerAvailable(runner, scanner, cwd),
    })
  }
  return entries
}

/** Normalize one severity string. */
function severityOf(value: unknown): Finding['severity'] {
  const text = typeof value === 'string' ? value.toUpperCase() : ''
  if (text === 'CRITICAL') return 'critical'
  if (text === 'HIGH' || text === 'ERROR') return 'high'
  if (text === 'MEDIUM' || text === 'WARNING') return 'medium'
  if (text === 'LOW') return 'low'
  return 'info'
}

/** Parse semgrep's JSON output. */
export function parseSemgrep(text: string): { readonly findings: readonly Finding[]; readonly errors: readonly string[] } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error: unknown) {
    return { findings: [], errors: [`semgrep output is not JSON: ${messageOf(error)}`] }
  }
  const record = typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : {}
  const results = Array.isArray(record['results']) ? record['results'] : []
  const findings: Finding[] = []
  for (const item of results) {
    if (findings.length >= MAX_FINDINGS) break
    if (typeof item !== 'object' || item === null) continue
    const result = item as Record<string, unknown>
    const extra = typeof result['extra'] === 'object' && result['extra'] !== null ? result['extra'] as Record<string, unknown> : {}
    const start = typeof result['start'] === 'object' && result['start'] !== null ? result['start'] as Record<string, unknown> : {}
    findings.push({
      scanner: 'semgrep',
      ruleId: String(result['check_id'] ?? 'unknown'),
      severity: severityOf(extra['severity']),
      message: String(extra['message'] ?? result['check_id'] ?? 'finding'),
      ...typeof result['path'] === 'string' ? { file: result['path'] } : {},
      ...typeof start['line'] === 'number' ? { line: start['line'] } : {},
    })
  }
  const errors = Array.isArray(record['errors']) ? record['errors'].map(error => String((error as Record<string, unknown>)?.['message'] ?? error)) : []
  return { findings, errors }
}

/** Parse trivy's JSON output (vulnerabilities and misconfigurations). */
export function parseTrivy(text: string): { readonly findings: readonly Finding[]; readonly errors: readonly string[] } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error: unknown) {
    return { findings: [], errors: [`trivy output is not JSON: ${messageOf(error)}`] }
  }
  const record = typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : {}
  const results = Array.isArray(record['Results']) ? record['Results'] : []
  const findings: Finding[] = []
  for (const item of results) {
    if (findings.length >= MAX_FINDINGS) break
    if (typeof item !== 'object' || item === null) continue
    const result = item as Record<string, unknown>
    const target = typeof result['Target'] === 'string' ? result['Target'] : undefined
    const vulnerabilities = Array.isArray(result['Vulnerabilities']) ? result['Vulnerabilities'] : []
    for (const vulnerability of vulnerabilities) {
      if (findings.length >= MAX_FINDINGS) break
      const entry = vulnerability as Record<string, unknown>
      findings.push({
        scanner: 'trivy',
        ruleId: String(entry['VulnerabilityID'] ?? 'unknown'),
        severity: severityOf(entry['Severity']),
        message: `${String(entry['PkgName'] ?? '')} ${String(entry['InstalledVersion'] ?? '')} → ${String(entry['FixedVersion'] ?? 'no fix')}: ${String(entry['Title'] ?? '')}`.trim(),
        ...target === undefined ? {} : { file: target },
      })
    }
    const misconfigurations = Array.isArray(result['Misconfigurations']) ? result['Misconfigurations'] : []
    for (const misconfiguration of misconfigurations) {
      if (findings.length >= MAX_FINDINGS) break
      const entry = misconfiguration as Record<string, unknown>
      const cause = typeof entry['CauseMetadata'] === 'object' && entry['CauseMetadata'] !== null
        ? entry['CauseMetadata'] as Record<string, unknown>
        : {}
      findings.push({
        scanner: 'trivy',
        ruleId: String(entry['ID'] ?? 'unknown'),
        severity: severityOf(entry['Severity']),
        message: String(entry['Title'] ?? entry['Message'] ?? 'misconfiguration'),
        ...target === undefined ? {} : { file: target },
        ...typeof cause['StartLine'] === 'number' ? { line: cause['StartLine'] } : {},
      })
    }
  }
  return { findings, errors: [] }
}

/** Parse one scanner's output by name. */
export function parseScannerOutput(name: string, text: string): { readonly findings: readonly Finding[]; readonly errors: readonly string[] } {
  if (name === 'semgrep') return parseSemgrep(text)
  if (name === 'trivy') return parseTrivy(text)
  return { findings: [], errors: [`no JSON parser for scanner "${name}"`] }
}

/**
 * Run one scanner and normalize its findings.
 * @param name - scanner name (selects the parser).
 * @param scanner - command and arguments.
 * @param cwd - workspace root.
 * @param runner - command runner.
 * @param timeoutMs - bound for the run.
 * @returns findings plus errors.
 */
export async function runScanner(
  name: string,
  scanner: ScannerConfig,
  cwd: string,
  runner: ScannerRunner,
  timeoutMs = SECURITY_SCAN_TIMEOUT_MS,
): Promise<{ readonly findings: readonly Finding[], readonly errors: readonly string[] }> {
  const result = await runner(scanner.command, scanner.args ?? [], cwd, timeoutMs)
  if (result.error !== undefined) return { findings: [], errors: [`${name}: ${result.error}`] }
  if (result.code !== 0) {
    const detail = (result.stderr.trim() || result.stdout.trim()).slice(0, 300)
    return { findings: [], errors: [`${name} exited ${String(result.code ?? 'null')}${detail === '' ? '' : `: ${detail}`}`] }
  }
  return parseScannerOutput(name, result.stdout)
}

/** Stored scans directory. */
export function securityDir(cwd: string, dshHome: string | undefined = process.env['DSH_HOME']): string {
  return workspaceDataPath(cwd, 'security', dshHome)
}

/** Persist one scan and return its record. */
export function saveScan(cwd: string, findings: readonly Finding[], errors: readonly string[], now: Date = new Date()): SecurityScan {
  const id = `${now.toISOString().replace(/[-:]/gu, '').replace(/\..+$/u, '').replace('T', '-')}`
  const scan: SecurityScan = {
    id,
    startedAt: now.toISOString(),
    cwd,
    findings: findings.slice(0, MAX_FINDINGS),
    errors,
  }
  const dir = securityDir(cwd)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  let path = join(dir, `${id}.json`)
  for (let suffix = 1; existsSync(path); suffix += 1) path = join(dir, `${id}-${String(suffix)}.json`)
  writeFileSync(path, `${JSON.stringify(scan, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
  return scan
}

/** List stored scan ids, newest first. */
export function listScans(cwd: string, dshHome: string | undefined = process.env['DSH_HOME']): string[] {
  try {
    return readdirSync(securityDir(cwd, dshHome))
      .filter(entry => entry.endsWith('.json'))
      .map(entry => entry.slice(0, -'.json'.length))
      .sort()
      .reverse()
  } catch {
    return []
  }
}

/** Read one stored scan. */
export function readScan(cwd: string, id: string, dshHome: string | undefined = process.env['DSH_HOME']): SecurityScan | undefined {
  try {
    const dir = securityDir(cwd, dshHome)
    const parsed = JSON.parse(readFileSync(checkedDataPath(dir, `${id}.json`, dshHome || dir), 'utf8')) as SecurityScan
    return Array.isArray(parsed.findings) ? parsed : undefined
  } catch {
    return undefined
  }
}

/** Count findings per severity. */
export function severityCounts(findings: readonly Finding[]): Record<Finding['severity'], number> {
  const counts: Record<Finding['severity'], number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 }
  for (const finding of findings) counts[finding.severity] += 1
  return counts
}

/** Panel rows for a scan: summary then the findings. */
export function scanRows(scan: SecurityScan): PanelRow[] {
  const counts = severityCounts(scan.findings)
  const rows: PanelRow[] = [
    { text: `Scan ${scan.id} · ${scan.startedAt}`, tone: 'accent', bold: true, selectable: false },
    { text: `Workspace ${scan.cwd}`, tone: 'dim', selectable: false },
    {
      text: `${String(scan.findings.length)} finding(s) · critical ${String(counts.critical)} · high ${String(counts.high)} · medium ${String(counts.medium)} · low ${String(counts.low)} · info ${String(counts.info)}`,
      selectable: false,
    },
  ]
  if (scan.errors.length > 0) {
    rows.push({ text: '', selectable: false }, { text: 'Errors', tone: 'warning', bold: true, selectable: false })
    for (const error of scan.errors) rows.push({ text: `  ${error}`, tone: 'warning', selectable: false })
  }
  rows.push({ text: '', selectable: false }, { text: 'Findings', tone: 'accent', bold: true, selectable: false })
  if (scan.findings.length === 0) {
    rows.push({ text: '  none', tone: 'dim', selectable: false })
    return rows
  }
  const order: Finding['severity'][] = ['critical', 'high', 'medium', 'low', 'info']
  const sorted = [...scan.findings].sort((left, right) => order.indexOf(left.severity) - order.indexOf(right.severity))
  for (const finding of sorted.slice(0, 200)) {
    const location = finding.file === undefined ? '' : ` ${finding.file}${finding.line === undefined ? '' : `:${String(finding.line)}`}`
    rows.push({
      text: `  ${finding.severity.padEnd(8)} ${finding.scanner} ${finding.ruleId}${location} — ${finding.message}`,
      tone: finding.severity === 'critical' || finding.severity === 'high' ? 'error' : finding.severity === 'medium' ? 'warning' : 'dim',
      selectable: false,
    })
  }
  if (sorted.length > 200) rows.push({ text: `  … ${String(sorted.length - 200)} more`, tone: 'dim', selectable: false })
  return rows
}

/** Text lines for `/security plan`. */
export function planLines(entries: readonly ScanPlanEntry[]): string[] {
  if (entries.length === 0) return ['No scanners are configured.']
  return entries.map(entry => [
    `${entry.available ? 'available  ' : 'missing    '} ${entry.name}`,
    `  ${entry.command} ${entry.args.join(' ')}`,
  ].join('\n'))
}

/** Module-level flag the terminal reads for `/security`. */
let securityEnabled = false

/** Record whether the bundle enabled security scanning. */
export function setSecurityEnabled(enabled: boolean): void {
  securityEnabled = enabled
}

/** Whether security scanning is enabled in this process. */
export function isSecurityEnabled(): boolean {
  return securityEnabled
}
