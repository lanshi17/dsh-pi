import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import type { CommandInvocationLike, CommandResultLike, ToolDefinitionLike } from '../src/shared/contracts/contracts.js'
import { resolveConfig, type Config } from '../src/shared/config/config.js'
import { apply } from '../src/app/index.js'
import { describePersonaSource, registerPromptSections, resolvePersona } from '../src/security/persona.js'
import { loadPrompt, promptOverlayDirs, resolvePromptAsset, setPromptOverlayDirs } from '../src/shared/text/prompts.js'
import { createFakeContext, createFakeHost, type FakeHost } from './helpers.js'

interface Fixture {
  readonly root: string
  readonly workspace: string
  readonly logs: {
    optimizer: string
    evaluator: string
    registry: string
  }
  readonly scripts: {
    optimizer: string
    evaluator: string
    registry: string
  }
  readonly decision: string
  readonly registryState: string
  readonly failStageMarker: string
  readonly cleanup: () => void
}

const quote = (value: string): string => `"${value.replaceAll('"', '\\"')}"`
const commandFor = (script: string, ...extra: string[]): string => [process.execPath, script, ...extra].map(quote).join(' ')

function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content, 'utf8')
}

function fixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-evolution-'))
  const workspace = join(root, 'workspace')
  mkdirSync(workspace, { recursive: true })
  const logs = {
    optimizer: join(root, 'optimizer.log'),
    evaluator: join(root, 'evaluator.log'),
    registry: join(root, 'registry.log'),
  }
  const decision = join(root, 'decision.json')
  writeFileSync(decision, JSON.stringify({ approved: true, reason: 'looks better', quality: 0.9 }), 'utf8')
  const registryState = join(root, 'registry-state.json')
  const failStageMarker = join(root, 'fail-stage')
  const optimizer = join(root, 'optimizer.mjs')
  writeFileSync(optimizer, `
import { readFileSync, appendFileSync } from 'node:fs'
const request = JSON.parse(readFileSync(0, 'utf8'))
appendFileSync(${JSON.stringify(logs.optimizer)}, JSON.stringify(request) + '\\n')
const base = request.base_files
if (request.target_kind === 'skill') {
  const files = {}
  for (const [path, content] of Object.entries(base)) {
    if (path === 'scripts/old.py') continue
    files[path] = path === 'SKILL.md' ? content + '\\nOptimized body.\\n' : content + '\\nOptimized.\\n'
  }
  files['references/extra.md'] = 'extra reference\\n'
  process.stdout.write(JSON.stringify({ files, rationale: 'sharpen skill guidance', optimizer_id: 'fake-opt' }))
} else {
  const content = base['PROMPT.md'] || ''
  process.stdout.write(JSON.stringify({
    files: { 'prompt.md': content + '\\nAlways verify the focused test.' },
    rationale: 'add one verified rule',
    optimizer_id: 'fake-opt',
  }))
}
`, 'utf8')
  const evaluator = join(root, 'evaluator.mjs')
  writeFileSync(evaluator, `
import { readFileSync, appendFileSync } from 'node:fs'
const request = JSON.parse(readFileSync(0, 'utf8'))
appendFileSync(${JSON.stringify(logs.evaluator)}, JSON.stringify(request) + '\\n')
process.stdout.write(readFileSync(${JSON.stringify(decision)}, 'utf8'))
`, 'utf8')
  const registry = join(root, 'registry.mjs')
  writeFileSync(registry, `
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
const args = process.argv.slice(2)
const log = ${JSON.stringify(logs.registry)}
const statePath = ${JSON.stringify(registryState)}
const failMarker = ${JSON.stringify(failStageMarker)}
appendFileSync(log, JSON.stringify({ args }) + '\\n')
const fail = (message) => { process.stderr.write('error: ' + message + '\\n'); process.exit(1) }
const flag = (name) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined }
const load = () => existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : { assets: {}, experiments: {}, seq: 0 }
const save = (state) => writeFileSync(statePath, JSON.stringify(state))
const key = (kind, name) => kind + ':' + name
const getAsset = (state, kind, name) => state.assets[key(kind, name)]
const ensureAsset = (state, kind, name) => {
  const k = key(kind, name)
  if (!state.assets[k]) state.assets[k] = { kind, name, versions: [], history: [], rejections: [], candidates: [], current: null, files: {} }
  return state.assets[k]
}
const readFiles = (dir) => {
  const files = {}
  const walk = (current, prefix) => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const relative = prefix ? prefix + '/' + entry.name : entry.name
      if (entry.isDirectory()) walk(join(current, entry.name), relative)
      else if (entry.isFile()) files[relative] = readFileSync(join(current, entry.name), 'utf8')
    }
  }
  walk(dir, '')
  return files
}
const recordJson = (asset) => JSON.stringify({
  name: asset.name,
  release: {
    current: asset.current ? { version: asset.current } : undefined,
    history: asset.history.map(version => ({ version })),
    rejections: asset.rejections.map(version => ({ version })),
  },
  candidates: asset.candidates.map(version => ({ version })),
})
const assetFiles = (asset, version) => asset.files[version]
const writeInstalled = (target, files) => {
  if (existsSync(target)) rmSync(target, { recursive: true, force: true })
  mkdirSync(target, { recursive: true })
  for (const [relative, content] of Object.entries(files)) {
    const path = join(target, ...relative.split('/'))
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content, 'utf8')
  }
}
const readInstalled = (target) => {
  if (!existsSync(target)) return undefined
  const files = {}
  const walk = (current, prefix) => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const relative = prefix ? prefix + '/' + entry.name : entry.name
      if (entry.isDirectory()) walk(join(current, entry.name), relative)
      else if (entry.isFile()) files[relative] = readFileSync(join(current, entry.name), 'utf8')
    }
  }
  walk(target, '')
  return files
}
const sameFiles = (left, right) => JSON.stringify(Object.keys(left).sort().map(k => [k, left[k]])) === JSON.stringify(Object.keys(right).sort().map(k => [k, right[k]]))
if (args[0] === 'agentopt') { process.stdout.write('[]\\n'); process.exit(0) }
if (args[0] === 'usage') {
  process.stdout.write(JSON.stringify({
    total_calls: 4,
    distinct_skills: 1,
    skills: [{ skill: 'alpha', calls: 4, usage_score: 2.5, search_bias: 0.25, last_used: '2026-12-18T00:00:00Z' }],
    missing_skills: [],
  }))
  process.exit(0)
}
const state = load()
if (args[0] === 'prompt') {
  const verb = args[1]
  const name = args[2]
  if (verb === 'show') {
    const asset = getAsset(state, 'prompt', name)
    if (!asset) fail("prompt '" + name + "' is not registered")
    process.stdout.write(recordJson(asset))
    process.exit(0)
  }
  if (verb === 'import') {
    const directory = args[2]
    const version = flag('--version')
    const assetName = basename(directory)
    const asset = ensureAsset(state, 'prompt', assetName)
    const files = { 'PROMPT.md': readFileSync(join(directory, 'PROMPT.md'), 'utf8') }
    asset.files[version] = files
    if (!asset.versions.includes(version)) asset.versions.push(version)
    if (!asset.history.includes(version)) asset.history.push(version)
    asset.rejections = asset.rejections.filter(item => item !== version)
    asset.current = version
    save(state)
    process.stdout.write('promoted: ' + assetName + '@' + version + '\\n')
    process.exit(0)
  }
  if (verb === 'files') {
    const asset = getAsset(state, 'prompt', name)
    if (!asset) fail("prompt '" + name + "' is not registered")
    const version = flag('--version') || asset.current
    const files = version ? assetFiles(asset, version) : undefined
    if (!files) fail("prompt '" + name + "' has no released version " + version)
    process.stdout.write(JSON.stringify({ name, asset_kind: 'prompt', version, files }))
    process.exit(0)
  }
  if (verb === 'rollback') {
    const asset = getAsset(state, 'prompt', name)
    if (!asset) fail("prompt '" + name + "' is not registered")
    const target = flag('--to')
    if (!asset.files[target]) fail("prompt '" + name + "' has no version " + target)
    asset.current = target
    save(state)
    process.stdout.write('rolled back: ' + name + ' -> ' + target + '\\n')
    process.exit(0)
  }
  fail('unknown prompt command')
}
if (args[0] === 'show') {
  const name = args[1]
  const asset = getAsset(state, 'skill', name)
  if (!asset) fail("skill '" + name + "' is not registered")
  process.stdout.write(recordJson(asset))
  process.exit(0)
}
if (args[0] === 'files') {
  const name = args[1]
  const kind = flag('--kind') || 'skill'
  const asset = getAsset(state, kind, name)
  if (!asset) fail(kind + " '" + name + "' is not registered")
  const version = flag('--version') || asset.current
  const files = version ? assetFiles(asset, version) : undefined
  if (!files) fail(kind + " '" + name + "' has no released version " + version)
  process.stdout.write(JSON.stringify({ name, asset_kind: kind, version, files }))
  process.exit(0)
}
if (args[0] === 'evolution') {
  const verb = args[1]
  if (verb === 'stage') {
    const name = args[2]
    const kind = flag('--kind') || 'skill'
    const version = flag('--proposed-version')
    const filesDir = flag('--files-dir')
    const rationale = flag('--rationale')
    const optimizer = flag('--optimizer-id')
    const asset = getAsset(state, kind, name)
    state.seq += 1
    const experimentId = 'exp-' + state.seq
    if (existsSync(failMarker)) {
      const failed = { experiment_id: experimentId, status: 'failed', component: 'skill-opt', asset_kind: kind, asset_name: name, base_version: asset ? asset.current : null, candidate_version: null, summary: 'synthetic validation failure', details: { error: 'SkillRegistry rejected candidate skill bundle: synthetic validation failure' } }
      state.experiments[experimentId] = failed
      save(state)
      process.stdout.write(JSON.stringify(failed))
      process.exit(1)
    }
    if (!asset || !asset.current) fail(kind + " '" + name + "' has no released revision to improve")
    const files = readFiles(filesDir)
    if (!files['SKILL.md'] && kind === 'skill') fail('proposal is missing SKILL.md')
    asset.files[version] = files
    if (!asset.versions.includes(version)) asset.versions.push(version)
    if (!asset.candidates.includes(version)) asset.candidates.push(version)
    const experiment = { experiment_id: experimentId, status: 'pending', component: 'skill-opt', asset_kind: kind, asset_name: name, base_version: asset.current, candidate_version: version, summary: rationale, details: { optimizer_id: optimizer, rationale } }
    state.experiments[experimentId] = experiment
    save(state)
    process.stdout.write(JSON.stringify(experiment))
    process.exit(0)
  }
  if (verb === 'decide') {
    const experimentId = args[2]
    const experiment = state.experiments[experimentId]
    if (!experiment) fail('experiment ' + experimentId + ' does not exist')
    const reviewer = flag('--reviewer')
    const reject = args.includes('--reject')
    const reason = flag('--reason')
    const asset = getAsset(state, experiment.asset_kind, experiment.asset_name)
    if (reject) {
      experiment.status = 'rejected'
      experiment.reviewer = reviewer
      experiment.rationale = reason
      if (asset && !asset.rejections.includes(experiment.candidate_version)) asset.rejections.push(experiment.candidate_version)
    } else {
      experiment.status = 'approved'
      experiment.reviewer = reviewer
      experiment.rationale = reason
      if (!asset) fail('asset is missing')
      asset.current = experiment.candidate_version
      if (!asset.history.includes(experiment.candidate_version)) asset.history.push(experiment.candidate_version)
      asset.candidates = asset.candidates.filter(item => item !== experiment.candidate_version)
    }
    save(state)
    process.stdout.write(JSON.stringify(experiment))
    process.exit(0)
  }
  fail('unknown evolution command')
}
if (args[0] === 'materialize') {
  const name = args[1]
  const skillsRoot = flag('--skills-root')
  const asset = getAsset(state, 'skill', name)
  const files = asset && asset.current ? assetFiles(asset, asset.current) : undefined
  if (!files) {
    process.stdout.write(JSON.stringify({ skills_root: skillsRoot, materialized: [], unchanged: [], skipped: [name], errors: [] }))
    process.exit(0)
  }
  const target = join(skillsRoot, name)
  const before = readInstalled(target)
  if (before && sameFiles(before, files)) {
    process.stdout.write(JSON.stringify({ skills_root: skillsRoot, materialized: [], unchanged: [name], skipped: [], errors: [] }))
    process.exit(0)
  }
  writeInstalled(target, files)
  process.stdout.write(JSON.stringify({ skills_root: skillsRoot, materialized: [name], unchanged: [], skipped: [], errors: [] }))
  process.exit(0)
}
if (args[0] === 'rollback') {
  const name = args[1]
  const target = flag('--to')
  const asset = getAsset(state, 'skill', name)
  if (!asset || !asset.files[target]) fail("skill '" + name + "' has no version " + target)
  asset.current = target
  save(state)
  process.stdout.write('rolled back: ' + name + ' -> ' + target + '\\n')
  process.exit(0)
}
fail('unknown command ' + args[0])
`, 'utf8')
  return {
    root,
    workspace,
    logs,
    scripts: { optimizer, evaluator, registry },
    decision,
    registryState,
    failStageMarker,
    cleanup: () => { rmSync(root, { recursive: true, force: true }) },
  }
}

