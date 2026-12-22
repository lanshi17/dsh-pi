/**
 * Per-step timing model and prompt-status glyph animation for the terminal
 * front door. Timing buckets are replayed from the session event stream; the
 * active glyph fades in when work starts, throbs while work runs, and fades out
 * when it ends.
 * @module dsh-pi/terminal/chat/timing
 */

import { expandAssistantStream } from '@deepseek-ai/dsh-llm'
import type { AssistantStreamRecord, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { Palette } from '../components/theme.ts'
import { messages } from '../i18n.ts'

/**
 * Render cadence of the status prompt while active, and while the glyph fades
 * out after work ends. ~20 fps so the truecolor glyph fade reads smoothly;
 * the same tick keeps the elapsed-time text (whole-second resolution) current.
 * Only changed terminal cells are re-emitted, so the faster tick stays cheap.
 */
export const STATUS_ANIMATION_INTERVAL_MS = 50

/**
 * Milliseconds over which the status glyph fades in when work starts and fades
 * out after it ends. The fade is an envelope over the active pulse:
 * inside it the glyph throbs (see {@link STATUS_PULSE_PERIOD_MS}).
 */
export const STATUS_FADE_MS = 300

/** Milliseconds for one full brightness throb of the active status glyph. */
export const STATUS_PULSE_PERIOD_MS = 1400

/**
 * Brightness floor of the status throb, as a fraction of the settled gray. At
 * 0 the pulse swells from the near-background trough up to full and back. The
 * trough is still rendered as the dimmest gray, not clipped to a blank, so the
 * cosine breathes symmetrically bold→dim→bold.
 */
export const STATUS_PULSE_FLOOR = 0

/**
 * Muted-gray foreground the truecolor status glyph fades through, from the
 * near-background trough (opacity 0) to the settled dim gray (opacity 1). Same
 * hue-free gray as the idle caret, so the glyph reads as the caret dimly
 * appearing rather than a colored indicator. Foreground-only, matching the
 * brand gradient, so it stays legible on any terminal background.
 */
const STATUS_FADE_GRAY = {
  trough: [43, 43, 43],
  settled: [136, 136, 136],
} as const

/** The active phase of a running step, one bucket of accumulated wall time. */
export type TimingBucket = 'ttft' | 'thinking' | 'responding' | 'tools'

/** Turn/step coordinates of one assistant step. */
export type StepPosition = { turn: number; step: number }

/** Accumulated wall time per phase for one step or session slice. */
export interface TimingTotals {
  ttft: number
  thinking: number
  responding: number
  tools: number
}

interface TimingState {
  totals: TimingTotals
  active: { bucket: TimingBucket; since: number } | undefined
}

const TIMING_BUCKET_LABELS: Record<TimingBucket, string> = {
  ttft: 'Model wait',
  thinking: 'Thinking',
  responding: 'Response',
  tools: 'Tools',
}

const TIMING_BUCKETS: readonly TimingBucket[] = ['ttft', 'thinking', 'responding', 'tools']

function emptyTimingTotals(): TimingTotals {
  return { ttft: 0, thinking: 0, responding: 0, tools: 0 }
}

function timingState(startedAt?: number): TimingState {
  return {
    totals: emptyTimingTotals(),
    /* v8 ignore next -- production timing state always begins at a logged step timestamp. */
    active: startedAt === undefined ? undefined : { bucket: 'ttft', since: startedAt },
  }
}

function sameStep(event: SessionEvent, position: StepPosition): boolean {
  return typeof event.data === 'object'
    && 'turn' in event.data && 'step' in event.data
    && event.data.turn === position.turn && event.data.step === position.step
}

function closeTimingBucket(state: TimingState, at: number): void {
  if (state.active === undefined) return
  state.totals[state.active.bucket] += Math.max(0, at - state.active.since)
  state.active = undefined
}

function enterTimingBucket(state: TimingState, bucket: TimingBucket | undefined, at: number): void {
  if (state.active?.bucket === bucket) return
  closeTimingBucket(state, at)
  if (bucket !== undefined) state.active = { bucket, since: at }
}

function advanceChunkTiming(state: TimingState, time: number, chunk: StreamChunk): void {
  if (state.active?.bucket === 'ttft') enterTimingBucket(state, undefined, time)
  if (chunk.type === 'reasoning-delta' || (chunk.type === 'block-start' && chunk.blockType === 'reasoning')) {
    enterTimingBucket(state, 'thinking', time)
  } else if (chunk.type === 'text-delta' || (chunk.type === 'block-start' && chunk.blockType === 'text')) {
    enterTimingBucket(state, 'responding', time)
  }
}

/** Replay one settled attempt's compact stream at its original chunk timestamps. */
function advanceCommittedStream(state: TimingState, stream: readonly AssistantStreamRecord[]): void {
  for (const record of expandAssistantStream(stream)) advanceChunkTiming(state, record.time, record.chunk)
}

function advanceStepTiming(
  state: TimingState,
  event: Extract<SessionEvent, { type: 'tool/call' | 'step/end' }>,
): void {
  if (event.type === 'tool/call') {
    enterTimingBucket(state, 'tools', event.time)
  } else {
    closeTimingBucket(state, event.time)
  }
}

function timingTotalsAt(state: TimingState, at?: number): TimingTotals {
  const totals = { ...state.totals }
  if (state.active !== undefined && at !== undefined) {
    totals[state.active.bucket] += Math.max(0, at - state.active.since)
  }
  return totals
}

function stepKey(position: StepPosition): string {
  return `${position.turn}:${position.step}`
}

interface TrackedStep extends TimingState {
  /** The logged `step/start` timestamp, or the first observed live frame. */
  startedAt: number
  /** Set at the step's `step/end`; later same-coordinate events no longer advance the step. */
  closed: boolean
}

/**
 * Incremental per-step timing accumulator shared by every step's timing footer
 * in one transcript. One forward pass over the append-only session log serves
 * all steps' totals: each query advances a cursor over the events appended
 * since the previous query, so a transcript of S steps costs O(events) in
 * total instead of the O(S × events) of replaying the whole log per footer
 * ([rationale](../../../../../.agents/notes/implemented/bug-fix/2026-08-03-tui-long-session-render-costs.md)).
 *
 * The log must be append-only with stable indices (the session `seq = log
 * length` contract). Event times are consumed as logged: a backward wall-clock
 * step clamps each bucket at zero rather than cutting the scan off at the
 * query clock. The open bucket is accumulated to the query clock at lookup,
 * never during the scan.
 */
export class StepTimingTracker {
  private scanned = 0
  private readonly steps = new Map<string, TrackedStep>()

  /** Advance the committed-event cursor over events appended since the previous query. */
  private advance(events: readonly SessionEvent[]): void {
    for (; this.scanned < events.length; this.scanned += 1) {
      const event = events[this.scanned] as SessionEvent
      if (event.type === 'step/start') {
        const key = stepKey(event.data)
        const existing = this.steps.get(key)
        if (existing === undefined) {
          this.steps.set(key, { ...timingState(event.time), startedAt: event.time, closed: false })
        } else if (!existing.closed && existing.active?.bucket === 'ttft') {
          // A live frame may have created the state before the boundary was
          // scanned; restore the true start origin without clobbering its phase.
          existing.startedAt = event.time
          existing.active = { bucket: 'ttft', since: event.time }
        }
      } else if (event.type === 'tool/call' || event.type === 'step/end'
        || event.type === 'assistant/message' || event.type === 'assistant/attempt') {
        const state = this.steps.get(stepKey(event.data))
        if (state === undefined || state.closed) continue
        if (event.type === 'assistant/message' || event.type === 'assistant/attempt') {
          // The committed stream carries every chunk at its logged timestamp.
          // Rebuild from step/start so missed live frames cannot undercount,
          // and a completed transcript matches the replayed one exactly.
          const committed: TimingState = timingState(state.startedAt)
          advanceCommittedStream(committed, event.data.stream)
          state.totals = committed.totals
          state.active = committed.active
        } else {
          advanceStepTiming(state, event)
          if (event.type === 'step/end') state.closed = true
        }
      }
    }
  }

  /**
   * Advance over events appended since the previous query, then return one
   * step's accumulated per-phase timing up to clock `at`.
   * @param events - Current session event log (append-only).
   * @param position - Turn/step coordinates of the queried step.
   * @param at - Render clock to accumulate the open bucket up to.
   * @returns The step's per-phase totals; empty when the step never started.
   */
  totalsAt(events: readonly SessionEvent[], position: StepPosition, at: number): TimingTotals {
    this.advance(events)
    const state = this.steps.get(stepKey(position))
    return state === undefined ? emptyTimingTotals() : timingTotalsAt(state, at)
  }

  /**
   * Fold one live `agent/assistant-stream` chunk into its step's timing state.
   * The stream frame carries the same timestamp the durable compact record
   * preserves, so a live turn and its later replay agree.
   * @param position - Turn/step coordinates named by the frame.
   * @param time - Frame chunk timestamp in epoch milliseconds.
   * @param chunk - The streamed chunk.
   */
  observeChunk(position: StepPosition, time: number, chunk: StreamChunk): void {
    const key = stepKey(position)
    let state = this.steps.get(key)
    if (state === undefined) {
      state = { ...timingState(time), startedAt: time, closed: false }
      this.steps.set(key, state)
    }
    if (state.closed) return
    advanceChunkTiming(state, time, chunk)
  }

  /**
   * The open step's active timing bucket: the last `step/start` with no later
   * matching `step/end` or `turn/end`. Live chunk observations are already
   * folded into the tracked state.
   * @param events - Session events to scan.
   * @returns The open step's active bucket, or `undefined`.
   */
  openStepPhase(events: readonly SessionEvent[]): TimingBucket | undefined {
    this.advance(events)
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index] as SessionEvent
      if (event.type === 'step/end' || event.type === 'turn/end') return undefined
      if (event.type === 'step/start') return this.steps.get(stepKey(event.data))?.active?.bucket
    }
    return undefined
  }
}

