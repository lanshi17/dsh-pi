/**
 * `/update`: self-update the installed dsh-pi package.
 *
 * Checking is safe inside a live session and asks the registry only. Installing
 * replaces the package that currently loaded this process, so it always exits
 * through the launcher handoff: the session flushes, the app exits, `bin/dsh-pi`
 * installs the checked version under the exclusive installation lock and
 * reopens the session with the new package. A host without the launcher reports
 * the CLI command instead.
 *
 * @module dsh-pi/terminal/chat/update
 */

import type { CommandResult } from '@deepseek-ai/dsh-commands'
import { checkSelfUpdate, type SelfUpdateResult } from '../../self-update.ts'
import { currentLocale } from '../i18n.ts'

/** Parsed `/update` argument. */
export type UpdateRequest =
  | { readonly kind: 'check' }
  | { readonly kind: 'update' }
  | { readonly kind: 'error'; readonly text: string }

/** Collaborators the `/update` command needs. */
export interface UpdateCommandDeps {
  /** Currently running package version. */
  readonly currentVersion: string
  /** Running package root, when it can be located. */
  readonly root: string | undefined
  /** Whether the launcher handoff file is available for an install-and-restart. */
  readonly handoff: boolean
  /** Registry check seam; defaults to the shared self-update module. */
  readonly check?: (options: { root: string; currentVersion: string }) => SelfUpdateResult
  /** Restart this session through the launcher with an update handoff. */
  readonly restartForUpdate: (target: string) => Promise<CommandResult>
}

/** Registry commands need the invoking user's HOME, not the private data directory. */
export function updateCheckEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const host = env['DSH_PI_HOST_HOME']?.trim()
  return host === undefined || host === '' ? env : { ...env, HOME: host, USERPROFILE: host }
}

/** Parse the argument after `/update`. */
export function parseUpdateRequest(rawInput: string): UpdateRequest {
  const argument = rawInput.trim()
  if (argument === '') return { kind: 'update' }
  if (argument === '--check' || argument === 'check') return { kind: 'check' }
  return { kind: 'error', text: 'Usage: /update [--check]' }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function formatResult(result: SelfUpdateResult, zh: boolean): string | undefined {
  switch (result.kind) {
    case 'current':
      return zh
        ? `dsh-pi ${result.currentVersion} 已是最新版本。`
        : `dsh-pi ${result.currentVersion} is up to date.`
    case 'available':
      return zh
        ? `有可用更新：dsh-pi ${result.currentVersion} → ${result.version}（${result.tag}）。`
        : `Update available: dsh-pi ${result.currentVersion} → ${result.version} (${result.tag}).`
    case 'unsupported':
      return undefined
    case 'updated':
      return zh
        ? `dsh-pi 已从 ${result.currentVersion} 更新到 ${result.version}。`
        : `dsh-pi updated ${result.currentVersion} → ${result.version}.`
  }
}

/**
 * Execute `/update` or `/update --check`.
 * @param rawInput - text after the command name.
 * @param deps - current version, package root, handoff availability and actions.
 */
export async function executeUpdateCommand(rawInput: string, deps: UpdateCommandDeps): Promise<CommandResult> {
  const zh = currentLocale() === 'zh'
  const parsed = parseUpdateRequest(rawInput)
  if (parsed.kind === 'error') return { kind: 'error', text: parsed.text }
  if (deps.root === undefined) {
    return {
      kind: 'error',
      text: zh
        ? '无法定位 dsh-pi 安装目录；请在终端运行 dsh-pi update。'
        : 'Cannot locate the installed dsh-pi package; run dsh-pi update in a shell.',
    }
  }
  let result: SelfUpdateResult
  try {
    const check = deps.check ?? ((input: { root: string; currentVersion: string }) => checkSelfUpdate({
      ...input,
      env: updateCheckEnv(),
    }))
    result = check({ root: deps.root, currentVersion: deps.currentVersion })
  } catch (error) {
    return {
      kind: 'error',
      text: zh ? `检查更新失败：${errorText(error)}` : `Update check failed: ${errorText(error)}`,
    }
  }
  if (result.kind === 'unsupported') return { kind: 'error', text: result.reason }
  const message = formatResult(result, zh)
  if (message === undefined) return { kind: 'error', text: `Unexpected update result: ${result.kind}` }
  if (result.kind === 'current' || result.kind === 'updated') return { kind: 'success', text: message }
  if (parsed.kind === 'check') {
    return {
      kind: 'success',
      text: zh ? `${message} 运行 /update 安装并重启。` : `${message} Run /update to install and restart.`,
    }
  }
  if (!deps.handoff) {
    return {
      kind: 'success',
      text: zh
        ? `${message} 请在终端运行 dsh-pi update 安装，然后重启 dsh-pi。`
        : `${message} Run dsh-pi update in a shell to install it, then restart dsh-pi.`,
    }
  }
  try {
    return await deps.restartForUpdate(result.version)
  } catch (error) {
    return {
      kind: 'error',
      text: zh ? `更新重启失败：${errorText(error)}` : `Update restart failed: ${errorText(error)}`,
    }
  }
}
