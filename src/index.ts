/**
 * dsh-pi: an oh-my-pi flavoured extension bundle for DeepSeek Harness.
 *
 * Independent of any terminal UI. The bundle contributes to the DSH host:
 *   - a dsh-pi working-style system-prompt section;
 *   - project and user rules, injected as a dynamic system-prompt section;
 *   - agent-curated project and user memory, injected as a dynamic section;
 *   - four bundled skills (pi-workflow plus three adapted oh-my-pi skills);
 *   - magic-keyword notices (`ultrathink`, `chillax`, `orchestrate`,
 *     `workflowz`, `jevify`) on `agent/pre-step`;
 *   - `/pi` for status, diagnostics and rule management;
 *   - the model-callable `pi_rule` and `pi_memory` tools.
 *
 * No default export; every seam is soft-probed and degrades to a no-op.
 *
 * @module dsh-pi
 */

import type { Context } from '@deepseek-ai/cordis'
import { resolveConfig, type Config as ConfigInput, type ResolvedConfig } from './config.js'
import type {
  CommandsLike,
  LoggerLike,
  SkillSummaryLike,
  SkillsLike,
  SubagentsLike,
  SystemPromptLike,
  ToolCatalogLike,
  ToolsLike,
} from './contracts.js'
import './events.js'
import { registerAgentsCommand } from './agents-command.js'
import { registerSupervisorCommand } from './supervisor-command.js'
import { registerPiCommand } from './command.js'
import { loadPromptCommands, registerPromptCommands } from './custom-commands.js'
import { registerAdvisor } from './advisor.js'
import { registerTypesafeJudge } from './judge.js'
import { registerHooks } from './hooks.js'
import { registerCustomTools } from './custom-tools.js'
import { LspManager, readLspConfig } from './lsp.js'
import { registerLspTool } from './lsp-tool.js'
import { DapManager, readDapConfig } from './dap.js'
import { registerDapTool } from './dap-tool.js'
import { setSecurityEnabled } from './security.js'
import { setCollabEnabled } from './collab.js'
import { BrowserManager, readBrowserConfig } from './browser.js'
import { registerBrowserTool } from './browser-tool.js'
import { registerConditionalRules } from './conditional-rules.js'
import { registerMagicKeywords } from './magic-keywords.js'
import { registerMemoryTool } from './memory-tool.js'
import { registerPromptSections } from './persona.js'
import { probeProfile } from './profile.js'
import { contributionState } from './registry-state.js'
import { getService, whenService } from './services.js'
import { registerBundledSkills } from './skills.js'
import { registerRuleTool } from './tool.js'

export { Config } from './config.js'

/** Cordis plugin name. */
export const name = 'dsh-pi'

/**
 * Wire dsh-pi into one Cordis composition.
 * @param ctx - the plugin activation context.
 * @param input - row config; every key has a default.
 */