/**
 * The turn index of the currently open turn, or `undefined` when none is open.
 * @param events - Session events to scan from the tail.
 * @returns The open turn index, or `undefined`.
 */
export function openTurn(events: readonly SessionEvent[]): number | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index] as SessionEvent
    if (event.type === 'turn/end') return undefined
    if (event.type === 'turn/start') return event.data.turn
  }
  return undefined
}

/**
 * Phase-specific status glyph, keyed by the running step's active timing bucket.
 * `ttft` is the pre-first-token wait a running turn falls back to between steps.
 */
export const TIMING_BUCKET_GLYPHS: Record<TimingBucket, string> = {
  ttft: '◍',
  thinking: '✻',
  responding: '●',
  tools: '⚙',
}

/** Working-indicator presets selectable with `/activity`. */
export const ACTIVITY_FLAVORS = ['ohm', 'dots', 'braille'] as const
/** One working-indicator preset. */
export type ActivityFlavor = (typeof ACTIVITY_FLAVORS)[number]

/** Glyphs per preset, keyed by the open step's timing bucket. */
export const ACTIVITY_GLYPHS: Record<ActivityFlavor, Record<TimingBucket, string>> = {
  ohm: TIMING_BUCKET_GLYPHS,
  dots: { ttft: '◌', thinking: '◍', responding: '●', tools: '◆' },
  braille: { ttft: '⠂', thinking: '⠒', responding: '⠿', tools: '⣿' },
}