function baseConfig(project: Fixture, extra: Partial<Config> = {}): Config {
  return {
    evolution: true,
    evolutionServicePath: project.root,
    evolutionCommand: commandFor(project.scripts.registry),
    evolutionSkillsRoot: join(project.root, 'skills'),
    evolutionOptimizerCommand: commandFor(project.scripts.optimizer),
    evolutionEvaluatorCommand: commandFor(project.scripts.evaluator),
    evolutionTimeoutMs: 15_000,
    projectPromptsDir: '.dsh-pi/prompts',
    userPromptsDir: join(project.root, 'user-prompts'),
    projectCommandsDir: '.dsh-pi/commands',
    userCommandsDir: join(project.root, 'user-commands'),
    projectRulesPath: join(project.root, 'rules.md'),
    userRulesPath: join(project.root, 'user-rules.md'),
    projectMemoryPath: join(project.root, 'memory.jsonl'),
    userMemoryPath: join(project.root, 'user-memory.jsonl'),
    ...extra,
  }
}

const SKILL_BASE_FILES: Record<string, string> = {
  'SKILL.md': '---\nname: alpha\ndescription: Alpha skill.\n---\n\nBase body.\n',
  'references/guide.md': 'base guide\n',
  'scripts/old.py': 'print("old")\n',
}

