/**
 * Permission-preset cycling and `/permission` argument completion.
 * @module dsh-pi/test/permissions
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { CombinedAutocompleteProvider } from '@earendil-works/pi-tui'
import { ReferenceAutocompleteProvider } from '../src/terminal/chat/autocomplete.ts'
import { WorkspaceFileSearch } from '../src/terminal/chat/file-autocomplete.ts'
import {
  currentPermissionPreset,
  nextPermissionPreset,
  permissionPresetChoices,
  permissionPresetCompletions,
  type PermissionPresetsLike,
} from '../src/terminal/chat/permissions.ts'

function service(): PermissionPresetsLike {
  return {
    names: ['read-only', 'workspace-write', 'danger-full-access'],
    catalog: () => ({
      options: [
        { value: 'read-only', name: 'read-only', description: 'Read only.' },
        { value: 'workspace-write', name: 'workspace-write', description: 'Write in the workspace.' },
        { value: 'danger-full-access', name: 'Full access', description: 'No prompts.' },
      ],
    }),
    current: () => 'workspace-write',
  }
}

test('permission presets cycle in host order and recover from custom state', () => {
  const presets = service()
  assert.deepEqual(permissionPresetChoices(presets).map(option => option.value), [
    'read-only', 'workspace-write', 'danger-full-access',
  ])
  assert.equal(nextPermissionPreset(presets, 'read-only'), 'workspace-write')
  assert.equal(nextPermissionPreset(presets, 'workspace-write'), 'danger-full-access')
  assert.equal(nextPermissionPreset(presets, 'danger-full-access'), 'read-only')
  assert.equal(nextPermissionPreset(presets, 'custom'), 'read-only')
  assert.equal(nextPermissionPreset(presets, undefined), 'read-only')
  assert.equal(nextPermissionPreset({}, 'read-only'), undefined)
  assert.equal(currentPermissionPreset(presets, {}), 'workspace-write')
  assert.equal(currentPermissionPreset({ current: () => { throw new Error('not ready') } }, {}), undefined)
  assert.equal(currentPermissionPreset(undefined, {}), undefined)
})

test('permission presets fall back to names when the catalog is unavailable', () => {
  const presets: PermissionPresetsLike = {
    names: ['workspace-write', 'danger-full-access'],
    catalog: () => { throw new Error('not ready') },
  }
  assert.deepEqual(permissionPresetChoices(presets), [
    { value: 'workspace-write', label: 'workspace-write', description: 'permission preset' },
    { value: 'danger-full-access', label: 'danger-full-access', description: 'permission preset' },
  ])
  assert.deepEqual(permissionPresetCompletions(presets, undefined, '').map(option => option.value), [
    'workspace-write', 'danger-full-access',
  ])
  assert.deepEqual(permissionPresetCompletions(presets, undefined, 'danger').map(option => option.value), ['danger-full-access'])
  assert.deepEqual(permissionPresetCompletions(presets, undefined, 'two words'), [])
})

test('malformed permission service data is validated at the boundary', () => {
  const malformed: PermissionPresetsLike = {
    catalog: () => ({
      options: [
        null,
        { value: 42 },
        { value: '  ' },
        { value: 'read-only', name: 7, description: false },
        { value: 'read-only' },
        { value: 'danger-full-access', description: '' },
      ],
    }),
  }
  assert.deepEqual(permissionPresetChoices(malformed), [
    { value: 'read-only', label: 'read-only', description: 'permission preset' },
    { value: 'danger-full-access', label: 'danger-full-access', description: 'permission preset' },
  ])
  assert.deepEqual(permissionPresetChoices({ names: 'not-an-array' }), [])
  assert.deepEqual(permissionPresetChoices({
    catalog: () => ({ options: 'not-an-array' }),
    names: ['read-only', 7, 'read-only'],
  }), [
    { value: 'read-only', label: 'read-only', description: 'permission preset' },
  ])
  assert.equal(currentPermissionPreset({ current: () => 42 }, {}), undefined)
  assert.equal(currentPermissionPreset({ current: () => '  ' }, {}), undefined)
})

test('/permission argument completions mark the current preset', () => {
  const choices = permissionPresetCompletions(service(), 'workspace-write', '')
  assert.equal(choices.find(option => option.value === 'workspace-write')?.description, 'current · Write in the workspace.')
  assert.equal(choices.find(option => option.value === 'read-only')?.description, 'Read only.')
  assert.deepEqual(permissionPresetCompletions(service(), 'workspace-write', 'full').map(option => option.value), [
    'danger-full-access',
  ])
})

test('forced Tab on a slash command argument returns command completions instead of paths', async () => {
  const presets = service()
  const base = new CombinedAutocompleteProvider([{
    name: 'permission',
    description: 'Switch the permission preset',
    argumentHint: '<preset>',
    getArgumentCompletions: (prefix: string) => {
      const items = permissionPresetCompletions(presets, 'workspace-write', prefix)
      return items.length === 0 ? null : items
    },
  }], process.cwd())
  const files = new WorkspaceFileSearch(process.cwd(), { maxEntries: 10, maxResults: 10, excludedDirectories: [] })
  const provider = new ReferenceAutocompleteProvider(base, files, undefined, {} as Agent)
  const options = { signal: new AbortController().signal, force: true }
  const result = await provider.getSuggestions(['/permission '], 0, 12, options)
  assert.deepEqual(result?.items.map(item => item.value), [
    'read-only', 'workspace-write', 'danger-full-access',
  ])
  assert.equal(result?.prefix, '')
  const filtered = await provider.getSuggestions(['/permission read'], 0, 16, options)
  assert.deepEqual(filtered?.items.map(item => item.value), ['read-only'])
})
