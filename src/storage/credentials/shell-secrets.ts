/**
 * Expose named session secrets to model-invoked shell tools.
 *
 * The terminal exports named `/secrets` entries into typed `!` shell lines;
 * the model's bash/pwsh tools route through `ctx.shell` with the caller
 * session's `DSH_SESSION_ID` in `dshEnv`. This wrapper adds the same named
 * variables to each resolved/executed shell spec's explicit environment, so
 * shell children receive them without ever putting values in the prompt or
 * tool arguments. Unnamed secrets stay confined to the masked password prompt.
 *
 * @module dsh-pi/shell-secrets
 */

import type { Context } from '@deepseek-ai/cordis'
import type { LoggerLike } from '../../shared/contracts/contracts.js'
import { sessionSecretEnvironment } from '../../shared/runtime/session-secrets.js'
import { whenService } from '../../shared/contracts/services.js'

/** Managed environment key the shell-env service puts in every model shell call. */
export const SHELL_SESSION_ID_KEY = 'DSH_SESSION_ID'

/** Minimal shape of a shell request or resolved spec carrying session identity. */
export interface ShellEnvironmentCarrier {
  readonly env?: Readonly<Record<string, string>>
  readonly dshEnv?: Readonly<Record<string, string>>
}

interface ShellExecutorLike {
  resolve(request: ShellEnvironmentCarrier): ShellEnvironmentCarrier
  execute(spec: ShellEnvironmentCarrier): Promise<unknown>
}

/** Add the session's named secret variables to one shell request or spec. */
export function withSessionSecretEnvironment<T extends ShellEnvironmentCarrier>(request: T): T {
  const sessionId = request.dshEnv?.[SHELL_SESSION_ID_KEY]
  if (typeof sessionId !== 'string' || sessionId === '') return request
  const secrets = sessionSecretEnvironment(sessionId)
  if (Object.keys(secrets).length === 0) return request
  return { ...request, env: { ...(request.env ?? {}), ...secrets } }
}

function restoreProperty(target: object, key: 'resolve' | 'execute', descriptor: PropertyDescriptor | undefined, wrapper: unknown): void {
  if ((target as Record<string, unknown>)[key] !== wrapper) return
  if (descriptor === undefined) {
    Reflect.deleteProperty(target, key)
    return
  }
  Object.defineProperty(target, key, descriptor)
}

function watchShell(ctx: Context, logger: LoggerLike): void {
  whenService<ShellExecutorLike>(ctx, 'shell', shell => {
    try {
      const resolveOwn = Object.getOwnPropertyDescriptor(shell, 'resolve')
      const executeOwn = Object.getOwnPropertyDescriptor(shell, 'execute')
      const originalResolve = typeof shell.resolve === 'function' ? shell.resolve.bind(shell) : undefined
      const originalExecute = typeof shell.execute === 'function' ? shell.execute.bind(shell) : undefined
      const wrappedResolve = originalResolve === undefined
        ? undefined
        : (request: ShellEnvironmentCarrier): ShellEnvironmentCarrier => originalResolve(withSessionSecretEnvironment(request))
      const wrappedExecute = originalExecute === undefined
        ? undefined
        : (spec: ShellEnvironmentCarrier): Promise<unknown> => originalExecute(withSessionSecretEnvironment(spec))
      if (wrappedResolve === undefined && wrappedExecute === undefined) return
      if (wrappedResolve !== undefined) {
        Object.defineProperty(shell, 'resolve', {
          value: wrappedResolve,
          writable: true,
          configurable: true,
          enumerable: resolveOwn?.enumerable ?? false,
        })
      }
      if (wrappedExecute !== undefined) {
        Object.defineProperty(shell, 'execute', {
          value: wrappedExecute,
          writable: true,
          configurable: true,
          enumerable: executeOwn?.enumerable ?? false,
        })
      }
      ctx.effect(() => () => {
        if (wrappedResolve !== undefined) restoreProperty(shell, 'resolve', resolveOwn, wrappedResolve)
        if (wrappedExecute !== undefined) restoreProperty(shell, 'execute', executeOwn, wrappedExecute)
      }, 'dsh-pi shell session secrets')
    } catch (error) {
      logger.warn?.(`dsh-pi: shell session secrets could not be installed: ${error instanceof Error ? error.message : String(error)}`)
    }
  })
}

/** Install the model-shell session-secret environment wrapper when `ctx.shell` is available. */
export function registerShellSessionSecrets(ctx: Context, logger: LoggerLike): void {
  try {
    watchShell(ctx, logger)
  } catch (error) {
    logger.warn?.(`dsh-pi: shell session secrets could not be registered: ${error instanceof Error ? error.message : String(error)}`)
  }
}
