/**
 * `/settings` pages contributed by dsh-pi.
 *
 * Two Cordis rows own two config namespaces:
 *   - `dsh-pi`     — persona, rules, skills and rule-file paths (host row);
 *   - `dsh-pi-tui` — theme, footer field, Hub panel and the page switch (TUI row).
 *
 * Both sections share one page id so the screen renders a single `dsh-pi` tab.
 *
 * @module dsh-pi/tui/settings
 */

import type { SettingsSectionsServiceLike, SettingsSectionLike } from '../contracts.js'

/** Host-row settings namespace; keep aligned with the `dsh-pi` row id. */
export const HOST_SETTINGS_NAMESPACE = 'dsh-pi'
/** TUI-row settings namespace; keep aligned with the `dsh-pi-tui` row id. */
export const TUI_SETTINGS_NAMESPACE = 'dsh-pi-tui'

const PAGE = {
  id: 'dsh-pi',
  title: 'dsh-pi',
} as const

/**
 * Both sections, in render order.
 * @returns host-row fields first, TUI-row fields second.
 */
export function settingsSections(): readonly SettingsSectionLike[] {
  return [
    {
      ns: HOST_SETTINGS_NAMESPACE,
      title: 'dsh-pi',
      descriptions: { zh: '人格、规则与技能' },
      page: PAGE,
      groups: [
        { id: 'prompt', title: 'Prompt', descriptions: { zh: '提示词' }, mode: 'inline' },
        { id: 'keywords', title: 'Magic keywords', descriptions: { zh: '魔法关键词' }, mode: 'inline' },
        { id: 'memory', title: 'Memory', descriptions: { zh: '记忆' }, mode: 'inline' },
        { id: 'commands', title: 'Prompt commands', descriptions: { zh: '提示词命令' }, mode: 'inline' },
        { id: 'files', title: 'Rule files', descriptions: { zh: '规则文件' }, mode: 'inline' },
      ],
      fields: [
        {
          path: ['persona'],
          group: 'prompt',
          label: 'Working style',
          descriptions: { zh: '工作风格' },
          kind: 'boolean',
          hint: 'Inject the dsh-pi persona into the system prompt',
          hintDescriptions: { zh: '将 dsh-pi 工作风格注入系统提示词' },
        },
        {
          path: ['personaText'],
          group: 'prompt',
          label: 'Working style override',
          descriptions: { zh: '工作风格覆盖文本' },
          kind: 'text',
          hint: 'Empty keeps prompts/persona.md',
          hintDescriptions: { zh: '留空则使用 prompts/persona.md' },
        },
        {
          path: ['rules'],
          group: 'prompt',
          label: 'Rules',
          descriptions: { zh: '规则' },
          kind: 'boolean',
          hint: 'Inject project and user rules into the system prompt',
          hintDescriptions: { zh: '将项目与用户规则注入系统提示词' },
        },
        {
          path: ['skills'],
          group: 'prompt',
          label: 'Bundled skills',
          descriptions: { zh: '内置技能' },
          kind: 'boolean',
          hint: 'Register pi-workflow, system-prompts, semantic-compression and tool-prompt-optimization (restart to apply)',
          hintDescriptions: { zh: '注册 pi-workflow、system-prompts、semantic-compression、tool-prompt-optimization（重启生效）' },
        },
        {
          path: ['magicKeywords'],
          group: 'keywords',
          label: 'Enable',
          descriptions: { zh: '启用' },
          kind: 'boolean',
          hint: 'Inject hidden notices for ultrathink, chillax, orchestrate, workflowz and jevify',
          hintDescriptions: { zh: '为 ultrathink、chillax、orchestrate、workflowz、jevify 注入隐藏提示' },
        },
        {
          path: ['magicKeywordsUltrathink'],
          group: 'keywords',
          label: 'Keyword: ultrathink',
          descriptions: { zh: '关键词：ultrathink' },
          kind: 'boolean',
          hint: 'Ask for extended reasoning on the turn that names it',
          hintDescriptions: { zh: '命名该词的回合要求扩展推理' },
        },
        {
          path: ['magicKeywordsChillax'],
          group: 'keywords',
          label: 'Keyword: chillax',
          descriptions: { zh: '关键词：chillax' },
          kind: 'boolean',
          hint: 'Ask for brief reasoning on the turn that names it',
          hintDescriptions: { zh: '命名该词的回合要求简短推理' },
        },
        {
          path: ['magicKeywordsOrchestrate'],
          group: 'keywords',
          label: 'Keyword: orchestrate',
          descriptions: { zh: '关键词：orchestrate' },
          kind: 'boolean',
          hint: 'Ask for parallel delegation when a subagent/workflow tool is visible',
          hintDescriptions: { zh: '有子代理/工作流工具时要求并行委派' },
        },
        {
          path: ['magicKeywordsWorkflowz'],
          group: 'keywords',
          label: 'Keyword: workflowz',
          descriptions: { zh: '关键词：workflowz' },
          kind: 'boolean',
          hint: 'Ask for a deterministic workflow when the workflow tool is visible',
          hintDescriptions: { zh: '有 workflow 工具时要求确定性工作流' },
        },
        {
          path: ['magicKeywordsJevify'],
          group: 'keywords',
          label: 'Keyword: jevify',
          descriptions: { zh: '关键词：jevify' },
          kind: 'boolean',
          hint: 'Ask for one batched classification pass when batch tooling is visible',
          hintDescriptions: { zh: '有批量工具时要求一次性批量分类' },
        },
        {
          path: ['memory'],
          group: 'memory',
          label: 'Curated memory',
          descriptions: { zh: '记忆' },
          kind: 'boolean',
          hint: 'Inject agent-curated project and user memory (restart to apply the pi_memory tool)',
          hintDescriptions: { zh: '注入 agent 维护的项目与用户记忆（pi_memory 工具需重启生效）' },
        },
        {
          path: ['projectMemoryPath'],
          group: 'memory',
          label: 'Project memory file',
          descriptions: { zh: '项目记忆文件' },
          kind: 'text',
          hint: 'Relative to the session directory; JSONL entries',
          hintDescriptions: { zh: '相对于当前会话目录；JSONL 条目' },
        },
        {
          path: ['userMemoryPath'],
          group: 'memory',
          label: 'User memory file',
          descriptions: { zh: '用户记忆文件' },
          kind: 'text',
          hint: 'A leading ~ expands to your home directory',
          hintDescriptions: { zh: '开头的 ~ 会展开为用户主目录' },
        },
        {
          path: ['commands'],
          group: 'commands',
          label: 'Markdown prompt commands',
          descriptions: { zh: 'Markdown 提示词命令' },
          kind: 'boolean',
          hint: 'Register /pi-<name> commands from the project and user command dirs (restart to apply)',
          hintDescriptions: { zh: '从项目与用户命令目录注册 /pi-<name> 命令（重启生效）' },
        },
        {
          path: ['projectCommandsDir'],
          group: 'commands',
          label: 'Project command dir',
          descriptions: { zh: '项目命令目录' },
          kind: 'text',
          hint: 'Relative to the session directory; one <name>.md per command',
          hintDescriptions: { zh: '相对于会话目录；每个命令一个 <name>.md' },
        },
        {
          path: ['userCommandsDir'],
          group: 'commands',
          label: 'User command dir',
          descriptions: { zh: '用户命令目录' },
          kind: 'text',
          hint: 'A leading ~ expands to your home directory',
          hintDescriptions: { zh: '开头的 ~ 会展开为用户主目录' },
        },
        {
          path: ['projectRulesPath'],
          group: 'files',
          label: 'Project rules file',
          descriptions: { zh: '项目规则文件' },
          kind: 'text',
          hint: 'Relative to the session directory',
          hintDescriptions: { zh: '相对于当前会话目录' },
        },
        {
          path: ['userRulesPath'],
          group: 'files',
          label: 'User rules file',
          descriptions: { zh: '用户规则文件' },
          kind: 'text',
          hint: 'A leading ~ expands to your home directory',
          hintDescriptions: { zh: '开头的 ~ 会展开为用户主目录' },
        },
      ],
    },
    {
      ns: TUI_SETTINGS_NAMESPACE,
      title: 'dsh-pi · TUI',
      descriptions: { zh: '主题与界面' },
      page: PAGE,
      fields: [
        {
          path: ['theme'],
          label: 'omp themes',
          descriptions: { zh: 'omp 主题' },
          kind: 'boolean',
          hint: 'Register omp, omp-paper, pi, pi-paper and the high-contrast pairs (restart to apply; choose with /theme)',
          hintDescriptions: { zh: '注册 omp、omp-paper、pi、pi-paper 及高对比主题（重启生效；用 /theme 选择）' },
        },
        {
          path: ['statusField'],
          label: 'Footer field',
          descriptions: { zh: '底栏字段' },
          kind: 'boolean',
          hint: 'Show the π rule counter in the footer (restart to apply)',
          hintDescriptions: { zh: '在底栏显示 π 规则计数（重启生效）' },
        },
        {
          path: ['hubPanel'],
          label: 'Pi Hub panel',
          descriptions: { zh: 'Pi Hub 面板' },
          kind: 'boolean',
          hint: 'Register the subagent and background-job roster (restart to apply)',
          hintDescriptions: { zh: '注册子代理与后台任务名册（重启生效）' },
        },
        {
          path: ['statsScene'],
          label: 'Stats scene',
          descriptions: { zh: '统计场景' },
          kind: 'boolean',
          hint: 'Register the /pi stats full-screen session dashboard (restart to apply)',
          hintDescriptions: { zh: '注册 /pi stats 全屏会话仪表盘（重启生效）' },
        },
        {
          path: ['commandTree'],
          label: '/pi completion',
          descriptions: { zh: '/pi 补全' },
          kind: 'boolean',
          hint: 'List /pi subcommands in the slash menu (restart to apply)',
          hintDescriptions: { zh: '在斜杠菜单列出 /pi 子命令（重启生效）' },
        },
      ],
    },
  ]
}

/**
 * Register both sections. A failure after the first registration unwinds it.
 * @param service - `ctx.tuiSettingsSections`.
 * @returns the combined disposer.
 */
export function registerSettingsSections(service: SettingsSectionsServiceLike): () => void {
  const disposers: (() => void)[] = []
  try {
    for (const section of settingsSections()) disposers.push(service.register(section))
  } catch (error) {
    for (const dispose of disposers) dispose()
    throw error
  }
  return () => {
    for (const dispose of disposers) dispose()
  }
}
