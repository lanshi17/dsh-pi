/**
 * The optional dsh-TUI row (`dsh-pi/tui`).
 *
 * It is a separate Cordis activation from the host row. Its row config
 * declares `inject` for the dsh-TUI services it uses, so it activates only
 * after the TUI host is mounted and every registration is made by a live
 * activation the host can trust.
 *
 * @module dsh-pi/tui-entry
 */

import type { Context } from '@deepseek-ai/cordis'
import { resolveConfig, type Config as ConfigInput } from './config.js'
import type { LoggerLike } from './contracts.js'
import './events.js'
import { registerTuiContributions } from './tui/index.js'

export { Config } from './config.js'

/** Cordis plugin name for the optional TUI row. */
export const name = 'dsh-pi-tui'

/**
 * Wire the dsh-TUI surfaces.
 * @param ctx - the TUI row activation.
 * @param input - row config; every key has a default.
 */
export function apply(ctx: Context, input: ConfigInput = {}): void {
  const config = resolveConfig(input)
  const logger: LoggerLike = ctx.logger
  registerTuiContributions(ctx, config, logger)
}
