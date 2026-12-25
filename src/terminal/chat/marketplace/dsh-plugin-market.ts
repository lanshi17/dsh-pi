/**
 * Online dsh-plugin marketplace client and TUI search/install flow.
 *
 * Uses the community dsh-plugin hub catalog JSON over HTTPS (locale-matched,
 * overridable for tests via DSH_PI_DSH_PLUGIN_CATALOG_URL). Search is local over
 * the fetched snapshot; installation runs DSH's own
 * `dsh plugin --profile dsh-pi add <spec>` after an explicit confirmation.
 *
 * @module dsh-pi/terminal/chat/dsh-plugin-market
 */

import { FindPrompt } from '../../components/dialogs/dialogs.ts'
import { displayInlineText } from '../../core/text.ts'
import { FULL_PAGE_OVERLAY, PiPanel, sectionRow, type PanelRow, type PiPanelDeps } from '../../components/panels.ts'
import { currentLocale } from '../../core/i18n.ts'
import {
  createProfileCommandRunner,
  isValidPackageSpec,
  profileCommand,
  profileCommandReport,
  type ProfileCommandRunner,
} from './marketplace.ts'

/** Catalog endpoint for English descriptions. */
export const DSH_PLUGIN_CATALOG_EN = 'https://api.dsh-plugin.org/plugins.en.json'
/** Catalog endpoint for Chinese descriptions. */
export const DSH_PLUGIN_CATALOG_ZH = 'https://api.dsh-plugin.org/plugins.zh.json'
/** Environment override for the catalog URL (tests or self-hosted mirrors). */
export const CATALOG_URL_ENV = 'DSH_PI_DSH_PLUGIN_CATALOG_URL'
/** Network deadline for one catalog request. */
export const CATALOG_TIMEOUT_MS = 20_000
/** Default number of search results shown. */
export const SEARCH_LIMIT = 20

/** One normalized dsh-plugin hub entry. */
export interface DshPluginEntry {
  readonly name: string
  readonly owner: string
  readonly version: string
  readonly category: string
  readonly topics: readonly string[]
  readonly features: readonly string[]
  readonly description: string
  readonly repo: string
  readonly npmPackage: string
  readonly installSpec: string
  readonly stars: number
  readonly forks: number
  readonly verified: boolean
  readonly updatedAt: string
  readonly addedAt: string
}

/** Collaborators for the search/install UI. */
export interface DshPluginSearchDeps {
  readonly panel: PiPanelDeps
  readonly confirm: (
    title: string,
    detail: string,
    accept: () => void,
    cancel: () => void,
    label: string,
  ) => void
  readonly notice: (text: string, tone?: 'info' | 'warning' | 'error') => void
  readonly report: (text: string, kind?: 'info' | 'warning' | 'error') => void
  readonly runProfileCommand?: ProfileCommandRunner
}

interface RawEntry {
  readonly s?: unknown
  readonly n?: unknown
  readonly o?: unknown
  readonly vr?: unknown
  readonly c?: unknown
  readonly t?: unknown
  readonly f?: unknown
  readonly d?: unknown
  readonly r?: unknown
  readonly v?: unknown
  readonly u?: unknown
  readonly a?: unknown
  readonly sg?: unknown
  readonly fk?: unknown
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string').map(item => item.trim()).filter(Boolean)
    : []
}

