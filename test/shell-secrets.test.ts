import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addSessionSecret, clearSessionSecrets } from '../src/shared/runtime/session-secrets.js'
import { SHELL_SESSION_ID_KEY, withSessionSecretEnvironment } from '../src/storage/credentials/shell-secrets.ts'

test('model shell requests, resolved specs and background specs receive named session secrets only', t => {
  clearSessionSecrets('shell-secret-a')
  clearSessionSecrets('shell-secret-b')
  t.after(() => {
    clearSessionSecrets('shell-secret-a')
    clearSessionSecrets('shell-secret-b')
  })
  addSessionSecret('unnamed-value', 'shell-secret-a')
  addSessionSecret('model-token-value', 'shell-secret-a', 'PYPI_TOKEN')
  const resolved = withSessionSecretEnvironment({
    command: 'printf "%s" "$PYPI_TOKEN"',
    env: { EXISTING: 'kept', PYPI_TOKEN: 'caller-override' },
    dshEnv: { [SHELL_SESSION_ID_KEY]: 'shell-secret-a', DSH_SHELL: '1' },
  })
  assert.deepEqual(resolved.env, { EXISTING: 'kept', PYPI_TOKEN: 'model-token-value' })
  assert.equal(resolved.dshEnv?.[SHELL_SESSION_ID_KEY], 'shell-secret-a')
  assert.equal(resolved.command, 'printf "%s" "$PYPI_TOKEN"')
  const otherSession = withSessionSecretEnvironment({ dshEnv: { [SHELL_SESSION_ID_KEY]: 'shell-secret-b' } })
  assert.equal(Object.hasOwn(otherSession, 'env'), false)
  const noSession = withSessionSecretEnvironment({ dshEnv: { DSH_SHELL: '1' } })
  assert.equal(Object.hasOwn(noSession, 'env'), false)
  const noDshEnv = withSessionSecretEnvironment({})
  assert.equal(Object.hasOwn(noDshEnv, 'env'), false)
})
