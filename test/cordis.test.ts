import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Context, Service } from '@deepseek-ai/cordis'
import type {
  CommandDefinitionLike,
  PromptSectionLike,
  SkillRegistrationLike,
  ToolDefinitionLike,
} from '../src/shared/contracts/contracts.js'
import { apply } from '../src/app/index.js'


class FakeSystemPrompt extends Service {
  readonly sections: PromptSectionLike[] = []
  constructor(ctx: Context) {
    super(ctx, 'systemPrompt')
  }
  section(definition: PromptSectionLike): () => void {
    this.sections.push(definition)
    return () => {
      const index = this.sections.indexOf(definition)
      if (index !== -1) this.sections.splice(index, 1)
    }
  }
}

class FakeSkills extends Service {
  readonly skills: SkillRegistrationLike[] = []
  constructor(ctx: Context) {
    super(ctx, 'skills')
  }
  register(definition: SkillRegistrationLike): () => void {
    this.skills.push(definition)
    return () => {
      const index = this.skills.indexOf(definition)
      if (index !== -1) this.skills.splice(index, 1)
    }
  }
}

class FakeCommands extends Service {
  readonly commands: CommandDefinitionLike[] = []
  constructor(ctx: Context) {
    super(ctx, 'commands')
  }
  register(definition: CommandDefinitionLike): () => void {
    this.commands.push(definition)
    return () => {
      const index = this.commands.indexOf(definition)
      if (index !== -1) this.commands.splice(index, 1)
    }
  }
}

class FakeTools extends Service {
  readonly tools: ToolDefinitionLike[] = []
  constructor(ctx: Context) {
    super(ctx, 'tools')
  }
  register(definition: ToolDefinitionLike): () => void {
    this.tools.push(definition)
    return () => {
      const index = this.tools.indexOf(definition)
      if (index !== -1) this.tools.splice(index, 1)
    }
  }
}

test('loads into a real Cordis composition and unwinds on disposal', async t => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-cordis-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const ctx = new Context()
  await ctx.plugin(FakeSystemPrompt)
  await ctx.plugin(FakeSkills)
  await ctx.plugin(FakeCommands)
  await ctx.plugin(FakeTools)

  await ctx.plugin({
    name: 'dsh-pi-test',
    apply: pluginCtx => {
      apply(pluginCtx, {
        personaText: 'REAL CORDIS PERSONA',
        projectRulesPath: join(root, 'project.md'),
        userRulesPath: join(root, 'user.md'),
        orchestration: true,
        ocrProvider: 'auto',
      })
    },
  })
  await new Promise(resolve => setTimeout(resolve, 20))

  // The host packages also augment these service names; read the doubles through
  // the untyped lookup and cast at this boundary.
  const systemPrompt = ctx.get('systemPrompt') as unknown as FakeSystemPrompt
  const skills = ctx.get('skills') as unknown as FakeSkills
  const commands = ctx.get('commands') as unknown as FakeCommands
  const tools = ctx.get('tools') as unknown as FakeTools

  assert.deepEqual(systemPrompt.sections.map(section => section.name), [
    'dsh-pi:persona', 'dsh-pi:rules', 'dsh-pi:memory', 'dsh-pi:web-search', 'dsh-pi:session-secrets',
  ])
  assert.equal(skills.skills.length, 5)
  assert.equal(commands.commands.length, 3)
  assert.deepEqual(commands.commands.map(command => command.name), ['dsh', 'dsh-agents', 'supervisor'])
  assert.deepEqual(
    tools.tools.map(tool => tool.name).sort(),
    ['browser', 'dap', 'devlex', 'dsh_evolve', 'dsh_memory', 'dsh_ocr', 'dsh_rule', 'lsp'],
  )

  const command = commands.commands[0]
  assert.ok(command)
  const result = await command.handler({
    agent: { session: { header: { cwd: root } } },
    rawInput: ' rule Keep the real Cordis test',
    signal: new AbortController().signal,
  })
  assert.equal(result.kind, 'success')
  assert.match(readFileSync(join(root, 'project.md'), 'utf8'), /- Keep the real Cordis test/u)

  const tool = tools.tools.find(entry => entry.name === 'dsh_rule')
  assert.ok(tool)
  const toolExec = { agent: { session: { header: { cwd: root } } } }
  assert.equal(await tool.execute({ action: 'list' }, toolExec), '[project #1] Keep the real Cordis test')
  assert.equal(await tool.execute({ action: 'add', text: 'Tool rule', scope: 'user' }, toolExec), 'Added user rule #1: Tool rule')
  assert.match(readFileSync(join(root, 'user.md'), 'utf8'), /- Tool rule/u)

  await ctx.fiber.dispose()
  assert.equal(systemPrompt.sections.length, 0)
  assert.equal(skills.skills.length, 0)
  assert.equal(commands.commands.length, 0)
  assert.equal(tools.tools.length, 0)
})

test('magic keyword notices compose into a real Cordis pre-step waterfall', async () => {
  const ctx = new Context()
  await ctx.plugin({
    name: 'dsh-pi-keywords-test',
    apply: pluginCtx => {
      apply(pluginCtx, { magicKeywords: true })
    },
  })
  const message = {
    role: 'user',
    content: [{ type: 'text', text: 'ultrathink the migration before editing' }],
    source: { kind: 'user' },
  }
  // Test double for the overloaded waterfall: the listener only reads `messages`.
  const waterfall = ctx.waterfall as unknown as (
    name: 'agent/pre-step',
    payload: { messages: unknown[]; agent: unknown },
    next: () => Promise<{ kind: 'enter'; messages: unknown[] }>,
  ) => Promise<{ kind: 'enter'; messages?: unknown[] }>
  const decision = await waterfall('agent/pre-step', { messages: [message], agent: {} }, async () => ({
    kind: 'enter',
    messages: [message],
  }))
  assert.equal(decision.kind, 'enter')
  assert.equal(decision.messages?.length, 2)
  assert.equal((decision.messages?.[1] as { source: { kind: string } }).source.kind, 'dsh-pi-magic-keyword')
  await ctx.fiber.dispose()
})
