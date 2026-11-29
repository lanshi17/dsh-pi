/**
 * `/pi` subcommand completion for the dsh-TUI slash menu.
 *
 * dsh's command registry does not describe children; dsh-TUI's command-tree
 * service supplies them for the menu only. Execution stays with `/pi`'s own
 * parser, so this table is presentation metadata and cannot accept a shape
 * the command rejects.
 *
 * @module dsh-pi/tui/command-tree
 */

import type { CommandTreesServiceLike, CommandTreeProviderLike, CompletionNodeLike, LoggerLike } from '../contracts.js'

/** Subcommands shown for a bare `/pi `, in usage order. */
export const PI_SUBCOMMANDS: readonly CompletionNodeLike[] = Object.freeze([
  Object.freeze({ name: 'status', description: 'Show dsh-pi version, counts and enabled surfaces', descriptions: { zh: '显示版本、规则/技能数量和启用面' } }),
  Object.freeze({ name: 'config', description: 'Show the effective host and TUI config', descriptions: { zh: '显示 host 与 TUI 两行的生效配置' } }),
  Object.freeze({ name: 'context', description: 'Show injected prompt budgets and keyword gating', descriptions: { zh: '显示注入内容预算与关键词门控' } }),
  Object.freeze({ name: 'reload', description: 'Re-read prompt commands and the skill catalog', descriptions: { zh: '重新读取提示词命令与技能目录' } }),
  Object.freeze({ name: 'rules', description: 'List project and user rules with indices', descriptions: { zh: '列出项目与用户规则及序号' } }),
  Object.freeze({ name: 'rule', description: 'Add one rule: /pi rule [--user] <text>', descriptions: { zh: '添加一条规则：/pi rule [--user] <文本>' } }),
  Object.freeze({ name: 'clear', description: 'Delete every rule: /pi clear [project|user|all]', descriptions: { zh: '删除全部规则：/pi clear [project|user|all]' } }),
  Object.freeze({ name: 'memory', description: 'Manage curated memory: /pi memory [list|add|search|remove|edit|clear]', descriptions: { zh: '管理记忆：/pi memory [list|add|search|remove|edit|clear]' } }),
  Object.freeze({ name: 'review', description: 'Prioritized review: /pi review [target]', descriptions: { zh: '分级代码审查：/pi review [目标]' } }),
  Object.freeze({ name: 'commit', description: 'Draft atomic commits: /pi commit [--execute]', descriptions: { zh: '草拟原子提交：/pi commit [--execute]' } }),
  Object.freeze({ name: 'handoff', description: 'Write next-agent notes: /pi handoff [note]', descriptions: { zh: '写交接文档：/pi handoff [备注]' } }),
  Object.freeze({ name: 'hub', description: 'Open the Pi Hub panel', descriptions: { zh: '打开 Pi Hub 侧栏' } }),
  Object.freeze({ name: 'stats', description: 'Open the Pi session stats scene', descriptions: { zh: '打开 Pi 会话统计场景' } }),
  Object.freeze({ name: 'skills', description: 'List the bundled skills', descriptions: { zh: '列出内置技能' } }),
  Object.freeze({ name: 'persona', description: 'Print the effective working style', descriptions: { zh: '打印当前生效的工作风格' } }),
  Object.freeze({ name: 'keywords', description: 'List magic keywords and their tool gating', descriptions: { zh: '列出魔法关键词及其工具门控' } }),
  Object.freeze({ name: 'doctor', description: 'Diagnose the installed profile', descriptions: { zh: '诊断当前安装与配置' } }),
  Object.freeze({ name: 'help', description: 'Show usage', descriptions: { zh: '显示用法' } }),
])

/** Scope rows for `/pi clear`. */
export const PI_CLEAR_SCOPES: readonly CompletionNodeLike[] = Object.freeze([
  Object.freeze({ name: 'project', description: 'Remove every project rule', descriptions: { zh: '删除全部项目规则' } }),
  Object.freeze({ name: 'user', description: 'Remove every user rule', descriptions: { zh: '删除全部用户规则' } }),
  Object.freeze({ name: 'all', description: 'Remove both files', descriptions: { zh: '删除两个文件中的全部规则' } }),
])

/** Flag rows for `/pi rule`. */
export const PI_RULE_FLAGS: readonly CompletionNodeLike[] = Object.freeze([
  Object.freeze({ name: '--user', description: 'Target the user rule file', descriptions: { zh: '作用于用户规则文件' } }),
  Object.freeze({ name: '--remove', description: 'Delete rule n: /pi rule --remove <n>', descriptions: { zh: '删除第 n 条：/pi rule --remove <n>' } }),
  Object.freeze({ name: '--edit', description: 'Replace rule n: /pi rule --edit <n> <text>', descriptions: { zh: '替换第 n 条：/pi rule --edit <n> <文本>' } }),
  Object.freeze({ name: '<text>', description: 'The rule to append', descriptions: { zh: '要追加的规则文本' }, example: true }),
])