/** Firework bloom frames per working-indicator preset for the boundary rule. */
export const ACTIVITY_FRAMES: Readonly<Record<ActivityFlavor, readonly string[]>> = {
  ohm: [
    '   ·   ',
    '   •   ',
    '  ·•·  ',
    ' ·•✶•· ',
    '·•✶✳✶•·',
    '·✶✳✺✳✶·',
    '·✶✺✹✺✶·',
    ' ·✷✺✷· ',
    '  ·✷·  ',
    '   ·   ',
  ],
  dots: [
    '   .   ',
    '   ·   ',
    '  ·•·  ',
    ' ·•◦•· ',
    '·•◦○◦•·',
    '·◦○◉○◦·',
    '·○◉●◉○·',
    ' ·○●○· ',
    '  ·•·  ',
    '   ·   ',
  ],
  braille: [
    '   ⠂   ',
    '  ⠂⠂⠂  ',
    ' ⠂⠒⠶⠒⠂ ',
    '⠂⠒⠶⠿⠶⠒⠂',
    '⠒⠶⠿⣿⠿⠶⠒',
    ' ⠒⠶⠿⠶⠒ ',
    '  ⠂⠒⠂  ',
    '   ⠂   ',
  ],
}

/** Milliseconds each boundary-rule shape frame stays on screen. */
export const ACTIVITY_FRAME_INTERVAL_MS = 160

/** One palette color role the progress indicator may use. */
export type ActivityColorRole = 'accent' | 'brand' | 'success' | 'warning'