function numberValue(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

function validRepo(value: string): boolean {
  return !value.includes('..') && /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/u.test(value)
}

function normalizeEntry(value: unknown): DshPluginEntry | undefined {
  const raw = recordOf(value) as RawEntry | undefined
  if (raw === undefined) return undefined
  const name = textOf(raw.s) || textOf(raw.n)
  if (name === '' || name.length > 214 || /[\u0000-\u001f\u007f]/u.test(name)) return undefined
  const repoInfo = recordOf(raw.r)
  const repo = textOf(repoInfo?.['repo'])
  const npmPackage = textOf(repoInfo?.['npmPackage'])
  const installSpec = npmPackage !== '' && isValidPackageSpec(npmPackage)
    ? npmPackage
    : repo !== '' && validRepo(repo) ? `github:${repo}` : ''
  return {
    name,
    owner: textOf(raw.o),
    version: textOf(raw.vr),
    category: textOf(raw.c),
    topics: stringsOf(raw.t),
    features: stringsOf(raw.f),
    description: textOf(raw.d),
    repo,
    npmPackage,
    installSpec,
    stars: numberValue(raw.sg),
    forks: numberValue(raw.fk),
    verified: textOf(raw.v) === 'verified',
    updatedAt: textOf(raw.u),
    addedAt: textOf(raw.a),
  }
}

/**
 * Parse and normalize one dsh-plugin hub catalog payload.
 * @param payload - parsed JSON array from the hub.
 * @returns valid entries; malformed entries are skipped.
 */
export function parseDshPluginCatalog(payload: unknown): DshPluginEntry[] {
  if (!Array.isArray(payload)) return []
  const entries: DshPluginEntry[] = []
  for (const item of payload) {
    const entry = normalizeEntry(item)
    if (entry !== undefined) entries.push(entry)
  }
  return entries
}

/**
 * Search normalized entries by name, owner, description, features, topics and category.
 * @param entries - catalog snapshot.
 * @param query - whitespace-separated terms; all must match; empty returns popular.
 * @param limit - result cap.
 * @returns matching entries sorted by stars descending, then name.
 */
export function searchDshPluginEntries(
  entries: readonly DshPluginEntry[],
  query: string,
  limit = SEARCH_LIMIT,
): DshPluginEntry[] {
  const terms = query.toLowerCase().split(/\s+/u).filter(term => term !== '')
  const matched = terms.length === 0
    ? entries
    : entries.filter(entry => {
      const haystack = [
        entry.name,
        entry.owner,
        entry.description,
        entry.category,
        ...entry.features,
        ...entry.topics,
      ].join(' ').toLowerCase()
      return terms.every(term => haystack.includes(term))
    })
  return [...matched]
    .sort((left, right) => right.stars - left.stars || left.name.localeCompare(right.name))
    .slice(0, Math.max(0, limit))
}

/** Resolve the catalog URL for the active locale or test override. */
export function dshPluginCatalogUrl(locale: string = currentLocale()): string {
  const override = process.env[CATALOG_URL_ENV]?.trim()
  if (override !== undefined && override !== '') return override
  return locale === 'zh' ? DSH_PLUGIN_CATALOG_ZH : DSH_PLUGIN_CATALOG_EN
}

const catalogCache = new Map<string, Promise<DshPluginEntry[]>>()

/** Clear the in-process catalog cache (tests). */
export function clearDshPluginCatalogCache(): void {
  catalogCache.clear()
}

/**
 * Fetch the normalized dsh-plugin hub catalog, caching the snapshot per URL.
 * @param url - catalog URL; defaults to the locale-matched hub endpoint.
 * @returns normalized entries.
 */
export async function fetchDshPluginCatalog(url: string = dshPluginCatalogUrl()): Promise<DshPluginEntry[]> {
  const parsed = (() => {
    try {
      const candidate = new URL(url)
      if (candidate.protocol === 'https:') return candidate
      if (candidate.protocol === 'http:' && (candidate.hostname === '127.0.0.1' || candidate.hostname === 'localhost')) return candidate
    } catch {
      // report below
    }
    throw new Error(`Invalid dsh-plugin catalog URL: ${url}`)
  })()
  const cached = catalogCache.get(parsed.href)
  if (cached !== undefined) return cached
  const request = (async () => {
    const response = await fetch(parsed.href, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
    })
    if (!response.ok) throw new Error(`dsh-plugin catalog returned HTTP ${String(response.status)}`)
    const payload: unknown = await response.json()
    return parseDshPluginCatalog(payload)
  })()
  catalogCache.set(parsed.href, request)
  try {
    return await request
  } catch (error) {
    catalogCache.delete(parsed.href)
    throw error
  }
}

/** One search row and its selectable plugin entry. */
export interface DshPluginSearchView {
  readonly rows: readonly PanelRow[]
  readonly entries: readonly (DshPluginEntry | undefined)[]
}

