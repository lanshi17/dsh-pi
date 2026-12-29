/**
 * Security scanning: config, scanner output normalization, planning, running,
 * storage and panel rows.
 * @module dsh-pi/test/security
 */

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  DEFAULT_SCANNERS,
  isSecurityEnabled,
  listScans,
  parseScannerOutput,
  parseSecurityConfig,
  parseSemgrep,
  parseTrivy,
  planLines,
  readScan,
  readSecurityConfig,
  runScanner,
  saveScan,
  scanPlan,
  scanRows,
  securityConfigPath,
  securityDir,
  setSecurityEnabled,
  severityCounts,
  type CommandResult,
  type ScannerRunner,
} from '../src/security/security.ts'

function tempDir(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-security-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  return dir
}

function runner(responses: Record<string, CommandResult>): ScannerRunner & { readonly calls: string[][] } {
  const calls: string[][] = []
  const run: ScannerRunner = async (command, args) => {
    calls.push([command, ...args])
    return responses[command] ?? { code: 0, stdout: '{}', stderr: '' }
  }
  return Object.assign(run, { calls })
}

const semgrepJson = JSON.stringify({
  results: [
    { check_id: 'rules.sql-injection', path: 'src/db.ts', start: { line: 42 }, extra: { severity: 'ERROR', message: 'SQL injection' } },
    { check_id: 'rules.todo', path: 'src/a.ts', start: { line: 7 }, extra: { severity: 'WARNING', message: 'TODO left' } },
  ],
  errors: [{ message: 'rule parse failed' }],
})

const trivyJson = JSON.stringify({
  Results: [
    {
      Target: 'package-lock.json',
      Vulnerabilities: [
        { VulnerabilityID: 'CVE-1', PkgName: 'left-pad', InstalledVersion: '1.0.0', FixedVersion: '1.0.1', Severity: 'CRITICAL', Title: 'prototype pollution' },
      ],
      Misconfigurations: [
        { ID: 'DS002', Title: 'root user', Severity: 'MEDIUM', CauseMetadata: { StartLine: 3 } },
      ],
    },
  ],
})

test('parseSecurityConfig validates scanners', () => {
  const parsed = parseSecurityConfig(JSON.stringify({
    scanners: {
      semgrep: { command: 'semgrep', args: ['scan', '--json'] },
      broken: { command: '' },
      badArgs: { command: 'x', args: [1] },
    },
  }))
  assert.deepEqual(parsed.config.scanners['semgrep'], { command: 'semgrep', args: ['scan', '--json'] })
  assert.equal(parsed.config.scanners['broken'], undefined)
  assert.equal(parsed.config.scanners['badArgs'], undefined)
  assert.equal(parsed.errors.length, 2)
  assert.match(parseSecurityConfig('{nope').errors[0] ?? '', /not valid JSON/u)
  assert.match(parseSecurityConfig('{}').errors[0] ?? '', /needs a "scanners" object/u)
})

test('readSecurityConfig merges the user file over defaults', t => {
  const home = tempDir(t)
  mkdirSync(join(home, '.dsh-pi'), { recursive: true })
  writeFileSync(securityConfigPath(home), JSON.stringify({ scanners: { semgrep: { command: 'my-semgrep' } } }), 'utf8')
  const config = readSecurityConfig(home)
  assert.equal(config.scanners['semgrep']?.command, 'my-semgrep')
  assert.equal(config.scanners['trivy']?.command, 'trivy')
  assert.equal(readSecurityConfig(join(home, 'missing')).scanners['semgrep']?.command, DEFAULT_SCANNERS['semgrep']?.command)
})

test('semgrep output normalizes findings and errors', () => {
  const parsed = parseSemgrep(semgrepJson)
  assert.equal(parsed.findings.length, 2)
  assert.deepEqual(parsed.findings[0], {
    scanner: 'semgrep',
    ruleId: 'rules.sql-injection',
    severity: 'high',
    message: 'SQL injection',
    file: 'src/db.ts',
    line: 42,
  })
  assert.equal(parsed.findings[1]?.severity, 'medium')
  assert.deepEqual(parsed.errors, ['rule parse failed'])
  assert.match(parseSemgrep('{bad').errors[0] ?? '', /not JSON/u)
})

test('trivy output normalizes vulnerabilities and misconfigurations', () => {
  const parsed = parseTrivy(trivyJson)
  assert.equal(parsed.findings.length, 2)
  assert.deepEqual(parsed.findings[0], {
    scanner: 'trivy',
    ruleId: 'CVE-1',
    severity: 'critical',
    message: 'left-pad 1.0.0 → 1.0.1: prototype pollution',
    file: 'package-lock.json',
  })
  assert.deepEqual(parsed.findings[1], {
    scanner: 'trivy',
    ruleId: 'DS002',
    severity: 'medium',
    message: 'root user',
    file: 'package-lock.json',
    line: 3,
  })
  assert.match(parseTrivy('nope').errors[0] ?? '', /not JSON/u)
  assert.match(parseScannerOutput('unknown', '{}').errors[0] ?? '', /no JSON parser/u)
})

