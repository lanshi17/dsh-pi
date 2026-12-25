/**
 * Swarm admission adapter used by the host orchestration extension.
 *
 * The host keeps the native session log as the task graph source of truth
 * (DecisionView); this runtime only owns the shared resource gate and the
 * dispatch wave admission calculation.
 *
 * @module dsh-pi/orchestration/swarm/runtime
 */

import { assertSwarmConfig, type SwarmConfig } from '../../shared/config/config.js'
import type { Assignment } from '../contracts.js'
import { defaultIncrementMiB, ResourceGate, type PressureState, type ResourceGateSnapshot } from './resources.js'

/** Prefix that separates task activation leases from per-operation leases. */
export const TASK_LEASE_PREFIX = 'swarm-task:'

export function taskLeaseId(taskId: string): string {
  return `${TASK_LEASE_PREFIX}${taskId}`
}

export interface SwarmAdmissionOptions {
  /** Logical active child count in this session/tree. */
  activeCount: number
  /** Free native subagent slots reported by DSH. */
  nativeRemaining: number
  /** Whether there are waiting tasks in the graph. */
  backlog?: boolean
}

export interface SwarmAdmission {
  admitted: Assignment[]
  leases: string[]
  waitingReason?: string
}

export interface SwarmRuntimeOptions {
  /** Conservative startup memory increment; defaults to an equal budget share. */
  estimateIncrementMiB?: number
  now?: () => number
}

/** One per host/tree budget domain when `swarm.enabled` is true. */
export class SwarmRuntime {
  readonly config: SwarmConfig
  readonly gate: ResourceGate
  readonly incrementMiB: number

  constructor(config: SwarmConfig, options: SwarmRuntimeOptions = {}) {
    assertSwarmConfig(config)
    if (options.estimateIncrementMiB !== undefined
      && (!Number.isFinite(options.estimateIncrementMiB) || options.estimateIncrementMiB <= 0)) {
      throw new TypeError('estimateIncrementMiB must be positive')
    }
    this.config = config
    this.gate = new ResourceGate(config, options.now ? { now: options.now } : {})
    this.incrementMiB = options.estimateIncrementMiB ?? defaultIncrementMiB(config)
  }

  /** Read the process RSS as the conservative observation for this runtime. */
  sampleProcessMemory(observedMiB = process.memoryUsage().rss / 1_048_576): PressureState {
    return this.gate.observe({ observedMiB, valid: true })
  }

  /**
   * Admit a bounded wave from already priority-ordered ready candidates.
   * Calls reserve memory and one model-request slot per admitted child; the
   * caller must release leases for failed activations and settled children.
   */
  admitWave(candidates: readonly Assignment[], options: SwarmAdmissionOptions): SwarmAdmission {
    const target = this.gate.tick(options.backlog ?? candidates.length > 0)
    if (this.gate.pressure === 'paused' || this.gate.pressure === 'emergency') {
      return { admitted: [], leases: [], waitingReason: `New admission paused (pressure=${this.gate.pressure})` }
    }
    if (!this.gate.samplingValid) {
      return { admitted: [], leases: [], waitingReason: 'Memory sampling is invalid; new admission disabled' }
    }
    const windowSlots = Math.max(0, Math.min(target, this.config.maxActiveAgents) - Math.max(0, options.activeCount))
    const limit = Math.min(
      candidates.length,
      Math.max(0, options.nativeRemaining),
      windowSlots,
      this.config.readyQueueSize,
    )
    if (limit <= 0) {
      const reason = options.nativeRemaining <= 0
        ? 'No free native activation slots'
        : `Active window is full (${String(options.activeCount)}/${String(Math.min(target, this.config.maxActiveAgents))})`
      return { admitted: [], leases: [], waitingReason: reason }
    }
    const admitted: Assignment[] = []
    const leases: string[] = []
    let waitingReason: string | undefined
    for (const task of candidates) {
      if (admitted.length >= limit) break
      const lease = taskLeaseId(task.id)
      const result = this.gate.acquire(lease, {
        pools: ['modelRequests'],
        memoryMiB: this.incrementMiB,
      })
      if (!result.ok) {
        waitingReason = result.detail
        break
      }
      admitted.push(task)
      leases.push(lease)
    }
    if (!admitted.length && waitingReason === undefined) waitingReason = 'No ready tasks to admit'
    return {
      admitted,
      leases,
      ...waitingReason !== undefined ? { waitingReason } : {},
    }
  }

  markActivated(taskId: string): boolean {
    return this.gate.markActivated(taskLeaseId(taskId))
  }

  releaseTask(taskId: string): boolean {
    return this.gate.release(taskLeaseId(taskId))
  }

  status(): ResourceGateSnapshot & { incrementMiB: number, enabled: boolean } {
    return { ...this.gate.snapshot(), incrementMiB: this.incrementMiB, enabled: this.config.enabled }
  }
}
