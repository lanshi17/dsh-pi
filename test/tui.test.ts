import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { CommandResultLike, CommandTreeProviderLike, PanelDescriptorLike, SceneDescriptorLike, SettingsSectionLike, ThemeDescriptorLike } from '../src/contracts.js'
import { apply } from '../src/index.js'
import { contributionState } from '../src/registry-state.js'
import { apply as applyTui } from '../src/tui-entry.js'
import { createFakeContext, createFakeHost } from './helpers.js'

function tuiServices() {
  const themes: ThemeDescriptorLike[] = []
  const fields: { key: string; text: string; options?: Record<string, unknown> }[] = []
  const panels: PanelDescriptorLike[] = []
  const settings: SettingsSectionLike[] = []
  const trees: CommandTreeProviderLike[] = []
  const scenes: SceneDescriptorLike[] = []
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
    tuiCommandTrees: {
      register(definition: CommandTreeProviderLike) {
        trees.push(definition)
        return () => {
          const index = trees.indexOf(definition)
          if (index !== -1) trees.splice(index, 1)
        }
      },
    },
    tuiScenes: {
      register(definition: SceneDescriptorLike) {
        scenes.push(definition)
        return () => {
          const index = scenes.indexOf(definition)
          if (index !== -1) scenes.splice(index, 1)
        }
      },
      open(id: string) {
        opened.push(id)
        return true
      },
    },
  }
  return { services, themes, fields, panels, settings, trees, scenes, opened }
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
    projectMemoryPath: join(root, 'memory.jsonl'),
    userMemoryPath: join(root, 'user-memory.jsonl'),
  })
  applyTui(fake.ctx, {
    theme: true,
    statusField: true,
    hubPanel: true,
    settingsSection: true,
    statsScene: true,
    projectRulesPath: join(root, 'project.md'),
    userRulesPath: join(root, 'user.md'),
    projectMemoryPath: join(root, 'memory.jsonl'),
    userMemoryPath: join(root, 'user-memory.jsonl'),
  })

  assert.deepEqual(tui.themes.map(theme => theme.name), ['omp', 'omp-paper', 'pi', 'pi-paper', 'pi-contrast', 'pi-paper-contrast'])
  assert.equal(tui.fields.length, 1)
  assert.equal(tui.fields[0]?.text, 'π')
  assert.equal(tui.panels.length, 1)
  assert.equal(tui.panels[0]?.id, 'hub')
  assert.equal(tui.panels[0]?.icon, 'π')
  assert.equal(tui.settings.length, 2)
  assert.deepEqual(tui.settings.map(section => section.ns), ['dsh-pi', 'dsh-pi-tui'])
  assert.equal(tui.scenes.length, 1)
  assert.equal(tui.scenes[0]?.id, 'pi-stats')
  assert.deepEqual(contributionState(), {
    themes: 6,
    hub: true,
    footer: true,
    settings: 2,
    completion: true,
    scene: true,
    config: { theme: true, statusField: true, hubPanel: true, commandTree: true, settingsSection: true, statsScene: true },
  })
  assert.equal(tui.trees.length, 1)
  assert.equal(tui.trees[0]?.root, 'pi')
  assert.deepEqual(tui.trees[0]?.children(['pi']).map(node => node.name), [
    'status', 'config', 'context', 'reload', 'rules', 'rule', 'clear', 'memory', 'review', 'commit', 'handoff', 'hub', 'stats', 'skills', 'persona', 'keywords', 'doctor', 'help',
  ])
  assert.deepEqual(tui.trees[0]?.children(['pi', 'clear']).map(node => node.name), ['project', 'user', 'all'])
  assert.deepEqual(tui.trees[0]?.children(['pi', 'rule']).map(node => node.name), ['--user', '--remove', '--edit', '<text>'])
  assert.deepEqual(tui.trees[0]?.children(['pi', 'rule', '--user']), [])
  assert.deepEqual(tui.trees[0]?.children(['pi', 'memory']).map(node => node.name), [
    'status', 'list', 'add', 'search', 'remove', 'edit', 'clear', 'export', 'import',
  ])
  assert.deepEqual(tui.trees[0]?.children(['pi', 'memory', 'clear']).map(node => node.name), ['project', 'user', 'all'])
  assert.deepEqual(tui.trees[0]?.children(['pi', 'memory', 'list']).map(node => node.name), ['project', 'user'])
  assert.deepEqual(tui.trees[0]?.children(['pi', 'commit']).map(node => node.name), ['--execute', '<note>'])

  const command = host.commands[0]
  assert.ok(command)
  const config = command.handler({
    agent: { session: { header: { cwd: root } } },
    rawInput: ' config',
    signal: new AbortController().signal,
  }) as CommandResultLike
  assert.equal(config.kind, 'success')
  assert.match(config.kind === 'success' ? config.text ?? '' : '', /tui\s+theme on · footer on · hub on · completion on · settings on/u)
  const added = command.handler({
    agent: { session: { header: { cwd: root } } },
    rawInput: ' rule A TUI rule',
    signal: new AbortController().signal,
  }) as CommandResultLike
  assert.equal(added.kind, 'success')
  assert.equal(tui.fields.at(-1)?.text, 'π 1')
  const memory = command.handler({
    agent: { session: { header: { cwd: root } } },
    rawInput: ' memory add A footer memory',
    signal: new AbortController().signal,
  }) as CommandResultLike
  assert.equal(memory.kind, 'success')
  assert.match(String(tui.fields.at(-1)?.options?.detail), /1 rule · .*1 memory/u)

  const hub = command.handler({
    agent: { session: { header: { cwd: root } } },
    rawInput: ' hub',
    signal: new AbortController().signal,
  }) as CommandResultLike
  assert.equal(hub.kind, 'success')
  assert.deepEqual(tui.opened, ['dsh-pi:hub'])
  fake.emit('dsh-pi/open-stats')
  assert.deepEqual(tui.opened, ['dsh-pi:hub', 'pi-stats'])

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
  assert.equal(tui.trees.length, 0)
  assert.equal(host.sections.length, 0)
  assert.equal(host.skills.length, 0)
  assert.equal(host.commands.length, 0)
  assert.equal(host.tools.length, 0)
  assert.deepEqual(contributionState(), { themes: 0, hub: false, footer: false, settings: 0, completion: false, scene: false })
})