/** Action rows for `/pi memory`. */
export const PI_MEMORY_ACTIONS: readonly CompletionNodeLike[] = Object.freeze([
  Object.freeze({ name: 'status', description: 'Show memory counts, paths and budget', descriptions: { zh: '显示记忆数量、路径与预算' } }),
  Object.freeze({ name: 'list', description: 'List memory newest first: /pi memory list [project|user]', descriptions: { zh: '按新到旧列出记忆：/pi memory list [project|user]' } }),
  Object.freeze({ name: 'add', description: 'Add one memory: /pi memory add [--user] <text>', descriptions: { zh: '添加一条记忆：/pi memory add [--user] <文本>' } }),
  Object.freeze({ name: 'search', description: 'Search memory: /pi memory search [--user] <query>', descriptions: { zh: '搜索记忆：/pi memory search [--user] <关键词>' } }),
  Object.freeze({ name: 'remove', description: 'Delete memory n: /pi memory remove [--user] <n>', descriptions: { zh: '删除第 n 条记忆：/pi memory remove [--user] <n>' } }),
  Object.freeze({ name: 'edit', description: 'Replace memory n: /pi memory edit [--user] <n> <text>', descriptions: { zh: '替换第 n 条记忆：/pi memory edit [--user] <n> <文本>' } }),
  Object.freeze({ name: 'clear', description: 'Delete every memory: /pi memory clear [project|user|all]', descriptions: { zh: '删除全部记忆：/pi memory clear [project|user|all]' } }),
  Object.freeze({ name: 'export', description: 'Write a Markdown backup: /pi memory export [project|user|all] [path]', descriptions: { zh: '导出 Markdown 备份：/pi memory export [project|user|all] [路径]' } }),
  Object.freeze({ name: 'import', description: 'Merge a backup: /pi memory import <path> [--user]', descriptions: { zh: '导入备份：/pi memory import <路径> [--user]' } }),
])

/** Flag rows for `/pi commit`. */
export const PI_COMMIT_FLAGS: readonly CompletionNodeLike[] = Object.freeze([
  Object.freeze({ name: '--execute', description: 'Apply the commit plan after showing it', descriptions: { zh: '展示计划后执行提交' } }),
  Object.freeze({ name: '<note>', description: 'Extra instruction for the plan', descriptions: { zh: '给提交计划的补充说明' }, example: true }),
])

/** Completion provider registered with dsh-TUI. */
export const PI_COMMAND_TREE: CommandTreeProviderLike = Object.freeze({
  root: 'pi',
  descriptions: Object.freeze({ en: 'dsh-pi control surface', zh: 'dsh-pi 控制面' }),
  children(canonicalPath: readonly string[]): readonly CompletionNodeLike[] {
    if (canonicalPath[0] !== 'pi') return []
    if (canonicalPath.length === 1) return PI_SUBCOMMANDS
    if (canonicalPath.length === 2 && canonicalPath[1] === 'clear') return PI_CLEAR_SCOPES
    if (canonicalPath.length === 2 && canonicalPath[1] === 'rule') return PI_RULE_FLAGS
    if (canonicalPath.length === 2 && canonicalPath[1] === 'memory') return PI_MEMORY_ACTIONS
    if (canonicalPath.length === 2 && canonicalPath[1] === 'commit') return PI_COMMIT_FLAGS
    if (canonicalPath.length === 3 && canonicalPath[1] === 'memory' && canonicalPath[2] === 'clear') return PI_CLEAR_SCOPES
    if (canonicalPath.length === 3 && canonicalPath[1] === 'memory' && canonicalPath[2] === 'list') {
      return [PI_CLEAR_SCOPES[0], PI_CLEAR_SCOPES[1]].filter((row): row is CompletionNodeLike => row !== undefined)
    }
    return []
  },
})

/**
 * Register the `/pi` completion tree.
 * @param service - `ctx.tuiCommandTrees`.
 * @param logger - host logger.
 * @returns the disposer, or undefined when the host refuses the provider.
 */
export function registerPiCommandTree(service: CommandTreesServiceLike, logger: LoggerLike): (() => void) | undefined {
  try {
    return service.register(PI_COMMAND_TREE)
  } catch (error) {
    logger.warn?.(`dsh-pi: /pi completion tree was refused: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}