export function apply(ctx: Context, input: ConfigInput = {}): void {
  const config = resolveConfig(input)
  const logger: LoggerLike = ctx.logger
  let registeredSkills: number | undefined
  let promptSections: number | undefined
  let toolRegistered = false
  let memoryToolRegistered = false
  let customCommands = 0
  let skillCatalog: readonly SkillSummaryLike[] | undefined
  let skillCatalogCwd = process.cwd()
  let skillCatalogRequest = 0
  const refreshSkillCatalog = (cwd: string = skillCatalogCwd): void => {
    skillCatalogCwd = cwd
    const service = getService<SkillsLike>(ctx, 'skills')
    const list = service?.list
    if (typeof list !== 'function') return
    const request = ++skillCatalogRequest
    try {
      Promise.resolve(list.call(service, { cwd })).then(rows => {
        if (request === skillCatalogRequest && Array.isArray(rows)) skillCatalog = rows
      }).catch(error => {
        logger.warn?.(`dsh-pi: skill catalog read failed: ${error instanceof Error ? error.message : String(error)}`)
      })
    } catch (error) {
      logger.warn?.(`dsh-pi: skill catalog read failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  registerCore(ctx, config, logger, {
    onSkills: count => {
      registeredSkills = count
    },
    onSections: count => {
      promptSections = count
    },
  })

  // The listener is bound to this activation: Cordis disposes it with the
  // fiber, so no separate effect is needed.
  registerMagicKeywords(ctx, config, logger)
  registerConditionalRules(ctx, config, logger)
  // The advisor listens even while disabled, so `/pi advisor on` works without
  // a reload; its listeners are fiber-bound like the other pre-step hooks.
  const advisor = registerAdvisor(ctx, config, logger)
  // The judge listens even while off or keyless: `/pi judge on` and a key
  // exported mid-session both take effect at the next request.
  const judge = registerTypesafeJudge(ctx, config, logger)
  // Hook listeners are installed only when `hooks` is on; trust is checked per
  // event so `/hooks trust` takes effect without a reload.
  registerHooks(ctx, config, logger)
  setSecurityEnabled(config.security)
  setCollabEnabled(config.collab)
  if (config.customTools) {
    ctx.effect(() => registerCustomTools(ctx, config, logger), 'dsh-pi custom tools')
  }
  whenService<SkillsLike>(ctx, 'skills', () => refreshSkillCatalog())
  ctx.on('skills/change', () => refreshSkillCatalog())
  ctx.on('dsh-pi/cwd', (cwd: unknown) => {
    if (typeof cwd === 'string' && cwd.trim() !== '') refreshSkillCatalog(cwd)
  })

  whenService<CommandsLike>(ctx, 'commands', service => {
    const disposers: (() => void)[] = []
    const promptDisposers: (() => void)[] = []
    let commandsLoaded = false
    const loadCommands = (cwd: string, force = false): number => {
      if (!config.commands) {
        for (const dispose of promptDisposers.splice(0)) dispose()
        customCommands = 0
        commandsLoaded = true
        return 0
      }
      if (commandsLoaded && !force) return customCommands
      commandsLoaded = true
      for (const dispose of promptDisposers.splice(0)) dispose()
      const files = loadPromptCommands(config, logger, cwd)
      const custom = registerPromptCommands(service, files, logger)
      promptDisposers.push(...custom)
      customCommands = custom.length
      return customCommands
    }
    const dispose = registerPiCommand(ctx, {
      config,
      logger,
      advisor,
      judge,
      refreshStatus: () => {
        ctx.emit('dsh-pi/rules-changed')
      },
      openHub: () => {
        if (contributionState().hub !== true) return false
        ctx.emit('dsh-pi/open-hub')
        return true
      },
      openStats: () => {
        if (contributionState().scene !== true) return false
        ctx.emit('dsh-pi/open-stats')
        return true
      },
      setCwd: cwd => {
        ctx.emit('dsh-pi/cwd', cwd)
      },
      probeTui: () => {
        const state = contributionState()
        return {
          themes: state.themes > 0,
          hub: state.hub,
          footer: state.footer,
          settings: state.settings > 0,
          completions: state.completion,
          scenes: state.scene,
        }
      },
      probeProfile: () => probeProfile(ctx),
      probeSkillsCatalog: () => skillCatalog,
      reloadPromptCommands: cwd => {
        const count = loadCommands(cwd, true)
        refreshSkillCatalog(cwd)
        return count
      },
      probeHost: () => ({
        promptSections,
        skills: registeredSkills,
        tool: toolRegistered,
        memoryTool: memoryToolRegistered,
        commands: customCommands,
        skillsCatalog: skillCatalog?.length,
      }),
      probeTools: agent => {
        const tools = getService<ToolCatalogLike>(ctx, 'tools')
        if (tools === undefined) return []
        try {
          return tools.schemas(agent).flatMap(schema => (schema.name === undefined ? [] : [schema.name]))
        } catch {
          return []
        }
      },
    })
    if (dispose !== undefined) disposers.push(dispose)
    const disposeAgents = registerAgentsCommand(ctx, {
      logger,
      probe: () => getService<SubagentsLike>(ctx, 'subagents'),
    })
    if (disposeAgents !== undefined) disposers.push(disposeAgents)
    const disposeSupervisor = registerSupervisorCommand(ctx, {
      logger,
      probeSubagents: () => getService(ctx, 'subagents'),
      probeLlm: () => getService(ctx, 'llm'),
    })
    if (disposeSupervisor !== undefined) disposers.push(disposeSupervisor)
    // Prompt commands follow the first Session's workspace. `/pi reload`
    // re-reads them without restarting; the command names are process-global.
    ctx.on('agent/created', payload => {
      loadCommands(sessionCwdOf(payload.agent))
      return undefined
    })
    ctx.effect(() => () => {
      for (const disposer of disposers) disposer()
      for (const disposePrompt of promptDisposers.splice(0)) disposePrompt()
      customCommands = 0
      commandsLoaded = false
    }, 'dsh-pi commands')
  })

  whenService<ToolsLike>(ctx, 'tools', tools => {
    if (config.lsp) {
      const manager = new LspManager(readLspConfig(), logger)
      const disposeLsp = registerLspTool(tools, manager, logger)
      ctx.effect(() => () => {
        disposeLsp?.()
        void manager.dispose()
      }, 'dsh-pi lsp tool')
    }
    if (config.dap) {
      const manager = new DapManager(readDapConfig(), logger)
      const disposeDap = registerDapTool(tools, manager, logger)
      ctx.effect(() => () => {
        disposeDap?.()
        void manager.dispose()
      }, 'dsh-pi dap tool')
    }
    if (config.browser) {
      const manager = new BrowserManager(readBrowserConfig(), undefined, logger)
      const disposeBrowser = registerBrowserTool(tools, manager, logger)
      ctx.effect(() => () => {
        disposeBrowser?.()
        void manager.close()
      }, 'dsh-pi browser tool')
    }
    const dispose = registerRuleTool(tools, config, logger)
    toolRegistered = dispose !== undefined
    if (dispose !== undefined) {
      ctx.effect(() => () => {
        dispose()
        toolRegistered = false
      }, 'dsh-pi pi_rule tool')
    }
    if (config.memory) {
      const disposeMemory = registerMemoryTool(tools, config, logger)
      memoryToolRegistered = disposeMemory !== undefined
      if (disposeMemory !== undefined) {
        ctx.effect(() => () => {
          disposeMemory()
          memoryToolRegistered = false
        }, 'dsh-pi pi_memory tool')
      }
    }
  })

  logger.debug?.(`dsh-pi: active (persona=${onOff(config.persona)}, rules=${onOff(config.rules)}, memory=${onOff(config.memory)}, skills=${onOff(config.skills)}, keywords=${onOff(config.magicKeywords)}, judge=${onOff(config.typesafe)})`)
}

interface CoreCallbacks {
  readonly onSkills: (count: number) => void
  readonly onSections: (count: number) => void
}

function registerCore(
  ctx: Context,
  config: ResolvedConfig,
  logger: LoggerLike,
  callbacks: CoreCallbacks,
): void {
  // Register all three prompt providers unconditionally: each one reads the
  // live config, so a settings toggle applies to the next assembly without a
  // re-activation.
  whenService<SystemPromptLike>(ctx, 'systemPrompt', prompt => {
    try {
      const disposers = registerPromptSections(prompt, config)
      callbacks.onSections(disposers.length)
      if (disposers.length === 0) return
      ctx.effect(() => () => {
        for (const dispose of disposers) dispose()
        callbacks.onSections(0)
      }, 'dsh-pi prompt sections')
    } catch (error) {
      logger.warn?.(`dsh-pi: prompt sections were refused: ${error instanceof Error ? error.message : String(error)}`)
    }
  })
  if (config.skills) {
    whenService<SkillsLike>(ctx, 'skills', skills => {
      const disposers = registerBundledSkills(skills, logger)
      callbacks.onSkills(disposers.length)
      if (disposers.length === 0) return
      ctx.effect(() => () => {
        for (const dispose of disposers) dispose()
        callbacks.onSkills(0)
      }, 'dsh-pi skills')
    })
  }
}

function sessionCwdOf(agent: unknown): string {
  const record = typeof agent === 'object' && agent !== null ? agent as Record<string, unknown> : undefined
  const session = typeof record?.session === 'object' && record.session !== null
    ? record.session as Record<string, unknown>
    : undefined
  const header = typeof session?.header === 'object' && session.header !== null
    ? session.header as Record<string, unknown>
    : undefined
  return typeof header?.cwd === 'string' && header.cwd.trim() !== '' ? header.cwd : process.cwd()
}

function onOff(value: boolean): string {
  return value ? 'on' : 'off'
}
