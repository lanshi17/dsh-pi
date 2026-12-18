/**
 * Durable task graph and attempt lifecycle for the opt-in swarm scheduler.
 *
 * Task state survives instance release; attempts are disposable generations.
 * Every mutating operation is idempotent for its attempt/generation so
 * replayed session events and late receipts cannot overwrite newer state.
 *
 * @module dsh-pi/orchestration/swarm/tasks
 */

export type SwarmTaskState =
  | 'pending'
  | 'ready'
  | 'starting'
  | 'running'
  | 'waiting'
  | 'suspended'
  | 'cancelling'
  | 'settled'
  | 'verified'
  | 'blocked'
  | 'failed'
  | 'cancelled'

export type AttemptState =
  | 'reserved'
  | 'activated'
  | 'suspended'
  | 'settled'
  | 'failed'
  | 'blocked'
  | 'cancelled'
  | 'revoked'

export type AssessmentStatus = 'verified' | 'blocked' | 'failed'

export interface SwarmTaskSpec {
  id: string
  dependencies?: readonly string[]
  priority?: 'P0' | 'P1' | 'P2' | 'P3'
  /** Session/lane used for round-robin fairness. */
  lane?: string
  files?: readonly string[]
  request?: string
}

export interface SwarmTask {
  readonly id: string
  readonly dependencies: readonly string[]
  readonly priority: 'P0' | 'P1' | 'P2' | 'P3'
  readonly lane: string
  readonly files: readonly string[]
  readonly request?: string
  waitingSince: number
  state: SwarmTaskState
  version: number
  currentAttempt?: string
  generation: number
  outcome?: string
  assessment?: { status: AssessmentStatus, conclusion?: string }
  blockedReason?: string
  wakeReason?: string
}

export interface SwarmAttempt {
  readonly id: string
  readonly taskId: string
  readonly generation: number
  readonly owner?: string
  readonly reservedAt: number
  childId?: string
  state: AttemptState
  version: number
  outcome?: string
  conclusion?: string
}

export interface SwarmTransition {
  taskId: string
  from: SwarmTaskState
  to: SwarmTaskState
  attemptId?: string
}

export interface StartupObservation {
  status: 'notStarted' | 'running' | 'completed' | 'interrupted' | 'failed' | 'unknown' | 'missing'
  childId?: string
  attemptId?: string
  outcome?: string
}

export interface SwarmGraphSnapshot {
  tasks: SwarmTask[]
  attempts: SwarmAttempt[]
  readyQueueSize: number
  laneOrder: string[]
  laneCursor: number
  clock: number
}

const PRIORITIES = ['P0', 'P1', 'P2', 'P3'] as const
const TASK_ID = /^[a-z][a-z0-9-]{0,31}$/u

function cloneTask(task: SwarmTask): SwarmTask {
  return {
    ...task,
    dependencies: [...task.dependencies],
    files: [...task.files],
    ...task.assessment ? { assessment: { ...task.assessment } } : {},
  }
}

function cloneAttempt(attempt: SwarmAttempt): SwarmAttempt {
  return { ...attempt }
}

/**
 * Task graph state machine. There is no background timer; callers drive it
 * from session events and resource returns (the documented event-driven model).
 */
export class SwarmTaskGraph {
  readonly readyQueueSize: number
  private readonly tasks = new Map<string, SwarmTask>()
  private readonly attemptMap = new Map<string, SwarmAttempt>()
  private laneOrder: string[] = []
  private laneCursor = 0
  private clock = 0
  private priorityQueue: string[] = []

  constructor(options: { readyQueueSize?: number } = {}) {
    this.readyQueueSize = options.readyQueueSize ?? 32
    if (!Number.isInteger(this.readyQueueSize) || this.readyQueueSize <= 0) {
      throw new TypeError('readyQueueSize must be a positive integer')
    }
  }

