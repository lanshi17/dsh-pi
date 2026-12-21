/** Session-bound, idle-only user turns for /schedule, /loop and /autoresearch. */

import type { CommandResult } from '@deepseek-ai/dsh-commands'
import type { LlmFailure } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-llm-retry'
import type { SessionEvent, UserMessage } from '@deepseek-ai/dsh-session'
import { Research } from './automation-research.ts'
import { parseSchedule, scheduleUsage } from './automation-time.ts'
import { assistantAnswerText } from './clipboard.ts'

type Command = 'schedule' | 'loop' | 'autoresearch'

interface Clock {
  now(): number
  after(ms: number, fire: () => void): () => void
}

interface Host {
  session(): object
  /** Includes agent, editor, user queue, pause and other TUI admission gates. */
  ready(): boolean
  /** Synchronously admit a plain user message, never a slash command or shell line. */
  send(text: string): void
  notice(text: string): void
  /** Best-effort completion callback for a delivered automation task. */
  onTurnEnd?(result: TurnCompletion): void
  clock?: Clock
}

/** Completion facts for one admitted automation task or loop turn. */
export interface TurnCompletion {
  /** `completed` or the stop/error reason string. */
  readonly outcome: string
  /** Final assistant answer observed for the turn, when any. */
  readonly answer: string
  /** Agent turn number, when the turn started. */
  readonly turn?: number
  /** Caller metadata attached to `enqueue`; undefined for schedules and loops. */
  readonly meta?: unknown
}

const systemClock: Clock = {
  now: Date.now,
  after(ms, fire) {
    const timer = setTimeout(fire, ms)
    timer.unref()
    return () => clearTimeout(timer)
  },
}

interface Task {
  id: number
  due: number
  prompt: string
  meta?: unknown
}

type Run = { remaining: number; due: number } & (
  | { kind: 'loop'; prompt: string; waiting: boolean }
  | { kind: 'autoresearch'; research: Research }
)

interface Flight {
  prompt: string
  run?: Run
  turn?: number
  answer?: string
  usedTools?: boolean
  meta?: unknown
}

const LOOP_CONTINUE = 'Continue the current user task with one useful next step. If finished, blocked, or waiting for user input, explain why and end with LOOP_DONE.'
const LOOP_USAGE = 'Usage: /loop [positive count] [prompt] | off | status'
const RESEARCH_USAGE = 'Usage: /autoresearch [positive count] <goal> | status | off | clear'
const NEXT_TURN_DELAY = 500

function success(text: string): CommandResult {
  return { kind: 'success', text }
}

function error(text: string): CommandResult {
  return { kind: 'error', text }
}

function describe(task: Task): string {
  return `#${task.id} · ${new Date(task.due).toISOString()} · ${task.prompt}`
}

/** One timer, one admission in flight. A closed gate waits for wake(), never polls. */
export class ChatAutomation {
  private readonly host: Host
  private readonly owner: object
  private readonly clock: Clock
  private readonly tasks: Task[] = []
  private nextId = 1
  private resetAt?: number
  private run?: Run
  private research?: Research
  private flight?: Flight
  private timer?: { due: number; cancel(): void }
  private disposed = false
  private userTurn = false

  constructor(host: Host) {
    this.host = host
    this.owner = host.session()
    this.clock = host.clock ?? systemClock
  }

  get pending(): boolean {
    return this.tasks.length > 0 || this.run !== undefined
  }

  status(): Record<Command, string> {
    const run = this.run
    const state = !run ? 'off' : run.kind === 'loop' && run.waiting ? 'waiting for user turn'
      : run.remaining === Infinity ? 'on' : `${run.remaining} remaining`
    return {
      schedule: `Schedule: ${this.tasks.length} pending`,
      loop: `Loop: ${run?.kind === 'loop' ? state : 'off'}`,
      autoresearch: `Autoresearch: ${run?.kind === 'autoresearch' ? state : 'off'}`,
    }
  }

