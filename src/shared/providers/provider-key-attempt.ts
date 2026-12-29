/**
 * In-flight provider key attempt context.
 *
 * The credential store and provider adapters must agree on which key slot is
 * serving the current model call without threading request state through every
 * layer. `AsyncLocalStorage` lives in the shared kernel so both sides read one
 * source of truth.
 *
 * @module dsh-pi/shared/providers/provider-key-attempt
 */

import { AsyncLocalStorage } from 'node:async_hooks'

/** One in-flight request attempt's selected credential. */
export interface ProviderKeyAttempt {
  readonly baseRef: string
  /** 1-based slot number, mirrored from `ProviderKeySlot.index`. */
  readonly index: number
  readonly key: string
}

const attemptStorage = new AsyncLocalStorage<ProviderKeyAttempt>()

/** The credential selected for the current model call, when one is in flight. */
export function currentProviderKeyAttempt(): ProviderKeyAttempt | undefined {
  return attemptStorage.getStore()
}

/** Run `operation` with `attempt` as the current model call's credential. */
export function runWithProviderKeyAttempt<T>(attempt: ProviderKeyAttempt, operation: () => T): T {
  return attemptStorage.run(attempt, operation)
}

/** The in-flight attempt's key when `ref` is the route's primary reference. */
export function attemptKeyFor(ref: string): string | undefined {
  const attempt = attemptStorage.getStore()
  return attempt !== undefined && attempt.baseRef === ref ? attempt.key : undefined
}
