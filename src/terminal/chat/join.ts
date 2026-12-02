/**
 * `/join`: open a shared collaboration viewer after checking it really is one.
 *
 * The collab server serves a tokenized page with an `EventSource` stream. A
 * guest can open that URL in a browser directly; `/join` adds the checks worth
 * having before handing a URL to the OS opener — the scheme must be http(s) and
 * the page must actually look like a dsh-pi viewer, so a typo or a random link
 * is refused instead of launched.
 *
 * @module dsh-pi/terminal/chat/join
 */

/** Parse outcome. */
export type JoinTarget = { readonly url: string } | { readonly error: string }

/**
 * Validate one `/join` argument.
 * @param raw - typed URL.
 * @returns the URL, or a usage error.
 */
export function parseJoinUrl(raw: string): JoinTarget {
  const value = raw.trim()
  if (value === '') return { error: 'Usage: /join <http(s) viewer URL>' }
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return { error: `Not a URL: "${value}".` }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { error: `Only http(s) links can be joined: "${value}".` }
  }
  return { url: parsed.toString() }
}

/**
 * Whether a page is a dsh-pi collaboration viewer.
 * @param html - fetched page text.
 * @returns true when the page carries the viewer's EventSource markup.
 */
export function looksLikeCollabViewer(html: string): boolean {
  return html.includes('EventSource') && html.includes('/events')
}

/** Probe outcome. */
export type JoinProbe = 'ok' | 'unreachable' | 'not-viewer'

/**
 * Fetch a candidate viewer with a short bound.
 * @param url - viewer URL.
 * @param fetchImpl - fetch implementation (tests inject a fake).
 * @param timeoutMs - request bound.
 * @returns whether the page is reachable and looks like a viewer.
 */
export async function probeViewer(
  url: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 4_000,
): Promise<JoinProbe> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(url, { signal: controller.signal })
    if (!response.ok) return 'unreachable'
    const text = await response.text()
    return looksLikeCollabViewer(text) ? 'ok' : 'not-viewer'
  } catch {
    return 'unreachable'
  } finally {
    clearTimeout(timer)
  }
}
