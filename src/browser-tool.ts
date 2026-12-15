/**
 * The model-callable `browser` tool: navigate a local Chrome over CDP, read the
 * page, click, type, evaluate and screenshot.
 *
 * The endpoint comes from `~/.dsh-pi/browser.json` (or
 * `DSH_BROWSER_ENDPOINT`), never from the repository, and the tool is gated by
 * the `browser` config flag. Tool failures throw so the agent marks the result
 * `isError: true`.
 *
 * @module dsh-pi/browser-tool
 */

import { cwdFromExec } from './data-paths.js'
import type { LoggerLike, ToolDefinitionLike, ToolsLike } from './contracts.js'
import { BrowserError, type BrowserManager } from './browser.js'

/** Tool name shown to the model. */
export const BROWSER_TOOL_NAME = 'browser'

/** Supported operations. */
export const BROWSER_ACTIONS = ['open', 'snapshot', 'click', 'type', 'eval', 'screenshot', 'close'] as const

/** One supported action. */
export type BrowserAction = (typeof BROWSER_ACTIONS)[number]

/**
 * Build the `browser` definition.
 * @param manager - lazily opened browser session.
 * @param cwd - session workspace provider.
 * @returns a registry-ready tool definition.
 */
export function createBrowserTool(manager: BrowserManager, cwd: () => string = () => process.cwd()): ToolDefinitionLike {
  return {
    name: BROWSER_TOOL_NAME,
    description:
      'Drive the local Chrome over CDP. action=open navigates to an http(s) URL; snapshot returns the title, URL and visible text '
      + '(optionally scoped by selector); click and type act on a CSS selector; eval runs a JavaScript expression in the page; '
      + 'screenshot writes a PNG to workspace data (default browser/<time>.png); close ends the session. '
      + 'Configure the DevTools endpoint in ~/.dsh-pi/browser.json.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [...BROWSER_ACTIONS],
          description: 'open, snapshot, click, type, eval, screenshot, or close',
        },
        url: { type: 'string', description: 'open: http(s) URL to navigate to.' },
        selector: { type: 'string', description: 'snapshot/click/type: CSS selector.' },
        text: { type: 'string', description: 'type: text to enter.' },
        expression: { type: 'string', description: 'eval: JavaScript expression (awaited).' },
        path: { type: 'string', description: 'screenshot: PNG path inside this workspace’s private data directory.' },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    async execute(args, exec) {
      const record = typeof args === 'object' && args !== null ? args as Record<string, unknown> : {}
      const action = typeof record['action'] === 'string' ? record['action'] : ''
      if (!(BROWSER_ACTIONS as readonly string[]).includes(action)) {
        throw new TypeError(`browser: unknown action "${action}". Use one of: ${BROWSER_ACTIONS.join(', ')}.`)
      }
      const selector = typeof record['selector'] === 'string' ? record['selector'].trim() : ''
      try {
        if (action === 'close') {
          await manager.close()
          return 'Browser closed.'
        }
        const session = await manager.sessionFor()
        switch (action as BrowserAction) {
          case 'open': {
            const url = typeof record['url'] === 'string' ? record['url'].trim() : ''
            if (url === '') throw new TypeError('browser: action=open needs "url".')
            return await session.navigate(url)
          }
          case 'snapshot':
            return await session.snapshot(selector === '' ? undefined : selector)
          case 'click':
            if (selector === '') throw new TypeError('browser: action=click needs "selector".')
            return await session.click(selector)
          case 'type': {
            if (selector === '') throw new TypeError('browser: action=type needs "selector".')
            const text = typeof record['text'] === 'string' ? record['text'] : ''
            return await session.type(selector, text)
          }
          case 'eval': {
            const expression = typeof record['expression'] === 'string' ? record['expression'].trim() : ''
            if (expression === '') throw new TypeError('browser: action=eval needs "expression".')
            return await session.evaluate(expression)
          }
          case 'screenshot': {
            const raw = typeof record['path'] === 'string' ? record['path'].trim() : ''
            const path = raw || `browser/${new Date().toISOString().replace(/[-:]/gu, '').replace(/\..+$/u, '')}.png`
            return await session.screenshot(path, cwdFromExec(exec) ?? cwd())
          }
        }
      } catch (error: unknown) {
        const message = error instanceof BrowserError ? error.message : error instanceof Error ? error.message : String(error)
        throw new BrowserError(`browser ${action} failed: ${message}`)
      }
    },
  }
}

/**
 * Register the tool when the tools service is mounted.
 * @param tools - host tools service.
 * @param manager - browser manager.
 * @param logger - host logger for registration failures.
 * @param cwd - session workspace provider.
 * @returns the registration disposer, or undefined when refused.
 */
export function registerBrowserTool(
  tools: ToolsLike,
  manager: BrowserManager,
  logger: LoggerLike,
  cwd: () => string = () => process.cwd(),
): (() => void) | undefined {
  const catalog = tools as unknown as { getAll?: (scope?: unknown) => readonly { name?: string }[] }
  try {
    if (catalog.getAll?.().some(schema => schema.name === BROWSER_TOOL_NAME) === true) {
      logger.info?.('dsh-pi: the host already provides a "browser" tool; not registering a duplicate')
      return undefined
    }
    return tools.register(createBrowserTool(manager, cwd))
  } catch (error: unknown) {
    logger.warn?.(`dsh-pi: browser tool could not be registered: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}
