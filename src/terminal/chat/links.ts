/**
 * `/open`: the last web link this session mentioned, and the platform opener
 * that hands it to the user's browser.
 *
 * Model output is untrusted, so only `http:`/`https:` URLs are opened: the
 * command is one keystroke, and `file:`, `javascript:` or custom schemes from
 * a transcript must not become a launcher. The opener runs detached from the
 * agent loop, bounded by a timeout, and reports a missing browser instead of
 * failing silently.
 *
 * @module dsh-pi/terminal/chat/links
 */

import { execFile } from 'node:child_process'
import { scrubbedParentEnv } from '@deepseek-ai/dsh-subprocess'
import type { SessionEvent } from '@deepseek-ai/dsh-session'

/** Longest URL accepted from transcript text. */
export const MAX_OPEN_URL_CHARS = 2_048

/** Schemes `/open` is willing to hand to the OS. */
const OPENABLE_PROTOCOLS = new Set(['http:', 'https:'])

/** Punctuation a prose sentence leaves attached to a URL. */
const TRAILING_PUNCTUATION = new Set(['.', ',', ';', ':', '!', '?', ')', ']', '}', '>', '"', "'", '”', '’', '。', '，', '；', '：', '！', '？', '、', '）', '】', '》'])

/** Candidate URLs in one text: no whitespace, angle brackets or quotes. */
const URL_PATTERN = /\bhttps?:\/\/[^\s<>"'`\u0000-\u001f\u007f]+/giu

/** Hands one validated URL to the operating system. */
export type UrlOpener = (url: string) => Promise<void>

/**
 * Strip the punctuation a sentence leaves after a URL.
 * @param value - raw match.
 * @returns the match without trailing prose punctuation.
 */
function trimTrailingPunctuation(value: string): string {
  let end = value.length
  while (end > 0) {
    const last = value[end - 1]
    if (last === undefined || !TRAILING_PUNCTUATION.has(last)) break
    if (last === ')') {
      // A balanced parenthesis belongs to the URL (wiki-style titles); an
      // unbalanced one closes the surrounding sentence.
      const candidate = value.slice(0, end)
      const opens = candidate.split('(').length - 1
      const closes = candidate.split(')').length - 1
      if (closes <= opens) break
    }
    end -= 1
  }
  return value.slice(0, end)
}

/**
 * Every openable URL in one text, in reading order.
 * @param text - untrusted transcript text.
 * @returns absolute http(s) URLs within the length cap.
 */
export function extractLinks(text: string): string[] {
  const links: string[] = []
  for (const match of text.matchAll(URL_PATTERN)) {
    const candidate = trimTrailingPunctuation(match[0])
    if (candidate.length > MAX_OPEN_URL_CHARS) continue
    if (!isOpenableUrl(candidate)) continue
    links.push(candidate)
  }
  return links
}

/**
 * Whether one string is a bounded absolute http(s) URL.
 * @param value - candidate URL.
 * @returns true when the OS opener may receive it.
 */
export function isOpenableUrl(value: string): boolean {
  if (value.length === 0 || value.length > MAX_OPEN_URL_CHARS) return false
  if (/[\u0000-\u001f\u007f]/u.test(value)) return false
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return false
  }
  return OPENABLE_PROTOCOLS.has(parsed.protocol) && parsed.hostname !== ''
}

/**
 * Read the visible text parts of one session event.
 * @param event - user, assistant, developer or tool-result event.
 * @returns the text blocks in order; empty for non-message events.
 */
function eventTexts(event: SessionEvent): string[] {
  const data = (event as { readonly data?: unknown }).data
  if (typeof data !== 'object' || data === null) return []
  const record = data as Record<string, unknown>
  const message = event.type === 'user/message' ? record : record['message']
  if (typeof message !== 'object' || message === null) return []
  const content = (message as Record<string, unknown>)['content']
  if (!Array.isArray(content)) return []
  const texts: string[] = []
  for (const part of content) {
    if (typeof part !== 'object' || part === null) continue
    const record = part as Record<string, unknown>
    if (record['type'] !== 'text') continue
    const text = record['text']
    if (typeof text === 'string' && text !== '') texts.push(text)
  }
  return texts
}

/**
 * The newest link in the session: the last match of the newest event that
 * carries one.
 * @param events - durable session events in log order.
 * @returns the URL, or `undefined` when the session has none.
 */
export function lastSessionLink(events: readonly SessionEvent[]): string | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event === undefined) continue
    for (const text of eventTexts(event).reverse()) {
      const links = extractLinks(text)
      const last = links.at(-1)
      if (last !== undefined) return last
    }
  }
  return undefined
}

/**
 * The platform command that opens one URL.
 * @param platform - `process.platform` value.
 * @param url - validated URL.
 * @returns the executable and its arguments.
 */
export function openerCommandFor(platform: NodeJS.Platform, url: string): { readonly command: string, readonly args: readonly string[] } {
  if (platform === 'darwin') return { command: 'open', args: [url] }
  // Avoid `cmd /c start` so shell metacharacters (&, |, ^, %VAR%) in untrusted
  // URLs are never parsed or expanded by cmd.exe.
  if (platform === 'win32') return { command: 'rundll32.exe', args: ['url.dll,FileProtocolHandler', url] }
  return { command: 'xdg-open', args: [url] }
}

/**
 * The production opener: the platform command, bounded by a timeout, with the
 * browser's own output discarded.
 * @returns the opener used by `/open`.
 */
export function createUrlOpener(): UrlOpener {
  return url => new Promise<void>((resolve, reject) => {
    if (!isOpenableUrl(url)) {
      reject(new Error(`Refusing to open a non-http(s) URL: ${url}`))
      return
    }
    const { command, args } = openerCommandFor(process.platform, url)
    execFile(command, [...args], { timeout: 10_000, windowsHide: true, env: scrubbedParentEnv() }, (error) => {
      if (error === null) {
        resolve()
        return
      }
      const code = (error as { readonly code?: unknown }).code
      const detail = typeof code === 'string' ? code : error.message
      reject(new Error(`${command} failed: ${detail}`))
    })
  })
}
