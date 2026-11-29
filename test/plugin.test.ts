import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { CommandDefinitionLike, CommandInvocationLike, CommandResultLike } from '../src/contracts.js'
import { resolveConfig } from '../src/config.js'
import { apply } from '../src/index.js'
import { createRuleTool } from '../src/tool.js'
import { createFakeContext, createFakeHost } from './helpers.js'

function fixture(): { root: string; projectRulesPath: string; userRulesPath: string; cleanup(): void } {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-plugin-'))
  return {
    root,
    projectRulesPath: join(root, '.dsh-pi/rules.md'),
    userRulesPath: join(root, 'user-rules.md'),
    cleanup: () => {
      rmSync(root, { recursive: true, force: true })
    },
  }
}

function invocation(cwd: string, rawInput: string): CommandInvocationLike {
  return {
    agent: { session: { header: { cwd } } },
    rawInput,
    signal: new AbortController().signal,
  }
}

function loadFile(path: string): string {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

test('apply registers persona, rules, skills, /pi and pi_rule', t => {
  const { root, projectRulesPath, userRulesPath, cleanup } = fixture()
  t.after(cleanup)
  const host = createFakeHost()
  const fake = createFakeContext(host.services)

  apply(fake.ctx, {
    personaText: 'TEST PERSONA',
    projectRulesPath,
    userRulesPath,
  })

  assert.deepEqual(host.sections.map(section => section.name), ['dsh-pi:persona', 'dsh-pi:rules'])
  const persona = host.sections[0]?.text
  assert.equal(typeof persona, 'function')
  assert.equal((persona as () => string)(), 'TEST PERSONA')
  assert.equal(host.skills.length, 4)
  assert.deepEqual(host.skills.map(skill => skill.name).sort(), [
    'pi-workflow',
    'semantic-compression',
    'system-prompts',
    'tool-prompt-optimization',
  ])
  assert.equal(host.commands.length, 1)
  assert.equal(host.commands[0]?.name, 'pi')
  assert.equal(host.tools.length, 1)
  assert.equal(host.tools[0]?.name, 'pi_rule')
  assert.deepEqual(host.tools[0]?.parameters.required, ['action'])

  fake.disposeAll()
  assert.equal(host.sections.length, 0)
  assert.equal(host.skills.length, 0)
  assert.equal(host.commands.length, 0)
  assert.equal(host.tools.length, 0)
})

test('the rules prompt section reads the session directory lazily', t => {
  const { root, projectRulesPath, userRulesPath, cleanup } = fixture()
  t.after(cleanup)
  const host = createFakeHost()
  const fake = createFakeContext(host.services)
  apply(fake.ctx, { projectRulesPath, userRulesPath })

  const rulesSection = host.sections.find(section => section.name === 'dsh-pi:rules')
  assert.ok(rulesSection)
  assert.equal(typeof rulesSection.text, 'function')
  const render = rulesSection.text as (context: unknown) => string
  assert.equal(render({ session: { header: { cwd: root } } }), '')

  const command = host.commands[0]
  assert.ok(command)
  const result = command.handler(invocation(root, ' rule Always write a test first')) as CommandResultLike
  assert.equal(result.kind, 'success')
  assert.match(result.kind === 'success' ? result.text ?? '' : '', /Added project rule #1/u)

  const raw = readFileSync(projectRulesPath, 'utf8')
  assert.match(raw, /- Always write a test first/u)
  const injected = render({ session: { header: { cwd: root } } })
  assert.match(injected, /Always write a test first/u)
  assert.match(injected, /<dsh-pi-rules>/u)
})

test('/pi manages rules and reports status without a UI', t => {
  const { root, projectRulesPath, userRulesPath, cleanup } = fixture()
  t.after(cleanup)
  const host = createFakeHost()
  const fake = createFakeContext(host.services)
  apply(fake.ctx, { projectRulesPath, userRulesPath })

  const command = host.commands[0]
  assert.ok(command)

  const added = command.handler(invocation(root, ' rule --user Never narrate token budgets')) as CommandResultLike
  assert.equal(added.kind, 'success')
  assert.match(added.kind === 'success' ? added.text ?? '' : '', /Added user rule #1/u)

  const listed = command.handler(invocation(root, ' rules')) as CommandResultLike
  assert.equal(listed.kind, 'success')
  assert.match(listed.kind === 'success' ? listed.text ?? '' : '', /User rules/u)
  assert.match(listed.kind === 'success' ? listed.text ?? '' : '', /Never narrate token budgets/u)

  const status = command.handler(invocation(root, ' status')) as CommandResultLike
  assert.equal(status.kind, 'success')
  assert.match(status.kind === 'success' ? status.text ?? '' : '', /rules: 1/u)
  assert.match(status.kind === 'success' ? status.text ?? '' : '', /tool: pi_rule/u)
  assert.match(status.kind === 'success' ? status.text ?? '' : '', /magic keywords: on/u)

  const config = command.handler(invocation(root, ' config')) as CommandResultLike
  assert.equal(config.kind, 'success')
  assert.match(config.kind === 'success' ? config.text ?? '' : '', /host\s+persona on/u)
  assert.match(config.kind === 'success' ? config.text ?? '' : '', /tui\s+not active in this process/u)

  const doctor = command.handler(invocation(root, ' doctor')) as CommandResultLike
  assert.equal(doctor.kind, 'success')
  assert.match(doctor.kind === 'success' ? doctor.text ?? '' : '', /dsh-pi .* doctor/u)
  assert.match(doctor.kind === 'success' ? doctor.text ?? '' : '', /TUI services/u)
  assert.match(doctor.kind === 'success' ? doctor.text ?? '' : '', /project rules/u)
  assert.match(doctor.kind === 'success' ? doctor.text ?? '' : '', /prompt sections 2 registered/u)
  assert.match(doctor.kind === 'success' ? doctor.text ?? '' : '', /4 registered/u)
  assert.match(doctor.kind === 'success' ? doctor.text ?? '' : '', /pi_rule registered/u)

  const skills = command.handler(invocation(root, ' skills')) as CommandResultLike
  assert.equal(skills.kind, 'success')
  assert.match(skills.kind === 'success' ? skills.text ?? '' : '', /4, 4 registered/u)

  const persona = command.handler(invocation(root, ' persona')) as CommandResultLike
  assert.equal(persona.kind, 'success')
  assert.match(persona.kind === 'success' ? persona.text ?? '' : '', /Working style/u)

  const keywords = command.handler(invocation(root, ' keywords')) as CommandResultLike
  assert.equal(keywords.kind, 'success')
  assert.match(keywords.kind === 'success' ? keywords.text ?? '' : '', /Magic keywords \(on\)/u)
  assert.match(keywords.kind === 'success' ? keywords.text ?? '' : '', /orchestrate/u)
  assert.match(keywords.kind === 'success' ? keywords.text ?? '' : '', /needs a subagent/u)

  const removed = command.handler(invocation(root, ' rule --remove 1 --user')) as CommandResultLike
  assert.equal(removed.kind, 'success')
  assert.match(removed.kind === 'success' ? removed.text ?? '' : '', /Removed user rule #1: Never narrate token budgets/u)
  assert.equal(loadFile(userRulesPath), '')

  const addedAgain = command.handler(invocation(root, ' rule --user Never narrate token budgets')) as CommandResultLike
  assert.equal(addedAgain.kind, 'success')

  const literal = command.handler(invocation(root, ' rule -- Keep --remove literal')) as CommandResultLike
  assert.equal(literal.kind, 'success')
  assert.match(readFileSync(projectRulesPath, 'utf8'), /Keep --remove literal/u)

  const edited = command.handler(invocation(root, ' rule --edit 1 Keep --remove literal, but shorter')) as CommandResultLike
  assert.equal(edited.kind, 'success')
  assert.match(edited.kind === 'success' ? edited.text ?? '' : '', /Updated project rule #1/u)
  assert.match(readFileSync(projectRulesPath, 'utf8'), /Keep --remove literal, but shorter/u)
  assert.doesNotMatch(readFileSync(projectRulesPath, 'utf8'), /^- Keep --remove literal$/mu)

  const unchanged = command.handler(invocation(root, ' rule --edit 1 Keep --remove literal, but shorter')) as CommandResultLike
  assert.equal(unchanged.kind, 'success')
  assert.match(unchanged.kind === 'success' ? unchanged.text ?? '' : '', /already says/u)

  const cleared = command.handler(invocation(root, ' clear user')) as CommandResultLike
  assert.equal(cleared.kind, 'success')
  assert.match(cleared.kind === 'success' ? cleared.text ?? '' : '', /Cleared 1 rule/u)

  const help = command.handler(invocation(root, ' help')) as CommandResultLike
  assert.equal(help.kind, 'success')
  assert.match(help.kind === 'success' ? help.text ?? '' : '', /\/pi rule <text>/u)
  assert.match(help.kind === 'success' ? help.text ?? '' : '', /\/pi keywords/u)
  assert.match(help.kind === 'success' ? help.text ?? '' : '', /pi_rule tool/u)

  const unknown = command.handler(invocation(root, ' nope')) as CommandResultLike
  assert.equal(unknown.kind, 'error')
  assert.match(unknown.kind === 'error' ? unknown.text : '', /Unknown \/pi subcommand/u)
})

test('pi_rule adds, lists and clears the same files as /pi', async t => {
  const { root, projectRulesPath, userRulesPath, cleanup } = fixture()
  t.after(cleanup)
  const config = resolveConfig({ projectRulesPath, userRulesPath })
  const tool = createRuleTool(config, () => root)

  await assert.rejects(() => tool.execute({ action: 'add' }), /requires text/u)
  await assert.rejects(() => tool.execute({ action: 'nope' }), /action must be/u)
  await assert.rejects(() => tool.execute({ action: 'add', text: 'x', scope: 'all' }), /scope=all/u)

  const added = await tool.execute({ action: 'add', text: 'Prefer the focused test', scope: 'project' })
  assert.equal(added, 'Added project rule #1: Prefer the focused test')
  assert.match(readFileSync(projectRulesPath, 'utf8'), /- Prefer the focused test/u)

  const duplicate = await tool.execute({ action: 'add', text: 'Prefer the focused test' })
  assert.equal(duplicate, 'Already present as project rule #1: Prefer the focused test')

  const userRule = await tool.execute({ action: 'add', text: 'Keep answers terse', scope: 'user' })
  assert.equal(userRule, 'Added user rule #1: Keep answers terse')

  const listed = await tool.execute({ action: 'list' })
  assert.equal(listed, '[project #1] Prefer the focused test\n[user #1] Keep answers terse')

  await assert.rejects(() => tool.execute({ action: 'remove' }), /positive integer index/u)
  const edited = await tool.execute({ action: 'edit', index: 1, text: 'Keep answers very terse' })
  assert.equal(edited, 'Updated project rule #1: Prefer the focused test → Keep answers very terse')

  const removed = await tool.execute({ action: 'remove', index: 1, scope: 'user' })
  assert.equal(removed, 'Removed user rule #1: Keep answers terse')
  assert.equal(await tool.execute({ action: 'remove', index: 9 }), 'No project rule #9.')

  const cleared = await tool.execute({ action: 'clear', scope: 'all' })
  assert.equal(cleared, 'Cleared 1 rule (project, user).')
  assert.equal(await tool.execute({ action: 'list' }), 'No rules.')
})

test('a hostless context boots without warnings or effects', () => {
  const fake = createFakeContext()
  apply(fake.ctx, {})
  assert.equal(fake.warnings.length, 0)
  assert.equal(fake.effects.length, 0)
})

test('refuses nothing when only one of commands/tools is mounted', t => {
  const { projectRulesPath, userRulesPath, cleanup } = fixture()
  t.after(cleanup)

  const commands: { name: string }[] = []
  const commandOnly = createFakeContext({
    commands: {
      register(definition: { name: string }) {
        commands.push(definition)
        return () => {
          commands.length = 0
        }
      },
    },
  })
  apply(commandOnly.ctx, { projectRulesPath, userRulesPath })
  assert.equal(commands.length, 1)

  const tools: { name: string }[] = []
  const toolOnly = createFakeContext({
    tools: {
      register(definition: { name: string }) {
        tools.push(definition)
        return () => {
          tools.length = 0
        }
      },
    },
  })
  apply(toolOnly.ctx, { projectRulesPath, userRulesPath })
  assert.equal(tools.length, 1)
  assert.equal(tools[0]?.name, 'pi_rule')
})

test('registration failures degrade with one warning each', t => {
  const { projectRulesPath, userRulesPath, cleanup } = fixture()
  t.after(cleanup)
  const fake = createFakeContext({
    commands: {
      register() {
        throw new Error('command registry closed')
      },
    },
    tools: {
      register() {
        throw new Error('tool registry closed')
      },
    },
  })
  apply(fake.ctx, { projectRulesPath, userRulesPath })
  assert.ok(fake.warnings.some(warning => String(warning[0]).includes('/pi command could not be registered')))
  assert.ok(fake.warnings.some(warning => String(warning[0]).includes('pi_rule tool could not be registered')))
})

test('/pi keywords reports tool-gated availability', t => {
  const { root, projectRulesPath, userRulesPath, cleanup } = fixture()
  t.after(cleanup)
  const commands: CommandDefinitionLike[] = []
  const fake = createFakeContext({
    commands: {
      register(definition: CommandDefinitionLike) {
        commands.push(definition)
        return () => {}
      },
    },
    tools: {
      register() {
        return () => {}
      },
      schemas() {
        return [{ name: 'subagent' }, { name: 'workflow' }, { name: 'read' }]
      },
    },
  })
  apply(fake.ctx, { projectRulesPath, userRulesPath })
  const command = commands[0]
  assert.ok(command)
  const result = command.handler(invocation(root, ' keywords')) as CommandResultLike
  assert.equal(result.kind, 'success')
  const text = result.kind === 'success' ? result.text ?? '' : ''
  assert.match(text, /available \(subagent\/workflow\/task tool visible\)/u)
  assert.match(text, /available \(workflow tool visible\)/u)
})

test('/pi rules notes an over-budget rule file', t => {
  const { root, projectRulesPath, userRulesPath, cleanup } = fixture()
  t.after(cleanup)
  mkdirSync(join(root, '.dsh-pi'), { recursive: true })
  writeFileSync(projectRulesPath, `${Array.from({ length: 201 }, (_, index) => `- Rule ${String(index)}`).join('\n')}\n`, 'utf8')
  const host = createFakeHost()
  const fake = createFakeContext(host.services)
  apply(fake.ctx, { projectRulesPath, userRulesPath })
  const command = host.commands[0]
  assert.ok(command)
  const result = command.handler(invocation(root, ' rules')) as CommandResultLike
  assert.equal(result.kind, 'success')
  const text = result.kind === 'success' ? result.text ?? '' : ''
  assert.match(text, /exceeds the prompt budget/u)
  assert.ok(text.indexOf('exceeds the prompt budget') > text.indexOf('1. Rule 0'))
  assert.match(text, /151 more/u)
})

test('/pi rules notes an unreadable rule path', t => {
  const { root, projectRulesPath, userRulesPath, cleanup } = fixture()
  t.after(cleanup)
  mkdirSync(projectRulesPath, { recursive: true })
  const host = createFakeHost()
  const fake = createFakeContext(host.services)
  apply(fake.ctx, { projectRulesPath, userRulesPath })
  const command = host.commands[0]
  assert.ok(command)
  const result = command.handler(invocation(root, ' rules')) as CommandResultLike
  assert.equal(result.kind, 'success')
  const text = result.kind === 'success' ? result.text ?? '' : ''
  assert.match(text, /No rules yet/u)
  assert.match(text, /exists but could not be read/u)
})

test('a refused prompt section unwinds the one already registered', () => {
  const sections: unknown[] = []
  const fake = createFakeContext({
    systemPrompt: {
      section(definition: unknown) {
        if (sections.length === 1) throw new Error('second section refused')
        sections.push(definition)
        return () => {
          const index = sections.indexOf(definition)
          if (index !== -1) sections.splice(index, 1)
        }
      },
    },
  })
  apply(fake.ctx, {})
  assert.equal(sections.length, 0)
  assert.ok(fake.warnings.some(warning => String(warning[0]).includes('prompt sections were refused')))
})