  /** Add a validated plan atomically; a rejected plan adds nothing. */
  addPlan(specs: readonly SwarmTaskSpec[], options: { request?: string } = {}): SwarmTask[] {
    if (!specs.length) throw new Error('Empty plan')
    const pending = new Map<string, SwarmTaskSpec & { lane: string, priority: 'P0' | 'P1' | 'P2' | 'P3' }>()
    for (const spec of specs) {
      if (!TASK_ID.test(spec.id) || spec.id === 'lead') throw new Error(`Invalid task id: ${spec.id}`)
      if (pending.has(spec.id) || this.tasks.has(spec.id)) throw new Error(`Reused task id: ${spec.id}`)
      const priority = spec.priority ?? 'P1'
      if (!PRIORITIES.includes(priority)) throw new Error(`Invalid priority for ${spec.id}: ${String(priority)}`)
      pending.set(spec.id, {
        ...spec,
        dependencies: [...(spec.dependencies ?? [])],
        files: [...(spec.files ?? [])],
        lane: spec.lane ?? spec.request ?? options.request ?? 'main',
        priority,
      })
    }
    const known = new Set<string>([...this.tasks.keys(), ...pending.keys()])
    for (const spec of pending.values()) {
      for (const dependency of spec.dependencies ?? []) {
        if (!known.has(dependency)) throw new Error(`Unknown dependency: ${dependency}`)
      }
    }
    // Reject cycles across both existing and newly submitted edges.
    const state = new Map<string, 1 | 2>()
    const visit = (id: string): void => {
      const mark = state.get(id)
      if (mark === 2) return
      if (mark === 1) throw new Error(`Cyclic dependency involving ${id}`)
      state.set(id, 1)
      const deps = pending.get(id)?.dependencies ?? this.tasks.get(id)?.dependencies ?? []
      for (const dep of deps) visit(dep)
      state.set(id, 2)
    }
    for (const id of pending.keys()) visit(id)
    const added: SwarmTask[] = []
    for (const spec of pending.values()) {
      const request = spec.request ?? options.request
      const task: SwarmTask = {
        id: spec.id,
        dependencies: Object.freeze([...(spec.dependencies ?? [])]),
        priority: spec.priority,
        lane: spec.lane,
        files: Object.freeze([...(spec.files ?? [])]),
        ...(request !== undefined ? { request } : {}),
        waitingSince: ++this.clock,
        state: 'pending',
        version: 1,
        generation: 0,
      }
      this.tasks.set(task.id, task)
      if (!this.laneOrder.includes(task.lane)) this.laneOrder.push(task.lane)
      added.push(cloneTask(task))
    }
    this.refreshReady()
    return added
  }

  private transition(task: SwarmTask, next: SwarmTaskState, detail: Partial<SwarmTask> = {}): SwarmTransition {
    const from = task.state
    task.state = next
    task.version += 1
    Object.assign(task, detail)
    return { taskId: task.id, from, to: next, ...task.currentAttempt ? { attemptId: task.currentAttempt } : {} }
  }

  private dependenciesVerified(task: SwarmTask): boolean {
    return task.dependencies.every(id => this.tasks.get(id)?.state === 'verified')
  }

  /** Promote pending tasks whose dependencies verified; return changed ids. */
  refreshReady(): string[] {
    const promoted: string[] = []
    let changed = true
    while (changed) {
      changed = false
      const ordered = [...this.tasks.values()].sort((a, b) => a.waitingSince - b.waitingSince || a.id.localeCompare(b.id))
      for (const task of ordered) {
        if (task.state !== 'pending' || !this.dependenciesVerified(task)) continue
        task.state = 'ready'
        task.version += 1
        task.blockedReason = undefined
        if (!task.waitingSince) task.waitingSince = ++this.clock
        promoted.push(task.id)
        changed = true
      }
    }
    return promoted
  }

  private laneRank(lane: string): number {
    if (!this.laneOrder.length) return 0
    const index = Math.max(0, this.laneOrder.indexOf(lane))
    return (index - this.laneCursor + this.laneOrder.length) % this.laneOrder.length
  }

