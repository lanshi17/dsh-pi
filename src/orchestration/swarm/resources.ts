/**
 * Resource admission for the opt-in swarm scheduler.
 *
 * Keeps the documented rule set in one place: fixed per-operation pools,
 * memory admission with unobserved reservations and headroom, and the
 * pressure state machine. Callers reserve and release leases; every operation
 * is idempotent by lease id so replayed events cannot double-charge a pool.
 *
 * @module dsh-pi/orchestration/swarm/resources
 */

import type { SwarmConfig, SwarmPoolsConfig } from '../../shared/config/config.js'

export type PoolName = keyof SwarmPoolsConfig
export const POOL_NAMES: readonly PoolName[] = [
  'modelRequests',
  'fileReads',
  'searches',
  'shellProcesses',
  'heavyProcesses',
]

export type PressureState = 'normal' | 'tight' | 'paused' | 'emergency'

export interface MemoryObservation {
  /** Process-group or runtime memory reading in MiB. */
  observedMiB: number
  /** False marks the sample stale; stale samples never enable growth or admission. */
  valid?: boolean
  outOfMemory?: boolean
  storageFailure?: boolean
  persistentSwap?: boolean
  eventLoopDelayHigh?: boolean
}

export interface ResourceRequest {
  /** Pools required together. Requesting heavyProcesses also acquires a shell slot. */
  pools?: readonly PoolName[]
  /** Startup/task memory charge. Omit for short per-operation leases. */
  memoryMiB?: number
  /** Control work stays exempt from pressure and sample gates but still uses pools. */
  kind?: 'normal' | 'control'
}

export interface ResourceLease {
  readonly id: string
  readonly pools: readonly PoolName[]
  readonly memoryMiB: number
  readonly createdAt: number
  activated: boolean
  observed: boolean
  released: boolean
}

export type AcquireFailure =
  | { ok: false, reason: 'duplicate', detail: string }
  | { ok: false, reason: 'pool', detail: string, pool: PoolName }
  | { ok: false, reason: 'memory', detail: string }
  | { ok: false, reason: 'sampling', detail: string }
  | { ok: false, reason: 'pressure', detail: string }

export type AcquireResult = { ok: true, lease: ResourceLease, reused: boolean } | AcquireFailure

export interface MemoryAdmissionInput {
  budgetMiB: number
  observedMiB: number
  reservedNotObservedMiB: number
  headroomMiB: number
  estimatedIncrementMiB: number
}

export interface MemoryAdmission {
  availableMiB: number
  admitted: number
  reason?: 'unknown-estimate' | 'insufficient-memory'
}

/**
 * The documented memory formula:
 * `available = max(0, budget - observed - reservedNotObserved - headroom)`.
 * An unknown estimate never becomes zero cost; it admits nothing.
 */
export function memoryAdmission(input: MemoryAdmissionInput): MemoryAdmission {
  const availableMiB = Math.max(
    0,
    input.budgetMiB - input.observedMiB - input.reservedNotObservedMiB - input.headroomMiB,
  )
  if (!Number.isFinite(input.estimatedIncrementMiB) || input.estimatedIncrementMiB <= 0) {
    return { availableMiB, admitted: 0, reason: 'unknown-estimate' }
  }
  const admitted = Math.floor(availableMiB / input.estimatedIncrementMiB)
  return admitted > 0
    ? { availableMiB, admitted }
    : { availableMiB, admitted: 0, reason: 'insufficient-memory' }
}

/**
 * Conservative default startup increment: an equal share of the usable
 * budget. Callers may supply measured per-class estimates instead.
 */
export function defaultIncrementMiB(config: Pick<SwarmConfig, 'memoryBudgetMiB' | 'headroomMiB' | 'maxActiveAgents'>): number {
  return Math.max(1, Math.floor((config.memoryBudgetMiB - config.headroomMiB) / config.maxActiveAgents))
}

export interface ResourceGateSnapshot {
  pressure: PressureState
  samplingValid: boolean
  observedMiB: number
  reservedNotObservedMiB: number
  headroomMiB: number
  memoryBudgetMiB: number
  targetConcurrency: number
  maxActiveAgents: number
  pools: Record<PoolName, { inUse: number, limit: number }>
  activeLeases: number
}

/** Leases and pressure state for one shared budget domain. */
export class ResourceGate {
  readonly config: SwarmConfig
  private readonly now: () => number
  private readonly inUse = new Map<PoolName, number>()
  private readonly leases = new Map<string, ResourceLease>()
  private observedMiB = 0
  private sampleValid = false
  private reservedNotObservedMiB = 0
  private pressureState: PressureState = 'normal'
  private calmWindows = 0
  private target: number

