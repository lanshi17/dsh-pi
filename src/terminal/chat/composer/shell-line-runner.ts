/**
 * `!cmd`: run one shell line in the foreground of the transcript.
 *
 * The card streams stdout/stderr live and folds long output behind the
 * tool-card budget; the editor stays responsive because the child is async.
 * Output never enters the conversation — the model only sees what the user
 * quotes. The buffer is bounded and frames are coalesced, so a chatty command
 * cannot outgrow memory or starve the render loop.
 *
 * @module dsh-pi/terminal/chat/shell-line-runner
 */

import { spawn } from 'node:child_process'
import type { Context } from '@deepseek-ai/cordis'
import { errorChain } from '@deepseek-ai/dsh-llm'
import { Spacer, Text, type Component } from '#omp-tui'
import {
  listSessionSecrets,
  resolveSessionSecret,
  sessionSecretEnvironment,
} from '../../../shared/runtime/session-secrets.js'
import type { TuiOverlayManager } from '../../extension/overlay-manager.ts'
import type { Palette } from '../../core/theme.ts'
import { PasswordPrompt } from '../../components/dialogs/password-prompt.ts'
import { displayText } from '../../core/text.ts'
import { currentLocale } from '../../core/i18n.ts'
import { sessionSecretChoiceLabel } from '../session/session-secrets.ts'
import {
  appendShellOutput,
  EMPTY_SHELL_OUTPUT,
  SHELL_LINE_PAINT_INTERVAL_MS,
  shellOutputRows,
  type ShellLineOutput,
} from './shell-line.ts'
import { detectShellPasswordPrompt, normalizeShellChunk } from './shell-password.ts'

/** Collaborators the shell line runner needs from the mounted terminal. */
export interface ShellLineRunnerDeps {
  readonly ctx: Context
  readonly sessionId: () => string
  readonly cwd: string
  readonly palette: Palette
  readonly overlayManager: TuiOverlayManager
  readonly terminalRows: () => number
  readonly terminalColumns: () => number
  readonly maxToolOutputLines: number
  /** Append one transcript child (`chat.addChild`). */
  readonly addTranscriptChild: (component: Component) => void
  readonly requestRender: () => void
  readonly isDisposed: () => boolean
  readonly registerCleanup: (cleanup: { readonly label: string; readonly run: () => Promise<void> | void }) => void
}

export type ShellLineRunner = (command: string) => void

