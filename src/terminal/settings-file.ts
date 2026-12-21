/**
 * User-level terminal settings that outlive the profile: `~/.dsh-pi/settings.json`.
 *
 * The profile patch is deployment configuration; this file is the person's
 * own choices from `/settings`, layered over the profile row at mount and
 * live-applied where the terminal can (palette, reasoning). It only carries
 * presentation keys the picker exposes — never secrets, prompts or routes.
 * @module dsh-pi/terminal/settings-file
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { visibleWidth } from '#omp-tui'
import { homeDirectory } from '../utils.js'
import { DEFAULT_FULLSCREEN, type Config, type TuiThemeConfig } from './config.ts'
import { PALETTE_FLAVORS, type PaletteFlavor } from './components/theme.ts'
import { currentLocale, isLocale, LOCALES, MESSAGES, messages, type Locale } from './i18n.ts'
import type { PanelRow } from '../contracts.js'

/** Presentation settings `/settings` owns. */
export interface TuiSettings {
  readonly fullscreen?: boolean
  readonly mouseTracking?: boolean
  readonly fullscreenExitTranscript?: boolean
  readonly showReasoning?: boolean
  readonly showHardwareCursor?: boolean
  readonly vim?: boolean
  readonly promptPrediction?: boolean
  readonly autoPreview?: boolean
  readonly notify?: 'off' | 'osc9' | 'bell' | 'webhook'
  readonly activity?: 'ohm' | 'dots' | 'braille'
  readonly lang?: Locale
  readonly palette?: PaletteFlavor
}

/** Current values the picker renders. */
export interface SettingsSnapshot {
  readonly lang: Locale
  readonly fullscreen: boolean
  readonly mouseTracking: boolean
  readonly fullscreenExitTranscript: boolean
  readonly showReasoning: boolean
  readonly showHardwareCursor: boolean
  readonly vim: boolean
  readonly promptPrediction: boolean
  readonly autoPreview: boolean
  readonly notify: 'off' | 'osc9' | 'bell' | 'webhook'
  readonly activity: 'ohm' | 'dots' | 'braille'
  readonly palette: NonNullable<TuiThemeConfig['palette']>
}

/** One panel row: what to show and what activating it would do. */
export interface SettingsRow {
  readonly key: keyof SettingsSnapshot
  readonly label: string
  readonly value: string
  /** Whether the change is live or only on the next launch. */
  readonly live: boolean
}

/**
 * Default settings path, beside the user's rules and memory.
 * @param home - home directory override (tests).
 * @returns the absolute settings file path.
 */
export function settingsFilePath(home: string = homeDirectory()): string {
  return join(home, '.dsh-pi', 'settings.json')
}

/** Whether a parsed value is a plain object. */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

/**
 * Read the settings file, tolerating absence and corruption.
 * @param file - settings path.
 * @returns the recognized keys only.
 */
export function readTuiSettings(file: string): TuiSettings {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return {}
  }
  const record = recordOf(parsed)
  if (record === undefined) return {}
  const settings: { -readonly [K in keyof TuiSettings]: TuiSettings[K] } = {}
  for (const key of ['fullscreen', 'mouseTracking', 'fullscreenExitTranscript', 'showReasoning', 'showHardwareCursor', 'vim', 'promptPrediction', 'autoPreview'] as const) {
    if (typeof record[key] === 'boolean') settings[key] = record[key]
  }
  if (isLocale(record.lang)) settings.lang = record.lang
  if (record.notify === 'off' || record.notify === 'osc9' || record.notify === 'bell' || record.notify === 'webhook') settings.notify = record.notify
  if (record.activity === 'ohm' || record.activity === 'dots' || record.activity === 'braille') settings.activity = record.activity
  if (typeof record.palette === 'string' && (PALETTE_FLAVORS as readonly string[]).includes(record.palette)) {
    settings.palette = record.palette as PaletteFlavor
  }
  return settings
}

/**
 * Layer the user's settings over the profile row.
 * @param config - profile configuration.
 * @param settings - user settings.
 * @returns a new config; the input is not mutated.
 */
export function mergeTuiSettings(config: Config, settings: TuiSettings): Config {
  const merged: Config = { ...config }
  if (settings.fullscreen !== undefined) merged.fullscreen = settings.fullscreen
  if (settings.mouseTracking !== undefined) merged.mouseTracking = settings.mouseTracking
  if (settings.fullscreenExitTranscript !== undefined) merged.fullscreenExitTranscript = settings.fullscreenExitTranscript
  if (settings.showReasoning !== undefined) merged.showReasoning = settings.showReasoning
  if (settings.showHardwareCursor !== undefined) merged.showHardwareCursor = settings.showHardwareCursor
  if (settings.vim !== undefined) merged.vim = settings.vim
  if (settings.promptPrediction !== undefined) merged.promptPrediction = settings.promptPrediction
  if (settings.autoPreview !== undefined) merged.autoPreview = settings.autoPreview
  if (settings.notify !== undefined) merged.notify = settings.notify
  if (settings.activity !== undefined) merged.activity = settings.activity
  if (settings.palette !== undefined) merged.theme = { ...config.theme, palette: settings.palette }
  return merged
}

/**
 * Persist one patch, merged with whatever is already on disk.
 * @param file - settings path.
 * @param patch - keys to replace.
 * @throws when the directory or file cannot be written.
 */
