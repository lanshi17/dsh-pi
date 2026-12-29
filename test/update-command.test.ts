/**
 * `/update` and `/update --check` keep registry checks, source-checkout
 * refusals and launcher handoff decisions testable without starting a TUI.
 * @module dsh-pi/test/update-command
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import type { SelfUpdateResult } from '../src/app/self-update.ts'
import { setLocale } from '../src/terminal/core/i18n.ts'
import {
  executeUpdateCommand,
  parseUpdateRequest,
  updateCheckEnv,
  type UpdateCommandDeps,
} from '../src/terminal/chat/commands/update.ts'

function deps(overrides: Partial<UpdateCommandDeps> & { result?: SelfUpdateResult } = {}): {
  deps: UpdateCommandDeps
  restarted: string[]
} {
  const restarted: string[] = []
  const result = overrides.result ?? {
    kind: 'available',
    currentVersion: '0.17.2-rc.4',
    version: '0.18.0-rc.1',
    tag: 'next',
  }
  const value: UpdateCommandDeps = {
    currentVersion: '0.17.2-rc.4',
    root: '/install/dsh-pi',
    handoff: true,
    check: () => result,
    restartForUpdate: async (target: string): Promise<CommandResult> => {
      restarted.push(target)
      return { kind: 'success', text: 'handoff' }
    },
    ...overrides,
  }
  return { deps: value, restarted }
}

test('/update accepts only --check as an argument', () => {
  assert.deepEqual(parseUpdateRequest(''), { kind: 'update' })
  assert.deepEqual(parseUpdateRequest('  --check '), { kind: 'check' })
  assert.deepEqual(parseUpdateRequest('check'), { kind: 'check' })
  assert.deepEqual(parseUpdateRequest('--force'), { kind: 'error', text: 'Usage: /update [--check]' })
})

test('registry checks use the invoking user HOME rather than the private data directory', () => {
  const env = { HOME: '/private/data', DSH_PI_HOST_HOME: '/home/user', USERPROFILE: '/private' }
  const host = updateCheckEnv(env)
  assert.equal(host.HOME, '/home/user')
  assert.equal(host.USERPROFILE, '/home/user')
  const unchanged = { HOME: '/home/user' }
  assert.equal(updateCheckEnv(unchanged), unchanged)
})

test('a current installation answers up to date without restarting', async () => {
  const { deps: d, restarted } = deps({
    result: { kind: 'current', currentVersion: '0.17.2-rc.4', version: '0.17.2-rc.4', tag: 'next' },
  })
  const result = await executeUpdateCommand('', d)
  assert.equal(result.kind, 'success')
  assert.match(result.text ?? '', /dsh-pi 0\.17\.2-rc\.4 is up to date\./u)
  assert.deepEqual(restarted, [])
})

test('--check reports an available update and points at /update', async () => {
  const { deps: d, restarted } = deps()
  const result = await executeUpdateCommand('--check', d)
  assert.equal(result.kind, 'success')
  assert.match(result.text ?? '', /Update available: dsh-pi 0\.17\.2-rc\.4 → 0\.18\.0-rc\.1 \(next\)\./u)
  assert.match(result.text ?? '', /Run \/update to install and restart/u)
  assert.deepEqual(restarted, [])
})

test('/update hands the checked version to the launcher restart', async () => {
  const { deps: d, restarted } = deps()
  const result = await executeUpdateCommand('', d)
  assert.equal(result.kind, 'success')
  assert.equal(result.text, 'handoff')
  assert.deepEqual(restarted, ['0.18.0-rc.1'])
})

test('without a launcher handoff /update reports the CLI command instead of restarting', async () => {
  const { deps: d, restarted } = deps({ handoff: false })
  const result = await executeUpdateCommand('', d)
  assert.equal(result.kind, 'success')
  assert.match(result.text ?? '', /Run dsh-pi update in a shell to install it, then restart dsh-pi\./u)
  assert.deepEqual(restarted, [])
})

test('source checkouts and failed registry checks surface errors', async () => {
  const checkout = deps({
    result: { kind: 'unsupported', currentVersion: '0.17.2-rc.4', reason: 'dsh-pi at /checkout is a source checkout.' },
  })
  const refused = await executeUpdateCommand('--check', checkout.deps)
  assert.equal(refused.kind, 'error')
  assert.match(refused.text ?? '', /source checkout/u)

  const failed = deps({
    check: () => { throw new Error('registry down') },
  })
  const offline = await executeUpdateCommand('--check', failed.deps)
  assert.equal(offline.kind, 'error')
  assert.match(offline.text ?? '', /Update check failed: registry down/u)

  const missingRoot = deps({ root: undefined })
  const missing = await executeUpdateCommand('--check', missingRoot.deps)
  assert.equal(missing.kind, 'error')
  assert.match(missing.text ?? '', /Cannot locate the installed dsh-pi package/u)
})

test('invalid arguments and restart failures return errors without confusing output', async () => {
  const invalid = deps()
  const usage = await executeUpdateCommand('--force', invalid.deps)
  assert.equal(usage.kind, 'error')
  assert.match(usage.text ?? '', /Usage: \/update \[--check\]/u)

  const failed = deps({
    restartForUpdate: async () => {
      throw new Error('launcher offline')
    },
  })
  const result = await executeUpdateCommand('', failed.deps)
  assert.equal(result.kind, 'error')
  assert.match(result.text ?? '', /Update restart failed: launcher offline/u)
})

test('Chinese locale prints localized update results', async () => {
  setLocale('zh')
  try {
    const current = deps({
      result: { kind: 'current', currentVersion: '0.17.2-rc.4', version: '0.17.2-rc.4', tag: 'next' },
    })
    assert.match((await executeUpdateCommand('', current.deps)).text ?? '', /已是最新版本/u)
    const available = deps()
    const check = await executeUpdateCommand('--check', available.deps)
    assert.match(check.text ?? '', /有可用更新/u)
    assert.match(check.text ?? '', /运行 \/update 安装并重启/u)
  } finally {
    setLocale('en')
  }
})
