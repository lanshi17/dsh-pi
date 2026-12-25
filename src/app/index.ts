/**
 * dsh-pi: a terminal and extension bundle for DeepSeek Harness.
 *
 * Independent of any terminal UI. The bundle contributes to the DSH host:
 *   - a dsh-pi working-style system-prompt section;
 *   - project and user rules, injected as a dynamic system-prompt section;
 *   - agent-curated project and user memory, injected as a dynamic section;
 *   - five bundled skills, including dsh-workflow;
 *   - magic-keyword notices (`ultrathink`, `chillax`, `orchestrate`,
 *     `workflowz`, `jevify`) on `agent/pre-step`;
 *   - `/dsh` for status, diagnostics and rule management;
 *   - the model-callable `dsh_rule`, `dsh_memory` and `dsh_ocr` tools.
 *
 * No default export; every seam is soft-probed and degrades to a no-op.
 *
 * @module dsh-pi
 */

import type { Context } from '@deepseek-ai/cordis'
import { resolveConfig, type Config as ConfigInput, type ResolvedConfig } from '../shared/config/config.js'
import type {
  CommandsLike,
  LoggerLike,
  SkillSummaryLike,
  SkillsLike,
  SubagentsLike,
  SystemPromptLike,
  ToolCatalogLike,
  ToolsLike,
} from '../shared/contracts/contracts.js'
import type {} from '../shared/contracts/events.js'
import { registerAgentsCommand } from '../commands/agents-command.js'
import { registerSupervisorCommand } from '../commands/supervisor-command.js'
import { registerPiCommand } from '../commands/command.js'
import { describeCredentialStatus } from '../commands/provider-commands.js'
import { loadPromptCommands, registerPromptCommands } from '../tools/custom-commands.js'
import { registerAdvisor } from '../tools/advisor.js'
import { registerOrchestration } from '../orchestration/index.js'
import { registerTypesafeJudge } from '../security/judge.js'
import { registerHooks, registerHooksSettings } from '../security/hooks.js'
import { registerCustomTools } from '../tools/custom-tools.js'
import { setSecurityEnabled } from '../security/security.js'
import { setCollabEnabled } from '../shared/runtime/collab.js'
import { registerConditionalRules } from '../security/conditional-rules.js'
import { registerMagicKeywords } from '../tools/magic-keywords.js'
import { registerMemoryTool } from '../tools/memory/memory-tool.js'
import { resolveRouteKey } from '../providers/models/model-catalog.js'
import { createOcrTool, registerOcrSettings } from '../tools/ocr.js'
import { registerAnthropic } from '../providers/anthropic/client.js'
import { registerResponses } from '../providers/responses/client.js'
import { registerTransportRecovery } from '../providers/transport-recovery.js'
import { registerModelFailover } from '../providers/models/model-failover.js'
import { registerProviderKeyRotation } from '../providers/keys/provider-key-rotation.js'
import { registerPromptSections } from '../security/persona.js'
import { probeProfile } from './profile.js'
import { contributionState } from '../shared/config/registry-state.js'
import { getService, whenService } from '../shared/contracts/services.js'
import { registerBundledSkills } from '../tools/skills.js'
import { registerTerminalBridges } from './terminal-bridges.js'
import { registerEvolution } from '../evolution/index.js'
import { promptOverlayDirs, setPromptOverlayDirs } from '../shared/text/prompts.js'
import { registerRuleTool } from '../tools/tool.js'
import { registerWebSearch } from '../tools/web-search.js'
import { registerShellSessionSecrets } from '../storage/credentials/shell-secrets.js'
import { clearSessionSecrets, protectChatText } from '../shared/runtime/session-secrets.js'
import {
  activeBuiltinPlugins,
  builtinPlugin,
  builtinPluginStates,
  readSharedPlugins,
  writeSharedPlugins,
} from './builtin-plugins.js'
import type { BuiltinPluginId } from '../shared/contracts/bridges.js'

