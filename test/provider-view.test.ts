/**
 * Provider list row vocabulary shared by `/provider` and the data center.
 * @module dsh-pi/test/provider-view
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  declaredModelCount,
  modelProviderRow,
  providerSectionRow,
} from '../src/terminal/chat/provider-view.ts'

const en = (fallback: string) => fallback
const zh = (_fallback: string, cn: string) => cn

test('configured routes show label, model count, key and route role', () => {
  const row = modelProviderRow({
    name: 'fake',
    label: 'Fake',
    profile: { displayName: 'Fake', apiKeyEnv: 'FAKE_KEY', models: [{ id: 'a' }, { id: 'b' }] },
    registered: true,
    current: true,
    isDefault: true,
    configurable: true,
    actionable: true,
  }, en)
  assert.equal(row.text, '● fake · Fake · 2 models · key FAKE_KEY · default · current')
  assert.equal(row.tone, 'accent')
  assert.equal(row.selectable, true)
})

test('profile-only routes warn that their adapter is not registered', () => {
  const row = modelProviderRow({
    name: 'orphan',
    profile: { models: [{ id: 'only' }] },
    registered: false,
    current: false,
    isDefault: false,
    configurable: false,
    actionable: true,
  }, en)
  assert.equal(row.text, '  orphan · 1 model · adapter not registered')
  assert.equal(row.tone, 'warning')
  assert.equal(row.selectable, true)
})

test('built-in adapters distinguish configurable onboarding from read-only rows', () => {
  const configurable = modelProviderRow({
    name: 'deepseek',
    label: 'DeepSeek',
    registered: true,
    current: false,
    isDefault: true,
    configurable: true,
    actionable: true,
  }, en)
  assert.equal(configurable.text, '  deepseek · DeepSeek · not configured · default')
  assert.equal(configurable.tone, undefined)
  assert.equal(configurable.selectable, true)

  const readOnly = modelProviderRow({
    name: 'local',
    label: 'Local',
    registered: true,
    current: false,
    isDefault: false,
    configurable: false,
    actionable: false,
  }, en)
  assert.equal(readOnly.text, '  local · Local · built-in')
  assert.equal(readOnly.tone, 'dim')
  assert.equal(readOnly.selectable, false)
})

test('rows localize in Chinese', () => {
  const row = modelProviderRow({
    name: 'fake',
    label: 'Fake',
    profile: { displayName: 'Fake', apiKeyEnv: 'FAKE_KEY', models: [{ id: 'a' }, { id: 'b' }] },
    registered: true,
    current: true,
    isDefault: true,
    configurable: true,
    actionable: true,
  }, zh)
  assert.equal(row.text, '● fake · Fake · 2 个模型 · 密钥 FAKE_KEY · 默认 · 当前')
})

test('declared model count ignores malformed entries', () => {
  assert.equal(declaredModelCount({}), 0)
  assert.equal(declaredModelCount({ models: 'nope' }), 0)
  assert.equal(declaredModelCount({ models: [{ id: '' }, { id: 'ok' }, null, { id: 4 }] }), 1)
})

test('section headings are accent bold and never selectable', () => {
  assert.deepEqual(providerSectionRow('Model providers'), {
    text: 'Model providers',
    tone: 'accent',
    bold: true,
    selectable: false,
  })
})
