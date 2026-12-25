import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-cmdline'
import { errorChain } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'

export const name = 'dsh-pi-session-workspace'

/** Read the persisted workspace through DSH without opening an agent or a terminal. */
export function apply(ctx: Context): void {
  const appReady = ctx.get('appReady')
  const exit = ctx.get('appExit')
  if (appReady === undefined || exit === undefined) throw new Error('Workspace lookup requires the DSH launcher.')
  const id = process.env.DSH_RESUME_SESSION
  if (!id) throw new Error('Workspace lookup requires a DSH session id.')

  const fail = (error: unknown): void => {
    process.stderr.write(`${name}: ${errorChain(error)}\n`)
    exit(1)
  }
  const off = appReady.onReady(() => {
    void (async () => {
      const persistence = ctx.get('sessionPersistence')
      if (persistence === undefined) throw new Error('Workspace lookup requires the DSH session store.')
      const snapshot = await persistence.stat(SessionId(id))
      if (snapshot === undefined) throw new Error(`DSH session ${JSON.stringify(id)} does not exist.`)
      const cwd = snapshot.header.cwd
      if (cwd === undefined) throw new Error(`DSH session ${JSON.stringify(id)} has no saved workspace.`)
      process.stdout.write(`${JSON.stringify(cwd)}\n`, error => {
        if (error) fail(error)
        else exit(0)
      })
    })().catch(fail)
  })
  ctx.effect(() => off, name)
}
