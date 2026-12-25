/**
 * `/team` and `/balance`: read-only panels over optional host services.
 *
 * `dsh-agent-team` keeps a durable task board per root session; the account
 * service keeps local sign-in state and queries wallet balances. Both are
 * mounted by `dsh-base` but absent in smaller compositions, so the terminal
 * reports "not mounted" instead of failing.
 *
 * @module dsh-pi/terminal/chat/team-account
 */

import type { PanelRow } from '../../components/panels.ts'

/** The subset of a team task the panel renders. */
export interface TeamTaskLike {
  readonly id: string
  readonly subject: string
  readonly status: 'pending' | 'in_progress' | 'completed' | 'deleted'
  readonly ownerName?: string
}

/** The subset of the account state the panel renders. */
export interface AccountStateLike {
  readonly status: 'signed-out' | 'credential-stored'
}

/** One wallet row. */
export interface WalletLike {
  readonly currency: string
  readonly amount: string
}

/**
 * Build the `/team` panel rows.
 * @param enabled - whether Team mode is on for the root session.
 * @param tasks - the root session's task board.
 * @returns header, mode, counts and one row per task.
 */
export function teamRows(enabled: boolean, tasks: readonly TeamTaskLike[]): PanelRow[] {
  const counts = new Map<string, number>()
  for (const task of tasks) counts.set(task.status, (counts.get(task.status) ?? 0) + 1)
  const rows: PanelRow[] = [
    { text: `mode      ${enabled ? 'on' : 'off'}`, tone: enabled ? 'success' : 'dim', selectable: false },
    { text: `tasks     ${String(tasks.length)} · pending ${String(counts.get('pending') ?? 0)} · in progress ${String(counts.get('in_progress') ?? 0)} · completed ${String(counts.get('completed') ?? 0)}`, selectable: false },
  ]
  if (tasks.length === 0) {
    rows.push({ text: '', selectable: false }, { text: 'No team tasks yet.', tone: 'dim', selectable: false })
    return rows
  }
  rows.push({ text: '', selectable: false })
  for (const task of tasks) {
    const owner = task.ownerName === undefined ? '' : ` · ${task.ownerName}`
    rows.push({
      text: `${task.id}  ${task.status}  ${task.subject}${owner}`,
      tone: task.status === 'completed' ? 'dim' : task.status === 'in_progress' ? 'accent' : undefined,
      selectable: false,
    })
  }
  return rows
}

/**
 * Build the `/balance` panel rows.
 * @param state - local sign-in state.
 * @param wallets - recharge wallets, or undefined when not queried.
 * @param bonus - bonus wallets.
 * @param note - extra status line (timeout/failure), when any.
 * @returns panel rows.
 */
export function balanceRows(
  state: AccountStateLike,
  wallets: readonly WalletLike[] | undefined,
  bonus: readonly WalletLike[] = [],
  note?: string,
): PanelRow[] {
  const rows: PanelRow[] = [
    { text: `account   ${state.status === 'credential-stored' ? 'signed in' : 'signed out'}`, tone: state.status === 'credential-stored' ? 'success' : 'warning', selectable: false },
  ]
  if (note !== undefined) rows.push({ text: `balance   ${note}`, tone: 'dim', selectable: false })
  for (const wallet of wallets ?? []) rows.push({ text: `${wallet.currency.padEnd(8)} ${wallet.amount}`, selectable: false })
  for (const wallet of bonus) rows.push({ text: `${wallet.currency.padEnd(8)} ${wallet.amount} (bonus)`, tone: 'dim', selectable: false })
  if (wallets !== undefined && wallets.length === 0 && bonus.length === 0) {
    rows.push({ text: 'No wallets returned.', tone: 'dim', selectable: false })
  }
  return rows
}