/** Stable palette color role per phase; colors do not cycle per frame. */
export const ACTIVITY_PHASE_COLORS: Readonly<Record<TimingBucket, ActivityColorRole>> = {
  ttft: 'accent',
  thinking: 'brand',
  responding: 'success',
  tools: 'warning',
}

/**
 * Pick the boundary-rule firework frame and phase color for one animation tick.
 * The blooming frame cycles within the selected `/activity` preset; the color
 * stays fixed for the phase so the boundary rule does not flash while it
 * animates.
 * @param flavor - Selected working-indicator shape preset.
 * @param phase - Active timing bucket.
 * @param nowMs - Render clock.
 * @returns Firework frame and palette color role for this tick.
 */
export function activityFrame(
  flavor: ActivityFlavor,
  phase: TimingBucket,
  nowMs: number,
): { readonly frame: string; readonly color: ActivityColorRole } {
  const frames = ACTIVITY_FRAMES[flavor]
  const time = Math.max(0, nowMs)
  const frame = frames[Math.floor(time / ACTIVITY_FRAME_INTERVAL_MS) % frames.length] as string
  return { frame, color: ACTIVITY_PHASE_COLORS[phase] }
}

/** Status glyph for a live standalone compaction bracket. */
const COMPACTING_GLYPH = '⊙'

/**
 * Derive the currently open step's active timing bucket, or `undefined` when no
 * step is open. The open step is the last `step/start` with no later matching
 * `step/end`; its bucket is replayed with the same rules as {@link StepTimingTracker}.
 * @param events - Session events to scan.
 * @returns The open step's active bucket, or `undefined`.
 */
export function openStepPhase(events: readonly SessionEvent[]): TimingBucket | undefined {
  let startIndex = -1
  let start: Extract<SessionEvent, { type: 'step/start' }> | undefined
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index] as SessionEvent
    if (event.type === 'step/end') return undefined
    if (event.type === 'step/start') {
      startIndex = index
      start = event
      break
    }
    if (event.type === 'turn/end') return undefined
  }
  if (start === undefined) return undefined
  const position = start.data
  const state = timingState(start.time)
  for (let index = startIndex + 1; index < events.length; index += 1) {
    const event = events[index] as SessionEvent
    if (!sameStep(event, position)) continue
    if (event.type === 'assistant/message' || event.type === 'assistant/attempt') {
      advanceCommittedStream(state, event.data.stream)
    } else if (event.type === 'tool/call' || event.type === 'step/end') {
      advanceStepTiming(state, event)
    }
  }
  return state.active?.bucket
}

/**
 * The active status glyph, or `undefined` when idle. A running turn takes
 * precedence over standalone compaction and falls back to the pre-first-token
 * wait when no step is open. The caller applies the shared fade and throb
 * animation (see {@link fadeGlyph}).
 * @param events - Session events to derive the phase from.
 * @param running - Whether the agent is currently running.
 * @param compacting - Whether a live standalone compaction bracket is open.
 * @returns The active status glyph, or `undefined` when idle.
 */
export function runningPhaseGlyph(
  events: readonly SessionEvent[],
  running: boolean,
  compacting: boolean,
  livePhase?: TimingBucket,
  glyphs: Record<TimingBucket, string> = TIMING_BUCKET_GLYPHS,
): string | undefined {
  if (running) {
    const bucket = livePhase ?? openStepPhase(events) ?? 'ttft'
    return glyphs[bucket]
  }
  return compacting ? COMPACTING_GLYPH : undefined
}

/**
 * The status throb's brightness at continuous clock `nowMs`: a cosine between
 * {@link STATUS_PULSE_FLOOR} and 1 over {@link STATUS_PULSE_PERIOD_MS}, so the
 * dim glyph breathes bold→dim→bold without ever blinking off. Multiplied by the
 * fade envelope, which alone drives appear/disappear at work boundaries.
 *
 * @param nowMs - Monotonic render clock in milliseconds.
 * @returns Brightness fraction in [{@link STATUS_PULSE_FLOOR}, 1].
 */
export function pulseLevel(nowMs: number): number {
  const phase = (nowMs % STATUS_PULSE_PERIOD_MS) / STATUS_PULSE_PERIOD_MS
  const wave = 0.5 - 0.5 * Math.cos(2 * Math.PI * phase)
  return STATUS_PULSE_FLOOR + (1 - STATUS_PULSE_FLOOR) * wave
}

