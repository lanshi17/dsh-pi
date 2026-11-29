/**
 * dsh-pi: an oh-my-pi flavoured extension bundle for DeepSeek Harness.
 *
 * Independent of any terminal UI. The bundle contributes to the DSH host:
 *   - a dsh-pi working-style system-prompt section;
 *   - project and user rules, injected as a dynamic system-prompt section;
 *   - four bundled skills (pi-workflow plus three adapted oh-my-pi skills);
 *   - `/pi` for status and rule management;
 *   - the model-callable `pi_rule` tool.
 *
 * No default export; every seam is soft-probed and degrades to a no-op.
 *
 * @module dsh-pi
 */

import type { Context } from '@deepseek-ai/cordis'
import { resolveConfig, type Config as ConfigInput, type ResolvedConfig } from './config.js'
import type { CommandsLike, LoggerLike, SkillsLike, SystemPromptLike, ToolsLike } from './contracts.js'
import './events.js'
import { registerPiCommand } from './command.js'
import { registerPromptSections } from './persona.js'
import { getService, whenService } from './services.js'
import { registerBundledSkills } from './skills.js'
import { registerRuleTool } from './tool.js'
import { pluginVersion } from './version.js'

export { Config } from './config.js'

/** Cordis plugin name. */
export const name = 'dsh-pi'

/**
 * Wire dsh-pi into one Cordis composition.
 * @param ctx - the plugin activation context.
 * @param input - row config; every key has a default.
 */
export function apply(ctx: Context, input: ConfigInput = {}): void {
  // The patched dsh-TUI header reads this before its first paint; the host row
  // loads before the interactive front door renders.
  process.env.DSH_TUI_PI_VERSION ??= pluginVersion()
  const config = resolveConfig(input)
  const logger: LoggerLike = ctx.logger
  registerCore(ctx, config, logger)

  whenService<CommandsLike>(ctx, 'commands', () => {
    const dispose = registerPiCommand(ctx, {
      config,
      logger,
      refreshStatus: () => {
        ctx.emit('dsh-pi/rules-changed')
      },
      openHub: () => {
        if (getService(ctx, 'tuiPanels') === undefined) return false
        ctx.emit('dsh-pi/open-hub')
        return true
      },
      setCwd: cwd => {
        ctx.emit('dsh-pi/cwd', cwd)
      },
    })
    if (dispose !== undefined) {
      ctx.effect(() => () => dispose(), 'dsh-pi /pi command')
    }
  })

  whenService<ToolsLike>(ctx, 'tools', tools => {
    const dispose = registerRuleTool(tools, config, logger)
    if (dispose !== undefined) {
      ctx.effect(() => () => dispose(), 'dsh-pi pi_rule tool')
    }
  })

  logger.debug?.(`dsh-pi: active (persona=${onOff(config.persona)}, rules=${onOff(config.rules)}, skills=${onOff(config.skills)})`)
}

function registerCore(ctx: Context, config: ResolvedConfig, logger: LoggerLike): void {
  if (config.persona || config.rules) {
    whenService<SystemPromptLike>(ctx, 'systemPrompt', prompt => {
      try {
        const disposers = registerPromptSections(prompt, config)
        if (disposers.length === 0) return
        ctx.effect(() => () => {
          for (const dispose of disposers) dispose()
        }, 'dsh-pi prompt sections')
      } catch (error) {
        logger.warn?.(`dsh-pi: prompt sections were refused: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
  }
  if (config.skills) {
    whenService<SkillsLike>(ctx, 'skills', skills => {
      const disposers = registerBundledSkills(skills, logger)
      if (disposers.length === 0) return
      ctx.effect(() => () => {
        for (const dispose of disposers) dispose()
      }, 'dsh-pi skills')
    })
  }
}

function onOff(value: boolean): string {
  return value ? 'on' : 'off'
}
