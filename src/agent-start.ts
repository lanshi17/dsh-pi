/** Create or resume the one Agent a dsh-pi front end drives. */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { installModelSelection, type AgentHandle, type AgentOptions } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { SessionId } from '@deepseek-ai/dsh-session'

/**
 * Boot the front end's agent from the shared default model and the launcher's
 * resume request. A fresh session keeps the `main-session-<uuid>` identity
 * shape; a resume adopts the exact persisted session id.
 * @param ctx - plugin context providing the agents and default-model services.
 * @param label - stable identity prefix for fresh sessions.
 * @param resume - persisted session id requested by the launcher, if any.
 * @returns the owned agent handle; the caller binds its disposal to its scope.
 */
export function bootAgent(ctx: Context, label: string, resume: string | undefined): Promise<AgentHandle> {
  const defaults = ctx.get('agentDefaultModel')
  const agentOptions: AgentOptions | undefined = defaults === undefined ? undefined : { ...defaults.currentSelection() }
  const setup = (agentCtx: Context): void => { installModelSelection(agentCtx) }
  if (resume !== undefined && resume !== '') {
    return ctx.agents.resume({
      resumeSessionId: SessionId(resume),
      ...agentOptions === undefined ? {} : { agentOptions },
      setup,
    })
  }
  return ctx.agents.create({
    sessionId: SessionId(`${label}-session-${randomUUID()}`),
    meta: { cwd: process.cwd() },
    ...agentOptions === undefined ? {} : { agentOptions },
    setup,
  })
}