  command(name: Command, rawInput: string): CommandResult {
    if (!this.current()) return error('This chat is no longer active.')
    const input = rawInput.trim()
    if (name === 'schedule') return this.schedule(input)
    const active = this.run?.kind === name
    if (input === 'status') {
      const detail = name === 'autoresearch' ? this.research?.summary() : this.run?.kind === 'loop' ? this.run.prompt : undefined
      return success(`${this.status()[name]}${detail ? `\n${detail}` : ''}`)
    }
    const clear = name === 'autoresearch' && input === 'clear'
    if (clear || input === 'off' || (active && !input)) {
      if (active) this.run = undefined
      if (clear) this.research = undefined
      this.wake()
      return success(clear ? 'Autoresearch: off. Goal and measurements cleared.' : this.status()[name])
    }
    if (this.run) return error(`/${this.run.kind} is active. Use /${this.run.kind} off first.`)
    const counted = /^([+-]?\d+(?:\.\d+)?)(?:\s+|$)/u.exec(input)
    const count = counted ? Number(counted[1]) : name === 'loop' ? Infinity : 3
    const prompt = input.slice(counted?.[0].length ?? 0)
    if (counted && (!Number.isSafeInteger(count) || count < 1)) return error(name === 'loop' ? LOOP_USAGE : RESEARCH_USAGE)
    const due = this.clock.now()
    if (name === 'loop') {
      this.run = { kind: name, due, remaining: count, prompt: prompt || LOOP_CONTINUE, waiting: !prompt }
    } else {
      if (prompt) this.research = new Research(prompt)
      if (!this.research) return error(RESEARCH_USAGE)
      this.run = { kind: name, due, remaining: count, research: this.research }
    }
    this.wake()
    return success(`${this.status()[name]}. Stop with /${name} off.`)
  }

  /**
   * Queue an externally triggered task (for example a validated webhook event).
   * The task waits for the same idle/editor/overlay admission gates as /schedule
   * and preserves arrival order for equal deadlines.
   * @param prompt - task text delivered as a normal user turn.
   * @returns false when this chat is disposed or belongs to another session.
   */
  enqueue(prompt: string, meta?: unknown): boolean {
    if (!this.current()) return false
    const text = prompt.trim()
    if (text === '') return false
    const task = { id: this.nextId++, due: this.clock.now(), prompt: text, ...meta === undefined ? {} : { meta } }
    const index = this.tasks.findIndex(entry => entry.due > task.due)
    if (index < 0) this.tasks.push(task)
    else this.tasks.splice(index, 0, task)
    this.wake()
    return true
  }