function seedRegistrySkill(project: Fixture, name = 'alpha', version = '1.0.0', files: Record<string, string> = SKILL_BASE_FILES): void {
  const state: { assets: Record<string, unknown>; experiments: Record<string, unknown>; seq: number } = existsSync(project.registryState)
    ? JSON.parse(readFileSync(project.registryState, 'utf8'))
    : { assets: {}, experiments: {}, seq: 0 }
  state.assets[`skill:${name}`] = {
    kind: 'skill',
    name,
    versions: [version],
    history: [version],
    rejections: [],
    candidates: [],
    current: version,
    files: { [version]: files },
  }
  writeFileSync(project.registryState, JSON.stringify(state), 'utf8')
}

function seedAssets(project: Fixture): void {
  writeFile(join(project.workspace, '.dsh-pi', 'commands', 'review.md'), '---\nname: review\ndescription: Review work\n---\n\nReview the working tree.\n')
  const skill = join(project.root, 'skills', 'alpha')
  for (const [relative, content] of Object.entries(SKILL_BASE_FILES)) writeFile(join(skill, ...relative.split('/')), content)
  seedRegistrySkill(project)
}

interface Harness {
  readonly host: FakeHost
  readonly fake: ReturnType<typeof createFakeContext>
  readonly root: string
  run(input: string): Promise<CommandResultLike>
  tool(name: string): ToolDefinitionLike
  llmCalls: GenerateOptions[]
  dispose(): void
}

