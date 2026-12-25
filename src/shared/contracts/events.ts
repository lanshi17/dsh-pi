/**
 * Event contracts and the host-row coordination events.
 *
 * The `dsh-pi/*` events connect the host row (`dsh-pi`) and the built-in
 * terminal row. They are separate Cordis activations in one process: the
 * host row loads first, the terminal row publishes the surfaces the `/dsh`
 * commands open.
 *
 * The `agent/pre-step` shapes are the narrow subset dsh-pi consumes. They are
 * declared structurally instead of importing `@deepseek-ai/dsh-agent`, so the
 * bundle keeps its thin, host-independent dependency graph.
 *
 * @module dsh-pi/events
 */

import type {} from '@deepseek-ai/cordis'
import type { AgentMessageSource, SubagentSettledMessageSource } from '@deepseek-ai/dsh-subagent'
import type {
  BuiltinPluginBridge,
  CustomToolsBridge,
  DataCenterBridge,
  HooksBridge,
  JudgeSettingsBridge,
  OcrSettingsBridge,
  ProvidersBridge,
  SecurityBridge,
  UpdateBridge,
  WebSearchSettingsBridge,
} from './bridges.js'

// rc.2 augments the LLM barrel, while MessageSource is derived in /message.
declare module '@deepseek-ai/dsh-llm/message' {
  interface MessageSourceMap {
    'agent-message': AgentMessageSource
    'subagent-settled': SubagentSettledMessageSource
  }
}

/** One admitted message, as far as keyword matching is concerned. */
export interface AgentMessageLike {
  readonly id?: string
  readonly role?: string
  readonly content?: unknown
  readonly source?: { readonly kind?: string }
}

/** Payload of `agent/pre-step`. */
export interface PreStepPayloadLike {
  readonly messages: readonly AgentMessageLike[]
  /** The agent proposing the step; used to scope a tools-registry probe. */
  readonly agent?: unknown
}

/** Decision returned by `agent/pre-step`; `reject` blocks the step. */
export interface PreStepDecisionLike {
  readonly kind: string
  readonly messages?: readonly AgentMessageLike[]
  readonly [key: string]: unknown
}

/** Which upstream recovery path scheduled the next attempt. */
export type RecoveryNoticeKind = 'transport' | 'queue'

/** Notice emitted when dsh-pi schedules an extended recovery retry after a transport drop or queue wait. */
export interface TransportRecoveryNotice {
  readonly agent: unknown
  readonly kind?: RecoveryNoticeKind
  readonly attempt: number
  readonly maxAttempts: number
  readonly delayMs: number
  readonly message: string
}

/** Notice emitted when dsh-pi switches models after a quota failure. */
export interface ModelFailoverNotice {
  readonly agent: unknown
  readonly from: {
    readonly provider: string
    readonly model: string
    readonly reasoningEffort?: string
  }
  readonly to: {
    readonly provider: string
    readonly model: string
    readonly reasoningEffort?: string
  }
  readonly failure: { readonly code: string; readonly message: string }
  readonly turn: number
  readonly step: number
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** A rule file changed; the footer counter should re-read it. */
    'dsh-pi/rules-changed'(): void
    /** A `/dsh` command wants the DSH Hub panel opened. */
    'dsh-pi/open-hub'(): void
    /** A `/dsh stats` command wants the DSH Stats scene opened. */
    'dsh-pi/open-stats'(): void
    /** The session directory a command ran in; the counter reads that rule set. */
    'dsh-pi/cwd'(cwd: string): void
    /** Refresh the host row's file-backed contributions for the active workspace. */
    'dsh-pi/reload-plugins'(cwd: string): { commands: number; bundled: number } | undefined
    /** Extended recovery scheduled another attempt after a transport failure or upstream queue wait. */
    'dsh-pi/transport-recovery'(notice: TransportRecoveryNotice): void
    /** A model quota failure selected the next available route and continues the turn. */
    'dsh-pi/model-failover'(notice: ModelFailoverNotice): void
    /** The merged skill catalog changed; `/dsh skills` should re-read it. */
    'skills/change'(): void
    /** Read or change built-in plugin enablement from the terminal. */
    'dsh-pi/builtin-plugins'(): BuiltinPluginBridge
    /** Live OCR and provider-media settings. */
    'dsh-pi/ocr-settings'(): OcrSettingsBridge
    /** Live web search fallback settings. */
    'dsh-pi/web-search-settings'(): WebSearchSettingsBridge
    /** Live TypeSafe judge settings. */
    'dsh-pi/judge-settings'(): JudgeSettingsBridge | undefined
    /** Hooks settings, status and trust operations. */
    'dsh-pi/hooks-settings'(): HooksBridge
    /** Data center, history, backup, maintenance and credential storage operations. */
    'dsh-pi/data-center'(): DataCenterBridge
    /** Provider routes, model declarations, keys and auxiliary model settings. */
    'dsh-pi/providers'(): ProvidersBridge
    /** Self-update registry check. */
    'dsh-pi/update'(): UpdateBridge
    /** Security scanner configuration and stored scans. */
    'dsh-pi/security'(): SecurityBridge
    /** Custom tools status, trust and reload operations. */
    'dsh-pi/custom-tools'(): CustomToolsBridge
  }
}