/** Build the shell line runner for one mounted terminal; deps supplies terminal surface, session secrets and transcript collaborators; returns a function that starts one `!cmd` shell line. */
export function createShellLineRunner(deps: ShellLineRunnerDeps): ShellLineRunner {
  const {
    ctx,
    sessionId,
    cwd,
    palette,
    overlayManager,
    terminalRows,
    terminalColumns,
    maxToolOutputLines,
    addTranscriptChild,
    requestRender,
    isDisposed,
  } = deps

  /** Running shell lines, so session teardown cannot leave one behind. */
  const shellStops = new Set<() => void>()
  deps.registerCleanup({
    label: 'shell lines',
    run: () => {
      for (const stop of shellStops) stop()
      shellStops.clear()
    },
  })

  return (command: string): void => {
    const sessionId = deps.sessionId()
    const secretEnvironment = sessionSecretEnvironment(sessionId)
    const header = new Text(palette.accent(`$ ${displayText(command)}`), 0, 0)
    const body = new Text('', 0, 0)
    const status = new Text(palette.dim('running…'), 0, 0)
    addTranscriptChild(new Spacer(1))
    addTranscriptChild(header)
    addTranscriptChild(body)
    addTranscriptChild(status)
    requestRender()
    let output: ShellLineOutput = EMPTY_SHELL_OUTPUT
    // Streaming paints the generous tail; the settled card shrinks to the
    // tool-card budget, so a chatty command does not bury the next turn under
    // output nobody re-reads. The buffer itself is unaffected — nothing is
    // lost, the fold is only visual.
    const streamingCap = Math.max(1, maxToolOutputLines * 4)
    const settledCap = Math.max(1, maxToolOutputLines)
    let pendingPaint: ReturnType<typeof setTimeout> | undefined
    const paint = (finished?: { code: number | null, signal: NodeJS.Signals | null }): void => {
      if (pendingPaint !== undefined) {
        clearTimeout(pendingPaint)
        pendingPaint = undefined
      }
      const rows = shellOutputRows(output, finished === undefined ? streamingCap : settledCap)
      body.setText(finished === undefined ? palette.dim(rows.join('\n')) : rows.join('\n'))
      if (finished !== undefined) {
        status.setText(palette.dim(finished.signal !== null ? `signal ${finished.signal}` : `exit ${String(finished.code ?? 1)}`))
      }
      requestRender()
    }
    /** Coalesce a burst of chunks into one frame; the tail is what matters. */
    const schedulePaint = (): void => {
      if (pendingPaint !== undefined) return
      pendingPaint = setTimeout(() => {
        pendingPaint = undefined
        paint()
      }, SHELL_LINE_PAINT_INTERVAL_MS)
    }
    let finished = false
    let waitingForPassword = false
    let detection = ''
    type PasswordOverlay = { close(): Promise<unknown>; readonly closed: Promise<unknown> }
    let passwordOverlay: PasswordOverlay | undefined
    let writeInput: (text: string) => void = () => {}
    let invokeStop: () => void = () => {}
    const stop = (): void => {
      if (passwordOverlay !== undefined) {
        const overlay = passwordOverlay
        passwordOverlay = undefined
        void overlay.close()
      }
      waitingForPassword = false
      invokeStop()
    }
    shellStops.add(stop)
    const closeOverlay = (): void => {
      if (passwordOverlay === undefined) return
      const overlay = passwordOverlay
      passwordOverlay = undefined
      void overlay.close()
    }
    const finish = (code: number | null, signal: NodeJS.Signals | null): void => {
      if (finished) return
      finished = true
      shellStops.delete(stop)
      closeOverlay()
      waitingForPassword = false
      detection = ''
      paint({ code, signal })
    }
    const finishError = (error: unknown): void => {
      if (finished) return
      finished = true
      shellStops.delete(stop)
      closeOverlay()
      waitingForPassword = false
      output = appendShellOutput(output, `${output.text === '' ? '' : '\n'}${errorChain(error)}`)
      paint({ code: 1, signal: null })
    }
    const requestPassword = (label: string): void => {
      if (finished || waitingForPassword || isDisposed()) return
      waitingForPassword = true
      let settled = false
      let overlay: PasswordOverlay | undefined
      const finishInput = (value: string | undefined): void => {
        if (settled) return
        settled = true
        waitingForPassword = false
        detection = ''
        if (overlay !== undefined) {
          const current = overlay
          overlay = undefined
          if (passwordOverlay === current) passwordOverlay = undefined
          void current.close()
        }
        if (value === undefined) {
          output = appendShellOutput(output, '^C\n')
          schedulePaint()
          invokeStop()
        } else {
          output = appendShellOutput(output, `${'*'.repeat(Math.max(1, Math.min(value.length, 32)))}\n`)
          schedulePaint()
          try {
            writeInput(`${value}\n`)
          } catch (error) {
            output = appendShellOutput(output, `${errorChain(error)}\n`)
            schedulePaint()
          }
        }
        requestRender()
      }
      try {
        const zh = currentLocale() === 'zh'
        const saved = listSessionSecrets(sessionId).map(entry => ({
          ref: entry.ref,
          label: sessionSecretChoiceLabel(entry, zh),
        }))
        overlay = overlayManager.open({
          create: () => new PasswordPrompt(
            label,
            value => finishInput(value),
            () => finishInput(undefined),
            zh,
            palette,
            saved,
            ref => resolveSessionSecret(ref, sessionId),
          ),
          options: { anchor: 'center', width: '64%', minWidth: 38, maxHeight: 16, margin: 1 },
        })
      } catch (error) {
        waitingForPassword = false
        invokeStop()
        finishError(error)
        return
      }
      passwordOverlay = overlay
      void overlay.closed.then(() => {
        if (passwordOverlay === overlay) passwordOverlay = undefined
      })
      requestRender()
    }
    const onChunk = (chunk: Buffer | string): void => {
      if (finished) return
      const text = normalizeShellChunk(typeof chunk === 'string' ? chunk : chunk.toString('utf8'))
      output = appendShellOutput(output, text)
      schedulePaint()
      if (waitingForPassword || finished) return
      detection = (detection + text).slice(-4096)
      const prompt = detectShellPasswordPrompt(detection)
      if (prompt !== undefined) {
        detection = ''
        requestPassword(prompt)
      }
    }
    const spawnPiped = (): void => {
      const child = spawn('sh', ['-c', command], {
        cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, ...secretEnvironment },
      })
      invokeStop = () => { child.kill('SIGTERM') }
      writeInput = (text) => {
        if (!child.stdin.destroyed) child.stdin.write(text)
      }
      child.stdin.on('error', () => {})
      child.stdout.on('data', onChunk)
      child.stderr.on('data', onChunk)
      child.once('error', finishError)
      child.once('close', finish)
    }
    type PtyHandle = {
      readonly output: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown }
      readonly done: Promise<{ readonly exitCode: number | null; readonly signal: string | null }>
      write(data: string): Promise<void>
      terminate(): Promise<void>
    }
    const subprocess = ctx.get('subprocess', false) as unknown as {
      spawnTerminal?(spec: {
        argv: readonly string[]
        cwd: string
        env?: Record<string, string>
        rows: number
        cols: number
        terminalType: string
        graceMs: number
      }): Promise<PtyHandle>
    } | undefined
    if (isDisposed()) return
    if (typeof subprocess?.spawnTerminal === 'function') {
      void subprocess.spawnTerminal({
        argv: ['sh', '-c', 'stty -echo 2>/dev/null; exec sh -c "$1"', 'dsh-pi-shell-line', command],
        cwd,
        env: secretEnvironment,
        rows: Math.max(1, terminalRows() || 24),
        cols: Math.max(1, terminalColumns() || 80),
        terminalType: 'dumb',
        graceMs: 3_000,
      }).then((handle) => {
        if (isDisposed() || finished) {
          void handle.terminate().catch(() => {})
          return
        }
        invokeStop = () => { void handle.terminate().catch(() => {}) }
        writeInput = (text) => {
          void handle.write(text).catch((error: unknown) => {
            output = appendShellOutput(output, `${errorChain(error)}\n`)
            schedulePaint()
          })
        }
        handle.output.on('data', onChunk)
        handle.done.then(
          outcome => finish(outcome.exitCode, outcome.signal as NodeJS.Signals | null),
          error => finishError(error),
        )
      }, error => finishError(error))
      return
    }
    spawnPiped()
  }
}