function harness(project: Fixture, config: Config, llmAnswer?: string | (() => string)): Harness {
  const llmCalls: GenerateOptions[] = []
  const host = createFakeHost()
  const services: Record<string, unknown> = {
    ...host.services,
    llm: {
      async *stream(options: GenerateOptions) {
        llmCalls.push(options)
        const answer = typeof llmAnswer === 'function' ? llmAnswer() : llmAnswer
        if (answer !== undefined) yield { type: 'text-delta', text: answer } as never
        yield { type: 'finish', reason: { kind: 'completed' } } as never
      },
    },
  }
  const fake = createFakeContext(services)
  apply(fake.ctx, config)
  const command = host.commands[0]
  assert.ok(command)
  const route = { provider: 'fake', model: 'fake-model' }
  const invocation = (input: string): CommandInvocationLike => ({
    agent: { session: { header: { cwd: project.workspace } }, model: { current: () => route } },
    rawInput: input,
    signal: new AbortController().signal,
  })
  return {
    host,
    fake,
    root: project.workspace,
    llmCalls,
    async run(input: string): Promise<CommandResultLike> {
      return await Promise.resolve(command.handler(invocation(input)) as CommandResultLike | Promise<CommandResultLike>)
    },
    tool(name: string): ToolDefinitionLike {
      const found = host.tools.find(tool => tool.name === name)
      assert.ok(found, `tool ${name} registered`)
      return found
    },
    dispose(): void {
      fake.disposeAll()
    },
  }
}

function toolExec(project: Fixture) {
  return {
    agent: {
      session: { header: { cwd: project.workspace } },
      model: { current: () => ({ provider: 'fake', model: 'fake-model' }) },
    },
  }
}

function readLog(path: string): any[] {
  try {
    return readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
  } catch {
    return []
  }
}

function registryStateOf(project: Fixture): any {
  return JSON.parse(readFileSync(project.registryState, 'utf8'))
}

