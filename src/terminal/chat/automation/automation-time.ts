/** Time grammar for one-shot prompts. Calendar times without an offset are local. */

const units: Record<string, number> = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000, ms: 1 }

function duration(token: string): number | undefined {
  let offset = 0
  let total = 0
  const part = /(\d+(?:\.\d+)?)(ms|[dhms])/giyu
  while (offset < token.length) {
    const match = part.exec(token)
    if (!match) return undefined
    offset = part.lastIndex
    total += Number(match[1]) * units[match[2]!.toLowerCase()]!
  }
  return total > 0 && Number.isFinite(total) ? Math.ceil(total) : undefined
}

function wallTime(token: string, now: number): number | undefined {
  const clock = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/u.exec(token)
  if (clock) {
    const hours = Number(clock[1])
    const minutes = Number(clock[2])
    const seconds = Number(clock[3] ?? 0)
    if (hours > 23 || minutes > 59 || seconds > 59) return undefined
    const day = new Date(now)
    const elapsed = day.getHours() * 3600 + day.getMinutes() * 60 + day.getSeconds()
    if (hours * 3600 + minutes * 60 + seconds <= elapsed) day.setDate(day.getDate() + 1)
    day.setHours(hours, minutes, seconds, 0)
    return day.getHours() === hours && day.getMinutes() === minutes ? day.getTime() : undefined
  }
  const dated = /^(\d{4}-\d\d-\d\d)[T ]([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)?$/iu.exec(token)
  if (!dated) return undefined
  // Date.parse normalizes dates such as February 30. Check the calendar
  // independently of the UTC offset, which may cross a date boundary.
  const date = new Date(`${dated[1]}T00:00Z`)
  if (!Number.isFinite(date.getTime()) || !date.toISOString().startsWith(dated[1]!)) return undefined
  const target = new Date(token.replace(' ', 'T'))
  if (!dated[4] && (target.getHours() !== Number(dated[2]) || target.getMinutes() !== Number(dated[3]))) return undefined
  return target.getTime()
}

export const scheduleUsage = 'Usage: /schedule [in] 10m <prompt> | [at] HH:MM or ISO date-time <prompt> | reset <prompt> | list | cancel <id|all>'

/** One accepted schedule addition. */
export interface ScheduleAdded {
  readonly due: number
  readonly prompt: string
}

/** Parse failure with the user-facing error text. */
export interface ScheduleError {
  readonly error: string
}

/** Result of parsing one schedule addition. */
export type ScheduleResult = ScheduleAdded | ScheduleError

/** Parse an addition only. Listing and cancelling never evaluate the clock. */
export function parseSchedule(input: string, now: number, resetAt: number | undefined): ScheduleResult {
  const match = /^(?:(in|after|at)\s+)?(\d{4}-\d\d-\d\d \S+|\S+)\s+([\s\S]+)$/iu.exec(input)
  if (!match) return { error: scheduleUsage }
  const mode = match[1]?.toLowerCase()
  const token = match[2]!
  let due: number | undefined
  if (!mode && token.toLowerCase() === 'reset') {
    if (resetAt === undefined || resetAt <= now) return { error: 'No future rate-limit reset reported by the provider. Use /schedule in 10m <prompt> or specify a time.' }
    due = resetAt
  } else {
    const delay = mode === 'at' ? undefined : duration(token)
    if (delay !== undefined) due = now + delay
    else if (!mode || mode === 'at') due = wallTime(token, now)
  }
  if (due === undefined || !Number.isFinite(due) || due > 8.64e15) return { error: scheduleUsage }
  if (due <= now) return { error: 'Choose a time in the future.' }
  return { due, prompt: match[3]! }
}
