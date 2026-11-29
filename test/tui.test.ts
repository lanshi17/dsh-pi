import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { CommandResultLike, PanelDescriptorLike, SettingsSectionLike, ThemeDescriptorLike } from '../src/contracts.js'
import { apply } from '../src/index.js'
import { apply as applyTui } from '../src/tui-entry.js'
import { createFakeContext, createFakeHost } from './helpers.js'

function tuiServices() {
  const themes: ThemeDescriptorLike[] = []
  const fields: { key: string; text: string; options?: Record<string, unknown> }[] = []
  const panels: PanelDescriptorLike[] = []
  const settings: SettingsSectionLike[] = []
  const opened: string[] = []
  const services = {
    tuiThemes: {
      register(definition: ThemeDescriptorLike) {
        themes.push(definition)
        return () => {
          const index = themes.indexOf(definition)
          if (index !== -1) themes.splice(index, 1)
        }
      },
    },
    tuiStatus: {
      setField(key: string, text: string, options?: Record<string, unknown>) {
        fields.push({ key, text, options })
        return () => {
          const index = fields.findIndex(field => field.key === key)
          if (index !== -1) fields.splice(index, 1)
        }
      },
    },
    tuiPanels: {
      register(definition: PanelDescriptorLike) {
        panels.push(definition)
        return () => {
          const index = panels.indexOf(definition)
          if (index !== -1) panels.splice(index, 1)
        }
      },
      list() {
        return panels.map(panel => ({ id: `dsh-pi:${panel.id}`, title: panel.title, source: 'plugin' }))
      },
      open(id: string) {
        opened.push(id)
        return true
      },
    },
    tuiSettingsSections: {
      register(definition: SettingsSectionLike) {
        settings.push(definition)
        return () => {
          const index = settings.indexOf(definition)
          if (index !== -1) settings.splice(index, 1)
        }
      },
    },
  }
  return { services, themes, fields, panels, settings, opened }
}

test('the TUI row registers Pi theme, footer, Hub and settings, then unwinds', t => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-tui-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const host = createFakeHost()
  const tui = tuiServices()
  const fake = createFakeContext({ ...host.services, ...tui.services })

  apply(fake.ctx, {
    personaText: 'TEST PERSONA',
    projectRulesPath: join(root, 'project.md'),
    userRulesPath: join(root, 'user.md'),
  })
  applyTui(fake.ctx, {
    theme: true,
    statusField: true,
    hubPanel: true,
    settingsSection: true,
    projectRulesPath: join(root, 'project.md'),
    userRulesPath: join(root, 'user.md'),
  })

  assert.deepEqual(tui.themes.map(theme => theme.name), ['pi', 'pi-paper'])
  assert.equal(tui.fields.length, 1)
  assert.equal(tui.fields[0]?.text, 'π')
  assert.equal(tui.panels.length, 1)
  assert.equal(tui.panels[0]?.id, 'hub')
  assert.equal(tui.panels[0]?.icon, 'π')
  assert.equal(tui.settings.length, 2)
  assert.deepEqual(tui.settings.map(section => section.ns), ['dsh-pi', 'dsh-pi-tui'])

  const command = host.commands[0]
  assert.ok(command)
  const added = command.handler({
    agent: { session: { header: { cwd: root } } },
    rawInput: ' rule A TUI rule',
    signal: new AbortController().signal,
  }) as CommandResultLike
  assert.equal(added.kind, 'success')
  assert.equal(tui.fields.at(-1)?.text, 'π 1')

  const hub = command.handler({
    agent: { session: { header: { cwd: root } } },
    rawInput: ' hub',
    signal: new AbortController().signal,
  }) as CommandResultLike
  assert.equal(hub.kind, 'success')
  assert.deepEqual(tui.opened, ['dsh-pi:hub'])

  const cleared = command.handler({
    agent: { session: { header: { cwd: root } } },
    rawInput: ' clear project',
    signal: new AbortController().signal,
  }) as CommandResultLike
  assert.equal(cleared.kind, 'success')
  assert.equal(tui.fields.at(-1)?.text, 'π')

  fake.disposeAll()
  assert.equal(tui.themes.length, 0)
  assert.equal(tui.fields.length, 0)
  assert.equal(tui.panels.length, 0)
  assert.equal(tui.settings.length, 0)
  assert.equal(host.sections.length, 0)
  assert.equal(host.skills.length, 0)
  assert.equal(host.commands.length, 0)
  assert.equal(host.tools.length, 0)
})