test('scanPlan reports availability per scanner', async t => {
  const cwd = tempDir(t)
  const fake = runner({
    semgrep: { code: 0, stdout: '1.0.0', stderr: '' },
    trivy: { code: 127, stdout: '', stderr: 'missing' },
  })
  const entries = await scanPlan({ scanners: { semgrep: { command: 'semgrep' }, trivy: { command: 'trivy' } } }, cwd, fake)
  assert.deepEqual(entries.map(entry => [entry.name, entry.available]), [['semgrep', true], ['trivy', false]])
  assert.deepEqual(fake.calls[0], ['semgrep', '--version'])
  const lines = planLines(entries)
  assert.match(lines[0] ?? '', /available +semgrep/u)
  assert.match(lines[1] ?? '', /missing +trivy/u)
})

test('runScanner parses success and explains failures', async t => {
  const cwd = tempDir(t)
  const ok = runner({ semgrep: { code: 0, stdout: semgrepJson, stderr: '' } })
  const parsed = await runScanner('semgrep', { command: 'semgrep' }, cwd, ok)
  assert.equal(parsed.findings.length, 2)

  const failing = runner({ semgrep: { code: 2, stdout: '', stderr: 'bad config' } })
  const failure = await runScanner('semgrep', { command: 'semgrep' }, cwd, failing)
  assert.deepEqual(failure.findings, [])
  assert.match(failure.errors[0] ?? '', /semgrep exited 2: bad config/u)

  const missing = runner({ semgrep: { code: null, stdout: '', stderr: '', error: 'spawn semgrep ENOENT' } })
  const spawnFailure = await runScanner('semgrep', { command: 'semgrep' }, cwd, missing)
  assert.match(spawnFailure.errors[0] ?? '', /spawn semgrep ENOENT/u)
})

test('scans persist, list newest first and read back', t => {
  const cwd = tempDir(t)
  const first = saveScan(cwd, [{ scanner: 'semgrep', ruleId: 'a', severity: 'high', message: 'm' }], [], new Date('2026-11-30T10:00:00Z'))
  const second = saveScan(cwd, [], ['boom'], new Date('2026-11-30T11:00:00Z'))
  assert.deepEqual(listScans(cwd), [second.id, first.id])
  const read = readScan(cwd, first.id)
  assert.equal(read?.findings.length, 1)
  assert.equal(read?.findings[0]?.ruleId, 'a')
  assert.equal(readScan(cwd, 'missing'), undefined)
  assert.equal(securityDir(cwd), join(cwd, '.dsh-pi', 'security'))
  // Two scans in the same second get distinct files.
  const sameA = saveScan(cwd, [], [], new Date('2026-11-30T12:00:00Z'))
  const sameB = saveScan(cwd, [], [], new Date('2026-11-30T12:00:00Z'))
  assert.equal(sameA.id, sameB.id)
  assert.equal(listScans(cwd).filter(id => id.startsWith(sameA.id)).length, 2)
})

test('scanRows orders by severity and shows errors', t => {
  const cwd = tempDir(t)
  const scan = saveScan(cwd, [
    { scanner: 'semgrep', ruleId: 'low', severity: 'low', message: 'l' },
    { scanner: 'semgrep', ruleId: 'crit', severity: 'critical', message: 'c' },
    { scanner: 'trivy', ruleId: 'med', severity: 'medium', message: 'm', file: 'a.json', line: 2 },
  ], ['semgrep exited 2'], new Date('2026-11-30T10:00:00Z'))
  const rows = scanRows(scan)
  const text = rows.map(row => row.text)
  assert.match(text[0] ?? '', /Scan 20261130-100000/u)
  assert.match(text[2] ?? '', /3 finding\(s\) · critical 1 · high 0/u)
  assert.ok(text.includes('Errors'))
  const findingRows = rows.filter(row => /^ {2}(?:critical|high|medium|low|info) /u.test(row.text))
  assert.match(findingRows[0]?.text ?? '', /critical.*crit/u)
  assert.equal(findingRows[0]?.tone, 'error')
  assert.match(findingRows[1]?.text ?? '', /medium.*a\.json:2/u)
  assert.equal(findingRows[1]?.tone, 'warning')
  assert.deepEqual(severityCounts(scan.findings), { critical: 1, high: 0, medium: 1, low: 1, info: 0 })
  const empty = scanRows(saveScan(cwd, [], []))
  assert.ok(empty.some(row => row.text === '  none'))
})

test('the module flag mirrors the bundle gate', () => {
  setSecurityEnabled(true)
  assert.equal(isSecurityEnabled(), true)
  setSecurityEnabled(false)
  assert.equal(isSecurityEnabled(), false)
})
