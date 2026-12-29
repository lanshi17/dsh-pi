/** Cooperative pause for every agent sharing this terminal's runtime. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-llm'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { messages } from '../../core/i18n.ts'

export function installPause(ctx: Context) {
  let held = false
  const waiters = new Set<() => void>()
  const wait = async (signal?: AbortSignal): Promise<void> => {
    while (held && !signal?.aborted) {
      const { promise, resolve } = Promise.withResolvers<void>()
      waiters.add(resolve)
      const abort = (): void => { resolve() }
      signal?.addEventListener('abort', abort, { once: true })
      await promise
      waiters.delete(resolve)
      signal?.removeEventListener('abort', abort)
    }
    signal?.throwIfAborted()
  }
  const release = (): void => {
    held = false
    for (const resume of waiters) resume()
  }
  // Call next() synchronously: Cordis builds the stream waterfall eagerly.
  // Hold its iterator before the first pull and before releasing new chunks.
  const stream = ctx.on('llm/stream', (options, next) => {
    const chunks = next()
    return (async function* () {
      if (held) await wait(options.signal)
      for await (const chunk of chunks) {
        if (held) await wait(options.signal)
        yield chunk
      }
    })()
  })
  const tool = ctx.on('tools/execute', async (exec, next) => {
    if (held) await wait(exec.signal)
    return next()
  })
  const step = ctx.on('agent/pre-step', async ({ signal }, next) => {
    if (held) await wait(signal)
    return next()
  })
  return {
    get paused(): boolean { return held },
    command(rawInput: string): CommandResult {
      const action = rawInput.trim().toLowerCase()
      switch (action || (held ? 'off' : 'on')) {
        case 'status': break
        case 'on': held = true; break
        case 'off': case 'resume': release(); break
        default: return { kind: 'error', text: 'Usage: /pause [on|off|resume|status]' }
      }
      const t = messages().controls
      return { kind: 'success', text: held ? t.paused : t.running }
    },
    dispose(): void {
      step()
      stream()
      tool()
      release()
    },
  }
}