  constructor(config: SwarmConfig, options: { now?: () => number } = {}) {
    this.config = config
    this.now = options.now ?? (() => Date.now())
    this.target = config.initialConcurrency
    for (const name of POOL_NAMES) this.inUse.set(name, 0)
  }

  get pressure(): PressureState {
    return this.pressureState
  }

  get samplingValid(): boolean {
    return this.sampleValid
  }

  get targetConcurrency(): number {
    return this.target
  }

  get observedMemoryMiB(): number {
    return this.observedMiB
  }

  get reservedMemoryMiB(): number {
    return this.reservedNotObservedMiB
  }

  poolInUse(name: PoolName): number {
    return this.inUse.get(name) ?? 0
  }

  private requiredPools(requested: readonly PoolName[] | undefined): PoolName[] {
    const set = new Set<PoolName>(requested ?? [])
    for (const name of set) {
      if (!POOL_NAMES.includes(name)) throw new TypeError(`Unknown resource pool: ${String(name)}`)
    }
    // Heavy tools run through the shell pool as well; charging only the heavy
    // slot would let a burst hide half of its process pressure.
    if (set.has('heavyProcesses')) set.add('shellProcesses')
    return POOL_NAMES.filter(name => set.has(name))
  }

  private deny(request: ResourceRequest, pools: readonly PoolName[], memoryMiB: number): AcquireFailure | undefined {
    const control = request.kind === 'control'
    if (!control) {
      if (!this.sampleValid) {
        return { ok: false, reason: 'sampling', detail: 'Memory sampling is invalid; new admission is disabled until a fresh reading is available' }
      }
      if (this.pressureState === 'paused' || this.pressureState === 'emergency') {
        return { ok: false, reason: 'pressure', detail: `New admission paused (pressure=${this.pressureState})` }
      }
    }
    for (const name of pools) {
      if ((this.inUse.get(name) ?? 0) + 1 > this.config.pools[name]) {
        return { ok: false, reason: 'pool', pool: name, detail: `Resource pool ${name} is full (${String(this.config.pools[name])})` }
      }
    }
    if (!Number.isFinite(memoryMiB) || memoryMiB < 0) {
      return { ok: false, reason: 'memory', detail: 'Invalid memory request' }
    }
    if (memoryMiB > 0) {
      if (!this.sampleValid && !control) {
        return { ok: false, reason: 'sampling', detail: 'Cannot verify memory headroom without a valid sample' }
      }
      const admission = memoryAdmission({
        budgetMiB: this.config.memoryBudgetMiB,
        observedMiB: this.observedMiB,
        reservedNotObservedMiB: this.reservedNotObservedMiB,
        headroomMiB: this.config.headroomMiB,
        estimatedIncrementMiB: memoryMiB,
      })
      if (admission.admitted < 1) {
        return {
          ok: false,
          reason: 'memory',
          detail: `Insufficient memory headroom: requested ${String(memoryMiB)} MiB, available ${String(admission.availableMiB)} MiB`,
        }
      }
    }
    return undefined
  }

  canAcquire(request: ResourceRequest): AcquireFailure | undefined {
    const pools = this.requiredPools(request.pools)
    return this.deny(request, pools, request.memoryMiB ?? 0)
  }

  /**
   * Atomically reserve all pools and memory for a lease.
   * Replaying the same id with the same request returns the active lease.
   */
  acquire(id: string, request: ResourceRequest): AcquireResult {
    if (!id.trim()) throw new TypeError('Lease id must not be empty')
    const pools = this.requiredPools(request.pools)
    const memoryMiB = request.memoryMiB ?? 0
    const existing = this.leases.get(id)
    if (existing) {
      if (existing.released) {
        return { ok: false, reason: 'duplicate', detail: `Lease ${id} was already released` }
      }
      const same = existing.memoryMiB === memoryMiB
        && existing.pools.length === pools.length
        && existing.pools.every(name => pools.includes(name))
      if (!same) {
        return { ok: false, reason: 'duplicate', detail: `Lease ${id} is already active with a different request` }
      }
      return { ok: true, lease: existing, reused: true }
    }
    const denied = this.deny(request, pools, memoryMiB)
    if (denied) return denied
    for (const name of pools) this.inUse.set(name, (this.inUse.get(name) ?? 0) + 1)
    this.reservedNotObservedMiB += memoryMiB
    const lease: ResourceLease = {
      id,
      pools: Object.freeze([...pools]),
      memoryMiB,
      createdAt: this.now(),
      activated: false,
      observed: false,
      released: false,
    }
    this.leases.set(id, lease)
    return { ok: true, lease, reused: false }
  }

