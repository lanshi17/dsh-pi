import type { SessionEvent } from '@deepseek-ai/dsh-session'

type Call = SessionEvent<'tool/call'>['data']

/** Interpret historical calls without changing the session log or the live tool registry. */
export function recordedCall(call: Call): Call {
  switch (call.name) {
    case 'pi_decide': return { ...call, name: 'dsh_decide' }
    case 'pi_dispatch': return { ...call, name: 'dsh_dispatch' }
    case 'pi_assess': return { ...call, name: 'dsh_assess' }
    default: return call
  }
}
