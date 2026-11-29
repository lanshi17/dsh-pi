import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PanelDescriptorLike, SettingsSectionLike } from '../src/contracts.js'
import { contributionState } from '../src/registry-state.js'
import { apply as applyTui } from '../src/tui-entry.js'
import { createFakeContext } from './helpers.js'

function baseConfig() {
  return { theme: false, statusField: false, hubPanel: false, settingsSection: false, commandTree: false }
}

test('a refused settings section unwinds the one already registered', () => {
  const sections: SettingsSectionLike[] = []
  const fake = createFakeContext({
    tuiSettingsSections: {
      register(section: SettingsSectionLike) {
        if (sections.length === 1) throw new Error('settings registry closed')
        sections.push(section)
        return () => {
          const index = sections.indexOf(section)
          if (index !== -1) sections.splice(index, 1)
        }
      },
    },
  })
  applyTui(fake.ctx, { ...baseConfig(), settingsSection: true })
  assert.equal(sections.length, 0)
  assert.equal(contributionState().settings, 0)
  assert.ok(fake.warnings.some(warning => String(warning[0]).includes('settings page was refused')))
})

test('a hub panel refused with no disposer is reported', () => {
  const fake = createFakeContext({
    tuiPanels: {
      register(_definition: PanelDescriptorLike) {
        return undefined
      },
      list: () => [],
      open: () => false,
    },
  })
  applyTui(fake.ctx, { ...baseConfig(), hubPanel: true })
  assert.equal(contributionState().hub, false)
  assert.ok(fake.warnings.some(warning => String(warning[0]).includes('Pi Hub panel was refused')))
})

test('a throwing footer field is reported', () => {
  const fake = createFakeContext({
    tuiStatus: {
      setField() {
        throw new Error('footer registry closed')
      },
    },
  })
  applyTui(fake.ctx, { ...baseConfig(), statusField: true })
  assert.equal(contributionState().footer, false)
  assert.ok(fake.warnings.some(warning => String(warning[0]).includes('footer field was refused')))
})

test('a throwing command tree is reported', () => {
  const fake = createFakeContext({
    tuiCommandTrees: {
      register() {
        throw new Error('tree registry closed')
      },
    },
  })
  applyTui(fake.ctx, { ...baseConfig(), commandTree: true })
  assert.equal(contributionState().completion, false)
  assert.ok(fake.warnings.some(warning => String(warning[0]).includes('completion tree was refused')))
})