test('prompt overlays resolve project > user > package and drive persona sections', t => {
  const project = fixture()
  t.after(project.cleanup)
  const userDir = join(project.root, 'user-prompts')
  writeFile(join(userDir, 'persona.md'), 'USER PERSONA')
  const config = resolveConfig(baseConfig(project))
  assert.equal(resolvePersona(config, project.workspace), 'USER PERSONA')
  writeFile(join(project.workspace, '.dsh-pi', 'prompts', 'persona.md'), 'PROJECT PERSONA')
  assert.equal(resolvePersona(config, project.workspace), 'PROJECT PERSONA')
  assert.equal(describePersonaSource(config, project.workspace), 'project prompt override')
  const asset = resolvePromptAsset('persona', promptOverlayDirs(config, project.workspace))
  assert.equal(asset?.source, 'project')
  assert.equal(resolvePersona(resolveConfig({ ...baseConfig(project), personaText: 'CONFIG PERSONA' }), project.workspace), 'CONFIG PERSONA')
  writeFile(join(userDir, 'web-search.md'), 'USER WEB GUIDANCE')
  const sections: { name: string; text: unknown }[] = []
  const disposers = registerPromptSections(
    { section(section: { name: string; text: unknown }) { sections.push(section); return () => {} } } as never,
    config,
  )
  const webSearch = sections.find(section => section.name === 'dsh-pi:web-search')
  assert.equal((webSearch?.text as (context: unknown) => string)({ session: { header: { cwd: project.workspace } } }), 'USER WEB GUIDANCE')
  for (const dispose of disposers) dispose()
  setPromptOverlayDirs(promptOverlayDirs(config, project.workspace))
  assert.equal(loadPrompt('web-search').length > 0, true)
})

test('evolution config defaults and string list validation', () => {
  const resolved = resolveConfig({})
  assert.equal(resolved.evolution, true)
  assert.equal(resolved.evolutionServicePath, '')
  assert.equal(resolved.evolutionAuto, false)
  assert.equal(resolved.evolutionAutoApprove, false)
  assert.equal(resolved.evolutionAutoBatch, 1)
  assert.equal(resolved.evolutionReviewer, 'dsh-pi-evolution')
  assert.equal(resolved.projectPromptsDir, '.dsh-pi/prompts')
  assert.equal(resolved.userPromptsDir, '~/.dsh-pi/prompts')
  assert.deepEqual(resolveConfig({ evolutionAutoTargets: ['skill:*', ' prompt:persona ', '', 'skill:*'] }).evolutionAutoTargets, ['skill:*', 'prompt:persona'])
})

test('disabled evolution service reports an actionable error and registers no tool', async t => {
  const project = fixture()
  t.after(project.cleanup)
  const app = harness(project, { ...baseConfig(project), evolution: false })
  t.after(() => app.dispose())
  assert.equal(app.host.tools.some(tool => tool.name === 'dsh_evolve'), false)
  const result = await app.run(' evolve status')
  assert.equal(result.kind, 'error')
  assert.match(result.kind === 'error' ? result.text ?? '' : '', /evolution: true/u)
})

test('evolution command and tool expose targets, status, signals, and never approve from the model tool', async t => {
  const project = fixture()
  t.after(project.cleanup)
  seedAssets(project)
  const answer = JSON.stringify({ files: { 'PROMPT.md': 'EVOLVED PROMPT' }, rationale: 'clearer' })
  const app = harness(project, baseConfig(project, { evolutionOptimizerCommand: '' }), answer)
  t.after(() => app.dispose())

  const status = await app.run(' evolve status')
  assert.equal(status.kind, 'success')
  assert.match(status.kind === 'success' ? status.text ?? '' : '', /SkillRegistry: available/u)
  const targets = await app.run(' evolve targets')
  assert.equal(targets.kind, 'success')
  for (const id of ['prompt:persona', 'prompt:web-search', 'command:project:review', 'skill:alpha']) {
    assert.match(targets.kind === 'success' ? targets.text ?? '' : '', new RegExp(id, 'u'))
  }
  const signals = await app.run(' evolve signals skill:alpha')
  assert.equal(signals.kind, 'success')
  assert.match(signals.kind === 'success' ? signals.text ?? '' : '', /alpha: calls 4/u)
  assert.match(signals.kind === 'success' ? signals.text ?? '' : '', /available/u)

  const tool = app.tool('dsh_evolve')
  assert.equal(tool.name, 'dsh_evolve')
  assert.deepEqual((tool.parameters as { properties: { action: { enum: string[] } } }).properties.action.enum, ['status', 'targets', 'signals', 'list', 'show', 'propose', 'evaluate'])
  assert.match(tool.description, /operator-only/u)
  assert.match(String(await tool.execute({ action: 'targets' }, toolExec(project))), /skill:alpha/u)
  assert.match(String(await tool.execute({ action: 'signals', target: 'skill:alpha' }, toolExec(project))), /calls 4/u)
  const proposed = String(await tool.execute({ action: 'propose', target: 'prompt:persona', feedback: 'be direct' }, toolExec(project)))
  assert.match(proposed, /Staged ev-1 \[pending\]/u)
  assert.equal(app.llmCalls.length, 1)
  assert.match(JSON.stringify(app.llmCalls[0]?.messages), /be direct/u)
  assert.match(String(await tool.execute({ action: 'show', id: 'ev-1' }, toolExec(project))), /EVOLVED PROMPT/u)
  assert.match(String(await tool.execute({ action: 'show', id: 'ev-1' }, toolExec(project))), /dsh-pi-persona/u)
  await assert.rejects(tool.execute({ action: 'approve', id: 'ev-1' }, toolExec(project)), /action must be/u)
  await assert.rejects(tool.execute({ action: 'propose' }, toolExec(project)), /requires target/u)
  // Prompt baseline was seeded into the workspace prompt registry before staging.
  const state = registryStateOf(project)
  const prompt = state.assets['prompt:dsh-pi-persona']
  assert.deepEqual(prompt.history, ['0.1.0'])
  assert.deepEqual(prompt.candidates, ['0.1.1'])
  const calls = readLog(project.logs.registry).map(entry => entry.args as string[])
  assert.ok(calls.some(args => args[0] === 'prompt' && args[1] === 'import'))
  assert.ok(calls.some(args => args[0] === 'evolution' && args[1] === 'stage' && args.includes('--experiments-db')))
})

