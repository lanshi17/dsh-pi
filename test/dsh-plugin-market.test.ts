/**
 * Online dsh-plugin catalog parsing, search and interactive install panel.
 * @module dsh-pi/test/dsh-plugin-market
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  CATALOG_URL_ENV,
  clearDshPluginCatalogCache,
  dshPluginCatalogUrl,
  dshPluginSearchView,
  fetchDshPluginCatalog,
  openDshPluginSearch,
  parseDshPluginCatalog,
  searchDshPluginEntries,
  type DshPluginEntry,
  type DshPluginSearchDeps,
} from '../src/terminal/chat/marketplace/dsh-plugin-market.ts'
import { createPalette } from '../src/terminal/core/theme.ts'
import { setLocale } from '../src/terminal/core/i18n.ts'
import type { TuiComponent, TuiOverlayOptions, TuiOverlaySession } from '../src/terminal/extension/types.ts'
import type { PiPanelDeps } from '../src/terminal/components/panels.ts'
import { createFakeContext } from './helpers.ts'

const rawCatalog = [
  {
    s: 'acme-plugin', o: 'acme', n: 'acme-plugin', vr: 'v1.2.3', c: 'tools',
    t: ['dsh-plugin', 'testing'], f: ['does acme things'],
    d: 'Acme plugin\nused for tests', r: { repo: 'acme/acme-plugin', npmPackage: 'acme-plugin' },
    v: 'verified', u: '2026-12-22', a: '2026-12-20', sg: 120, fk: 4,
  },
  {
    s: 'beta-git', o: 'beta', n: 'beta-git', vr: 'v0.1.0', c: 'interface',
    t: [], f: [], d: 'Git only plugin', r: { repo: 'beta/beta-git' },
    v: 'community', u: '2026-12-21', a: '2026-12-19', sg: 10, fk: 1,
  },
  { s: '', o: 'bad' },
  { s: 'slash', r: { repo: '../escape' } },
]

test('parseDshPluginCatalog normalizes npm and GitHub install specs and skips malformed rows', () => {
  const entries = parseDshPluginCatalog(rawCatalog)
  assert.equal(entries.length, 3)
  const acme = entries.find(entry => entry.name === 'acme-plugin')
  assert.equal(acme?.installSpec, 'acme-plugin')
  assert.equal(acme?.stars, 120)
  assert.equal(acme?.verified, true)
  assert.equal(acme?.repo, 'acme/acme-plugin')
  const beta = entries.find(entry => entry.name === 'beta-git')
  assert.equal(beta?.installSpec, 'github:beta/beta-git')
  assert.equal(entries.find(entry => entry.name === 'slash')?.installSpec, '')
  assert.deepEqual(parseDshPluginCatalog({ not: 'an array' }), [])
})

test('searchDshPluginEntries matches all terms across fields and sorts by stars', () => {
  const entries = parseDshPluginCatalog(rawCatalog)
  assert.deepEqual(searchDshPluginEntries(entries, 'acme testing').map(entry => entry.name), ['acme-plugin'])
  assert.deepEqual(searchDshPluginEntries(entries, 'does acme').map(entry => entry.name), ['acme-plugin'])
  assert.deepEqual(searchDshPluginEntries(entries, 'npm').map(entry => entry.name), [])
  assert.deepEqual(searchDshPluginEntries(entries, '').map(entry => entry.name), ['acme-plugin', 'beta-git', 'slash'])
  assert.deepEqual(searchDshPluginEntries(entries, '', 1).map(entry => entry.name), ['acme-plugin'])
})

test('catalog URL follows locale and the test override, and fetches are cached', async t => {
  setLocale('en')
  delete process.env[CATALOG_URL_ENV]
  assert.match(dshPluginCatalogUrl(), /plugins\.en\.json$/u)
  setLocale('zh')
  assert.match(dshPluginCatalogUrl(), /plugins\.zh\.json$/u)
  setLocale('en')
  t.after(() => { delete process.env[CATALOG_URL_ENV]; clearDshPluginCatalogCache() })
  process.env[CATALOG_URL_ENV] = 'http://127.0.0.1:9999/catalog.json'
  clearDshPluginCatalogCache()
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    return new Response(JSON.stringify(rawCatalog), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch })
  const first = await fetchDshPluginCatalog()
  const second = await fetchDshPluginCatalog()
  assert.equal(calls, 1)
  assert.equal(first.length, 3)
  assert.equal(second.length, 3)
  await assert.rejects(fetchDshPluginCatalog('file:///tmp/index.json'), /Invalid dsh-plugin catalog URL/u)
})

test('fetchDshPluginCatalog evicts a failed request so a later call retries', async t => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    return calls === 1
      ? new Response('nope', { status: 503 })
      : new Response(JSON.stringify(rawCatalog), { status: 200 })
  }) as unknown as typeof globalThis.fetch
  t.after(() => { globalThis.fetch = originalFetch; clearDshPluginCatalogCache() })
  process.env[CATALOG_URL_ENV] = 'http://127.0.0.1:9999/retry.json'
  t.after(() => { delete process.env[CATALOG_URL_ENV] })
  clearDshPluginCatalogCache()
  await assert.rejects(fetchDshPluginCatalog(), /HTTP 503/u)
  assert.equal((await fetchDshPluginCatalog()).length, 3)
  assert.equal(calls, 2)
})

test('dshPluginSearchView sanitizes remote text and maps selectable rows to installable entries', () => {
  const entries = parseDshPluginCatalog(rawCatalog)
  const view = dshPluginSearchView(entries, 'acme', false)
  const text = view.rows.map(row => row.text).join('\n')
  assert.match(text, /dsh-plugin Hub · "acme"/u)
  assert.match(text, /● acme-plugin · v1\.2\.3 · @acme · ★120 · verified · tools/u)
  assert.match(text, /Acme plugin/u)
  assert.doesNotMatch(text, /\u001b/u)
  const selected = view.rows.findIndex(row => row.text.includes('acme-plugin'))
  assert.equal(view.entries[selected]?.installSpec, 'acme-plugin')
  assert.equal(view.rows[selected]?.selectable, true)
  const gitView = dshPluginSearchView(entries, 'beta', false)
  const gitRow = gitView.rows.findIndex(row => row.text.includes('beta-git'))
  assert.equal(gitView.entries[gitRow]?.installSpec, 'github:beta/beta-git')
  assert.match(gitView.rows.map(row => row.text).join('\n'), /install github:beta\/beta-git/u)
  const none = dshPluginSearchView([], 'nothing', true)
  assert.match(none.rows.map(row => row.text).join('\n'), /没有匹配的插件/u)
})

function overlayHarness() {
  const entries: { options: TuiOverlayOptions; component: TuiComponent; closed: boolean }[] = []
  const manager = {
    open(request: {
      create(host: {
        signal: AbortSignal
        viewport: { rows: number; columns: number }
        theme: unknown
        display(value: string): string
        invalidate(): void
        close(): void
      }): TuiComponent
      options?: TuiOverlayOptions
    }): TuiOverlaySession {
      const entry = { options: request.options ?? {}, closed: false } as { options: TuiOverlayOptions; component: TuiComponent; closed: boolean }
      const closed = Promise.withResolvers<void>()
      const close = (): void => {
        if (entry.closed) return
        entry.closed = true
        closed.resolve()
      }
      const host = {
        signal: new AbortController().signal,
        viewport: { rows: 30, columns: 100 },
        theme: {},
        display: (value: string) => value,
        invalidate: () => {},
        close,
      }
      entry.component = request.create(host)
      entries.push(entry)
      const session = {
        get state() { return entry.closed ? 'closed' : 'active' },
        closed: closed.promise.then(() => ({ reason: 'closed' as const })),
        close: () => { close(); return closed.promise.then(() => ({ reason: 'closed' as const })) },
      }
      return session as TuiOverlaySession
    },
  }
  return { manager, entries }
}

test('openDshPluginSearch lists online results and confirms an install command', async t => {
  setLocale('en')
  clearDshPluginCatalogCache()
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response(JSON.stringify(rawCatalog), { status: 200 })) as unknown as typeof globalThis.fetch
  process.env[CATALOG_URL_ENV] = 'http://127.0.0.1:9999/search.json'
  t.after(() => {
    globalThis.fetch = originalFetch
    delete process.env[CATALOG_URL_ENV]
    clearDshPluginCatalogCache()
  })
  const overlays = overlayHarness()
  const fake = createFakeContext({})
  const deps: PiPanelDeps = {
    ctx: fake.ctx,
    agent: {} as Agent,
    overlayManager: overlays.manager as unknown as PiPanelDeps['overlayManager'],
    palette: createPalette(false),
    cwd: process.cwd(),
    tokens: () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, byStep: new Map(), reasoning: 0, webSearch: 0, webFetch: 0, imageSearch: 0 }),
    contextWindow: () => undefined,
    isDisposed: () => false,
    requestRender: () => {},
  }
  const confirmations: { title: string; detail: string; accept: () => void; cancel: () => void }[] = []
  const notices: string[] = []
  const reports: { text: string; kind?: string }[] = []
  const runs: string[][] = []
  const searchDeps: DshPluginSearchDeps = {
    panel: deps,
    confirm: (title, detail, accept, cancel) => { confirmations.push({ title, detail, accept, cancel }) },
    notice: message => { notices.push(message) },
    report: (text, kind) => { reports.push({ text, kind }) },
    runProfileCommand: async (command, args) => {
      runs.push([command, ...args])
      return { code: 0, stdout: 'ok', stderr: '' }
    },
  }
  openDshPluginSearch(searchDeps, 'acme')
  await new Promise(resolve => setTimeout(resolve, 0))
  const panel = overlays.entries[0]!.component
  const rendered = panel.render(100).join('\n')
  assert.match(rendered, /dsh-plugin Hub · "acme"/u)
  assert.match(rendered, /acme-plugin/u)
  assert.match(rendered, /Enter installs the selected plugin/u)
  panel.handleInput?.('\r')
  assert.equal(overlays.entries[0]?.closed, true)
  assert.equal(confirmations.length, 1)
  assert.match(confirmations[0]!.title, /Install plugin acme-plugin\?/u)
  assert.match(confirmations[0]!.detail, /dsh plugin --profile dsh-pi add acme-plugin/u)
  confirmations[0]!.accept()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(runs, [['dsh', 'plugin', '--profile', 'dsh-pi', 'add', 'acme-plugin']])
  assert.match(reports[0]?.text ?? '', /acme-plugin/u)
  assert.equal(reports[0]?.kind, 'info')
  assert.match(notices[0] ?? '', /Installing acme-plugin/u)
  const cancelled: string[] = []
  confirmations[0]!.cancel()
  assert.equal(cancelled.length, 0)
  assert.match(notices.at(-1) ?? '', /Installation cancelled/u)
})

test('openDshPluginSearch reports a catalog network failure inside the panel', async t => {
  setLocale('en')
  clearDshPluginCatalogCache()
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => { throw new Error('network down') }) as unknown as typeof globalThis.fetch
  process.env[CATALOG_URL_ENV] = 'http://127.0.0.1:9999/fail.json'
  t.after(() => {
    globalThis.fetch = originalFetch
    delete process.env[CATALOG_URL_ENV]
    clearDshPluginCatalogCache()
  })
  const overlays = overlayHarness()
  const fake = createFakeContext({})
  const deps: PiPanelDeps = {
    ctx: fake.ctx,
    agent: {} as Agent,
    overlayManager: overlays.manager as unknown as PiPanelDeps['overlayManager'],
    palette: createPalette(false),
    cwd: process.cwd(),
    tokens: () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, byStep: new Map(), reasoning: 0, webSearch: 0, webFetch: 0, imageSearch: 0 }),
    contextWindow: () => undefined,
    isDisposed: () => false,
    requestRender: () => {},
  }
  openDshPluginSearch({
    panel: deps,
    confirm: () => {},
    notice: () => {},
    report: () => {},
  })
  await new Promise(resolve => setTimeout(resolve, 0))
  const rendered = overlays.entries[0]!.component.render(100).join('\n')
  assert.match(rendered, /Could not search dsh-plugin:/u)
  assert.match(rendered, /network down/u)
})
