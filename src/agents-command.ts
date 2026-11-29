/**
 * Human controls for the subagent tree: `/pi-agents list|send|interrupt`.
 *
 * oh-my-pi's Agent Hub lets a person watch the roster, steer a worker, or kill
 * a stuck one without talking to the model. the terminal's panel API exposes the
 * roster read-only, so dsh-pi exposes the same controls through a command
 * backed by DSH's own `ctx.subagents` seam: `listDescendants` for discovery,
 * `resolveName` for addresses, `sendMessage` for steering, and `interrupt`
 * with exact ancestor authority for cancellation.
 *
 * @module dsh-pi/agents-command
 */

import type { Context } from '@deepseek-ai/cordis'
import type {
  CommandDefinitionLike,
  CommandInvocationLike,
  CommandResultLike,
  CommandsLike,
  LoggerLike,
  SubagentDescendantLike,
  SubagentsLike,
} from './contracts.js'
import { getService } from './services.js'

/** Command name. */
export const AGENTS_COMMAND_NAME = 'pi-agents'

/** Dependencies the command closes over. */
export interface AgentsCommandOptions {
  /** Read the live subagents service; absent in minimal compositions. */
  readonly probe: () => SubagentsLike | undefined
  readonly logger: LoggerLike
}

/**
 * Build the `/pi-agents` definition without registering it.
 * @param options - service probe and logger.
 * @returns a canonical command definition.
 */
export function createAgentsCommand(options: AgentsCommandOptions): CommandDefinitionLike {
  return {
    name: AGENTS_COMMAND_NAME,
    description: 'dsh-pi subagent roster: list descendants, steer one, or interrupt one.',
    input: { hint: '[list|send <name|id> <text>|interrupt <name|id>]' },
    recordInput: true,
    handler: invocation => runAgentsCommand(invocation, options),
  }
}

/**
 * Register `/pi-agents` with the host command registry.
 * @param ctx - the plugin activation context.
 * @param options - service probe and logger.
 * @returns the registration disposer, or undefined when no command service exists.
 */
export function registerAgentsCommand(ctx: Context, options: AgentsCommandOptions): (() => void) | undefined {
  const commands = getService<CommandsLike>(ctx, 'commands')
  if (commands === undefined) return undefined
  try {
    return commands.register(createAgentsCommand(options))
  } catch (error) {
    options.logger.warn?.(`dsh-pi: /pi-agents could not be registered: ${messageOf(error)}`)
    return undefined
  }
}

/**
 * Execute one `/pi-agents` invocation.
 * @param invocation - command invocation from DSH.
 * @param options - service probe and logger.
 * @returns the command result.
 */
export async function runAgentsCommand(
  invocation: CommandInvocationLike,
  options: AgentsCommandOptions,
): Promise<CommandResultLike> {
  const input = invocation.rawInput.trim()
  const verb = (/^\S+/u.exec(input)?.[0] ?? '').toLowerCase()
  const rest = input.slice(verb.length).trim()
  const service = safeProbe(options.probe)
  if (service === undefined) {
    return { kind: 'error', text: 'Subagent controls are unavailable: this composition does not mount ctx.subagents.' }
  }
  const root = sessionIdOf(invocation)
  if (root === undefined) {
    return { kind: 'error', text: 'Subagent controls need the calling Session id; this host did not expose one.' }
  }
  try {
    switch (verb) {
      case '':
      case 'list': {
        const rows = await service.listDescendants(root, invocation.signal)
        const live = rest.toLowerCase() === 'live' || rest.toLowerCase() === '--live'
        return {
          kind: 'success',
          text: live
            ? formatRoster(rows.filter(row => row.kind === 'child' && row.activity === 'running'), 'running')
            : formatRoster(rows),
        }
      }
      case 'show':
      case 'info': {
        const target = rest.trim()
        if (target === '') return { kind: 'error', text: 'Usage: /pi-agents show <name|id>' }
        const rows = await service.listDescendants(root, invocation.signal)
        const matches = rows.filter(row => row.kind === 'child' && rowMatches(row, target))
        if (matches.length === 0) {
          const names = rows
            .filter(row => row.kind === 'child')
            .map(row => row.path ?? row.name ?? row.label ?? shortId(row.id))
            .filter(name => name !== '')
            .slice(0, 12)
          return {
            kind: 'error',
            text: [`No subagent matches "${target}".`, names.length === 0 ? '' : `Known: ${names.join(', ')}`]
              .filter(line => line !== '').join('\n'),
          }
        }
        if (matches.length > 1) {
          return {
            kind: 'success',
            text: [
              `${String(matches.length)} subagents match "${target}":`,
              ...matches.map(row => `  ${row.path ?? row.name ?? row.label ?? shortId(row.id)} · ${shortId(row.id)} · ${row.mode}`),
            ].join('\n'),
          }
        }
        return { kind: 'success', text: describeRow(matches[0] as SubagentDescendantLike) }
      }
      case 'send':
      case 'steer': {
        const parsed = parseTargetAndText(rest, 'Usage: /pi-agents send <name|id> <text>')
        if ('error' in parsed) return { kind: 'error', text: parsed.error }
        const target = await service.resolveName(invocation.agent, parsed.target, invocation.signal)
        const messageId = await service.sendMessage(
          invocation.agent,
          target,
          [{ type: 'text', text: parsed.text }],
          { signal: invocation.signal },
        )
        return { kind: 'success', text: `Sent ${parsed.target} a message: ${messageId}` }
      }
      case 'interrupt':
      case 'kill': {
        const target = rest.trim()
        if (target === '') return { kind: 'error', text: 'Usage: /pi-agents interrupt <name|id|--all>' }
        if (target === '--all' || target.toLowerCase() === 'all') {
          const rows = await service.listDescendants(root, invocation.signal)
          const running = rows.filter(row => row.kind === 'child' && row.activity === 'running')
          if (running.length === 0) return { kind: 'success', text: 'No running subagents to interrupt.' }
          for (const row of running) {
            service.interrupt(row.id, { kind: 'ancestor', agent: invocation.agent })
          }
          return {
            kind: 'success',
            text: `Interrupt requested for ${String(running.length)} running subagent${running.length === 1 ? '' : 's'}: ${running.map(row => row.path ?? row.name ?? row.label ?? shortId(row.id)).join(', ')}`,
          }
        }
        const id = await service.resolveName(invocation.agent, target, invocation.signal)
        service.interrupt(id, { kind: 'ancestor', agent: invocation.agent })
        return { kind: 'success', text: `Interrupt requested for ${target}.` }
      }
      case 'help':
        return { kind: 'success', text: agentsHelp() }
      default:
        return { kind: 'error', text: `Unknown /pi-agents subcommand "${verb}".\n\n${agentsHelp()}` }
    }
  } catch (error) {
    options.logger.warn?.(`dsh-pi: /pi-agents failed: ${messageOf(error)}`)
    return { kind: 'error', text: `dsh-pi: ${messageOf(error)}` }
  }
}

