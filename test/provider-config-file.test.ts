import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  loadProviderConfigFile,
  parseProviderConfigFile,
  providerConfigDir,
} from '../src/shared/config/provider-config-file.ts'
import { prepareCatalog } from '../src/storage/sqlite/sqlite-catalog.ts'

test('models.yml adds custom providers with endpoint, protocol, credential ref and models', () => {
  const providers = parseProviderConfigFile(`
providers:
  my-gateway:
    displayName: My Gateway
    baseUrl: https://gateway.example.test/v1
    api: openai-completions
    apiKey: MY_GATEWAY_API_KEY
    models:
      - id: model-a
        name: Model A
        contextWindow: 128000
        maxTokens: 8192
        input: [text, image]
      - model-b
`)
  assert.deepEqual(providers, {
    'my-gateway': {
      displayName: 'My Gateway',
      api: 'openai-completions',
      baseURL: 'https://gateway.example.test/v1',
      apiKeyEnv: 'MY_GATEWAY_API_KEY',
      models: [
        { id: 'model-a', name: 'Model A', contextWindow: 128000, maxTokens: 8192, input: ['text', 'image'] },
        { id: 'model-b' },
      ],
    },
  })
})

test('models.yml can override a built-in provider partially with DSH field names', () => {
  const providers = parseProviderConfigFile(`
providers:
  openai:
    baseURL: https://proxy.example.test/v1
    apiKeyEnv: PROXY_OPENAI_KEY
`)
  assert.deepEqual(providers, {
    openai: { baseURL: 'https://proxy.example.test/v1', apiKeyEnv: 'PROXY_OPENAI_KEY' },
  })
})

test('loadProviderConfigFile prefers the launcher host home over its private home', t => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-models-host-'))
  const previous = {
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    DSH_PI_HOST_HOME: process.env.DSH_PI_HOST_HOME,
  }
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    rmSync(root, { recursive: true, force: true })
  })
  const host = join(root, 'host')
  const privateHome = join(root, 'private')
  process.env.HOME = privateHome
  process.env.USERPROFILE = privateHome
  process.env.DSH_PI_HOST_HOME = host
  const hostDir = providerConfigDir(host)
  const privateDir = providerConfigDir(privateHome)
  mkdirSync(hostDir, { recursive: true })
  mkdirSync(privateDir, { recursive: true })
  writeFileSync(join(hostDir, 'models.yml'), 'providers:\n  host-route:\n    baseUrl: http://127.0.0.1:9001/v1\n    api: openai-completions\n    models: [host-model]\n')
  writeFileSync(join(privateDir, 'models.yml'), 'providers:\n  private-route:\n    baseUrl: http://127.0.0.1:9002/v1\n    api: openai-completions\n    models: [private-model]\n')
  const loaded = loadProviderConfigFile()
  assert.equal(loaded.path, join(hostDir, 'models.yml'))
  assert.deepEqual(Object.keys(loaded.providers), ['host-route'])
})

test('models.yml rejects inline keys, bad URLs and incomplete custom routes', () => {
  assert.throws(
    () => parseProviderConfigFile('providers:\n  x:\n    baseUrl: https://x.test/v1\n    api: openai-completions\n    apiKey: sk-inline-secret\n    models: [m]\n'),
    /inline keys are not stored|custom provider/u,
  )
  assert.throws(
    () => parseProviderConfigFile('providers:\n  x:\n    baseUrl: ftp://x.test\n    api: openai-completions\n    models: [m]\n'),
    /baseUrl/u,
  )
  assert.throws(
    () => parseProviderConfigFile('providers:\n  x:\n    baseUrl: https://x.test/v1\n    api: openai-completions\n    apiKey: X_KEY\n'),
    /models/u,
  )
})

test('model entries with unsupported modalities drop them and keep valid ones', () => {
  const providers = parseProviderConfigFile(`
providers:
  x:
    baseUrl: https://x.test/v1
    api: openai-completions
    apiKey: X_KEY
    models:
      - id: m
        input: [text, video, image]
`)
  assert.deepEqual((providers['x']!['models'] as { input?: string[] }[])[0]?.input, ['text', 'image'])
})

test('loadProviderConfigFile reads ~/.dsh-pi/agent/models.yml and tolerates absence', t => {
  const home = mkdtempSync(join(tmpdir(), 'dsh-pi-models-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  assert.deepEqual(loadProviderConfigFile(home), { providers: {} })
  const dir = providerConfigDir(home)
  assert.equal(dir, join(home, '.dsh-pi', 'agent'))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'models.yml'), 'providers:\n  local:\n    baseUrl: http://127.0.0.1:8080/v1\n    api: openai-completions\n    models: [local-a]\n')
  const loaded = loadProviderConfigFile(home)
  assert.equal(loaded.path, join(dir, 'models.yml'))
  assert.deepEqual(loaded.providers['local'], {
    api: 'openai-completions',
    baseURL: 'http://127.0.0.1:8080/v1',
    models: [{ id: 'local-a' }],
  })
})

test('prepareCatalog injects, updates and removes models.yml providers in the profile projection', t => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-models-catalog-'))
  const previous = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, DSH_HOME: process.env.DSH_HOME }
  const home = join(root, 'home')
  const dsh = join(root, 'dsh')
  process.env.HOME = home
  process.env.USERPROFILE = home
  process.env.DSH_HOME = dsh
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    rmSync(root, { recursive: true, force: true })
  })
  const profile = join(dsh, 'profiles', 'dsh-pi')
  const models = join(home, '.dsh-pi', 'agent', 'models.yml')
  mkdirSync(profile, { recursive: true })
  mkdirSync(join(home, '.dsh-pi', 'agent'), { recursive: true })
  writeFileSync(models, 'providers:\n  local-one:\n    baseUrl: http://127.0.0.1:9001/v1\n    api: openai-completions\n    apiKey: LOCAL_ONE_KEY\n    models: [one]\n')

  const first = prepareCatalog()
  const pi = first.find(entry => entry.id === 'llm-pi-ai')
  assert.deepEqual((pi?.config['providers'] as Record<string, unknown>)['local-one'], {
    api: 'openai-completions',
    apiKeyEnv: 'LOCAL_ONE_KEY',
    baseURL: 'http://127.0.0.1:9001/v1',
    models: [{ id: 'one' }],
  })
  assert.match(readFileSync(join(profile, 'cordis.patch.yml'), 'utf8'), /local-one/u)

  writeFileSync(models, 'providers:\n  local-one:\n    baseUrl: https://gateway.example.test/v1\n    api: openai-completions\n    apiKey: LOCAL_ONE_KEY\n    models: [one, two]\n')
  const second = prepareCatalog()
  const updated = (second.find(entry => entry.id === 'llm-pi-ai')?.config['providers'] as Record<string, Record<string, unknown>>)['local-one']
  assert.equal(updated?.['baseURL'], 'https://gateway.example.test/v1')
  assert.equal((updated?.['models'] as { id: string }[]).length, 2)

  writeFileSync(models, 'providers: {}\n')
  const third = prepareCatalog()
  const remaining = third.find(entry => entry.id === 'llm-pi-ai')?.config['providers'] as Record<string, unknown> | undefined
  assert.equal(remaining?.['local-one'], undefined)
  assert.doesNotMatch(readFileSync(join(profile, 'cordis.patch.yml'), 'utf8'), /local-one/u)
})