test('prompt candidate gates: approve before apply, live overlay apply, rollback restores', async t => {
  const project = fixture()
  t.after(project.cleanup)
  const config = baseConfig(project, { evolutionOptimizerCommand: '' })
  const app = harness(project, config, JSON.stringify({ files: { 'PROMPT.md': 'NEW PERSONA\n' }, rationale: 'shorter' }))
  t.after(() => app.dispose())

  const proposed = await app.run(' evolve propose prompt:persona keep it tight')
  assert.equal(proposed.kind, 'success')
  assert.match(proposed.kind === 'success' ? proposed.text ?? '' : '', /Staged ev-1/u)
  const blocked = await app.run(' evolve apply ev-1')
  assert.equal(blocked.kind, 'error')
  assert.match(blocked.kind === 'error' ? blocked.text ?? '' : '', /only approved candidates/u)
  const approved = await app.run(' evolve approve ev-1 --reviewer tester --reason verified')
  assert.equal(approved.kind, 'success')
  const listed = await app.run(' evolve list')
  assert.match(listed.kind === 'success' ? listed.text ?? '' : '', /ev-1 \[approved\]/u)
  const applied = await app.run(' evolve apply ev-1')
  assert.equal(applied.kind, 'success')
  const overridePath = join(project.workspace, '.dsh-pi', 'prompts', 'persona.md')
  assert.equal(readFileSync(overridePath, 'utf8'), 'NEW PERSONA\n')
  const resolved = resolveConfig(config)
  assert.equal(resolvePersona(resolved, project.workspace), 'NEW PERSONA')
  const persona = await app.run(' persona')
  assert.match(persona.kind === 'success' ? persona.text ?? '' : '', /project prompt override/u)
  assert.match(persona.kind === 'success' ? persona.text ?? '' : '', /NEW PERSONA/u)
  assert.equal(registryStateOf(project).assets['prompt:dsh-pi-persona'].current, '0.1.1')
  const rolled = await app.run(' evolve rollback ev-1')
  assert.equal(rolled.kind, 'success')
  assert.match(resolvePersona(resolved, project.workspace), /You are dsh-pi/u)
  assert.equal(existsSync(overridePath), false)
  assert.equal(registryStateOf(project).assets['prompt:dsh-pi-persona'].current, '0.1.0')
  const rejectedAgain = await app.run(' evolve reject ev-1')
  assert.equal(rejectedAgain.kind, 'error')
  const rollbackAgain = await app.run(' evolve rollback ev-1')
  assert.equal(rollbackAgain.kind, 'error')
})

test('prompt edits re-seed the SkillRegistry baseline before staging a new candidate', async t => {
  const project = fixture()
  t.after(project.cleanup)
  const config = baseConfig(project, { evolutionOptimizerCommand: '' })
  const app = harness(project, config, '{"files":{"PROMPT.md":"FIRST\\n"},"rationale":"first"}')
  t.after(() => app.dispose())
  assert.equal((await app.run(' evolve propose prompt:persona')).kind, 'success')
  assert.equal((await app.run(' evolve approve ev-1 --reviewer tester')).kind, 'success')
  assert.equal((await app.run(' evolve apply ev-1')).kind, 'success')
  writeFile(join(project.workspace, '.dsh-pi', 'prompts', 'persona.md'), 'USER EDITED\n')
  const second = harness(project, config, '{"files":{"PROMPT.md":"SECOND\\n"},"rationale":"second"}')
  t.after(() => second.dispose())
  const proposed = await second.run(' evolve propose prompt:persona')
  assert.equal(proposed.kind, 'success')
  const state = registryStateOf(project)
  const prompt = state.assets['prompt:dsh-pi-persona']
  assert.equal(prompt.current, '0.1.2')
  assert.deepEqual(prompt.candidates, ['0.1.3'])
  assert.equal(prompt.files['0.1.2']['PROMPT.md'], 'USER EDITED')
  assert.equal(prompt.files['0.1.3']['PROMPT.md'], 'SECOND\n')
})