/**
 * Render interactive dsh-plugin search results.
 * @param results - ranked entries.
 * @param query - search terms, or empty for the popular list.
 * @param zh - render Chinese labels.
 * @returns panel rows and per-row entry mapping.
 */
export function dshPluginSearchView(
  results: readonly DshPluginEntry[],
  query: string,
  zh: boolean,
): DshPluginSearchView {
  const t = (en: string, cn: string): string => zh ? cn : en
  const rows: PanelRow[] = []
  const entries: (DshPluginEntry | undefined)[] = []
  const push = (row: PanelRow, entry?: DshPluginEntry): void => {
    rows.push(row)
    entries.push(entry)
  }
  const scope = query.trim() === '' ? t('popular by stars', '按星标排序的热门插件') : `"${displayInlineText(query.trim())}"`
  push(sectionRow(`${t('dsh-plugin Hub', 'dsh-plugin 插件市场')} · ${scope} · ${String(results.length)}`))
  if (results.length === 0) {
    push({ text: t('  No plugins match this search.', '  没有匹配的插件。'), tone: 'dim', selectable: false })
    return { rows, entries }
  }
  for (const entry of results) {
    const installable = entry.installSpec !== ''
    const parts = [`${installable ? '●' : '○'} ${displayInlineText(entry.name)}`]
    if (entry.version !== '') parts.push(displayInlineText(entry.version))
    if (entry.owner !== '') parts.push(`@${displayInlineText(entry.owner)}`)
    parts.push(`★${String(entry.stars)}`)
    if (entry.verified) parts.push(t('verified', '已验证'))
    if (entry.category !== '') parts.push(displayInlineText(entry.category))
    push({
      text: parts.join(' · '),
      ...installable ? {} : { tone: 'dim' as const },
      selectable: installable,
    }, installable ? entry : undefined)
    const description = displayInlineText(entry.description)
    const shortened = description.length > 180 ? `${description.slice(0, 177)}…` : description
    push({
      text: `    ${shortened}${installable ? `  ·  ${t('install', '安装')} ${displayInlineText(entry.installSpec)}` : `  ·  ${t('no install source', '无安装源')}`}`,
      tone: 'dim',
      selectable: false,
    })
  }
  push({
    text: t(
      'Enter installs the selected plugin through dsh plugin --profile dsh-pi add <spec>; restart to load it.',
      'Enter 通过 dsh plugin --profile dsh-pi add <spec> 安装所选插件；重启后加载。',
    ),
    tone: 'dim',
    selectable: false,
  })
  return { rows, entries }
}

/**
 * Ask for a dsh-plugin search query, then open the online results panel.
 * @param deps - panel and confirmation collaborators.
 */
export function promptDshPluginSearch(deps: DshPluginSearchDeps): void {
  const zh = currentLocale() === 'zh'
  const t = (en: string, cn: string): string => zh ? cn : en
  const palette = deps.panel.palette
  const overlay = deps.panel.overlayManager.open({
    create: () => new FindPrompt(
      palette,
      query => {
        void overlay.close()
        deps.panel.requestRender()
        openDshPluginSearch(deps, query.trim())
      },
      () => {
        void overlay.close()
        deps.panel.requestRender()
      },
      '',
      t('Search dsh-plugin online', '联网搜索 dsh-plugin'),
      t('Name, description, features · empty browses popular · Esc cancel', '名称、描述、功能 · 留空浏览热门 · Esc 取消'),
      true,
    ),
    options: { anchor: 'center', width: '78%', minWidth: 44, maxHeight: 12, margin: 1 },
  }, 'overlay')
  deps.panel.requestRender()
}

/**
 * Open the interactive dsh-plugin online search/install panel.
 * @param deps - panel and confirmation collaborators.
 * @param query - search terms; empty lists popular plugins.
 */
