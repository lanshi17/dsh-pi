/**
 * Shared test doubles. The real DSH host is not needed to verify the plugin's
 * contribution wiring: a fake Cordis-like context exposes the same calls the
 * plugin uses (`get`, `inject`, `effect`, `logger`).
 *
 * @module dsh-pi/test/helpers
 */

import type { Context } from '@deepseek-ai/cordis'
import type {
  CommandDefinitionLike,
  PromptSectionLike,
  SkillRegistrationLike,
  ToolDefinitionLike,
} from '../src/shared/contracts/contracts.js'

interface ChildContext {
  effect(fn: () => () => void, label?: string): () => void
  get(name: string, strict?: boolean): unknown
  logger: LoggerLikeFake
}

interface LoggerLikeFake {
  debug(...args: unknown[]): void
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
}

export interface FakeContext {
  readonly ctx: Context
  readonly services: Record<string, unknown>
  readonly warnings: unknown[][]
  readonly effects: (() => void)[]
  readonly injected: string[]
  /** Registered event listeners, keyed by event name. */
  readonly listeners: Map<string, Set<(...args: unknown[]) => unknown>>
  /** Deliver one event to the listeners registered for it. */
  emit(event: string, ...args: unknown[]): void
  /** Deliver one event and return the first non-undefined result. */
  bail(event: string, ...args: unknown[]): unknown
  disposeAll(): void
}

/**
 * Create a fake activation context.
 * @param services - services visible to the plugin.
 * @returns the context plus captured warnings/effects/injections.
 */
export function createFakeContext(services: Record<string, unknown> = {}): FakeContext {
  const warnings: unknown[][] = []
  const effects: (() => void)[] = []
  const injected: string[] = []
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  const logger: LoggerLikeFake = {
    debug: () => {},
    info: () => {},
    warn: (...args) => {
      warnings.push(args)
    },
    error: (...args) => {
      warnings.push(args)
    },
  }
  const ctx = {
    logger,
    get(name: string, strict = true): unknown {
      const value = services[name]
      if (value === undefined && strict !== false) throw new Error(`missing service ${name}`)
      return value
    },
    inject(names: string[], callback: (child: ChildContext) => void): { dispose(): void } {
      injected.push(...names)
      if (names.some(name => services[name] === undefined)) return { dispose: () => {} }
      const child: ChildContext = {
        get: (name, strict) => ctx.get(name, strict),
        logger,
        effect(fn) {
          const dispose = fn()
          effects.push(dispose)
          return dispose
        },
      }
      callback(child)
      return { dispose: () => {} }
    },
    effect(fn: () => () => void): () => void {
      const dispose = fn()
      effects.push(dispose)
      return dispose
    },
    on(event: string, listener: (...args: unknown[]) => unknown): () => void {
      const set = listeners.get(event) ?? new Set()
      set.add(listener)
      listeners.set(event, set)
      return () => {
        set.delete(listener)
      }
    },
    emit(event: string, ...args: unknown[]): void {
      for (const listener of listeners.get(event) ?? []) listener(...args)
    },
    bail(event: string, ...args: unknown[]): unknown {
      for (const listener of listeners.get(event) ?? []) {
        const result = listener(...args)
        if (result !== undefined && result !== null) return result
      }
      return undefined
    },
  }
  return {
    ctx: ctx as unknown as Context,
    services,
    warnings,
    effects,
    injected,
    listeners,
    emit(event: string, ...args: unknown[]): void {
      for (const listener of listeners.get(event) ?? []) listener(...args)
    },
    bail(event: string, ...args: unknown[]): unknown {
      for (const listener of listeners.get(event) ?? []) {
        const result = listener(...args)
        if (result !== undefined && result !== null) return result
      }
      return undefined
    },
    disposeAll() {
      for (const dispose of [...effects].reverse()) {
        try {
          dispose()
        } catch {
          // Test cleanup is best effort.
        }
      }
      effects.length = 0
    },
  }
}

/** Captured contributions from the fake host services. */
export interface FakeHost {
  readonly services: Record<string, unknown>
  readonly sections: PromptSectionLike[]
  readonly skills: SkillRegistrationLike[]
  readonly commands: CommandDefinitionLike[]
  readonly tools: ToolDefinitionLike[]
}

/**
 * Build a fake host with the services dsh-pi consumes.
 * @returns services plus their captured registrations.
 */
export function createFakeHost(): FakeHost {
  const sections: PromptSectionLike[] = []
  const skills: SkillRegistrationLike[] = []
  const commands: CommandDefinitionLike[] = []
  const tools: ToolDefinitionLike[] = []

  const services: Record<string, unknown> = {
    systemPrompt: {
      section(definition: PromptSectionLike) {
        sections.push(definition)
        return () => {
          const index = sections.indexOf(definition)
          if (index !== -1) sections.splice(index, 1)
        }
      },
    },
    skills: {
      register(definition: SkillRegistrationLike) {
        skills.push(definition)
        return () => {
          const index = skills.indexOf(definition)
          if (index !== -1) skills.splice(index, 1)
        }
      },
    },
    commands: {
      register(definition: CommandDefinitionLike) {
        commands.push(definition)
        return () => {
          const index = commands.indexOf(definition)
          if (index !== -1) commands.splice(index, 1)
        }
      },
    },
    tools: {
      register(definition: ToolDefinitionLike) {
        tools.push(definition)
        return () => {
          const index = tools.indexOf(definition)
          if (index !== -1) tools.splice(index, 1)
        }
      },
    },
  }

  return { services, sections, skills, commands, tools }
}