/**
 * One frame of the status glyph at fade `opacity` (0 = near-background trough
 * gray, 1 = settled dim gray). The character and its width never change — only
 * the gray fades — so the prompt caret column stays fixed and the glyph reads as
 * the caret dimly breathing, never a colored indicator.
 *
 * With truecolor the glyph's 24-bit gray foreground interpolates continuously
 * between {@link STATUS_FADE_GRAY}'s trough and settled stops, so both the fade
 * and the status throb render as a smooth, symmetric brightness swing with no
 * hard cutoff to clip the trough into a blank. Without truecolor there is no
 * per-frame gray, so `visible` (driven by the fade envelope, not the opacity)
 * shows the glyph in the palette's muted role or leaves a blank column — a
 * single dim appear/disappear at fixed width, still dim rather than accent, and
 * no throb-driven blink. With color off entirely a visible glyph is bare,
 * holding the caret column on a monochrome terminal.
 *
 * @param glyph - The status glyph to paint.
 * @param palette - Active palette supplying the muted (dim gray) role.
 * @param colorEnabled - Whether ANSI is emitted at all.
 * @param truecolor - Whether the terminal accepts 24-bit foreground codes.
 * @param opacity - Brightness fraction in [0, 1] for the truecolor gray.
 * @param visible - Whether the non-truecolor fallback shows the glyph at all.
 * @returns The gray glyph at this opacity, or a single space when hidden.
 */
export function fadeGlyph(
  glyph: string,
  palette: Palette,
  colorEnabled: boolean,
  truecolor: boolean,
  opacity: number,
  visible: boolean,
): string {
  if (truecolor && colorEnabled) {
    const o = Math.min(Math.max(opacity, 0), 1)
    const [tr, tg, tb] = STATUS_FADE_GRAY.trough
    const [sr, sg, sb] = STATUS_FADE_GRAY.settled
    const r = Math.round(tr + (sr - tr) * o)
    const g = Math.round(tg + (sg - tg) * o)
    const b = Math.round(tb + (sb - tb) * o)
    return `\x1b[38;2;${r};${g};${b}m${glyph}\x1b[39m`
  }
  if (!visible) return ' '
  return colorEnabled ? palette.dim(glyph) : glyph
}

/**
 * Format a non-negative elapsed span at whole-second resolution.
 * @param elapsedMs - Elapsed milliseconds.
 * @returns The formatted duration (e.g. `1s`, `2m03s`).
 */
export function formatStatusDuration(elapsedMs: number): string {
  const seconds = Math.floor(Math.max(0, elapsedMs) / 1_000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}m${(seconds - minutes * 60).toString().padStart(2, '0')}s`
}

/**
 * Format the non-zero timing buckets of one step as a middot-joined summary.
 * @param totals - Per-phase totals to format.
 * @param includeModelWait - Whether to always include the model-wait bucket.
 * @returns The formatted timing summary.
 */
export function formatTimingTotals(totals: TimingTotals, includeModelWait = false): string {
  return TIMING_BUCKETS
    .filter(bucket => totals[bucket] > 0 || (includeModelWait && bucket === 'ttft'))
    .map(bucket => `${TIMING_BUCKET_LABELS[bucket]} ${formatStatusDuration(totals[bucket])}`)
    .join(' · ')
}

/**
 * Format the queued-steering badge shown on the running status line.
 * @param queued - Number of queued steering messages.
 * @returns The badge text, or `undefined` when nothing is queued.
 */
export function formatQueuedStatus(queued: number): string | undefined {
  return queued > 0 ? `${queued} ${messages().composer.queued}` : undefined
}

/**
 * Format a completion timestamp for the step footer. Same-day completions read
 * as a bare clock (`14:17:07`) — the date is noise inside a live session; an
 * older step (a resumed transcript) keeps the full `YYYY-MM-DD HH:MM:SS`.
 * @param time - Epoch milliseconds.
 * @returns The formatted local timestamp.
 */
export function formatCompletionTime(time: number): string {
  const date = new Date(time)
  const clock = [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map(value => value.toString().padStart(2, '0'))
    .join(':')
  const today = new Date()
  if (date.getFullYear() === today.getFullYear()
    && date.getMonth() === today.getMonth()
    && date.getDate() === today.getDate()) {
    return clock
  }
  const parts = [
    date.getFullYear().toString().padStart(4, '0'),
    (date.getMonth() + 1).toString().padStart(2, '0'),
    date.getDate().toString().padStart(2, '0'),
  ]
  return `${parts.join('-')} ${clock}`
}
