/** Session sampling, named model presets and a one-turn model handoff. */
import { openDatabase } from '../../database.js'
import { isDeepStrictEqual } from 'node:util'
import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { errorChain, type LlmCallConfig } from '@deepseek-ai/dsh-llm'
import { readModelChoices, targetLabel, type ModelChoice } from '../components/dialogs.ts'
import { displayText } from '../components/text.ts'
import type { ChannelNotice, ChatChannelDeps } from './channel.ts'

export type ModelOptionName = 'modelpreset' | 'sampling' | 'prewalk'

interface ModelOptionsDeps extends Pick<ChatChannelDeps, 'ctx' | 'isDisposed'>, ChannelNotice {
  readonly agent: Agent
  select(selection: ModelSelection, persist: boolean): void
}

const samplingKeys = ['temperature', 'maxTokens', 'stop'] as const
type SamplingKey = typeof samplingKeys[number]
type Sampling = Pick<LlmCallConfig, SamplingKey>
type Preset = Pick<ModelSelection, 'provider' | 'model'> & { reasoningEffort?: string, sampling: Sampling }
const presetName = /^[\p{L}\p{N}_.-]{1,64}$/u
const presetUsage = 'Usage: /modelpreset [list|save <name>|load <name>|delete <name>|<name>]'
const samplingUsage = 'Usage: /sampling [temperature <0..2>|maxTokens <positive integer>|stop <text or JSON array>|clear [key]]'
const prewalkUsage = 'Usage: /prewalk [[provider/]model|restart|cancel]'

function success(text: string): CommandResult { return { kind: 'success', text } }
function failure(text: string): CommandResult { return { kind: 'error', text } }

/** Match /model and /prewalk alike, preferring a qualified route over a bare model id. */
export function matchModelChoice(choices: readonly ModelChoice[], argument: string, command: string): ModelChoice | string {
  const parts = argument.split(/\s+/u)
  if (parts.length > 2) return `Usage: /${command} [provider/]model`
  let matches = parts.length === 2
    ? choices.filter(choice => choice.provider === parts[0] && choice.model === parts[1])
    : choices.filter(choice => targetLabel(choice) === argument)
  if (parts.length === 1 && matches.length === 0) matches = choices.filter(choice => choice.model === argument)
  if (matches.length > 1) return `Model "${argument}" is advertised by multiple providers; use /${command} <provider>/<model>.`
  return matches[0] ?? `Unknown model: ${argument}. Run /model to list available models.`
}

function samplingKey(raw: string): SamplingKey | undefined {
  switch (raw.toLowerCase()) {
    case 'temperature': case 'temp': return 'temperature'
    case 'maxtokens': case 'max_tokens': case 'max-tokens': return 'maxTokens'
    case 'stop': return 'stop'
    default: return undefined
  }
}

function validValue(key: string, value: unknown): boolean {
  switch (key) {
    case 'temperature': return typeof value === 'number' && value >= 0 && value <= 2
    case 'maxTokens': return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    case 'stop': return Array.isArray(value) && value.length > 0 && value.every(item => typeof item === 'string' && item !== '')
    default: return false
  }
}

function samplingLabel(values: Sampling): string {
  const entries = Object.entries(values).map(([key, value]) => `${key}=${JSON.stringify(value)}`)
  return entries.length === 0 ? 'defaults' : entries.join(' ')
}

