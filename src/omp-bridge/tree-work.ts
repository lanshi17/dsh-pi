import type { Agent } from '@deepseek-ai/dsh-agent'

/** The bridge's view of the native subagent tree-wait service. */
export interface TreeWork {
  waitForTreeWork(root: Agent): Promise<boolean>
}

/**
 * Join native subagent tree work for an idle root until it settles.
 * Returns true when the tree has no remaining work, false when `signal` aborts.
 */
export async function settleTreeWork(
  agent: Pick<Agent, 'whenIdle' | 'status' | 'session'>,
  subagents: TreeWork | undefined,
  signal: AbortSignal,
): Promise<boolean> {
  if (signal.aborted) return false
  const aborted = Promise.withResolvers<false>()
  const onAbort = () => aborted.resolve(false)
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    while (true) {
      await agent.whenIdle()
      if (signal.aborted) return false
      const idleSeq = agent.session.seq
      const joined = subagents === undefined
        ? false
        : await Promise.race([subagents.waitForTreeWork(agent as Agent), aborted.promise])
      if (signal.aborted) return false
      if (!joined && agent.status === 'idle' && agent.session.seq === idleSeq) return true
    }
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}
