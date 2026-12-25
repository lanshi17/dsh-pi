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

/** Upper bound on bytes read while probing a candidate collaboration viewer. */
const MAX_PROBE_BYTES = 64 * 1024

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
  if (parsed.username !== '' || parsed.password !== '') {
    return { error: 'Viewer URLs cannot contain embedded credentials.' }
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

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return (await response.text()).slice(0, maxBytes)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let received = 0
  let text = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      const remaining = maxBytes - received
      if (value.byteLength >= remaining) {
        text += decoder.decode(value.subarray(0, remaining), { stream: false })
        return text
      }
      received += value.byteLength
      text += decoder.decode(value, { stream: true })
    }
    return text + decoder.decode()
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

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
  timer.unref()
  try {
    const response = await fetchImpl(url, { signal: controller.signal, redirect: 'error' })
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      return 'unreachable'
    }
    const text = await readBoundedText(response, MAX_PROBE_BYTES)
    return looksLikeCollabViewer(text) ? 'ok' : 'not-viewer'
  } catch {
    return 'unreachable'
  } finally {
    clearTimeout(timer)
  }
}