export function writeTuiSettings(file: string, patch: TuiSettings): void {
  const next: Record<string, unknown> = { ...readFileRaw(file), ...patch }
  mkdirSync(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`)
  renameSync(temporary, file)
}

/** Existing file object, or an empty one. */
function readFileRaw(file: string): Record<string, unknown> {
  try {
    return recordOf(JSON.parse(readFileSync(file, 'utf8'))) ?? {}
  } catch {
    return {}
  }
}

/**
 * Read the values the picker shows.
 * @param config - effective configuration.
 * @returns the current values.
 */
export function settingsSnapshot(config: Config): SettingsSnapshot {
  return {
    lang: currentLocale(),
    fullscreen: config.fullscreen ?? DEFAULT_FULLSCREEN,
    mouseTracking: config.mouseTracking ?? false,
    fullscreenExitTranscript: config.fullscreenExitTranscript ?? true,
    showReasoning: config.showReasoning ?? true,
    showHardwareCursor: config.showHardwareCursor ?? false,
    vim: config.vim ?? false,
    promptPrediction: config.promptPrediction ?? true,
    autoPreview: config.autoPreview ?? true,
    notify: config.notify ?? 'off',
    activity: config.activity ?? 'ohm',
    palette: config.theme?.palette ?? 'violet',
  }
}

/**
 * Toggle or cycle one setting.
 * @param snapshot - current values.
 * @param key - row that was activated.
 * @returns the patch to persist.
 */
export function toggleSetting(snapshot: SettingsSnapshot, key: keyof SettingsSnapshot): TuiSettings {
  switch (key) {
    case 'lang': return { lang: LOCALES[(LOCALES.indexOf(snapshot.lang) + 1) % LOCALES.length]! }
    case 'fullscreen': return { fullscreen: !snapshot.fullscreen }
    case 'mouseTracking': return { mouseTracking: !snapshot.mouseTracking }
    case 'fullscreenExitTranscript': return { fullscreenExitTranscript: !snapshot.fullscreenExitTranscript }
    case 'showReasoning': return { showReasoning: !snapshot.showReasoning }
    case 'showHardwareCursor': return { showHardwareCursor: !snapshot.showHardwareCursor }
    case 'vim': return { vim: !snapshot.vim }
    case 'promptPrediction': return { promptPrediction: !snapshot.promptPrediction }
    case 'autoPreview': return { autoPreview: !snapshot.autoPreview }
    case 'notify': return {
      notify: snapshot.notify === 'off'
        ? 'osc9'
        : snapshot.notify === 'osc9'
          ? 'bell'
          : snapshot.notify === 'bell' ? 'webhook' : 'off',
    }
    case 'activity': return { activity: snapshot.activity === 'ohm' ? 'dots' : snapshot.activity === 'dots' ? 'braille' : 'ohm' }
    case 'palette': {
      const index = PALETTE_FLAVORS.indexOf(snapshot.palette)
      return { palette: PALETTE_FLAVORS[(index + 1) % PALETTE_FLAVORS.length] as PaletteFlavor }
    }
  }
}

/**
 * Render the settings panel rows.
 * @param snapshot - current values.
 * @returns one selectable row per setting, in display order.
 */
export function settingsRows(snapshot: SettingsSnapshot): SettingsRow[] {
  const labels = messages().settings.labels
  const values = messages().values
  return [
    { key: 'fullscreen', label: labels.fullscreen, value: snapshot.fullscreen ? values.on : values.off, live: false },
    { key: 'fullscreenExitTranscript', label: labels.fullscreenExitTranscript, value: snapshot.fullscreenExitTranscript ? values.on : values.off, live: false },
    { key: 'showReasoning', label: labels.showReasoning, value: snapshot.showReasoning ? values.shown : values.hidden, live: true },
    { key: 'lang', label: labels.lang, value: MESSAGES[snapshot.lang].settings.languageName, live: true },
    { key: 'palette', label: labels.palette, value: snapshot.palette, live: true },
    { key: 'showHardwareCursor', label: labels.showHardwareCursor, value: snapshot.showHardwareCursor ? values.on : values.off, live: false },
    { key: 'vim', label: labels.vim, value: snapshot.vim ? values.on : values.off, live: true },
    { key: 'promptPrediction', label: labels.promptPrediction, value: snapshot.promptPrediction ? values.on : values.off, live: true },
    { key: 'autoPreview', label: labels.autoPreview, value: snapshot.autoPreview ? values.on : values.off, live: true },
    { key: 'notify', label: labels.notify, value: snapshot.notify === 'off' ? values.off : snapshot.notify, live: true },
    { key: 'activity', label: labels.activity, value: snapshot.activity, live: true },
    { key: 'mouseTracking', label: labels.mouseTracking, value: snapshot.mouseTracking ? values.on : values.off, live: false },
  ]
}

/** One extra sub-panel row appended to `/settings` (TypeSafe, OCR, Web Search). */
export interface SettingsExtraRow {
  readonly label: string
  readonly value: string
  readonly tone?: PanelRow['tone']
}

/** Format `/settings` base rows and extra sub-panel entries into one visible-width-aligned column. */
export function formatSettingsPanelRows(
  rows: readonly SettingsRow[],
  extras: readonly SettingsExtraRow[],
): PanelRow[] {
  const colWidth = Math.max(
    0,
    ...rows.map(row => visibleWidth(row.label)),
    ...extras.map(extra => visibleWidth(extra.label)),
  )
  const pad = (label: string): string => ' '.repeat(Math.max(0, colWidth - visibleWidth(label)) + 2)
  const nextLaunch = messages().settings.nextLaunch
  return [
    ...rows.map(row => ({
      text: `${row.label}${pad(row.label)}${row.value}${row.live ? '' : `  (${nextLaunch})`}`,
    })),
    ...extras.map(extra => ({
      text: `${extra.label}${pad(extra.label)}${extra.value}`,
      ...extra.tone === undefined ? {} : { tone: extra.tone },
    })),
  ]
}
