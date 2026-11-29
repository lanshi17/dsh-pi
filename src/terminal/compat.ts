/**
 * The few host seams this terminal port needs but does not depend on as
 * packages: host-owned session events (`dsh-tool-todo`, `dsh-compaction`) and
 * the optional invariant companion. Keeping their declarations here, as
 * structural mirrors of DSH's own types, keeps the port buildable against the
 * published DSH line.
 *
 * @module dsh-pi/terminal/compat
 */

import type { Context } from '@deepseek-ai/cordis'

/** Marker kind every compaction backend stamps on a checkpoint user message. */
export const COMPACT_CHECKPOINT_KIND = 'compact-checkpoint'

/** Minimal message-source shape used by the checkpoint predicate. */
export interface MessageSourceLike {
  readonly kind?: string
}

/**
 * Test whether a persisted message source identifies a compaction checkpoint.
 * @param source - source restored from a surface user message.
 * @returns whether the source carries the checkpoint marker.
 */
export function isCompactCheckpointSource(source: MessageSourceLike | undefined): boolean {
  return source?.kind === COMPACT_CHECKPOINT_KIND
}

/**
 * A value that round-trips through JSON without loss. Mirrors the host's
 * `@deepseek-ai/dsh-util-values` type, which this package does not depend on.
 */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

/**
 * Mark an unreachable closed-union branch. Mirrors the host's
 * `@deepseek-ai/dsh-util-values` helper, which this package does not depend on.
 * @param value - impossible value; an unhandled typed variant fails at the call site.
 * @param context - optional switch-site label included in the failure message.
 * @returns never; a runtime value that escaped its type always throws.
 */
export function assertNever(value: never, context?: string): never {
  throw new Error(`Unexpected variant${context === undefined ? '' : ` in ${context}`}: ${String(value)}`)
}

/**
 * One entry in an agent's todo list. Mirrors the host `dsh-tool-todo`
 * declaration (not a direct dependency) that owns the `todo/write` event.
 */
export interface TodoItem {
  /** What this task is — a short imperative line shown in the UI. */
  content: string
  /** Lifecycle state. `in_progress` marks a task being worked now. */
  status: 'pending' | 'in_progress' | 'completed'
}

/**
 * Host-owned session events this presentation adapter consumes but whose
 * declaring plugins (`@deepseek-ai/dsh-tool-todo`, `@deepseek-ai/dsh-compaction`)
 * are not direct dependencies. Only the fields the TUI reads are named; the
 * host payloads carry additional backend bookkeeping.
 */
declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** Whole-list todo snapshot; latest write wins on replay. */
    'todo/write': {
      todos: TodoItem[]
    }
    /** Opens a compaction transaction; `null` marks a standalone manual compaction between turns. */
    'compaction/start': {
      compactionId: string
      sourceCommandId?: string
      turn: number | null
    }
    /** Closes a compaction transaction; `error` records an unsuccessful attempt. */
    'compaction/end': {
      compactionId: string
      sourceCommandId?: string
      turn: number | null
      error?: string
    }
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    invariants: InvariantsServiceLike
  }
}

/** Minimal `ctx.invariants` surface used by the invariant companion. */
export interface InvariantsServiceLike {
  register(packageName: string, install: InvariantInstaller): () => void
}

/** Installer shape accepted by `ctx.invariants.register`. */
export type InvariantInstaller = (ctx: Context) => void