test('skill candidate stages through SkillRegistry, evaluates, materializes and rolls back', async t => {
  const project = fixture()
  t.after(project.cleanup)
  seedAssets(project)
  const app = harness(project, baseConfig(project))
  t.after(() => app.dispose())

  const proposed = await app.run(' evolve propose skill:alpha improve guidance')
  assert.equal(proposed.kind, 'success')
  assert.match(proposed.kind === 'success' ? proposed.text ?? '' : '', /Staged ev-1 \[pending\]/u)
  const requests = readLog(project.logs.optimizer)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].target_kind, 'skill')
  assert.equal(requests[0].feedback, 'improve guidance')
  assert.deepEqual(Object.keys(requests[0].base_files).sort(), ['SKILL.md', 'references/guide.md', 'scripts/old.py'])
  assert.equal(requests[0].signals.service.available, true)
  assert.equal(requests[0].signals.targetUsage.skill, 'alpha')
  const stageCalls = readLog(project.logs.registry).map(entry => entry.args as string[]).filter(args => args[0] === 'evolution' && args[1] === 'stage')
  assert.equal(stageCalls.length, 1)
  assert.equal(stageCalls[0]?.includes('--experiments-db'), false, 'skill staging uses the shared skill registry state')
  const state = registryStateOf(project)
  assert.deepEqual(state.assets['skill:alpha'].candidates, ['1.0.1'])
  assert.equal(state.assets['skill:alpha'].current, '1.0.0')

  const evaluated = await app.run(' evolve evaluate ev-1')
  assert.equal(evaluated.kind, 'success')
  assert.match(evaluated.kind === 'success' ? evaluated.text ?? '' : '', /approved/u)
  const evaluatorRequests = readLog(project.logs.evaluator)
  assert.equal(evaluatorRequests.length, 1)
  assert.equal(evaluatorRequests[0].candidate_files['references/extra.md'], 'extra reference\n')

  const approved = await app.run(' evolve approve ev-1 --reviewer tester')
  assert.equal(approved.kind, 'success')
  assert.equal(registryStateOf(project).assets['skill:alpha'].current, '1.0.1')
  const applied = await app.run(' evolve apply ev-1')
  assert.equal(applied.kind, 'success')
  const calls = readLog(project.logs.registry).map(entry => entry.args as string[])
  assert.ok(calls.some(args => args[0] === 'materialize' && args[1] === 'alpha'))
  const skill = join(project.root, 'skills', 'alpha')
  assert.match(readFileSync(join(skill, 'SKILL.md'), 'utf8'), /Optimized body/u)
  assert.match(readFileSync(join(skill, 'references', 'guide.md'), 'utf8'), /Optimized/u)
  assert.equal(readFileSync(join(skill, 'references', 'extra.md'), 'utf8'), 'extra reference\n')
  assert.equal(existsSync(join(skill, 'scripts', 'old.py')), false)
})

test('skill rollback refuses edited applied files, then restores the SkillRegistry base release', async t => {
  const project = fixture()
  t.after(project.cleanup)
  seedAssets(project)
  const app = harness(project, baseConfig(project))
  t.after(() => app.dispose())
  assert.equal((await app.run(' evolve propose skill:alpha')).kind, 'success')
  assert.equal((await app.run(' evolve approve ev-1 --reviewer tester')).kind, 'success')
  assert.equal((await app.run(' evolve apply ev-1')).kind, 'success')
  const skill = join(project.root, 'skills', 'alpha')
  const guide = join(skill, 'references', 'guide.md')
  assert.equal(readFileSync(guide, 'utf8'), 'base guide\n\nOptimized.\n')
  writeFile(guide, 'user edit\n')
  const refused = await app.run(' evolve rollback ev-1')
  assert.equal(refused.kind, 'error')
  assert.match(refused.kind === 'error' ? refused.text ?? '' : '', /was edited after apply/u)
  writeFile(guide, 'base guide\n\nOptimized.\n')
  const rolled = await app.run(' evolve rollback ev-1')
  assert.equal(rolled.kind, 'success')
  assert.equal(readFileSync(join(skill, 'SKILL.md'), 'utf8'), SKILL_BASE_FILES['SKILL.md'])
  assert.equal(readFileSync(join(skill, 'references', 'guide.md'), 'utf8'), 'base guide\n')
  assert.equal(readFileSync(join(skill, 'scripts', 'old.py'), 'utf8'), 'print("old")\n')
  assert.equal(existsSync(join(skill, 'references', 'extra.md')), false)
  assert.equal(registryStateOf(project).assets['skill:alpha'].current, '1.0.0')
})

