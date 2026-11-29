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
  descriptions: { zh: 'oh-my-pi 风格的人格、规则与界面' },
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
      fields: [
        { path: ['persona'], label: 'Working style', kind: 'boolean', hint: 'Inject the dsh-pi persona into the system prompt' },
        { path: ['personaText'], label: 'Working style override', kind: 'text', hint: 'Empty keeps prompts/persona.md' },
        { path: ['rules'], label: 'Rules', kind: 'boolean', hint: 'Inject project and user rules into the system prompt' },
        { path: ['skills'], label: 'Bundled skills', kind: 'boolean', hint: 'Register pi-workflow, system-prompts, semantic-compression and tool-prompt-optimization' },
        { path: ['projectRulesPath'], label: 'Project rules file', kind: 'text', hint: 'Relative to the session directory' },
        { path: ['userRulesPath'], label: 'User rules file', kind: 'text', hint: 'A leading ~ expands to your home directory' },
      ],
    },
    {
      ns: TUI_SETTINGS_NAMESPACE,
      title: 'dsh-pi · TUI',
      descriptions: { zh: '主题与界面' },
      page: PAGE,
      fields: [
        { path: ['theme'], label: 'Pi themes', kind: 'boolean', hint: 'Register the pi and pi-paper themes (choose them with /theme)' },
        { path: ['statusField'], label: 'Footer field', kind: 'boolean', hint: 'Show the π rule counter in the footer' },
        { path: ['hubPanel'], label: 'Pi Hub panel', kind: 'boolean', hint: 'Register the subagent and background-job roster' },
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
