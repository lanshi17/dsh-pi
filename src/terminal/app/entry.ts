/**
 * Cordis entry point and process boundary for the interactive terminal.
 *
 * `apply` resolves user settings, constructs the process terminal and mounts
 * the interactive chat through {@link mountTuiWith}. Keeping this wiring apart
 * from the chat/render closure makes the boot path readable and lets tests
 * compose mount state directly.
 *
 * @module dsh-pi/terminal/app/entry
 */

import { Context } from '@deepseek-ai/cordis'
import type { Config } from '../core/config.ts'
import { resolveLocale, setLocale } from '../core/i18n.ts'
import type { TuiRuntime } from '../core/runtime.ts'
import { ScrollbackSafeTerminal } from '../core/screen.ts'
import {
  mergeTuiSettings,
  readTuiSettings,
  settingsFilePath,
  type TuiSettings,
} from '../core/settings-file.ts'
import { createTuiChat } from './chat.ts'
import { mountTuiWith } from './mount.ts'

const ROOT_DISPOSE_TIMEOUT_MS = 5_000

/**
 * Open the pi-tui channel once its configured agent exists.
 * @param ctx - Context supplying the agent registry, tools, and event stream.
 * @param config - Target agent and presentation configuration.
 * @param runtime - Terminal and process-exit boundary.
 */
export function mountTui(ctx: Context, config: Config, runtime: TuiRuntime): void {
  mountTuiWith(createTuiChat, ctx, config, runtime)
}

/**
 * Dispose the whole application before process exit, with a bounded fallback.
 * @param ctx - The TUI plugin context whose root owns sibling resources.
 * @param code - Process status to report.
 * @param exit - Exit boundary, replaceable by tests.
 */
export function disposeRootAndExit(
  ctx: Context,
  code: number,
  exit: (status: number) => void = (status) => { process.exit(status) },
): void {
  let exited = false
  const exitOnce = (): void => {
    if (exited) return
    exited = true
    exit(code)
  }
  const timeout = setTimeout(exitOnce, ROOT_DISPOSE_TIMEOUT_MS)
  void ctx[Context.root].fiber.dispose().then(
    () => { clearTimeout(timeout); exitOnce() },
    () => { clearTimeout(timeout); exitOnce() },
  )
}

/** Cordis entry point using the process terminal; explicit TUI composition requires a TTY pair. */
/* v8 ignore start -- production process wiring; fake-terminal tests cover mountTui/createTuiChat,
   and apps/cli PTY smokes cover the real entry */
export function apply(ctx: Context, config: Config): void {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('ui-tui: both stdin and stdout must be TTYs; use dsh-pi -p or dsh-pi headless for non-interactive runs')
  }
  // Truecolor is a terminal capability, so detect it here at the process
  // boundary from COLORTERM; an explicit theme value still wins.
  const truecolor = config.theme?.truecolor ?? ['truecolor', '24bit'].includes(process.env.COLORTERM ?? '')
  const resumeHost = ctx.get('tuiResumeHost')
  const goodbyeMessage = ctx.get('tuiGoodbyeMessage')
  // The launcher seeds a guided fresh session's first turn through this key; a
  // config value still wins. Consumed in createTuiChat via config.initialSkill.
  const initialSkill = config.initialSkill ?? ctx.get('tuiInitialSkill')
  // The person's own `/settings` choices layer over the profile row.
  const settings: TuiSettings = readTuiSettings(settingsFilePath())
  setLocale(resolveLocale(settings.lang))
  const layered = mergeTuiSettings(config, settings)
  const initialPrompt = process.env.DSH_PI_INITIAL_PROMPT
  delete process.env.DSH_PI_INITIAL_PROMPT
  // The host writes successful account catalog refreshes to the same terminal
  // the TUI draws on. Drop only that diagnostic, not stderr or the refresh itself.
  ctx.effect(() => {
    const original = console.error
    const filtered = (...args: unknown[]): void => {
      if (args.length === 2 && args[0] === '[llm-deepseek-account]' && typeof args[1] === 'string'
        && /^model listing from \S+ loaded \d+ model\(s\), skipped \d+ row\(s\)$/u.test(args[1])) return
      original.apply(console, args)
    }
    console.error = filtered
    return () => { if (console.error === filtered) console.error = original }
  }, 'ui-tui: quiet account catalog refresh')
  mountTui(ctx, Object.assign(
    {},
    layered,
    { theme: Object.assign({}, layered.theme, { truecolor }) },
    initialSkill === undefined ? {} : { initialSkill },
    process.env.DSH_PI_HIDE_THINKING === '1' ? { showReasoning: false } : {},
  ), {
    // Keep saved transcript and shell lines across full redraws and resizes.
    terminal: new ScrollbackSafeTerminal(),
    exit: (code) => { disposeRootAndExit(ctx, code) },
    initialPrompt,
    ...resumeHost === undefined ? {} : { handoffResume: (sessionId, cwd) => resumeHost.handoff(sessionId, cwd) },
    ...goodbyeMessage === undefined ? {} : { goodbyeMessage },
  })
}
/* v8 ignore stop */