export function openDshPluginSearch(deps: DshPluginSearchDeps, query = ''): void {
  const zh = currentLocale() === 'zh'
  const t = (en: string, cn: string): string => zh ? cn : en
  const palette = deps.panel.palette
  const title = (): string => `⬢ ${t('dsh-plugin', 'dsh-plugin')} · ${query === '' ? t('popular', '热门') : displayInlineText(query)}`
  const loadingRows: PanelRow[] = [{ text: t('Searching dsh-plugin online…', '正在联网搜索 dsh-plugin…'), tone: 'dim', selectable: false }]
  let view: DshPluginSearchView = { rows: loadingRows, entries: [] }
  let panel: PiPanel | undefined
  let active = true
  const options = FULL_PAGE_OVERLAY
  const install = (entry: DshPluginEntry): void => {
    const spec = entry.installSpec
    if (spec === '') return
    const { command, args } = profileCommand('dsh-pi', 'add', spec)
    deps.confirm(
      t(`Install plugin ${entry.name}?`, `安装插件 ${entry.name}？`),
      [
        t(`Source: ${entry.owner}/${entry.repo} (${spec})`, `来源：${entry.owner}/${entry.repo}（${spec}）`),
        `${t('Runs', '执行')}: ${command} ${args.join(' ')}`,
        t('Installing adds third-party code to this profile; restart dsh-pi to load it.', '安装会把第三方代码加入当前 profile；重启 dsh-pi 后加载。'),
      ].map(displayInlineText).join('\n'),
      () => {
        deps.notice(t(`Installing ${entry.name}…`, `正在安装 ${entry.name}…`))
        const runner = deps.runProfileCommand ?? createProfileCommandRunner()
        void Promise.resolve(runner(command, args)).then(
          result => {
            deps.report(profileCommandReport('install', entry.name, result), result.code === 0 ? 'info' : 'error')
          },
          (error: unknown) => {
            deps.report(t(
              `Installation failed: ${error instanceof Error ? error.message : String(error)}`,
              `安装失败：${error instanceof Error ? error.message : String(error)}`,
            ), 'error')
          },
        )
      },
      () => { deps.notice(t('Installation cancelled.', '已取消安装。')) },
      t('Install', '安装'),
    )
  }
  const session = deps.panel.overlayManager.open({
    create: host => {
      panel = new PiPanel(
        view.rows,
        palette,
        host,
        title(),
        {
          actionLabel: t('install', '安装'),
          footerHint: t('↑↓ select · Enter install · Home/End · Esc close', '↑↓ 选择 · Enter 安装 · Home/End · Esc 关闭'),
          initialStatus: t('Searching the dsh-plugin hub…', '正在搜索 dsh-plugin 插件市场…'),
          activate: controller => {
            const entry = view.entries[controller.index]
            if (entry === undefined) return
            controller.close()
            install(entry)
          },
        },
        options,
      )
      return panel
    },
    options,
  }, 'overlay')
  deps.panel.requestRender()
  void session.closed.then(() => { active = false })
  void fetchDshPluginCatalog().then(
    entries => {
      if (!active || panel === undefined) return
      const results = searchDshPluginEntries(entries, query)
      view = dshPluginSearchView(results, query, currentLocale() === 'zh')
      panel.setRows(view.rows)
      panel.setTitle(title())
      panel.setStatus(
        currentLocale() === 'zh'
          ? `找到 ${String(view.entries.length)} 个插件 · Enter 安装 · Esc 关闭`
          : `${String(view.entries.length)} plugin${view.entries.length === 1 ? '' : 's'} found · Enter install · Esc close`,
        'dim',
      )
    },
    (error: unknown) => {
      if (!active || panel === undefined) return
      view = {
        rows: [
          { text: `${t('Could not search dsh-plugin:', '无法联网搜索 dsh-plugin：')} ${displayInlineText(error instanceof Error ? error.message : String(error))}`, tone: 'error', selectable: false },
          { text: t('Check the network or set DSH_PI_DSH_PLUGIN_CATALOG_URL; Esc closes.', '请检查网络或设置 DSH_PI_DSH_PLUGIN_CATALOG_URL；Esc 关闭。'), tone: 'dim', selectable: false },
        ],
        entries: [],
      }
      panel.setRows(view.rows)
      panel.setStatus(
        currentLocale() === 'zh' ? '联网搜索失败 · 检查网络后重试' : 'Search failed · check the network and retry',
        'error',
      )
    },
  )
}