  /**
   * Bounded ready index selection: lanes round-robin, then priority, wait
   * time and stable id. At most `readyQueueSize` candidates are indexed.
   */
  readyTasks(limit = this.readyQueueSize): SwarmTask[] {
    this.refreshReady()
    const ready = [...this.tasks.values()].filter(task => task.state === 'ready')
    const byLane = new Map<string, SwarmTask[]>()
    for (const task of ready) {
      const group = byLane.get(task.lane) ?? []
      group.push(task)
      byLane.set(task.lane, group)
    }
    for (const group of byLane.values()) {
      group.sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority)
        || a.waitingSince - b.waitingSince || a.id.localeCompare(b.id))
    }
    const ranked = [...byLane.keys()].sort((a, b) => this.laneRank(a) - this.laneRank(b) || a.localeCompare(b))
    const result: SwarmTask[] = []
    const cap = Math.min(Math.max(0, Math.trunc(limit)), this.readyQueueSize)
    const cursors = new Map<string, number>()
    while (result.length < cap) {
      let progressed = false
      for (const lane of ranked) {
        const group = byLane.get(lane) ?? []
        const index = cursors.get(lane) ?? 0
        const task = group[index]
        if (!task) continue
        result.push(cloneTask(task))
        cursors.set(lane, index + 1)
        progressed = true
        if (result.length >= cap) break
      }
      if (!progressed) break
    }
    this.priorityQueue = result.map(task => task.id)
    return result
  }

  /** Advance the lane round-robin cursor for the next scheduling decision. */
  advanceLane(): void {
    if (this.laneOrder.length) this.laneCursor = (this.laneCursor + 1) % this.laneOrder.length
  }

  get(id: string): SwarmTask | undefined {
    const task = this.tasks.get(id)
    return task ? cloneTask(task) : undefined
  }

  all(): SwarmTask[] {
    return [...this.tasks.values()].map(cloneTask)
  }

  attempts(taskId?: string): SwarmAttempt[] {
    return [...this.attemptMap.values()].filter(attempt => taskId === undefined || attempt.taskId === taskId).map(cloneAttempt)
  }

  attempt(id: string): SwarmAttempt | undefined {
    const attempt = this.attemptMap.get(id)
    return attempt ? cloneAttempt(attempt) : undefined
  }

  /** Latest indexed candidate ids; informational only, rebuilt from state. */
  indexedReadyIds(): readonly string[] {
    return [...this.priorityQueue]
  }

  /** Reserve resources for one ready task before calling native activation. */
  reserve(taskId: string, options: { owner?: string, attemptId?: string } = {}): SwarmAttempt | undefined {
    this.refreshReady()
    const task = this.tasks.get(taskId)
    if (!task) return undefined
    if (options.attemptId !== undefined) {
      const existing = this.attemptMap.get(options.attemptId)
      if (existing) {
        if (existing.taskId !== taskId) return undefined
        return existing.state === 'reserved' || existing.state === 'activated' ? cloneAttempt(existing) : undefined
      }
    }
    if (task.state !== 'ready') return undefined
    const generation = task.generation + 1
    const id = options.attemptId ?? `${taskId}-${String(generation)}`
    if (this.attemptMap.has(id)) return undefined
    const attempt: SwarmAttempt = {
      id,
      taskId,
      generation,
      ...options.owner ? { owner: options.owner } : {},
      reservedAt: ++this.clock,
      state: 'reserved',
      version: 1,
    }
    this.attemptMap.set(id, attempt)
    task.generation = generation
    task.currentAttempt = id
    task.blockedReason = undefined
    this.transition(task, 'starting')
    return cloneAttempt(attempt)
  }

  private current(taskId: string, attemptId: string): { task: SwarmTask, attempt: SwarmAttempt } | undefined {
    const task = this.tasks.get(taskId)
    if (!task || task.currentAttempt !== attemptId) return undefined
    const attempt = this.attemptMap.get(attemptId)
    if (!attempt) return undefined
    return { task, attempt }
  }

  /** Bind a native activation receipt. Repeated identical receipts are no-ops. */
  activate(taskId: string, attemptId: string, options: { childId?: string } = {}): boolean {
    const entry = this.current(taskId, attemptId)
    if (!entry) return false
    const { task, attempt } = entry
    if (task.state === 'running' && attempt.state === 'activated') {
      if (options.childId === undefined || attempt.childId === options.childId) return true
      return false
    }
    if (task.state !== 'starting' || attempt.state !== 'reserved') return false
    attempt.state = 'activated'
    attempt.version += 1
    if (options.childId !== undefined) attempt.childId = options.childId
    this.transition(task, 'running')
    return true
  }

  markWaiting(taskId: string, attemptId: string): boolean {
    const entry = this.current(taskId, attemptId)
    if (!entry) return false
    if (entry.task.state === 'waiting') return true
    if (entry.task.state !== 'running') return false
    this.transition(entry.task, 'waiting')
    return true
  }

  resume(taskId: string, attemptId: string): boolean {
    const entry = this.current(taskId, attemptId)
    if (!entry) return false
    if (entry.task.state === 'running') return true
    if (entry.task.state !== 'waiting') return false
    this.transition(entry.task, 'running')
    return true
  }

  /** Native settlement ends the attempt; assessment is a separate step. */
  settle(taskId: string, attemptId: string, outcome = 'completed'): boolean {
    const entry = this.current(taskId, attemptId)
    if (!entry) return false
    const { task, attempt } = entry
    if (task.state === 'settled' && attempt.state === 'settled') {
      return task.outcome === outcome
    }
    if (!['running', 'waiting', 'starting'].includes(task.state)) return false
    attempt.state = 'settled'
    attempt.outcome = outcome
    attempt.version += 1
    this.transition(task, 'settled', { outcome })
    return true
  }

  /** Only running attempts at a safe point may release their instance. */
  suspend(taskId: string, attemptId: string): boolean {
    const entry = this.current(taskId, attemptId)
    if (!entry) return false
    if (entry.task.state !== 'running' || entry.attempt.state !== 'activated') return false
    entry.attempt.state = 'suspended'
    entry.attempt.version += 1
    this.transition(entry.task, 'suspended')
    return true
  }

  /** Wake a suspended task into the ready index; its next run is a new attempt. */
  wake(taskId: string, reason = 'wake condition met'): boolean {
    const task = this.tasks.get(taskId)
    if (!task || task.state !== 'suspended') return false
    task.currentAttempt = undefined
    this.laneOrder.includes(task.lane) || this.laneOrder.push(task.lane)
    this.transition(task, 'ready', { wakeReason: reason, blockedReason: undefined })
    return true
  }

  /** Validate settled evidence. Late attempts cannot overwrite newer state. */
  assess(taskId: string, report: { status: AssessmentStatus, conclusion?: string }, attemptId?: string): boolean {
    const task = this.tasks.get(taskId)
    if (!task) return false
    if (attemptId !== undefined && task.currentAttempt !== attemptId) return false
    if (task.state === 'verified' && report.status === 'verified') return true
    if (task.state !== 'settled') return false
    task.assessment = { status: report.status, ...report.conclusion !== undefined ? { conclusion: report.conclusion } : {} }
    const attempt = task.currentAttempt ? this.attemptMap.get(task.currentAttempt) : undefined
    if (report.status === 'verified') {
      this.transition(task, 'verified', { blockedReason: undefined })
      this.refreshReady()
    } else if (report.status === 'blocked') {
      if (attempt) attempt.state = 'blocked'
      this.transition(task, 'blocked', { blockedReason: report.conclusion ?? 'blocked' })
    } else {
      if (attempt) attempt.state = 'failed'
      this.transition(task, 'failed', { blockedReason: report.conclusion ?? 'failed' })
    }
    return true
  }

  private descendants(taskId: string): string[] {
    const found = new Set<string>()
    let added = true
    while (added) {
      added = false
      for (const task of this.tasks.values()) {
        if (found.has(task.id) || !task.dependencies.some(dep => dep === taskId || found.has(dep))) continue
        if (task.id === taskId) continue
        found.add(task.id)
        added = true
      }
    }
    return [...found]
  }

  /** Cancel a branch: the task and all tasks depending on it. */
  cancelBranch(taskId: string): SwarmTransition[] {
    const root = this.tasks.get(taskId)
    if (!root) return []
    const targets = [taskId, ...this.descendants(taskId)]
    const changes: SwarmTransition[] = []
    for (const id of targets) {
      const task = this.tasks.get(id)
      if (!task) continue
      if (['verified', 'failed', 'cancelled', 'settled'].includes(task.state)) continue
      const attempt = task.currentAttempt ? this.attemptMap.get(task.currentAttempt) : undefined
      if (task.state === 'running' || task.state === 'waiting' || task.state === 'blocked') {
        changes.push(this.transition(task, 'cancelling', { blockedReason: undefined }))
      } else if (task.state === 'cancelling') {
        continue
      } else {
        if (attempt && (attempt.state === 'reserved' || attempt.state === 'activated' || attempt.state === 'suspended')) {
          attempt.state = 'cancelled'
          attempt.version += 1
        }
        task.currentAttempt = undefined
        changes.push(this.transition(task, 'cancelled', { blockedReason: undefined }))
      }
    }
    return changes
  }

  /** Confirm stop after cancellation; unknown outcome blocks instead of guessing. */
  confirmStopped(taskId: string, attemptId: string, options: { unknown?: boolean } = {}): boolean {
    const entry = this.current(taskId, attemptId)
    if (!entry || entry.task.state !== 'cancelling') return false
    const { task, attempt } = entry
    if (options.unknown) {
      attempt.state = 'blocked'
      attempt.version += 1
      this.transition(task, 'blocked', { blockedReason: 'cancellation outcome unknown' })
    } else {
      attempt.state = 'cancelled'
      attempt.version += 1
      this.transition(task, 'cancelled')
    }
    return true
  }

  /** Mark a task blocked when its execution or evidence is uncertain. */
  block(taskId: string, reason: string, attemptId?: string): boolean {
    const task = this.tasks.get(taskId)
    if (!task) return false
    if (attemptId !== undefined && task.currentAttempt !== attemptId) return false
    if (['verified', 'failed', 'cancelled', 'blocked'].includes(task.state)) return false
    const attempt = task.currentAttempt ? this.attemptMap.get(task.currentAttempt) : undefined
    if (attempt && ['reserved', 'activated', 'settled'].includes(attempt.state)) {
      attempt.state = 'blocked'
      attempt.version += 1
    }
    this.transition(task, 'blocked', { blockedReason: reason })
    return true
  }

  /** Reconciliation confirmed the blocked task may execute again. */
  reconcileReady(taskId: string): boolean {
    const task = this.tasks.get(taskId)
    if (!task || task.state !== 'blocked') return false
    this.transition(task, 'pending', { blockedReason: undefined })
    this.refreshReady()
    return true
  }

  /** A previously blocked attempt's native result was found. */
  reconcileSettled(taskId: string, outcome = 'completed', attemptId?: string): boolean {
    const task = this.tasks.get(taskId)
    if (!task || task.state !== 'blocked') return false
    if (attemptId !== undefined && task.currentAttempt !== attemptId) return false
    this.transition(task, 'settled', { outcome })
    return true
  }

  /**
   * Compare restored attempts with read-only native observations. Unknown or
   * missing outcomes mark tasks blocked; never re-launch a child that may
   * still own a workspace write.
   */
  reconcileStartup(observations: Readonly<Record<string, StartupObservation>>): SwarmTransition[] {
    const changes: SwarmTransition[] = []
    for (const task of this.tasks.values()) {
      if (task.state === 'verified' || task.state === 'failed' || task.state === 'cancelled') continue
      const observation = observations[task.id]
      const attempt = task.currentAttempt ? this.attemptMap.get(task.currentAttempt) : undefined
      if (task.state === 'starting' && attempt?.state === 'reserved') {
        if (observation?.status === 'notStarted') {
          attempt.state = 'revoked'
          attempt.version += 1
          task.currentAttempt = undefined
          changes.push(this.transition(task, 'ready', { blockedReason: undefined }))
        } else if (observation?.status === 'running' && observation.childId) {
          changes.push(...this.activateIfChanged(task, attempt, observation.childId))
        } else {
          attempt.state = 'blocked'
          attempt.version += 1
          changes.push(this.transition(task, 'blocked', { blockedReason: 'activation receipt missing' }))
        }
        continue
      }
      if (!attempt || ['settled', 'verified', 'failed', 'cancelled'].includes(task.state)) continue
      if (task.state === 'suspended') {
        if (observation?.status === 'running') {
          changes.push(this.transition(task, 'blocked', { blockedReason: 'suspended attempt still active' }))
          attempt.state = 'blocked'
          attempt.version += 1
        }
        continue
      }
      if (observation?.attemptId !== undefined && observation.attemptId !== attempt.id) continue
      if (!observation) {
        const from = task.state
        if (this.block(task.id, 'child state unreadable after restart')) {
          changes.push({ taskId: task.id, from, to: 'blocked' })
        }
        continue
      }
      switch (observation.status) {
        case 'running':
          if (task.state === 'starting' && observation.childId) {
            changes.push(...this.activateIfChanged(task, attempt, observation.childId))
          }
          break
        case 'completed':
          if (task.state === 'settled' || task.state === 'cancelling') {
            if (task.state === 'cancelling') changes.push(this.transition(task, 'settled', { outcome: observation.outcome ?? 'completed' }))
            break
          }
          attempt.state = 'settled'
          attempt.outcome = observation.outcome ?? 'completed'
          attempt.version += 1
          changes.push(this.transition(task, 'settled', { outcome: attempt.outcome }))
          break
        case 'failed':
          attempt.state = 'blocked'
          attempt.version += 1
          changes.push(this.transition(task, 'failed', { blockedReason: observation.outcome ?? 'child failed' }))
          break
        case 'notStarted':
          if (task.state === 'starting') {
            attempt.state = 'revoked'
            attempt.version += 1
            task.currentAttempt = undefined
            changes.push(this.transition(task, 'ready', { blockedReason: undefined }))
          }
          break
        case 'interrupted':
        case 'unknown':
        case 'missing':
          attempt.state = 'blocked'
          attempt.version += 1
          changes.push(this.transition(task, 'blocked', {
            blockedReason: observation.status === 'interrupted' ? 'interrupted with unknown side effects' : 'child outcome unknown',
          }))
          break
      }
    }
    this.refreshReady()
    return changes
  }

  private activateIfChanged(task: SwarmTask, attempt: SwarmAttempt, childId: string): SwarmTransition[] {
    if (task.state === 'running' && attempt.state === 'activated') return []
    attempt.state = 'activated'
    attempt.childId = childId
    attempt.version += 1
    return [this.transition(task, 'running')]
  }

  snapshot(): SwarmGraphSnapshot {
    return {
      tasks: [...this.tasks.values()].map(cloneTask),
      attempts: [...this.attemptMap.values()].map(cloneAttempt),
      readyQueueSize: this.readyQueueSize,
      laneOrder: [...this.laneOrder],
      laneCursor: this.laneCursor,
      clock: this.clock,
    }
  }

  /** Restore a serialized snapshot into a fresh graph (e.g. after restart). */
  static fromSnapshot(snapshot: SwarmGraphSnapshot): SwarmTaskGraph {
    const graph = new SwarmTaskGraph({ readyQueueSize: snapshot.readyQueueSize })
    graph.clock = snapshot.clock
    graph.laneOrder = [...snapshot.laneOrder]
    graph.laneCursor = snapshot.laneCursor
    for (const task of snapshot.tasks) {
      graph.tasks.set(task.id, cloneTask(task))
    }
    for (const attempt of snapshot.attempts) graph.attemptMap.set(attempt.id, cloneAttempt(attempt))
    return graph
  }
}