  /**
   * Mark a reservation as confirmed active. Its memory charge stays in
   * `reservedNotObserved` until a fresh valid sample covers it.
   */
  markActivated(id: string): boolean {
    const lease = this.leases.get(id)
    if (!lease || lease.released) return false
    lease.activated = true
    return true
  }

  /** Release a lease once. Repeated calls return false and change nothing. */
  release(id: string): boolean {
    const lease = this.leases.get(id)
    if (!lease || lease.released) return false
    for (const name of lease.pools) {
      const next = (this.inUse.get(name) ?? 0) - 1
      this.inUse.set(name, Math.max(0, next))
    }
    if (!lease.observed && lease.memoryMiB > 0) {
      this.reservedNotObservedMiB = Math.max(0, this.reservedNotObservedMiB - lease.memoryMiB)
    }
    lease.released = true
    return true
  }

  /**
   * Apply a memory reading and advance the pressure state machine.
   * Recovery needs three consecutive calm samples and moves one level at a
   * time; emergency waits for an explicit post-audit acknowledgement.
   */
  observe(observation: MemoryObservation): PressureState {
    const valid = observation.valid !== false
      && Number.isFinite(observation.observedMiB)
      && observation.observedMiB >= 0
    if (!valid) {
      this.sampleValid = false
      this.calmWindows = 0
      return this.pressureState
    }
    this.observedMiB = observation.observedMiB
    this.sampleValid = true
    for (const lease of this.leases.values()) {
      if (lease.released || lease.observed || !lease.activated || lease.memoryMiB <= 0) continue
      lease.observed = true
      this.reservedNotObservedMiB = Math.max(0, this.reservedNotObservedMiB - lease.memoryMiB)
    }
    const ratio = this.observedMiB / this.config.memoryBudgetMiB
    const previous = this.pressureState
    let next = previous
    if (observation.outOfMemory || observation.storageFailure || ratio >= 0.92) {
      next = 'emergency'
    } else if (previous === 'emergency') {
      next = 'emergency'
    } else if (ratio >= 0.85 || observation.persistentSwap) {
      next = 'paused'
      if (previous === 'paused') this.calmWindows = 0
    } else if (previous === 'paused') {
      if (ratio < 0.75) {
        this.calmWindows += 1
        if (this.calmWindows >= 3) {
          next = 'tight'
          this.calmWindows = 0
        }
      } else {
        this.calmWindows = 0
      }
    } else if (ratio >= 0.70 || observation.eventLoopDelayHigh) {
      next = 'tight'
      this.calmWindows = 0
    } else if (previous === 'tight') {
      if (ratio < 0.60 && !observation.eventLoopDelayHigh) {
        this.calmWindows += 1
        if (this.calmWindows >= 3) {
          next = 'normal'
          this.calmWindows = 0
        }
      } else {
        this.calmWindows = 0
      }
    } else {
      next = 'normal'
    }
    this.enter(next, previous)
    return this.pressureState
  }

  private enter(next: PressureState, previous: PressureState): void {
    if (next === previous) return
    this.pressureState = next
    this.calmWindows = 0
    if (next === 'paused') {
      this.target = Math.max(1, Math.floor(this.target / 2))
    }
  }

  /**
   * Stable normal-pressure observation round. At most one slot is added per
   * call and only when there is backlog; returns the effective target window.
   */
  tick(backlog: boolean): number {
    if (this.sampleValid && this.pressureState === 'normal' && backlog && this.target < this.config.maxActiveAgents) {
      this.target += 1
    }
    return this.target
  }

  /** Leave emergency only after the caller audited storage, tools and leases. */
  acknowledgeEmergency(): boolean {
    if (this.pressureState !== 'emergency' || !this.sampleValid) return false
    // Recovery still steps one level at a time: emergency -> paused first;
    // three calm samples are required before tight and again before normal.
    this.enter('paused', 'emergency')
    this.calmWindows = 0
    return true
  }

  snapshot(): ResourceGateSnapshot {
    const pools = {} as Record<PoolName, { inUse: number, limit: number }>
    for (const name of POOL_NAMES) {
      pools[name] = { inUse: this.inUse.get(name) ?? 0, limit: this.config.pools[name] }
    }
    let activeLeases = 0
    for (const lease of this.leases.values()) if (!lease.released) activeLeases += 1
    return {
      pressure: this.pressureState,
      samplingValid: this.sampleValid,
      observedMiB: this.observedMiB,
      reservedNotObservedMiB: this.reservedNotObservedMiB,
      headroomMiB: this.config.headroomMiB,
      memoryBudgetMiB: this.config.memoryBudgetMiB,
      targetConcurrency: this.target,
      maxActiveAgents: this.config.maxActiveAgents,
      pools,
      activeLeases,
    }
  }
}
