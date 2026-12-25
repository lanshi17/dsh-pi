import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readAuxiliaryModels, setAuxiliaryModel } from '../src/providers/models/auxiliary-model.ts'
import {
  AUXILIARY_TASKS,
  describeAuxiliarySelection,
  parseAuxiliarySelection,
  type AuxiliaryTaskId,
} from '../src/shared/contracts/provider-options.js'
import { createFakeContext } from './helpers.ts'

function settingsFake(rows: Record<string, unknown>) {
  const mutations: { ns: string; ops: readonly unknown[] }[] = []
  return {
    mutations,
    settings: {
      describe: () => Object.entries(rows).map(([ns, value]) => ({ ns, value })),
      async mutate(ns: string, ops: readonly unknown[]) {
        mutations.push({ ns, ops })
      },
    },
  }
}

test('readAuxiliaryModels exposes the shared default and every built-in task', () => {
  const fake = settingsFake({
    'auxiliary-model': { model: 'automatic', reasoningEffort: 'low', candidates: [] },
    'auxiliary-model-session-title': { model: { provider: 'deepseek-official', model: 'deepseek-flash' }, reasoningEffort: 'off' },
    'auxiliary-model-timeline-report': { model: 'auxiliary' },
    'auxiliary-model-translation': { model: 'primary' },
    'auxiliary-model-auto-review': {},
  })
  const ctx = createFakeContext({ settings: fake.settings }).ctx
  const overview = readAuxiliaryModels(ctx)
  assert.ok(overview)
  assert.equal(overview.shared, 'automatic')
  assert.deepEqual(overview.tasks.map(task => [task.id, task.available, task.defaultModel, task.selection]), [
    ['session-title', true, 'auxiliary', { provider: 'deepseek-official', model: 'deepseek-flash' }],
    ['timeline-report', true, 'auxiliary', 'auxiliary'],
    ['translation', true, 'auxiliary', 'primary'],
    ['auto-review', true, 'primary', undefined],
  ])
  assert.equal(overview.tasks.length, AUXILIARY_TASKS.length)
})

test('readAuxiliaryModels falls back gracefully without settings or auxiliary rows', () => {
  assert.equal(readAuxiliaryModels(createFakeContext().ctx), undefined)
  assert.equal(readAuxiliaryModels(createFakeContext({ settings: settingsFake({ 'agent-default-model': {} }).settings }).ctx), undefined)
  const throwing = {
    describe: () => { throw new Error('settings unavailable') },
    mutate: async () => {},
  }
  assert.equal(readAuxiliaryModels(createFakeContext({ settings: throwing }).ctx), undefined)
  const partial = settingsFake({ 'auxiliary-model': {}, 'auxiliary-model-session-title': { model: 'auxiliary' } })
  const overview = readAuxiliaryModels(createFakeContext({ settings: partial.settings }).ctx)
  assert.equal(overview?.shared, 'automatic')
  assert.equal(overview?.tasks.find(task => task.id === 'session-title')?.selection, 'auxiliary')
  assert.equal(overview?.tasks.find(task => task.id === 'translation')?.available, false)
})

test('parseAuxiliarySelection and describeAuxiliarySelection understand every shape', () => {
  assert.equal(parseAuxiliarySelection('automatic'), 'automatic')
  assert.equal(parseAuxiliarySelection('primary'), 'primary')
  assert.equal(parseAuxiliarySelection('auxiliary'), 'auxiliary')
  assert.deepEqual(parseAuxiliarySelection({ provider: 'p', model: 'm' }), { provider: 'p', model: 'm' })
  assert.equal(parseAuxiliarySelection('other'), undefined)
  assert.equal(parseAuxiliarySelection({ provider: '', model: 'm' }), undefined)
  assert.equal(describeAuxiliarySelection(undefined), 'declared default')
  assert.equal(describeAuxiliarySelection('automatic'), 'automatic')
  assert.equal(describeAuxiliarySelection({ provider: 'p', model: 'm' }), 'p/m')
})

test('setAuxiliaryModel writes the shared and task rows and resets task overrides', async () => {
  const fake = settingsFake({ 'auxiliary-model': {}, 'auxiliary-model-session-title': {}, 'auxiliary-model-auto-review': {} })
  const ctx = createFakeContext({ settings: fake.settings }).ctx
  await setAuxiliaryModel(ctx, undefined, 'automatic')
  await setAuxiliaryModel(ctx, undefined, { provider: 'deepseek-official', model: 'deepseek-flash' })
  await setAuxiliaryModel(ctx, 'session-title', 'primary')
  await setAuxiliaryModel(ctx, 'auto-review', { provider: 'p', model: 'm' })
  await setAuxiliaryModel(ctx, 'translation', undefined)
  assert.deepEqual(fake.mutations, [
    { ns: 'auxiliary-model', ops: [{ op: 'set', path: ['model'], value: 'automatic' }] },
    { ns: 'auxiliary-model', ops: [{ op: 'set', path: ['model'], value: { provider: 'deepseek-official', model: 'deepseek-flash' } }] },
    { ns: 'auxiliary-model-session-title', ops: [{ op: 'set', path: ['model'], value: 'primary' }] },
    { ns: 'auxiliary-model-auto-review', ops: [{ op: 'set', path: ['model'], value: { provider: 'p', model: 'm' } }] },
    { ns: 'auxiliary-model-translation', ops: [{ op: 'unset', path: ['model'] }] },
  ])
})

test('setAuxiliaryModel rejects invalid selections and missing settings', async () => {
  const fake = settingsFake({ 'auxiliary-model': {}, 'auxiliary-model-session-title': {} })
  const ctx = createFakeContext({ settings: fake.settings }).ctx
  await assert.rejects(setAuxiliaryModel(ctx, undefined, 'primary'), /shared auxiliary model/u)
  await assert.rejects(setAuxiliaryModel(ctx, undefined, 'auxiliary'), /shared auxiliary model/u)
  await assert.rejects(setAuxiliaryModel(ctx, undefined, undefined), /shared auxiliary model/u)
  await assert.rejects(setAuxiliaryModel(ctx, 'session-title', 'automatic'), /cannot follow automatic/u)
  await assert.rejects(setAuxiliaryModel(ctx, 'session-title', { provider: '', model: 'm' }), /provider\/model route/u)
  await assert.rejects(setAuxiliaryModel(ctx, 'bogus' as unknown as AuxiliaryTaskId, 'auxiliary'), /Unknown auxiliary task/u)
  assert.equal(fake.mutations.length, 0)
  await assert.rejects(setAuxiliaryModel(createFakeContext().ctx, undefined, 'automatic'), /settings are unavailable/u)
})
