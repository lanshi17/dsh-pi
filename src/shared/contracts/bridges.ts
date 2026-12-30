/**
 * Structural contracts for the host bridges consumed by the terminal row.
 *
 * The host row owns feature implementations; the terminal row only calls these
 * contracts through Cordis events. Shapes stay structural so the terminal
 * never imports a host feature module.
 *
 * @module dsh-pi/shared/bridges
 */

import type { LlmModelInfo } from '@deepseek-ai/dsh-llm'
import type { ModelModality } from '../providers/model-modalities.js'
import type { PanelRow } from './contracts.js'
import type { HookEventName } from './hook-events.js'
import type {
  AuxiliaryModelOverview,
  AuxiliarySelection,
  AuxiliaryTaskId,
  OcrSettingsValues,
  WebSearchSettingsValues,
} from './provider-options.js'

/** Stable built-in plugin identity. */
export type BuiltinPluginId =
  | 'advisor'
  | 'judge'
  | 'orchestration'
  | 'provider-extensions'
  | 'model-failover'
  | 'goal-round-compaction'
  | 'lsp'
  | 'dap'
  | 'browser'
  | 'devlex'
  | 'web-search'
  | 'ocr'
  | 'security'
  | 'collab'
  | 'evolution'
  | 'hooks'
  | 'custom-tools'
  | 'tool-guardrails'
  | 'diagnostics'
  | 'prompt-commands'
  | 'magic-keywords'

/** Localized title and description shown by the marketplace page. */
export interface BuiltinPluginText {
  readonly en: string
  readonly zh: string
}

/** One built-in plugin state returned to the terminal. */
export interface BuiltinPluginState {
  readonly id: BuiltinPluginId
  readonly title: BuiltinPluginText
  readonly description: BuiltinPluginText
  /** Live persisted state from the profile settings. */
  readonly enabled: boolean
  /** State loaded by the current host activation; differs until restart. */
  readonly active: boolean
}

/** Host bridge exposed on the `dsh-pi/builtin-plugins` event. */
export interface BuiltinPluginBridge {
  list(): readonly BuiltinPluginState[]
  setEnabled(id: BuiltinPluginId, enabled: boolean): Promise<void>
}

/** One stored provider key slot, without exposing the secret unless asked. */
export interface ProviderKeySlotInfo {
  readonly index: number
  readonly ref: string
  readonly source?: string
  readonly preview?: string
  readonly value?: string
}

/** One model a stored provider profile declares. */
export interface DeclaredModelInfo {
  readonly id: string
  readonly name?: string
  readonly contextWindow?: number
  readonly maxTokens?: number
  readonly inputModalities?: readonly ModelModality[]
}

/** Host-side provider, model, key and auxiliary configuration API. */
export interface ProvidersBridge {
  readonly maxProviderKeys: number
  readProfiles(): Map<string, Record<string, unknown>>
  readDeclaredModels(): Map<string, DeclaredModelInfo[]>
  mergeDeclaredModels(
    provider: string,
    advertised: readonly LlmModelInfo[],
    declared: readonly DeclaredModelInfo[] | undefined,
  ): LlmModelInfo[]
  resolveRouteKey(apiKeyEnv: string): Promise<string | undefined>
  refreshModels(): Promise<string[]>
  describeKeySlots(baseRef: string): Promise<readonly ProviderKeySlotInfo[]>
  addKey(baseRef: string, rawKey: string): Promise<ProviderKeySlotInfo>
  setKey(baseRef: string, index: number, rawKey: string): Promise<void>
  removeKey(baseRef: string, index: number): Promise<void>
  readAuxiliary(): AuxiliaryModelOverview | undefined
  setAuxiliary(task: AuxiliaryTaskId | undefined, selection: AuxiliarySelection | undefined): Promise<void>
}

/** One database backup snapshot. */
export interface DataBackupInfo {
  readonly id: string
  readonly createdAt: number
  readonly bytes: number
}

/** One row in the conversation history list. */
export interface DataHistoryItem {
  readonly id: string
  readonly title: string
  readonly cwd: string
  readonly updatedAt: number
  readonly events: number
  readonly archived: boolean
  readonly active: boolean
}

/** Summary counts and database location for the data center. */
export interface DataSummaryInfo {
  readonly database: string
  readonly bytes: number
  readonly sessions: number
  readonly providers: number
  readonly models: number
  readonly credentials: number
  readonly presets: number
  readonly backups: number
}

