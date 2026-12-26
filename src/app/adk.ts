/** Application-facing agents backed by the bundled dsh-pi SDK. */
import type { BuildRequest, StepResult } from './agent-build.js'
export type { BuildRequest, BuildStep, StepResult } from './agent-build.js'
import {
  DshPiHarness,
  type DshPiHarnessOptions,
  type HarnessNotification,
  type RunOptions,
  type RunResult,
  type SdkPromptContentBlock,
} from './sdk.js'

export type AgentInput = string | SdkPromptContentBlock[]

export interface AgentOptions extends Pick<DshPiHarnessOptions, 'provider' | 'model' | 'reasoningEffort' | 'maxTokens'> {
  name: string
  /** User-level guidance for each prompt. Slash inputs pass through unchanged. */
  instruction?: string
}

export class Agent {
  readonly name: string
  readonly instruction: string
  readonly route: Readonly<Omit<AgentOptions, 'name' | 'instruction'>>

  constructor({ name, instruction, ...route }: AgentOptions) {
    this.name = name.trim()
    if (!this.name) throw new TypeError('Agent name is required')
    this.instruction = instruction?.trim() ?? ''
    if (this.instruction.startsWith('/')) throw new TypeError('Agent instruction cannot start with a slash')
    this.route = Object.freeze(route)
  }

  /** Preserve attachment order and let DSH route the first text block. */
  prepare(input: AgentInput): AgentInput {
    if (!this.instruction) return input
    const blocks = typeof input === 'string' ? [{ type: 'text', text: input }] : input
    const first = blocks.find(block => block.type === 'text')
    if (first?.type === 'text' && typeof first.text === 'string' && first.text.trimStart().startsWith('/')) return input
    if (blocks.every(block => block.type === 'text' && typeof block.text === 'string' && !block.text.trim())) {
      throw new TypeError('Agent input is empty')
    }
    return [{ type: 'text', text: this.instruction + '\n\n' }, ...blocks]
  }
}

export interface RunnerOptions {
  agent: Agent
  runtime?: Omit<DshPiHarnessOptions, keyof AgentOptions>
}

export interface RunRequest extends RunOptions {
  newMessage: AgentInput
}

export type AgentEvent = { author: string, sessionId: string } & (
  | { type: 'notification', notification: HarnessNotification }
  | { type: 'final', result: RunResult }
)

/** One runner owns one dsh-pi SDK subprocess, shared across its sessions. */
export class Runner implements AsyncDisposable {
  readonly agent: Agent
  readonly harness: DshPiHarness

  constructor({ agent, runtime }: RunnerOptions) {
    this.agent = agent
    this.harness = new DshPiHarness({ ...runtime, ...agent.route })
  }

  /** Build in one session. Load orchestration dependencies only on request. */
  async build(request: BuildRequest): Promise<StepResult> {
    const { runBuild } = await import('./agent-build.js')
    return runBuild(this, request)
  }

  async resumeSession(sessionId: string, options?: { permissionMode?: string }): Promise<string> {
    return (await this.harness.resumeSession(sessionId, options)).id
  }

  async run({ newMessage, ...options }: RunRequest): Promise<RunResult> {
    return this.harness.run(this.agent.prepare(newMessage), options)
  }

  /** Stopping iteration detaches the observer without cancelling the underlying turn. */
  async *runAsync(request: RunRequest): AsyncGenerator<AgentEvent> {
    const sessionId = this.harness.session(request.sessionId).id
    const context = { author: this.agent.name, sessionId }
    let ready = Promise.withResolvers<void>()
    let pending: HarnessNotification[] = []
    let listening = true
    let outcome: { result: RunResult } | { error: unknown } | undefined
    const finish = (value: NonNullable<typeof outcome>) => {
      outcome = value
      ready.resolve()
    }
    void this.run({
      ...request,
      sessionId,
      onNotification(notification) {
        if (listening) {
          pending.push(notification)
          ready.resolve()
        }
        request.onNotification?.(notification)
      },
    }).then(result => finish({ result }), error => finish({ error }))

    try {
      while (!outcome || pending.length) {
        await ready.promise
        ready = Promise.withResolvers<void>()
        const batch = pending
        pending = []
        for (const notification of batch) yield { ...context, type: 'notification', notification }
      }
      if ('error' in outcome) throw outcome.error
      yield { ...context, type: 'final', result: outcome.result }
    } finally {
      listening = false
    }
  }

  close(): Promise<void> {
    return this.harness.close()
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.close()
  }
}
