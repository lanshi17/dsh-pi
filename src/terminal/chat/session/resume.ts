/**
 * Session-resume sub-controller for the interactive chat channel: the
 * `/resume` selector, one metadata-plus-title scan that tolerates a corrupt
 * neighbor, the pre-handoff preflight, and the terminal handoff itself.
 * @module dsh-pi/terminal/chat/resume
 */

import { stat } from 'node:fs/promises'
import type { TUI } from '#omp-tui'
import type { Agent, AgentStatus } from '@deepseek-ai/dsh-agent'
import { errorChain } from '@deepseek-ai/dsh-llm'
import { SessionId, type SessionEvent } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-session-projection'
import type { SessionProjectionCache } from '@deepseek-ai/dsh-session-projection-cache'
import type {} from '@deepseek-ai/dsh-session-title'
import type {
  SessionQueryEngine,
  SessionRecord,
} from '@deepseek-ai/dsh-session-query'
import type { HintEditor } from '../../core/helpers.ts'
import { formatCwd } from '../../core/helpers.ts'
import { checkpointSessionCache } from './checkpoint.ts'
import { handoffFileFromEnv, writeResumeHandoff } from './handoff.ts'
import { summarizeSessionPreview } from './session-preview.ts'
import { orderPinnedFirst, pinSession, pinsFilePath, readPins, unpinSession } from '../workspace/pins.ts'
import type { TuiOverlaySession } from '../../extension/types.ts'
import type { TuiRuntime } from '../../core/runtime.ts'
import type { ScreenController } from '../../core/screen.ts'
import {
  ResumePicker,
  summarizeResumeCandidate,
  type ResumeCandidate,
} from '../../components/dialogs/dialogs.ts'
import type { ChannelNotice, ChatChannelDeps } from '../shared/channel.ts'

/** Collaborators the resume controller needs from the chat channel. */
export interface ResumeControllerDeps extends ChatChannelDeps, ChannelNotice {
  readonly agent: Agent
  readonly runtime: TuiRuntime
  /**
   * The optional session-query service, re-read at each use. `sessionQuery` is
   * mounted by an independent plugin, and a flat config tree gives no ordering
   * guarantee between it and this front door, so a value captured once at
   * construction can be `undefined` even though the service arrives moments later.
   */
  readonly sessionQuery: (this: void) => SessionQueryEngine | undefined
  readonly ui: TUI
  readonly editor: HintEditor
  /** Alternate-screen owner; released for the handoff and re-entered if it fails. */
  readonly screen: ScreenController
  /** Current agent status, re-read at each resume precondition point. */
  agentStatus(): AgentStatus
}

/** Session-resume controller for one chat channel. */
export interface ResumeController {
  /**
   * Open the searchable session selector; `scope: 'all'` starts across
   * workspaces instead of the current one.
   */
  showResume(options?: { scope?: 'workspace' | 'all' }): void
  resumeById(id: string): Promise<void>
}

/**
 * Build the session-resume controller for one chat channel.
 * @param deps - channel collaborators, terminal handles, and optional services.
 * @returns the controller wired to the `/resume` command.
 */
