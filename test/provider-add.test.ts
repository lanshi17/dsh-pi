/**
 * `/provider add` parsing and the settings value it writes.
 * @module dsh-pi/test/provider-add
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseProviderAdd, parseProviderRemove, providerSettingsValue } from '../src/terminal/chat/providers/provider-add.ts'

test('parses a full declaration with defaults', () => {
  const parsed = parseProviderAdd('acme --base-url https://gw.example/v1 --model big --api-key-env ACME_KEY --display "Acme Gateway" --context 65536 --max-tokens 4096')
  assert.ok('profile' in parsed)
  assert.deepEqual(parsed.profile, {
    name: 'acme',
    displayName: 'Acme Gateway',
    apiKeyEnv: 'ACME_KEY',
    api: 'openai-completions',
    baseURL: 'https://gw.example/v1',
    model: 'big',
    contextWindow: 65536,
    maxTokens: 4096,
  })
  assert.deepEqual(providerSettingsValue(parsed.profile), {
    displayName: 'Acme Gateway',
    apiKeyEnv: 'ACME_KEY',
    api: 'openai-completions',
    baseURL: 'https://gw.example/v1',
    models: [{ id: 'big', contextWindow: 65536, maxTokens: 4096 }],
  })
})

test('rejects missing, malformed and unknown arguments', () => {
  const error = (raw: string): string => {
    const parsed = parseProviderAdd(raw)
    assert.ok('error' in parsed, `expected an error for: ${raw}`)
    return parsed.error
  }
  assert.match(error(''), /Name the route exactly once/u)
  assert.match(error('a b --base-url https://x --model m'), /Name the route exactly once/u)
  assert.match(error('Bad --base-url https://x --model m'), /lower-case/u)
  assert.match(error('ok --model m'), /--base-url is required/u)
  assert.match(error('ok --base-url ftp://x --model m'), /http\(s\)/u)
  for (const url of ['https://user:secret@example.org/v1', 'https://example.org/?key=secret']) {
    assert.doesNotMatch(error(`ok --base-url ${url} --model m`), /secret/u)
  }
  assert.match(error('ok --base-url https://x'), /--model is required/u)
  assert.match(error('ok --base-url https://x --model m --api-key-env lower'), /upper-case/u)
  assert.match(error('ok --base-url https://x --model m --context nope'), /positive integer/u)
  assert.match(error('ok --base-url https://x --model m --input'), /needs a value/u)
  assert.match(error('ok --base-url https://x --model m --input audio'), /only text and image/u)
  assert.match(error('ok --base-url https://x --model m --input ,'), /needs text, image/u)
  assert.match(error('ok --base-url https://x --model m --bogus 1'), /Unknown flag --bogus/u)
  assert.match(error('ok --base-url https://x --model m --api'), /needs a value/u)
})

test('omits optional fields when they are absent', () => {
  const parsed = parseProviderAdd('local --base-url http://127.0.0.1:8080/v1 --model m')
  assert.ok('profile' in parsed)
  assert.deepEqual(providerSettingsValue(parsed.profile), {
    api: 'openai-completions',
    baseURL: 'http://127.0.0.1:8080/v1',
    models: [{ id: 'm' }],
  })
})

test('--input declares request modalities for a custom model in canonical order', () => {
  const parsed = parseProviderAdd('vision --base-url https://gw.example/v1 --model v1 --input image,text,image')
  assert.ok('profile' in parsed)
  assert.deepEqual(parsed.profile.input, ['text', 'image'])
  assert.deepEqual(providerSettingsValue(parsed.profile), {
    api: 'openai-completions',
    baseURL: 'https://gw.example/v1',
    models: [{ id: 'v1', input: ['text', 'image'] }],
  })
})

test('remove accepts one lower-case route name', () => {
  assert.deepEqual(parseProviderRemove('acme'), { name: 'acme' })
  assert.deepEqual(parseProviderRemove('  acme-2  '), { name: 'acme-2' })
  assert.match((parseProviderRemove('') as { error: string }).error, /Usage: \/provider remove/u)
  assert.match((parseProviderRemove('Acme') as { error: string }).error, /lower-case/u)
})

test('--default marks the route as the default selection', () => {
  const parsed = parseProviderAdd('acme --base-url https://x.test/v1 --model big --default')
  assert.ok('profile' in parsed)
  assert.equal(parsed.profile.asDefault, true)
  const without = parseProviderAdd('acme --base-url https://x.test/v1 --model big')
  assert.ok('profile' in without)
  assert.equal(without.profile.asDefault, undefined)
  assert.match((parseProviderAdd('acme --base-url https://x.test/v1 --model big --default --default') as { error: string }).error, /--default appears twice/u)
})

test('a catalog route persists only its credential reference', () => {
  assert.deepEqual(providerSettingsValue({
    name: 'deepseek',
    apiKeyEnv: 'DEEPSEEK_API_KEY',
    api: 'openai-completions',
    baseURL: 'https://api.deepseek.com/v1',
    model: 'deepseek-v4-pro',
    catalog: true,
  }), { apiKeyEnv: 'DEEPSEEK_API_KEY' })
  assert.deepEqual(providerSettingsValue({
    name: 'openai',
    displayName: 'OpenAI',
    api: 'openai-responses',
    baseURL: 'https://api.openai.com/v1',
    model: 'gpt-5.5',
    catalog: true,
  }), { displayName: 'OpenAI' })
})