export { Config } from '../shared/config/config.js'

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
  // Plugin activation is fixed for the lifetime of this composition; the
  // marketplace persists changes for the next start rather than replacing
  // listeners or tool registrations under a live session.
  const sharedPlugins = readSharedPlugins()
  const activePlugins = activeBuiltinPlugins(config, sharedPlugins)
  const pluginOn = (id: BuiltinPluginId): boolean => activePlugins.has(id)
  ctx.on('dsh-pi/builtin-plugins', () => ({
    list: () => builtinPluginStates(config, activePlugins, sharedPlugins),
    async setEnabled(id, enabled) {
      const plugin = builtinPlugin(id)
      if (plugin === undefined) throw new Error(`Unknown built-in plugin "${id}"`)
      const settings = getService<{
        mutate(namespace: string, ops: readonly { op: 'set'; path: string[]; value: unknown }[]): Promise<void>
      }>(ctx, 'settings')
      if (settings === undefined) throw new Error('DSH settings are unavailable in this profile')
      await settings.mutate('dsh-pi', [{ op: 'set', path: [plugin.configKey], value: plugin.write(enabled) }])
      if (process.env['DSH_PI_DATA'] !== undefined) {
        if (enabled) {
          sharedPlugins.disabled.delete(id)
          sharedPlugins.enabled.add(id)
        } else {
          sharedPlugins.enabled.delete(id)
          sharedPlugins.disabled.add(id)
        }
        writeSharedPlugins(sharedPlugins)
      }
    },
  }))
  registerTerminalBridges(ctx)
  setPromptOverlayDirs(promptOverlayDirs(config, process.cwd()))
  if (pluginOn('provider-extensions')) {
    registerResponses(ctx, config)
    registerAnthropic(ctx, config)
    registerTransportRecovery(ctx, config, logger)
  }
  registerProviderKeyRotation(ctx, logger)
  if (pluginOn('model-failover')) registerModelFailover(ctx, logger)
  registerShellSessionSecrets(ctx, logger)
  let registeredSkills: number | undefined
  let reloadBundledSkills: (() => void) | undefined
  let reloadingSkills = false
  let promptSections: number | undefined
  let toolRegistered = false
  let memoryToolRegistered = false
  let ocrToolRegistered = false
  let toolsRef: ToolsLike | undefined
  let disposeOcr: (() => void) | undefined
  const syncOcrTool = (): void => {
    if (!pluginOn('ocr')) return
    if (config.ocrProvider === 'off') {
      if (disposeOcr !== undefined) {
        disposeOcr()
        disposeOcr = undefined
      }
      ocrToolRegistered = false
      return
    }
    if (toolsRef === undefined || disposeOcr !== undefined) return
    try {
      disposeOcr = toolsRef.register(createOcrTool(ctx, config))
      ocrToolRegistered = true
    } catch (error) {
      logger.warn?.(`dsh-pi: dsh_ocr tool could not be registered: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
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
    onSkills: (count, reload) => {
      registeredSkills = count
      reloadBundledSkills = reload
    },
    onSections: count => {
      promptSections = count
    },
  })

  ctx.on('agent/created', (payload: { readonly agent?: unknown }): undefined => {
    setPromptOverlayDirs(promptOverlayDirs(config, sessionCwdOf(payload.agent)))
    return undefined
  })
  // rc.2 persists inbox splices before agent/pre-step. Decorate the public
  // ingress on each root so non-terminal clients get the same protection.
  const wrappedInboxes = new WeakSet<object>()
  ctx.on('agent/created', ({ agent }): undefined => {
    if (agent.session.header.origin === 'subagent' || !agent.inbox || wrappedInboxes.has(agent.inbox)) return
    const { inbox } = agent
    const sessionId = String(agent.session.id)
    wrappedInboxes.add(inbox)
    const insert = inbox.splice
    inbox.splice = function (target, start, count, incoming) {
      let safe = incoming
      for (const [index, message] of incoming.entries()) {
        if (message.source.kind !== 'user') continue
        let content = message.content
        for (const [position, block] of message.content.entries()) {
          if (block.type !== 'text') continue
          const text = protectChatText(block.text, sessionId)
          if (text === block.text) continue
          content = content.with(position, { ...block, text })
        }
        if (content !== message.content) safe = safe.with(index, { ...message, content })
      }
      return insert.call(this, target, start, count, safe)
    }
  })
  ctx.on('agent/disposed', ({ agent }): undefined => {
    const session = agent?.session?.id
    if (session !== undefined) clearSessionSecrets(String(session))
    return undefined
  })
  if (pluginOn('magic-keywords')) registerMagicKeywords(ctx, config, logger)
  registerConditionalRules(ctx, config, logger)
  // The advisor listens even while disabled, so `/dsh advisor on` works without
  // a reload; its listeners are fiber-bound like the other pre-step hooks.
  const advisor = pluginOn('advisor') ? registerAdvisor(ctx, config, logger) : undefined
  // The judge listens even while off or keyless: `/dsh judge on` and a key
  // exported mid-session both take effect at the next request.
  const judge = pluginOn('judge') ? registerTypesafeJudge(ctx, config, logger) : undefined
  // The fallback search provider is always registered and reads the live
  // toggle, so enabling it in settings takes effect without a reload.
  if (pluginOn('web-search')) registerWebSearch(ctx, config, logger)
  // OCR settings stay reachable even when OCR starts off, so enabling an OCR
  // provider mid-session registers `dsh_ocr` without a reload.
  if (pluginOn('ocr')) registerOcrSettings(ctx, config, syncOcrTool)
  // Hook listeners are installed only when `hooks` is on; trust is checked per
  // event so `/hooks trust` takes effect without a reload.
  if (pluginOn('hooks')) {
    registerHooks(ctx, config, logger)
    registerHooksSettings(ctx, config)
  }
  const evolution = pluginOn('evolution') ? registerEvolution(ctx, config, logger) : undefined
  if (pluginOn('orchestration')) registerOrchestration(ctx, config)
  setSecurityEnabled(pluginOn('security'))
  setCollabEnabled(pluginOn('collab'))
  if (pluginOn('custom-tools')) {
    whenService<ToolsLike>(ctx, 'tools', () => {
      ctx.effect(() => registerCustomTools(ctx, config, logger), 'dsh-pi custom tools')
    })
  }
  whenService<SkillsLike>(ctx, 'skills', () => refreshSkillCatalog())
  ctx.on('skills/change', () => {
    if (!reloadingSkills) refreshSkillCatalog()
  })
  ctx.on('dsh-pi/cwd', (cwd: unknown) => {
    if (typeof cwd === 'string' && cwd.trim() !== '') {
      setPromptOverlayDirs(promptOverlayDirs(config, cwd))
      refreshSkillCatalog(cwd)
    }
  })

  whenService<CommandsLike>(ctx, 'commands', service => {
    const disposers: (() => void)[] = []
    const promptDisposers: (() => void)[] = []
    let commandsLoaded = false
    const loadCommands = (cwd: string, force = false): number => {
      if (!pluginOn('prompt-commands') || !config.commands) {
        for (const dispose of promptDisposers.splice(0)) dispose()
        customCommands = 0
        commandsLoaded = true
        return 0
      }
      if (commandsLoaded && !force) return customCommands
      commandsLoaded = true
      const files = loadPromptCommands(config, logger, cwd)
      for (const dispose of promptDisposers.splice(0)) dispose()
      const custom = registerPromptCommands(service, files, logger, config)
      promptDisposers.push(...custom)
      customCommands = custom.length
      return customCommands
    }
    ctx.on('dsh-pi/reload-plugins', cwd => {
      const commands = loadCommands(cwd, true)
      // Re-registering our own skills invalidates the host catalog, including
      // filesystem providers. Avoid starting a discovery for every disposer.
      reloadingSkills = true
      try {
        reloadBundledSkills?.()
      } finally {
        reloadingSkills = false
      }
      refreshSkillCatalog(cwd)
      ctx.emit('dsh-pi/rules-changed')
      return { commands, bundled: registeredSkills ?? 0 }
    })
    const dispose = registerPiCommand(ctx, {
      config,
      logger,
      advisor,
      judge,
      ocrSettings: () => ctx.bail('dsh-pi/ocr-settings'),
      webSearchSettings: () => ctx.bail('dsh-pi/web-search-settings'),
      describeCredential: ref => describeCredentialStatus(ctx, ref),
      memoryVectors: { resolveKey: ref => resolveRouteKey(ctx, ref) },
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
        ocrTool: ocrToolRegistered,
        commands: customCommands,
        skillsCatalog: skillCatalog?.length,
      }),
      evolve: evolution,
      probeTools: agent => {
        const tools = getService<ToolCatalogLike>(ctx, 'tools')
        if (tools === undefined) return []
        try {
          return tools.getAll(agent).flatMap(schema => (schema.name === undefined ? [] : [schema.name]))
        } catch {
          return []
        }
      },
      workflows: pluginOn('orchestration'),
    })
    if (dispose !== undefined) disposers.push(dispose)
    const disposeAgents = registerAgentsCommand(ctx, {
      logger,
      probe: () => getService<SubagentsLike>(ctx, 'subagents'),
    })
    if (disposeAgents !== undefined) disposers.push(disposeAgents)
    if (pluginOn('orchestration')) {
      const disposeSupervisor = registerSupervisorCommand(ctx, {
        logger,
        probeSubagents: () => getService(ctx, 'subagents'),
        probeLlm: () => getService(ctx, 'llm'),
      })
      if (disposeSupervisor !== undefined) disposers.push(disposeSupervisor)
    }
    // Prompt commands follow the first Session's workspace. `/dsh reload`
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
    // The three optional tool suites are off unless a row turns them on, so
    // their modules are loaded by the effect that owns them instead of by the
    // entry: a profile without them never reads them off disk, and one that
    // ships a broken suite degrades to a warning instead of a failed boot.
    if (pluginOn('lsp')) {
      loadOptionalFeature(ctx, logger, 'lsp tool', async () => {
        const { LspManager, readLspConfig } = await import('../tools/lsp/lsp.js')
        const { registerLspTool } = await import('../tools/lsp/lsp-tool.js')
        const manager = new LspManager(readLspConfig(), logger)
        const disposeLsp = registerLspTool(tools, manager, logger)
        return () => {
          disposeLsp?.()
          void manager.dispose()
        }
      })
    }
    if (pluginOn('dap')) {
      loadOptionalFeature(ctx, logger, 'dap tool', async () => {
        const { DapManager, readDapConfig } = await import('../tools/dap/dap.js')
        const { registerDapTool } = await import('../tools/dap/dap-tool.js')
        const manager = new DapManager(readDapConfig(), logger)
        const disposeDap = registerDapTool(tools, manager, logger)
        return () => {
          disposeDap?.()
          void manager.dispose()
        }
      })
    }
    if (pluginOn('browser')) {
      loadOptionalFeature(ctx, logger, 'browser tool', async () => {
        const { BrowserManager, readBrowserConfig } = await import('../tools/browser/browser.js')
        const { registerBrowserTool } = await import('../tools/browser/browser-tool.js')
        const manager = new BrowserManager(readBrowserConfig(), undefined, logger)
        const disposeBrowser = registerBrowserTool(tools, manager, logger)
        return () => {
          disposeBrowser?.()
          void manager.close()
        }
      })
    }
    if (pluginOn('devlex')) {
      loadOptionalFeature(ctx, logger, 'devlex tool', async () => {
        const { DevlexManager, readDevlexConfig } = await import('../tools/devlex/devlex.js')
        const { registerDevlexTool } = await import('../tools/devlex/devlex-tool.js')
        const manager = new DevlexManager(readDevlexConfig(), logger)
        const disposeDevlex = registerDevlexTool(tools, manager, logger)
        return () => {
          disposeDevlex?.()
          void manager.dispose()
        }
      })
    }
    if (config.ruleTool) {
      const dispose = registerRuleTool(tools, config, logger)
      toolRegistered = dispose !== undefined
      if (dispose !== undefined) {
        ctx.effect(() => () => {
          dispose()
          toolRegistered = false
        }, 'dsh-pi dsh_rule tool')
      }
    }
    if (config.memory) {
      const disposeMemory = registerMemoryTool(tools, config, logger, undefined, {
        resolveKey: ref => resolveRouteKey(ctx, ref),
      })
      memoryToolRegistered = disposeMemory !== undefined
      if (disposeMemory !== undefined) {
        ctx.effect(() => () => {
          disposeMemory()
          memoryToolRegistered = false
        }, 'dsh-pi dsh_memory tool')
      }
    }
    toolsRef = tools
    syncOcrTool()
    ctx.effect(() => () => {
      disposeOcr?.()
      disposeOcr = undefined
      ocrToolRegistered = false
      toolsRef = undefined
    }, 'dsh-pi dsh_ocr tool')
  })

  const judgeMode = config.typesafe === 'auto' ? 'auto' : onOff(config.typesafe)
  logger.debug?.(`dsh-pi: active (persona=${onOff(config.persona)}, rules=${onOff(config.rules)}, memory=${onOff(config.memory)}, skills=${onOff(config.skills)}, keywords=${onOff(config.magicKeywords)}, judge=${judgeMode})`)
}

/**
 * Load one optional tool suite inside the effect that owns its teardown.
 *
 * The suite's modules are read only when a row enables it, so a profile that
 * never turns the suite on never pays for it, and a suite that cannot load —
 * absent package, broken build, unreadable disk — degrades to one warning
 * instead of a failed activation. A fiber disposed while the import is still
 * in flight runs the late teardown immediately, so nothing outlives its scope.
 *
 * @param ctx - the plugin activation context.
 * @param logger - host logger.
 * @param label - effect label, also the warning prefix.
 * @param start - loads the suite and resolves its teardown.
 */
function loadOptionalFeature(
  ctx: Context,
  logger: LoggerLike,
  label: string,
  start: () => Promise<() => void>,
): void {
  ctx.effect(() => {
    let disposed = false
    let teardown: (() => void) | undefined
    void start().then(
      (stop) => {
        if (disposed) {
          stop()
          return
        }
        teardown = stop
      },
      (error: unknown) => {
        if (!disposed) logger.warn?.(`dsh-pi: ${label} unavailable: ${error instanceof Error ? error.message : String(error)}`)
      },
    )
    return () => {
      disposed = true
      teardown?.()
    }
  }, `dsh-pi ${label}`)
}

interface CoreCallbacks {
  readonly onSkills: (count: number, reload?: () => void) => void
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
  whenService<SkillsLike>(ctx, 'skills', skills => {
    let disposers: (() => void)[] = []
    const reload = (): void => {
      for (const dispose of disposers) dispose()
      disposers = config.skills ? registerBundledSkills(skills, logger) : []
      callbacks.onSkills(disposers.length, reload)
    }
    reload()
    ctx.effect(() => () => {
      for (const dispose of disposers) dispose()
      callbacks.onSkills(0)
    }, 'dsh-pi skills')
  })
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