/** One maintenance pass result. */
export interface DataMaintenanceReport {
  readonly integrity: readonly string[]
  readonly foreignKeyViolations: number
  readonly checkpoint: { readonly busy: number; readonly log: number; readonly checkpointed: number }
  readonly blobs: {
    readonly total: number
    readonly bytes: number
    readonly referenced: number
    readonly orphaned: number
    readonly removed: number
    readonly removedBytes: number
  }
  readonly ok: boolean
  readonly cleanupSkipped?: string
}

/** Host-side data center, history, backup, maintenance and credential storage API. */
export interface DataCenterBridge {
  summary(): DataSummaryInfo
  formatBytes(size: number): string
  updateModels(profile: Record<string, unknown>, id: string, patch?: Record<string, unknown>): Record<string, unknown>[]
  assertRemovable(
    provider: string,
    model: string | undefined,
    ...selections: Array<Partial<{ readonly provider: string; readonly model: string }> | undefined>
  ): void
  listBackups(): DataBackupInfo[]
  createBackup(): Promise<DataBackupInfo>
  verifyBackup(id: string): Promise<DataBackupInfo>
  deleteBackup(id: string): void
  listHistory(options?: { readonly query?: string; readonly archived?: boolean; readonly offset?: number; readonly limit?: number }): DataHistoryItem[]
  archiveHistory(id: string, archived: boolean): void
  labelHistory(id: string, label: string): void
  previewHistory(id: string): Array<{ readonly role: string; readonly text: string }>
  runMaintenance(): DataMaintenanceReport
  formatMaintenance(report: DataMaintenanceReport): string
  listStoredCredentials(): Array<{ readonly name: string; readonly kind: 'ref' | 'record' }>
  setStoredKey(ref: string, value: string): void
  removeStoredCredential(name: string): void
}

/** One parsed hook command shared with the settings panel. */
export interface HookEntryInfo {
  readonly command: string
  readonly match?: readonly string[]
  readonly timeoutMs?: number
}

/** One hooks file state shared with the settings panel and `/hooks`. */
export interface HooksFileStateInfo {
  readonly path: string
  readonly exists: boolean
  readonly sha256?: string
  readonly hooks: Partial<Record<HookEventName, readonly HookEntryInfo[]>>
  readonly errors: readonly string[]
}

/** Readiness facts for `/hooks` and the settings panel. */
export interface HooksStatusInfo {
  readonly enabled: boolean
  readonly project: HooksFileStateInfo
  readonly user: HooksFileStateInfo
  readonly projectTrusted: boolean
  readonly userTrusted: boolean
}

/** Profile config keys the hooks settings panel may persist. */
export interface HooksSettingsValues {
  readonly hooks: boolean
  readonly hookEvents: readonly string[]
}

/** Profile config keys the hooks settings panel may persist. */
export interface HooksSettingsPatch {
  readonly hooks?: boolean
  readonly hookEvents?: string[]
}

/** Host-side hooks settings, status and trust API. */
export interface HooksBridge {
  readonly values: HooksSettingsValues
  readonly save: (patch: HooksSettingsPatch) => Promise<void>
  status(cwd: string): HooksStatusInfo
  statusText(status: HooksStatusInfo): string
  trust(cwd: string): { readonly trusted: readonly string[]; readonly missing: readonly string[] }
  untrust(): void
}

/** Profile settings values exposed to the TypeSafe settings panel. */
export interface JudgeSettingsValues {
  readonly typesafe: boolean
  readonly typesafeMode: boolean | 'auto'
  readonly typesafeAutoAvailable: boolean
  readonly typesafeAutoProvider: string
  readonly typesafeApprovals: boolean
  readonly typesafeQuestions: boolean
  readonly typesafeApiKeyEnv: string
  readonly typesafeBaseUrl: string
  readonly typesafeModel: string
  readonly typesafeApprovalThreshold: number
  readonly typesafeQuestionThreshold: number
  readonly typesafeTimeoutMs: number
}

/** Profile settings patch accepted from the TypeSafe settings panel. */
export interface JudgeSettingsPatch {
  readonly typesafe?: boolean | 'auto'
  readonly typesafeApprovals?: boolean
  readonly typesafeQuestions?: boolean
  readonly typesafeApiKeyEnv?: string
  readonly typesafeBaseUrl?: string
  readonly typesafeModel?: string
  readonly typesafeApprovalThreshold?: number
  readonly typesafeQuestionThreshold?: number
  readonly typesafeTimeoutMs?: number
}