export function createResumeController(deps: ResumeControllerDeps): ResumeController {
  const {
    ctx, agent, runtime, resolved, palette, overlayManager,
    sessionQuery, ui, editor, screen,
  } = deps
  let resumeOverlay: TuiOverlaySession | undefined
  let resumeInFlight = false
  let resumeScan = 0
  // The active picker and a generation counter drop a preview read that settles
  // after the user moved to another row or closed the selector.
  let previewPicker: ResumePicker | undefined
  let previewGeneration = 0
  const previewCache = new Map<string, { lines: readonly string[]; at: number }>()
  const PREVIEW_CACHE_LIMIT = 10
  const PREVIEW_CACHE_TTL_MS = 15_000
  // A session store that never answers must not leave the pane spinning: the
  // host's read is not cancellable, so the wait is bounded and reported.
  const PREVIEW_TIMEOUT_MS = 8_000

  /**
   * Publish one preview result. The pane is not on the render path of the
   * picker's own input handling, so a result that lands from a promise or a
   * timer must ask for the frame itself — without this the pane keeps its
   * "Loading preview…" placeholder forever.
   */
  const publishPreview = (
    picker: ResumePicker,
    id: string,
    lines: readonly string[],
    error?: string,
  ): void => {
    picker.setPreview(id, lines, error)
    deps.requestRender()
  }

  const requestPreview = (candidate: ResumeCandidate, force = false): void => {
    const picker = previewPicker
    if (picker === undefined) return
    const id = String(candidate.record.header.id)
    if (force) previewCache.delete(id)
    const cached = previewCache.get(id)
    if (cached !== undefined) {
      if (Date.now() - cached.at > PREVIEW_CACHE_TTL_MS) {
        previewCache.delete(id)
      } else {
        // Refresh insertion order so the bound evicts the least recently used.
        previewCache.delete(id)
        previewCache.set(id, cached)
        publishPreview(picker, id, cached.lines)
        return
      }
    }
    const query = sessionQuery()
    if (query === undefined) {
      publishPreview(picker, id, [], 'Preview unavailable: session query is not mounted.')
      return
    }
    const generation = ++previewGeneration
    let settled = false
    const timer = setTimeout(() => {
      if (settled || generation !== previewGeneration) return
      settled = true
      publishPreview(picker, id, [], `Preview unavailable: the session store did not answer within ${PREVIEW_TIMEOUT_MS / 1000} s.`)
    }, PREVIEW_TIMEOUT_MS)
    const finish = (): void => {
      settled = true
      clearTimeout(timer)
    }
    void query.readSession(candidate.record.header.id).then(
      (result) => {
        if (generation !== previewGeneration) return
        const lines = summarizeSessionPreview(result.events, 40, true)
        if (previewCache.size >= PREVIEW_CACHE_LIMIT) {
          const oldest = previewCache.keys().next().value
          if (oldest !== undefined) previewCache.delete(oldest)
        }
        previewCache.set(id, { lines, at: Date.now() })
        publishPreview(picker, id, lines)
      },
      (error: unknown) => {
        if (generation !== previewGeneration) return
        publishPreview(picker, id, [], `Preview unavailable: ${errorChain(error)}`)
      },
    ).finally(finish)
  }

  /** Label any session's own workspace the way the prompt labels the current one. */
  const workspaceLabel = (cwd: string | undefined): string =>
    runtime.formatCwd?.(cwd) ?? formatCwd(cwd)

  /** Summarize one record from metadata and its batch-folded title. */
  const summarize = (
    record: SessionRecord,
    title: string | undefined,
    lastActivityAt: number | undefined,
  ): ResumeCandidate => summarizeResumeCandidate(
    record,
    title,
    lastActivityAt,
    agent.session.id,
    agent.session.header.cwd,
    workspaceLabel,
    runtime.adoptSession !== undefined,
  )

  /** The disabled fallback row for a session whose title read failed. */
  const unreadableCandidate = (
    record: SessionRecord,
    lastActivityAt: number | undefined,
    error: unknown,
  ): ResumeCandidate => ({
    record,
    title: 'Unreadable session',
    lastActivityAt: lastActivityAt ?? record.header.createdAt,
    currentWorkspace: record.header.cwd === agent.session.header.cwd,
    workspaceLabel: workspaceLabel(record.header.cwd),
    disabledReason: `session cannot be loaded: ${errorChain(error)}`,
  })

  /**
   * Metadata-only activity time: a live session's last in-memory event time,
   * otherwise the persisted artifact's mtime. Never reads a log, so browsing
   * cost stays independent of log size; any append (including bookkeeping)
   * moves it.
   */
  const lastActivityAt = async (record: SessionRecord): Promise<number | undefined> => {
    const live = ctx.sessions.get(record.header.id)
    if (live !== undefined) return live.snapshotEvents().at(-1)?.time
    const persistence = ctx.get('sessionPersistence')
    if (persistence === undefined) return undefined
    try {
      const path = (await persistence.stat(record.header.id))?.location?.path
      if (path === undefined) return undefined
      return (await stat(path)).mtimeMs
    } catch {
      // Only a just-deleted or never-materialized artifact fails stat; the row falls back to created-at.
      return undefined
    }
  }

  /** One per-record title resolution: a title (absent for untitled) or an isolated failure. */
  type TitleResolution = { title?: string; failure?: unknown }

  /**
   * Resolve every row's title from the live projection registry or the
   * persisted checkpoint when usable, falling back to one bounded raw-log
   * title batch for rows the cache cannot answer. Bounded by
   * `resumeScanConcurrency` for the cache pass.
   */
  const resolveTitles = async (
    listQuery: SessionQueryEngine,
    records: readonly SessionRecord[],
    signal: AbortSignal,
  ): Promise<TitleResolution[]> => {
    const cache = ctx.get('sessionProjectionCache')
    const projections = ctx.get('sessionProjections')
    const resolutions = new Array<TitleResolution>(records.length)
    /** Rows the zero-I/O projection faces could not answer. */
    const missing: { index: number; id: SessionId }[] = []
    if (cache === undefined) {
      for (const [index, record] of records.entries()) missing.push({ index, id: record.header.id })
    } else {
      let cursor = 0
      const worker = async (): Promise<void> => {
        for (;;) {
          const index = cursor
          if (index >= records.length) return
          cursor += 1
          const record = records[index] as SessionRecord
          try {
            const live = ctx.sessions.get(record.header.id)
            const snapshot = live !== undefined
              ? projections?.getProjections(live, ['title'])
              : projections?.getProjectionsFromCache(record.header, ['title'])
                ?? projections?.getProjectionsFromCache(record.header, ['title'], { acceptLowerFormatVersion: true })
            const title = snapshot !== undefined && 'title' in snapshot.values ? snapshot.values.title : undefined
            if (typeof title === 'string') resolutions[index] = { title }
            else missing.push({ index, id: record.header.id })
          } catch (failure: unknown) {
            resolutions[index] = { failure }
          }
        }
      }
      await Promise.all(Array.from(
        { length: Math.min(resolved.resumeScanConcurrency, records.length) },
        () => worker(),
      ))
    }
    if (missing.length > 0) {
      const results = await listQuery.readTitleSnapshots(missing.map(item => item.id), signal)
      for (const [position, item] of missing.entries()) {
        const result = results[position]
        /* v8 ignore next 2 -- readTitleSnapshots returns one result per unique listed id in input order */
        if (result === undefined || result.sessionId !== item.id) throw new Error(`resume scan misaligned at "${item.id}"`)
        if (result.status === 'rejected') resolutions[item.index] = { failure: result.reason }
        else {
          const title = result.value.title?.title
          resolutions[item.index] = title === undefined ? {} : { title }
        }
      }
    }
    return resolutions
  }

  /** The latest logged provider/model route, for the preflight availability check. */
  const resumeRoute = (events: readonly SessionEvent[]): { provider: string; model: string } | undefined => {
    const header = events.findLast(item => item.type === 'request/header')
    if (header?.type === 'request/header') {
      return { provider: header.data.header.config.provider, model: header.data.header.config.model }
    }
    const assistant = events.findLast(item => item.type === 'assistant/message')
    return assistant?.type === 'assistant/message'
      ? { provider: assistant.data.message.source.provider, model: assistant.data.message.source.model }
      : undefined
  }

  /**
   * Re-read every mutable precondition immediately before terminal handoff and
   * resolve the exact identity and workspace the host will re-exec into. This
   * is where the one chosen log is fully read, replay-validated, and checked
   * for a currently-available route — the listing never does any of that.
   */
  const preflightResume = async (sessionId: SessionId): Promise<{ id: SessionId; cwd: string }> => {
    const query = sessionQuery()
    /* v8 ignore start -- showResume alone calls this after proving the optional service exists */
    if (query === undefined) throw new Error('Resume is unavailable: session query is not mounted.')
    /* v8 ignore stop */
    const initialStatus = deps.agentStatus()
    if (initialStatus !== 'idle') throw new Error(`Resume requires an idle agent (status: ${initialStatus}).`)
    const record = (await query.filterSessions([{ kind: 'id', values: [sessionId] }]))
      .find(candidate => candidate.header.id === sessionId)
    if (record === undefined) throw new Error(`Session "${sessionId}" is no longer available.`)
    const candidate = summarize(record, undefined, undefined)
    if (candidate.disabledReason !== undefined) throw new Error(candidate.disabledReason)
    let events: readonly SessionEvent[]
    try {
      events = (await query.readSession(record.header.id)).events
    } catch (error: unknown) {
      throw new Error(`session cannot be loaded: ${errorChain(error)}`)
    }
    const route = resumeRoute(events)
    if (route !== undefined && !ctx.llm.listProviders().some(provider => provider.id === route.provider)) {
      throw new Error(`session is complete, but route is currently unavailable (${route.provider}/${route.model})`)
    }
    const cwd = record.header.cwd
    /* v8 ignore next -- summarizeResumeCandidate disables a cwd-less record, so the check above already rejected it */
    if (cwd === undefined) throw new Error(`Session "${sessionId}" has no recorded workspace to resume in.`)
    const finalStatus = deps.agentStatus()
    if (finalStatus !== 'idle') throw new Error(`Resume requires an idle agent (status: ${finalStatus}).`)
    return { id: record.header.id, cwd }
  }

  /** Alt+P in the picker: persist one row's pin and report the new state. */
  const togglePin = (candidate: ResumeCandidate): boolean | undefined => {
    const id = String(candidate.record.header.id)
    try {
      if (candidate.pinned === true) {
        unpinSession(pinsFilePath(), id)
        return false
      }
      pinSession(pinsFilePath(), id)
      return true
    } catch (error: unknown) {
      deps.appendNotice(`Could not update session pins: ${errorChain(error)}`, 'error')
      return undefined
    }
  }

  const handoffResume = async (candidate: ResumeCandidate, overlay?: TuiOverlaySession): Promise<void> => {
    if (resumeInFlight) return
    resumeInFlight = true
    let terminalReleased = false
    try {
      // A session already live in this runtime (the boot agent, or one `/new`
      // created earlier) needs no restart: the host moves the channel onto it.
      if (candidate.record.live && runtime.adoptSession !== undefined) {
        await overlay?.close()
        resumeOverlay = undefined
        if (deps.isDisposed()) return
        await runtime.adoptSession(candidate.record.header.id)
        return
      }
      const checked = await preflightResume(candidate.record.header.id)
      const hostHandoff = runtime.handoffResume
      // Without an in-process handoff the launcher restarts into the chosen
      // session: it spawns this app, so it owns the process boundary. The
      // request travels as a file because the child cannot run its parent.
      const handoffFile = handoffFileFromEnv()
      if (hostHandoff === undefined && handoffFile === undefined) {
        await overlay?.close()
        resumeOverlay = undefined
        deps.appendNotice([
          `Session is resumable. Restart into it with: dsh-pi --resume ${checked.id}`,
          `workspace: ${checked.cwd}`,
        ].join('\n'), 'warning')
        return
      }
      /* v8 ignore next -- shutdown during preflight invalidates an awaited service read or reaches this guard */
      if (deps.isDisposed()) return
      await ctx.sessions.flush(agent.session)
      // Disposal can run while the flush promise is pending.
      if (deps.isDisposed()) return
      if (agent.status !== 'idle') throw new Error(`Resume requires an idle agent (status: ${agent.status}).`)
      // This process is about to give the session up: leave the cache current
      // while its projections are still live, so listing it later shows the
      // title it ended on rather than the last throttled checkpoint.
      await checkpointSessionCache(ctx, agent.session, ctx.logger)
      await overlay?.close()
      resumeOverlay = undefined
      await runtime.terminal.drainInput(100, 20)
      // Disposal can run while terminal draining is pending.
      if (deps.isDisposed()) return
      ui.stop()
      // The host re-execs into its own UI, which enters its own alternate
      // screen: restore the normal one first, without replaying this session.
      screen.leave()
      terminalReleased = true
      // The host re-execs into the session's own workspace: process cwd, not the
      // restored session header, is what the filesystem and shell tools resolve
      // against.
      if (hostHandoff !== undefined) {
        await hostHandoff(checked.id, checked.cwd)
        throw new Error('resume host returned without replacing the process')
      }
      /* v8 ignore next 2 -- the guard above returns when neither handoff exists */
      if (handoffFile === undefined) throw new Error('resume handoff lost its launcher request file')
      writeResumeHandoff(handoffFile, checked)
      // The launcher re-execs into the session's own workspace; this process
      // has already given the screen back and must not replay.
      runtime.exit(0)
    } catch (error: unknown) {
      if (!deps.isDisposed()) {
        if (terminalReleased) {
          screen.enter()
          ui.start()
          // The renderer kept geometry from before the release; a re-entered
          // screen it comes back to is blank, so the next frame must be a full one.
          ui.requestRender(true)
          ui.setFocus(editor)
          deps.appendNotice(`Resume handoff failed: ${errorChain(error)}`, 'error')
        } else {
          await overlay?.close()
          resumeOverlay = undefined
          deps.appendNotice(`Resume failed: ${errorChain(error)}`, 'error')
        }
      }
    } finally {
      resumeInFlight = false
    }
  }

  return {
    async resumeById(id: string) {
      if (agent.status !== 'idle') throw new Error('Resume requires an idle agent.')
      const sessionId = SessionId(id)
      const record = (await sessionQuery()?.filterSessions([{ kind: 'id', values: [sessionId] }]))
        ?.find(entry => entry.header.id === sessionId)
      if (!record) throw new Error('This session is no longer available.')
      const candidate = summarize(record, undefined, undefined)
      if (candidate.disabledReason) throw new Error(candidate.disabledReason)
      await handoffResume(candidate)
    },
    showResume(options?: { scope?: 'workspace' | 'all' }): void {
      if (agent.status !== 'idle') {
        deps.appendNotice('Resume requires the current turn to finish or be cancelled first.', 'warning')
        return
      }
      const listQuery = sessionQuery()
      if (listQuery === undefined) {
        deps.appendNotice('Resume is not available: session query is not mounted.', 'warning')
        return
      }
      const scan = ++resumeScan
      previewPicker = undefined
      previewGeneration += 1
      previewCache.clear()
      void resumeOverlay?.close()
      // The picker opens before the scan settles so the terminal stops feeding
      // the editor immediately; a queued activation (the closing predecessor
      // still holds the slot) receives an already-scanned set through
      // `scanned` instead of a loading placeholder.
      let picker: ResumePicker | undefined
      let scanned: ResumeCandidate[] | undefined
      const session = overlayManager.open({
        create: (host) => {
          picker = new ResumePicker(
            scanned,
            resolved.maxResumeOptions,
            workspaceLabel(agent.session.header.cwd),
            () => host.viewport.rows,
            palette,
            (candidate) => { void handoffResume(candidate, session) },
            () => { void session.close() },
            requestPreview,
            options?.scope ?? 'workspace',
            togglePin,
          )
          previewPicker = picker
          return picker
        },
        options: {
          width: '100%',
          maxHeight: '100%',
          anchor: 'top-left',
          margin: 0,
        },
      })
      resumeOverlay = session
      // Closing the picker — Escape, supersession, disposal — aborts the scan:
      // the borrowed-log pass over a large store must not outlive its overlay.
      const scanAbort = new AbortController()
      void session.closed.then(() => {
        scanAbort.abort()
        previewGeneration += 1
        if (previewPicker === picker) previewPicker = undefined
        /* v8 ignore next -- overlay FIFO closes this session before a replacement can become the tracked resume overlay */
        if (resumeOverlay === session) resumeOverlay = undefined
      })
      deps.requestRender()
      /** Whether this scan's overlay, session generation, or TUI is gone. */
      const scanStale = (): boolean =>
        deps.isDisposed() || scan !== resumeScan || scanAbort.signal.aborted
      const scanCandidates = async (): Promise<void> => {
        // Every workspace in the store is listed; the picker owns the
        // current-workspace/all-workspaces scope split over the whole set.
        const records = await listQuery.listSessions(scanAbort.signal)
        if (scanStale()) return
        // Rows need only metadata, an mtime, and a title — resolved without
        // whole-log reads when the projection cache is mounted. A corrupt
        // neighbor degrades to one disabled row.
        const [titles, activity] = await Promise.all([
          resolveTitles(listQuery, records, scanAbort.signal),
          Promise.all(records.map(record => lastActivityAt(record))),
        ])
        const candidates = records.map((record, index) => {
          const resolution = titles[index] as TitleResolution
          return 'failure' in resolution
            ? unreadableCandidate(record, activity[index], resolution.failure)
            : summarize(record, resolution.title, activity[index])
        })
        candidates.sort((a, b) => b.lastActivityAt - a.lastActivityAt
          || a.record.header.id.localeCompare(b.record.header.id))
        // Pins are a user preference read once per scan; the picker keeps the
        // marked rows at the top in both scopes without re-reading the file.
        const pinnedIds = new Set(readPins(pinsFilePath()))
        for (const candidate of candidates) {
          if (pinnedIds.has(String(candidate.record.header.id))) candidate.pinned = true
        }
        const ordered = orderPinnedFirst(candidates, candidate => candidate.pinned === true)
        if (scanStale()) return
        scanned = ordered
        picker?.setCandidates(ordered)
        deps.requestRender()
      }
      // One catch covers listing, titles, and mtimes, so a scan failure
      // cannot strand the overlay on its loading placeholder; an aborted
      // scan's rejection stays silent because the user already dismissed the
      // picker.
      void scanCandidates().catch((error: unknown) => {
        if (scanStale()) return
        void session.close()
        deps.appendNotice(`Resume session scan failed: ${errorChain(error)}`, 'error')
      })
    },
  }
}