  private schedule(input: string): CommandResult {
    if (!input || input === 'list') return success(this.tasks.map(describe).join('\n') || 'No scheduled prompts.')
    if (/^cancel(?:\s|$)/u.test(input)) {
      const match = /^cancel\s+(all|#?\d+)$/u.exec(input)
      if (!match) return error(scheduleUsage)
      if (match[1] === 'all') {
        const count = this.tasks.length
        this.tasks.length = 0
        this.wake()
        return success(`Cancelled ${count} scheduled prompt(s).`)
      }
      const id = Number(match[1]!.replace(/^#/u, ''))
      const index = this.tasks.findIndex(task => task.id === id)
      if (index < 0) return error(`No scheduled prompt #${id}.`)
      this.tasks.splice(index, 1)
      this.wake()
      return success(`Cancelled scheduled prompt #${id}.`)
    }
    const parsed = parseSchedule(input, this.clock.now(), this.resetAt)
    if ('error' in parsed) return error(parsed.error)
    const task = { ...parsed, id: this.nextId++ }
    const index = this.tasks.findIndex(entry => entry.due > task.due)
    if (index < 0) this.tasks.push(task)
    else this.tasks.splice(index, 0, task)
    this.wake()
    return success(`Scheduled ${describe(task)} (this chat only).`)
  }

  private current(): boolean {
    if (!this.disposed && this.host.session() !== this.owner) this.dispose()
    return !this.disposed
  }

  /** Call when the user queue drains or a TUI admission gate reopens. */
  wake(): void {
    if (this.flight || !this.current()) return
    const run = this.run
    const next = Math.min(this.tasks[0]?.due ?? Infinity, !run || (run.kind === 'loop' && run.waiting) ? Infinity : run.due)
    if (this.timer?.due === next) return
    this.timer?.cancel()
    this.timer = undefined
    if (next === Infinity) return
    // Longer waits overflow Node's timer range and otherwise collapse to 1ms.
    const delay = Math.max(0, Math.min(next - this.clock.now(), 2_147_483_647))
    this.timer = { due: next, cancel: this.clock.after(delay, () => {
      this.timer = undefined
      this.dispatch()
    }) }
  }

  private dispatch(): void {
    if (!this.current() || !this.host.ready()) return
    const now = this.clock.now()
    const task = this.tasks[0]
    const run = this.run
    let flight: Flight
    // Due one-shots take priority over continued background iterations.
    if (task && task.due <= now) {
      this.tasks.shift()
      flight = { prompt: task.prompt, ...task.meta === undefined ? {} : { meta: task.meta } }
    } else if (run && run.due <= now && !(run.kind === 'loop' && run.waiting)) {
      flight = { run, prompt: run.kind === 'loop' ? run.prompt : run.research.prompt() }
    } else {
      this.wake()
      return
    }
    // Admission can synchronously start a turn or discard the message.
    this.flight = flight
    try {
      this.host.send(flight.prompt)
    } catch (cause) {
      this.finish(`delivery failed: ${cause instanceof Error ? cause.message : String(cause)}`)
    }
  }

  discarded(message: UserMessage): void {
    const flight = this.flight
    if (flight && flight.turn === undefined && message.source.kind === 'user' && message.content.length === 1
      && message.content[0]?.type === 'text' && message.content[0].text === flight.prompt) this.finish('message discarded')
  }

  /** Only live events for the mounted session; replay must never drive a loop. */
  observe(event: SessionEvent): void {
    if (this.disposed || typeof event.surfaceOp === 'object') return
    const flight = this.flight
    switch (event.type) {
      case 'llm/retry':
        this.rateHint(event.data.failure, event.time)
        break
      case 'turn/start':
        this.userTurn = false
        if (flight) flight.turn ??= event.data.turn
        break
      case 'user/message':
        if (event.data.source.kind === 'user') this.userTurn = true
        break
      case 'tool/result':
        if (flight?.run?.kind === 'autoresearch' && flight.turn === event.data.turn && !event.data.message.isError) flight.usedTools = true
        break
      case 'assistant/message':
        if (flight && flight.turn === event.data.turn) {
          const answer = assistantAnswerText(event.data.message.content).trim()
          if (answer !== '') flight.answer = answer
        }
        break
      case 'turn/end': {
        const { reason, turn } = event.data
        if (reason.kind === 'error') this.rateHint(reason.error, event.time)
        if (reason.kind === 'completed') this.resetAt = undefined
        if (flight) {
          if (flight.turn === turn) this.finish(reason.kind === 'completed' ? undefined : reason.kind)
        } else if (this.run?.kind === 'loop' && this.run.waiting && this.userTurn) {
          if (reason.kind === 'completed') {
            this.run.waiting = false
            this.run.due = this.clock.now() + NEXT_TURN_DELAY
          } else {
            this.run = undefined
            this.host.notice(`Loop stopped: ${reason.kind}.`)
          }
          this.wake()
        }
        break
      }
    }
  }

  private rateHint(failure: LlmFailure, time: number): void {
    // Retry policy backoff (llm/retry.delayMs) is not a provider reset time.
    if (failure.code !== 'RATE_LIMIT' && failure.status !== 429) return
    const delay = failure.providerRetryAfterMs
    this.resetAt = delay !== undefined && delay > 0 ? time + Math.ceil(delay) : undefined
  }

  private finish(failure?: string): void {
    const flight = this.flight
    if (!flight) return
    this.flight = undefined
    const answer = flight.answer ?? ''
    try {
      this.host.onTurnEnd?.({
        outcome: failure ?? 'completed',
        answer,
        ...flight.turn === undefined ? {} : { turn: flight.turn },
        meta: flight.meta,
      })
    } catch {
      // Best-effort notification callback must not change the completed run.
    }
    const run = flight.run
    if (run && this.run === run) {
      const stop = failure ?? (run.kind === 'autoresearch'
        ? run.research.record(answer, flight.usedTools === true)
        : !answer ? 'no visible answer.' : undefined)
      if (stop) {
        this.run = undefined
        this.host.notice(`/${run.kind} stopped: ${stop}`)
      } else if (--run.remaining === 0 || (run.kind === 'loop' && /(?:^|\n)LOOP_DONE$/u.test(answer))) {
        this.run = undefined
      } else {
        run.due = this.clock.now() + NEXT_TURN_DELAY
      }
    } else if (!run && failure) {
      this.host.notice(`Scheduled prompt stopped: ${failure}.`)
    }
    this.wake()
  }

  dispose(): void {
    this.disposed = true
    this.timer?.cancel()
    this.timer = undefined
    this.tasks.length = 0
    this.run = undefined
    this.flight = undefined
    this.research = undefined
  }
}