test('skill drift and unregistered skills fail before staging', async t => {
  const project = fixture()
  t.after(project.cleanup)
  seedAssets(project)
  writeFile(join(project.root, 'skills', 'alpha', 'references', 'guide.md'), 'local edit\n')
  const app = harness(project, baseConfig(project))
  t.after(() => app.dispose())
  const drift = await app.run(' evolve propose skill:alpha')
  assert.equal(drift.kind, 'error')
  assert.match(drift.kind === 'error' ? drift.text ?? '' : '', /differs from SkillRegistry release 1\.0\.0/u)
  const list = await app.run(' evolve list')
  assert.match(list.kind === 'success' ? list.text ?? '' : '', /No evolution candidates/u)

  writeFile(join(project.root, 'skills', 'alpha', 'references', 'guide.md'), 'base guide\n')
  writeFileSync(project.registryState, JSON.stringify({ assets: {}, experiments: {}, seq: 0 }), 'utf8')
  const missing = await app.run(' evolve propose skill:alpha')
  assert.equal(missing.kind, 'error')
  assert.match(missing.kind === 'error' ? missing.text ?? '' : '', /is not registered in SkillRegistry/u)
})

test('SkillRegistry stage rejection keeps the ledger empty', async t => {
  const project = fixture()
  t.after(project.cleanup)
  seedAssets(project)
  writeFileSync(project.failStageMarker, 'fail', 'utf8')
  const app = harness(project, baseConfig(project))
  t.after(() => app.dispose())
  const result = await app.run(' evolve propose skill:alpha')
  assert.equal(result.kind, 'error')
  assert.match(result.kind === 'error' ? result.text ?? '' : '', /SkillRegistry failed to stage/u)
  const list = await app.run(' evolve list')
  assert.match(list.kind === 'success' ? list.text ?? '' : '', /No evolution candidates/u)
})

test('auto cycle respects evaluator approval, auto-approve gate and pending blockers', async t => {
  const project = fixture()
  t.after(project.cleanup)
  seedAssets(project)
  const config = baseConfig(project, {
    evolutionAutoApprove: true,
    evolutionAutoTargets: ['skill:alpha'],
    evolutionReviewer: 'auto-reviewer',
  })
  const app = harness(project, config)
  t.after(() => app.dispose())
  const cycle = await app.run(' evolve cycle')
  assert.equal(cycle.kind, 'success')
  assert.match(cycle.kind === 'success' ? cycle.text ?? '' : '', /proposed 1, evaluated 1, applied 1/u)
  const skill = join(project.root, 'skills', 'alpha')
  assert.match(readFileSync(join(skill, 'SKILL.md'), 'utf8'), /Optimized body/u)

  writeFileSync(project.decision, JSON.stringify({ approved: false, reason: 'not better' }), 'utf8')
  const blockedCycle = await app.run(' evolve cycle')
  assert.equal(blockedCycle.kind, 'success')
  assert.match(blockedCycle.kind === 'success' ? blockedCycle.text ?? '' : '', /proposed 1, evaluated 1, applied 0/u)
  const skipped = await app.run(' evolve cycle')
  assert.match(skipped.kind === 'success' ? skipped.text ?? '' : '', /proposed 0, evaluated 0, applied 0, skipped 1/u)
  const list = await app.run(' evolve list')
  assert.match(list.kind === 'success' ? list.text ?? '' : '', /ev-2 \[pending\]/u)
  const auto = await app.run(' evolve auto status')
  assert.match(auto.kind === 'success' ? auto.text ?? '' : '', /^off/u)
  const on = await app.run(' evolve auto on')
  assert.match(on.kind === 'success' ? on.text ?? '' : '', /Evolution auto loop: on/u)
  const off = await app.run(' evolve auto off')
  assert.match(off.kind === 'success' ? off.text ?? '' : '', /Evolution auto loop: off/u)
})

test('background interval proposes, evaluates and applies when configured', async t => {
  const project = fixture()
  t.after(project.cleanup)
  seedAssets(project)
  const config = baseConfig(project, {
    evolutionAuto: true,
    evolutionAutoApprove: true,
    evolutionAutoTargets: ['skill:alpha'],
    evolutionIntervalMs: 50,
  })
  const app = harness(project, config)
  t.after(() => app.dispose())
  const deadline = Date.now() + 5_000
  let applied = false
  while (Date.now() < deadline) {
    const list = await app.run(' evolve list')
    if (list.kind === 'success' && (list.text ?? '').includes('ev-1 [applied]')) { applied = true; break }
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  assert.equal(applied, true, 'interval cycle applied a candidate')
  assert.match(readFileSync(join(project.root, 'skills', 'alpha', 'SKILL.md'), 'utf8'), /Optimized body/u)
})