/**
 * Render one recursive roster.
 * @param rows - descendants from `listDescendants`.
 * @returns a heading plus one line per readable row.
 */
export function formatRoster(rows: readonly SubagentDescendantLike[], label = 'Subagents'): string {
  if (rows.length === 0) return label === 'running' ? 'No running subagents.' : 'No subagents in this session.'
  const lines: string[] = [`${label === 'running' ? 'Running subagents' : 'Subagents'} (${String(rows.length)}):`]
  for (const row of rows) {
    if (row.kind !== 'child') {
      lines.push(`  ! ${shortId(row.id)} · ${row.mode}`)
      continue
    }
    const name = row.path ?? row.name ?? row.label ?? shortId(row.id)
    const glyph = row.activity === 'running' ? '●' : '○'
    const children = row.hasChildren ? ' · has children' : ''
    lines.push(`  ${glyph} ${name} · ${row.mode} · depth ${String(row.depth)}${children}`)
  }
  return lines.join('\n')
}

/** Usage block. */
export function agentsHelp(): string {
  return [
    'dsh-pi subagent controls:',
    '  /pi-agents                      list the recursive roster',
    '  /pi-agents list --live          list only running children',
    '  /pi-agents send <name|id> <text>  steer a worker (starts it when idle)',
    '  /pi-agents interrupt <name|id>    cancel its current run',
    '  /pi-agents interrupt --all        cancel every running child',
    '  /pi-agents show <name|id>         print one roster row in detail',
    '  /pi-agents help',
    '',
    'Names may be a full path such as reviewer/checker. Interrupting needs exact ancestor authority,',
    'which this session has for its own subagent tree.',
  ].join('\n')
}

function rowMatches(row: SubagentDescendantLike, target: string): boolean {
  return row.id === target || row.path === target || row.name === target || row.label === target
}

function describeRow(row: SubagentDescendantLike): string {
  const name = row.path ?? row.name ?? row.label ?? shortId(row.id)
  const lines = [
    `Subagent ${name}`,
    `id: ${row.id}`,
  ]
  if (row.path !== undefined) lines.push(`path: ${row.path}`)
  if (row.name !== undefined) lines.push(`name: ${row.name}`)
  if (row.label !== undefined) lines.push(`label: ${row.label}`)
  lines.push(`mode: ${row.mode}`)
  lines.push(`activity: ${row.activity}`)
  lines.push(`depth: ${String(row.depth)}`)
  lines.push(`children: ${row.hasChildren ? 'yes' : 'no'}`)
  return lines.join('\n')
}

function parseTargetAndText(value: string, usage: string): { target: string; text: string } | { error: string } {
  const parts = value.split(/\s+/u).filter(part => part !== '')
  const target = parts.shift()
  if (target === undefined) return { error: usage }
  const text = parts.join(' ').trim()
  if (text === '') return { error: usage }
  return { target, text }
}

function shortId(id: string): string {
  return id.length <= 8 ? id : id.slice(0, 8)
}

function sessionIdOf(invocation: CommandInvocationLike): string | undefined {
  const id = invocation.agent?.session?.id
  return typeof id === 'string' && id.trim() !== '' ? id : undefined
}

function safeProbe(probe: () => SubagentsLike | undefined): SubagentsLike | undefined {
  try {
    return probe()
  } catch {
    return undefined
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
