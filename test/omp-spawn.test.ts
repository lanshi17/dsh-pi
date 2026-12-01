import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'

// @ts-expect-error Launcher modules are JavaScript outside the TypeScript project.
import { dshInvocation } from '../omp/dsh-child.mjs'

// Exercise the Windows selection branch even when the test host is POSIX.
// Fixture paths stay native to the test host, and no processes are spawned here.
function onPlatform<T>(platform: NodeJS.Platform, run: () => T): T {
  const original = process.platform
  Object.defineProperty(process, 'platform', { value: platform })
  try {
    return run()
  } finally {
    Object.defineProperty(process, 'platform', { value: original })
  }
}

function fixture(t: TestContext): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-argv-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

const argv = ['--patch', 'Workspace & (local) %data%!/bridge.yml', '', '"prompt" & echo %PATH%! ^ |', 'two\nlines', 'trailing\\']

test('POSIX uses the DSH override and forwards literal argv and environment', () => {
  const env = { DSH_PI_DSH: '/my tools & scripts/dsh', DSH_HOME: '/my home' }
  const invocation = onPlatform('linux', () => dshInvocation(argv, env))
  assert.deepEqual(invocation, { command: env.DSH_PI_DSH, args: argv, env })
})

test('Windows uses the npm shim on PATH without running cmd or rewriting argv', t => {
  const root = fixture(t)
  const bin = join(root, 'App data & (npm) %cache%!')
  const entryDir = join(bin, 'node_modules', '@deepseek-ai', 'dsh', 'lib')
  mkdirSync(entryDir, { recursive: true })
  const script = join(entryDir, 'bin.js')
  writeFileSync(script, '#!/usr/bin/env node\n')
  writeFileSync(join(bin, 'dsh.cmd'), [
    '@ECHO off',
    '  SET "_prog=node"',
    'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & set PATHEXT=%PATHEXT:;.JS;=;% & "%_prog%"  "%dp0%\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js" %*',
    '',
  ].join('\r\n'))
  const node = join(root, 'node.exe')
  writeFileSync(node, '')
  // A native DSH later on PATH must not shadow the first installation.
  writeFileSync(join(root, 'dsh.exe'), '')
  const env = { Path: `"${bin}";${root}`, DSH_HOME: 'dsh home' }
  const invocation = onPlatform('win32', () => dshInvocation(argv, env))
  assert.deepEqual(invocation, { command: node, args: [script, ...argv], env })
})

test('Windows runs an explicitly selected native DSH executable as-is', t => {
  const command = join(fixture(t), 'custom DSH & tools %deps%!.exe')
  writeFileSync(command, '')
  const env = { DSH_PI_DSH: command, Path: '' }
  assert.deepEqual(onPlatform('win32', () => dshInvocation(argv, env)), { command, args: argv, env })
})

test('Windows rejects an override to an unsupported batch wrapper', t => {
  const command = join(fixture(t), 'custom dsh.cmd')
  writeFileSync(command, '@echo off\r\ncall other.cmd %*\r\n')
  assert.throws(
    () => onPlatform('win32', () => dshInvocation(argv, { DSH_PI_DSH: command, Path: '' })),
    /Could not resolve a Node entry from DSH shim/,
  )
})
