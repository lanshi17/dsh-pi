/**
 * Event contracts and the host-row coordination events.
 *
 * The `dsh-pi/*` events connect the host row (`dsh-pi`) and the optional
 * dsh-TUI row (`dsh-pi-tui`). They are separate Cordis activations: the host
 * row loads in every DSH profile, while the TUI row waits for the dsh-TUI
 * services before registering its surfaces.
 *
 * The `agent/pre-step` shapes are the narrow subset dsh-pi consumes. They are
 * declared structurally instead of importing `@deepseek-ai/dsh-agent`, so the
 * bundle keeps its thin, host-independent dependency graph.
 *
 * @module dsh-pi/events
 */

import type {} from '@deepseek-ai/cordis'

/** One admitted message, as far as keyword matching is concerned. */
export interface AgentMessageLike {
  readonly id?: string
  readonly role?: string
  readonly content?: unknown
  readonly source?: { readonly kind?: string; readonly [key: string]: unknown }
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

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** A rule file changed; the footer counter should re-read it. */
    'dsh-pi/rules-changed'(): void
    /** A `/pi` command wants the Pi Hub panel opened. */
    'dsh-pi/open-hub'(): void
    /** A `/pi stats` command wants the Pi session scene opened. */
    'dsh-pi/open-stats'(): void
    /** The session directory a command ran in; the counter reads that rule set. */
    'dsh-pi/cwd'(cwd: string): void
    /**
     * A Session was created. dsh-pi loads its Markdown prompt commands from
     * that Session's directory once, so the command set follows the workspace.
     */
    'agent/created'(payload: { readonly agent?: unknown }): void
    /** The merged skill catalog changed; `/pi skills` should re-read it. */
    'skills/change'(): void
    /**
     * Append hidden, user-attributed context to the step about to be taken.
     * The dsh-pi listener appends magic-keyword notices after `next()`.
     */
    'agent/pre-step'(
      payload: PreStepPayloadLike,
      next: () => Promise<PreStepDecisionLike>,
    ): Promise<PreStepDecisionLike>
  }
}