/** TypeSafe settings bridge. */
export interface JudgeSettingsBridge {
  readonly values: JudgeSettingsValues
  save(patch: JudgeSettingsPatch): Promise<void>
}

/** OCR settings bridge. */
export interface OcrSettingsBridge {
  readonly values: OcrSettingsValues
  readonly save: (patch: Partial<OcrSettingsValues>) => Promise<void>
}

/** Web search settings bridge. */
export interface WebSearchSettingsBridge {
  readonly values: WebSearchSettingsValues
  readonly save: (patch: Partial<Omit<WebSearchSettingsValues, 'mountedProviders'>>) => Promise<void>
}

/** Self-update check outcome. */
export type SelfUpdateResult =
  | { readonly kind: 'current'; readonly currentVersion: string; readonly version: string; readonly tag: string }
  | { readonly kind: 'available'; readonly currentVersion: string; readonly version: string; readonly tag: string }
  | { readonly kind: 'unsupported'; readonly currentVersion: string; readonly reason: string }
  | {
    readonly kind: 'updated'
    readonly currentVersion: string
    readonly version: string
    readonly tag: string
    readonly manager: 'bun' | 'npm'
  }

/** Host-side update check API. */
export interface UpdateBridge {
  check(input: { readonly root: string; readonly currentVersion: string }, env?: NodeJS.ProcessEnv): SelfUpdateResult
}

/** One configured security scanner. */
export interface SecurityScannerConfig {
  readonly command: string
  readonly args?: readonly string[]
}

/** Validated security configuration. */
export interface SecurityConfigInfo {
  readonly scanners: Readonly<Record<string, SecurityScannerConfig>>
}

/** One normalized finding. */
export interface SecurityFinding {
  readonly scanner: string
  readonly ruleId: string
  readonly severity: 'critical' | 'high' | 'medium' | 'low' | 'info'
  readonly message: string
  readonly file?: string
  readonly line?: number
}

/** One stored scan. */
export interface SecurityScanInfo {
  readonly id: string
  readonly startedAt: string
  readonly cwd: string
  readonly findings: readonly SecurityFinding[]
  readonly errors: readonly string[]
}

/** Result of running one scanner command. */
export interface SecurityCommandResult {
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
  readonly error?: string
}

/** Runs one scanner command. */
export type SecurityScannerRunner = (
  command: string,
  args: readonly string[],
  cwd: string,
  timeoutMs: number,
) => Promise<SecurityCommandResult>

/** One planned scanner. */
export interface SecurityPlanEntry {
  readonly name: string
  readonly command: string
  readonly args: readonly string[]
  readonly available: boolean
}

/** Host-side `/security` scanner and scan store API. */
export interface SecurityBridge {
  isEnabled(): boolean
  readConfig(): SecurityConfigInfo
  createRunner(): SecurityScannerRunner
  runScanner(
    name: string,
    scanner: SecurityScannerConfig,
    cwd: string,
    runner: SecurityScannerRunner,
  ): Promise<{ readonly findings: readonly SecurityFinding[]; readonly errors: readonly string[] }>
  saveScan(
    cwd: string,
    findings: readonly SecurityFinding[],
    errors: readonly string[],
    now?: Date,
  ): SecurityScanInfo
  scanPlan(config: SecurityConfigInfo, cwd: string, runner: SecurityScannerRunner): Promise<SecurityPlanEntry[]>
  planLines(entries: readonly SecurityPlanEntry[]): string[]
  scanRows(scan: SecurityScanInfo): PanelRow[]
  listScans(cwd: string): string[]
  readScan(cwd: string, id: string): SecurityScanInfo | undefined
}

/** Loaded/registration state for `/tools`. */
export interface CustomToolsStatusInfo {
  readonly enabled: boolean
  readonly projectDir: string
  readonly userDir: string
  readonly files: readonly { readonly path: string; readonly trusted: boolean }[]
  readonly registered: readonly string[]
  readonly errors: readonly string[]
}

/** Host-side custom tools status and trust API. */
export interface CustomToolsBridge {
  status(cwd: string): CustomToolsStatusInfo
  statusText(status: CustomToolsStatusInfo): string
  trust(cwd: string): { readonly trusted: readonly string[]; readonly missing: readonly string[] }
  untrust(): void
  reload(cwd: string): Promise<CustomToolsStatusInfo>
}