test('commandTree: false skips the /pi completion provider', () => {
  const host = createFakeHost()
  const tui = tuiServices()
  const fake = createFakeContext({ ...host.services, ...tui.services })
  applyTui(fake.ctx, { commandTree: false })
  assert.equal(tui.trees.length, 0)
  fake.disposeAll()
})

test('contribution state reflects a refused theme registration', () => {
  const fake = createFakeContext({
    tuiThemes: {
      register() {
        throw new Error('theme registry closed')
      },
    },
  })
  applyTui(fake.ctx, { theme: true, statusField: false, hubPanel: false, settingsSection: false, commandTree: false })
  assert.equal(contributionState().themes, 0)
  assert.ok(fake.warnings.some(warning => String(warning[0]).includes('theme "pi" was refused')))
  fake.disposeAll()
  assert.equal(contributionState().themes, 0)
})

test('the TUI row survives without the optional command-tree service', () => {
  const host = createFakeHost()
  const tui = tuiServices()
  delete (tui.services as Record<string, unknown>)['tuiCommandTrees']
  const fake = createFakeContext({ ...host.services, ...tui.services })
  applyTui(fake.ctx, { theme: true, statusField: false, hubPanel: true, settingsSection: true })
  assert.equal(tui.themes.length, 6)
  assert.equal(tui.panels.length, 1)
  assert.equal(tui.settings.length, 2)
  assert.equal(tui.scenes.length, 1)
  assert.equal(contributionState().themes, 6)
  assert.equal(contributionState().completion, false)
  assert.equal(contributionState().scene, true)
  fake.disposeAll()
})