/** Parse the whole change before replacing any session values. */
function parseSampling(raw: string, current: Sampling): Sampling | string {
  const clear = /^(?:clear|reset)(?:\s+(\S+))?$/iu.exec(raw)
  if (clear) {
    if (clear[1] === undefined) return {}
    const key = samplingKey(clear[1])
    if (key === undefined) return samplingUsage
    const next = { ...current }
    delete next[key]
    return next
  }
  let rest = raw.replace(/^set\s+/iu, '')
  const next = { ...current }
  while (rest !== '') {
    const pair = /^([\w-]+)(?:\s*=\s*|\s+)/u.exec(rest)
    const key = pair?.[1] && samplingKey(pair[1])
    if (!pair || !key) return samplingUsage
    rest = rest.slice(pair[0].length)
    if (key === 'stop') {
      let stop: unknown
      try {
        stop = rest.startsWith('[') ? JSON.parse(rest) : [rest]
      } catch {
        return samplingUsage
      }
      if (!validValue(key, stop)) return samplingUsage
      next.stop = stop as string[]
      break
    }
    const number = /^(?:\d+(?:\.\d*)?|\.\d+)(?=\s|$)/u.exec(rest)
    if (!number || !validValue(key, Number(number[0]))) return samplingUsage
    next[key] = Number(number[0])
    rest = rest.slice(number[0].length).trimStart()
  }
  return next
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validSampling(value: unknown): value is Sampling {
  return record(value) && Object.entries(value).every(([key, item]) => validValue(key, item))
}

function parsePresets(data: unknown): Map<string, Preset> {
  if (!record(data)) throw new Error('Invalid model presets')
  const presets = new Map<string, Preset>()
  for (const [name, value] of Object.entries(data)) {
    if (!presetName.test(name) || !record(value)
      || typeof value.provider !== 'string' || !value.provider || typeof value.model !== 'string' || !value.model
      || (value.reasoningEffort !== undefined && typeof value.reasoningEffort !== 'string')
      || !validSampling(value.sampling)) {
      throw new Error(`Invalid model preset: ${displayText(name)}`)
    }
    presets.set(name, {
      provider: value.provider, model: value.model, sampling: value.sampling,
      ...value.reasoningEffort === undefined ? {} : { reasoningEffort: value.reasoningEffort },
    })
  }
  return presets
}

function presetStore(home?: string) {
  const db = openDatabase(home)
  try {
    db.exec('CREATE TABLE IF NOT EXISTS model_presets (name TEXT PRIMARY KEY, config TEXT NOT NULL) STRICT')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

export function importPresets(data: unknown): number {
  const presets = parsePresets(data)
  const db = presetStore()
  try {
    db.exec('BEGIN IMMEDIATE')
    const insert = db.prepare('INSERT OR IGNORE INTO model_presets VALUES (?, ?)')
    let count = 0
    for (const [name, preset] of presets) count += Number(insert.run(name, JSON.stringify(preset)).changes)
    db.exec('COMMIT')
    return count
  } finally { db.close() }
}

function readPresets(home?: string): Map<string, Preset> {
  const db = presetStore(home)
  try {
    const rows = db.prepare('SELECT name, config FROM model_presets ORDER BY rowid').all()
    return parsePresets(Object.fromEntries(rows.map(row => [row.name, JSON.parse(String(row.config))])))
  } finally { db.close() }
}

function savePreset(home: string | undefined, name: string, value?: Preset): void {
  const db = presetStore(home)
  try {
    if (value) db.prepare('INSERT OR REPLACE INTO model_presets VALUES (?, ?)').run(name, JSON.stringify(value))
    else db.prepare('DELETE FROM model_presets WHERE name = ?').run(name)
  } finally { db.close() }
}

function sameRoute(a: ModelSelection | undefined, b: Pick<ModelSelection, 'provider' | 'model'>): boolean {
  return a?.provider === b.provider && a.model === b.model
}

interface SamplingProposal {
  baseline: LlmCallConfig
  overrides: Sampling
}

/** Undo only values that came back from our own previous request header. */
function restoreControl<K extends SamplingKey>(config: LlmCallConfig, previous: SamplingProposal, key: K): void {
  if (previous.overrides[key] === undefined || !isDeepStrictEqual(config[key], previous.overrides[key])) return
  const original = previous.baseline[key]
  if (original === undefined) delete config[key]
  else config[key] = original
}

/** Bind request controls and turn boundaries to exactly one chat agent. */
export function createModelOptions(deps: ModelOptionsDeps, home?: string) {
  const { agent, ctx } = deps
  let sampling: Sampling = {}
  let recorded: SamplingProposal | undefined
  let proposed: SamplingProposal | undefined
  let last: ModelSelection | undefined
  let armed: ModelSelection | undefined
  let readyTurn: number | undefined
  let active: { turn: number, original: ModelSelection, target: ModelSelection } | undefined

  // DSH seeds later calls from the last logged header, not the original agent
  // options. The request waterfall is its only hook for temperature and stop.
  // Keep the baseline until a new header commits, even if preparation fails.
  const detachRequest = ctx.on('agent/request', async ({ agent: subject }, next) => {
    if (subject !== agent) return next()
    const config = await next()
    const baseline = recorded === undefined ? config : { ...config }
    if (recorded !== undefined) {
      for (const key of samplingKeys) restoreControl(baseline, recorded, key)
    }
    proposed = samplingKeys.some(key => sampling[key] !== undefined) ? { baseline, overrides: sampling } : undefined
    return proposed === undefined ? baseline : { ...baseline, ...sampling }
  }, { prepend: true })

  const restore = (): void => {
    if (!active) return
    const { target, original } = active
    active = undefined
    // A manual /model or /effort change during the handoff wins.
    const current = agent.model.current()
    if (sameRoute(current, target) && current?.reasoningEffort === target.reasoningEffort) deps.select(original, false)
  }

  const detachSession = ctx.on('session/event', (session, event) => {
    if (session !== agent.session) return
    if (event.type === 'request/header') recorded = proposed
    if (event.type === 'turn/start' && armed) readyTurn = event.data.turn
    if (event.type === 'turn/end' && active?.turn === event.data.turn) {
      // A session observer cannot append model/selection reentrantly. The
      // driver's await between turns lets this run before queued work starts.
      queueMicrotask(() => {
        if (active?.turn !== event.data.turn) return
        try {
          restore()
        } catch (error: unknown) {
          deps.appendNotice(`Could not restore the model: ${errorChain(error)}`, 'error')
        }
      })
    }
  })
  // Claims follow the durable turn/start append and precede the step's route
  // capture. Steering in an already open turn must not spend a new handoff.
  const detachClaim = ctx.on('agent/inbox/claimed', ({ agent: subject, turn }) => {
    if (subject !== agent || !armed || turn !== readyTurn) return
    const original = agent.model.current()
    const target = armed
    armed = undefined
    if (!original || !ctx.llm.listProviders().some(provider => provider.id === target.provider)) {
      deps.appendNotice(`Prewalk skipped: unavailable route ${targetLabel(target)}.`, 'warning')
      return
    }
    deps.select(target, false)
    active = { turn, original, target }
  })

  const preset = async (raw: string): Promise<CommandResult> => {
    const presets = readPresets(home)
    if (!raw || raw === 'list') {
      if (!presets.size) return success('No model presets saved. Use /modelpreset save <name>.')
      return success([...presets].map(([name, entry]) =>
        `${name}: ${displayText(`${entry.provider}/${entry.model}`)} · effort ${displayText(entry.reasoningEffort ?? 'default')} · ${samplingLabel(entry.sampling)}`,
      ).join('\n'))
    }
    const parts = raw.split(/\s+/u)
    const [verb, name] = parts.length === 1 && !['save', 'load', 'delete'].includes(raw) ? ['load', raw] : parts
    if (!name || parts.length > 2 || !presetName.test(name)) return failure(presetUsage)
    if (verb === 'save') {
      const current = agent.model.current()
      if (!current) return failure('No model is selected; run /model first.')
      savePreset(home, name, { ...current, sampling })
      return success(`Saved model preset ${name}: ${targetLabel(current)}.`)
    }
    if (verb !== 'load' && verb !== 'delete') return failure(presetUsage)
    const entry = presets.get(name)
    if (!entry) return failure(`Unknown model preset: ${name}.`)
    if (verb === 'delete') {
      savePreset(home, name)
      return success(`Deleted model preset ${name}.`)
    }
    const choices = await readModelChoices(ctx, undefined)
    if (deps.isDisposed()) return failure('The chat has closed.')
    const choice = choices.find(candidate => sameRoute(candidate, entry))
    const { provider, model } = entry
    if (!choice) return failure(`Unknown model: ${displayText(targetLabel({ provider, model }))}. Run /model to list available models.`)
    const reasoningEffort = choice.reasoning?.efforts.find(item => item.id === entry.reasoningEffort)?.id
    if (entry.reasoningEffort !== undefined && reasoningEffort === undefined) {
      return failure(`Unknown effort "${displayText(entry.reasoningEffort)}" for ${targetLabel(choice)}.`)
    }
    deps.select({ provider, model, ...reasoningEffort === undefined ? {} : { reasoningEffort } }, true)
    // An explicit preset load pins its route, even if it equals the temporary one.
    active = undefined
    sampling = entry.sampling
    return success(`Loaded model preset ${name}: ${targetLabel(choice)} · effort ${reasoningEffort ?? 'default'} · ${samplingLabel(sampling)}.`)
  }

  const prewalk = async (raw: string): Promise<CommandResult> => {
    if (!raw || raw === 'status') {
      const state = [active && `active: ${targetLabel(active.target)}`, armed && `armed: ${targetLabel(armed)}`].filter(Boolean)
      return success(`Prewalk ${state.join('; ') || 'idle'}. ${prewalkUsage}`)
    }
    if (raw === 'cancel') {
      armed = undefined
      restore()
      return success('Prewalk cancelled.')
    }
    if (!agent.model.current()) return failure('No model is selected; run /model first.')
    const restart = raw === 'restart' || raw === 'reset'
    const previous = last
    if (restart && !previous) return failure(`No previous prewalk. ${prewalkUsage}`)
    const choices = await readModelChoices(ctx, undefined)
    if (deps.isDisposed()) return failure('The chat has closed.')
    const choice = restart && previous
      ? choices.find(candidate => sameRoute(candidate, previous)) ?? `Unknown model: ${targetLabel(previous)}.`
      : matchModelChoice(choices, raw.replace(/^arm\s+/u, ''), 'prewalk')
    if (typeof choice === 'string') return failure(choice)
    const reasoningEffort = choice.reasoning?.defaultEffort
    armed = { provider: choice.provider, model: choice.model, ...reasoningEffort === undefined ? {} : { reasoningEffort } }
    last = armed
    readyTurn = undefined
    return success(`Prewalk armed: ${targetLabel(armed)} for the next turn only. Use /prewalk cancel to disarm.`)
  }

  return {
    async run(name: ModelOptionName, raw: string): Promise<CommandResult> {
      if (deps.isDisposed()) return failure('The chat has closed.')
      const argument = raw.trim()
      if (name === 'modelpreset') return preset(argument)
      if (name === 'prewalk') return prewalk(argument)
      if (argument && argument !== 'show') {
        const next = parseSampling(argument, sampling)
        if (typeof next === 'string') return failure(next)
        sampling = next
      }
      return success(`Sampling overrides: ${samplingLabel(sampling)}. Provider support varies.\n${samplingUsage}`)
    },
    detach(): void {
      detachRequest()
      detachSession()
      detachClaim()
      restore()
    },
  }
}
