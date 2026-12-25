/**
 * Model-callable `dsh_rule`: the agent can persist a durable preference or
 * inspect the current rule set without waiting for a human slash command.
 *
 * The definition is a plain DSH tool object (name/description/parameters/
 * output/execute). It deliberately does not import `@deepseek-ai/dsh-tools`:
 * the plugin ships one tool and should not pull a second copy of the host's
 * tool runtime into its own dependency graph.
 *
 * @module dsh-pi/tool
 */

import type { ResolvedConfig } from '../shared/config/config.js'
import type { LoggerLike, ToolDefinitionLike, ToolsLike } from '../shared/contracts/contracts.js'
import { addRule, clearRules, editRule, formatRuleList, loadRules, removeRule } from '../security/rules.js'
import { createScopedCrudTool, registerOptionalTool } from './tool-helpers.js'

/** Tool name shown to the model. */
export const RULE_TOOL_NAME = 'dsh_rule'

/**
 * Build the `dsh_rule` definition.
 * @param config - resolved plugin config.
 * @param cwd - session directory provider; defaults to the process directory.
 * @returns a registry-ready tool definition.
 */
export function createRuleTool(config: ResolvedConfig, cwd: () => string = () => process.cwd()): ToolDefinitionLike {
  return createScopedCrudTool({
    name: RULE_TOOL_NAME,
    singular: 'rule',
    plural: 'rules',
    supportsSearch: false,
    description:
      'Manage dsh-pi durable rules. action=add appends a rule to the project or user rule file; '
      + 'action=list returns the current rules; action=remove deletes one rule by index; '
      + 'action=edit replaces one rule by index; action=clear removes every rule from one scope or all scopes. '
      + 'A rule text starting with [when: term|term] is conditional: it is injected only when the user prompt contains one of the terms.',
    textDescription: 'Rule text for action=add or action=edit. One line; max 500 characters.',
    scopeDescription: 'add/remove/edit: project (default) or user. clear: project (default), user, or all.',
    indexDescription: '1-based rule index for action=remove or action=edit, as listed by action=list.',
    add(target, text, directory) {
      const result = addRule(target, text, config, directory)
      return { added: result.added, index: result.index, text: result.rule.text }
    },
    list(_scope, directory) {
      return formatRuleList(loadRules(config, directory))
    },
    remove(target, index, directory) {
      const result = removeRule(target, index, config, directory)
      return { removed: result.removed, index: result.index, text: result.rule?.text }
    },
    edit(target, index, text, directory) {
      const result = editRule(target, index, text, config, directory)
      return { updated: result.updated, index: result.index, previous: result.previous?.text, text: result.rule?.text }
    },
    clear(target, directory) {
      return clearRules(target, config, directory)
    },
  }, cwd)
}

/**
 * Register `dsh_rule` with the host tool registry.
 * @param tools - `ctx.tools` surface.
 * @param config - resolved plugin config.
 * @param logger - host logger.
 * @param cwd - session directory provider; defaults to the process directory.
 * @returns the registration disposer, or undefined when the registry refuses it.
 */
export function registerRuleTool(
  tools: ToolsLike,
  config: ResolvedConfig,
  logger: LoggerLike,
  cwd: () => string = () => process.cwd(),
): (() => void) | undefined {
  return registerOptionalTool(tools, createRuleTool(config, cwd), logger)
}
