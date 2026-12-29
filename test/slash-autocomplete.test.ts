import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { CombinedAutocompleteProvider } from '#omp-tui'
import { ReferenceAutocompleteProvider } from '../src/terminal/chat/composer/autocomplete.ts'
import { WorkspaceFileSearch } from '../src/terminal/chat/composer/file-autocomplete.ts'
import { currentLocale, messages, setLocale } from '../src/terminal/core/i18n.ts'

function menu(status?: () => Readonly<Record<string, string>>) {
  const base = new CombinedAutocompleteProvider([
    { name: 'retry', description: 'Retry a turn' },
    { name: 'reload', description: 'Reload config' },
    { name: 'reload-plugins' },
    { name: 'resume' },
    { name: 'help', getArgumentCompletions: () => [{ value: 'retry', label: '/retry' }] },
    { name: 'model' }, { name: 'history' }, { name: 'settings' },
    { name: 'context' }, { name: 'compact' }, { name: 'switch' },
    { name: 'queue', argumentHint: '<message>', description: 'Schedule a turn' },
    { name: 'todo' }, { name: 'jobs' }, { name: 'tools' },
  ], process.cwd())
  const files = new WorkspaceFileSearch(process.cwd(), { maxEntries: 10, maxResults: 10, excludedDirectories: [] })
  const provider = new ReferenceAutocompleteProvider(base, files, undefined, {} as Agent, status)
  const suggest = (input: string) => provider.getSuggestions([input], 0, input.length)
  return { provider, base, suggest }
}

test('bare slash keeps quick actions and promotes retry only while a failed turn is available', async t => {
  const locale = currentLocale()
  t.after(() => setLocale(locale))
  setLocale('en')
  let failed = false
  const { provider, suggest } = menu((): Record<string, string> => failed ? { retry: messages().composer.status.retry(2) } : {})
  const idle = await suggest('/')
  assert.deepEqual(idle?.items.slice(0, 7).map(item => item.value), [
    'model', 'resume', 'reload-plugins', 'history', 'settings', 'help', 'retry',
  ])
  assert.equal(idle?.items[2]?.label, 'reload-plugins Reload plugins')
  assert.match(idle?.items[6]?.label ?? '', /^retry\s+Retry failed turn$/u)

  setLocale('zh')
  failed = true
  const active = await suggest('/')
  assert.ok(active)
  assert.equal(active.items.filter(item => item.value === 'retry').length, 1)
  const retry = active.items[0]
  assert.ok(retry)
  assert.match(retry.label, /^retry\s+重试第 2 轮$/u)
  assert.deepEqual(provider.applyCompletion(['/'], 0, 1, retry, active.prefix).lines, ['/retry '])
  const reload = active.items.find(item => item.value === 'reload-plugins')
  assert.ok(reload)
  assert.equal(reload.label, 'reload-plugins 重载插件')
  assert.deepEqual(provider.applyCompletion(['/'], 0, 1, reload, active.prefix).lines, ['/reload-plugins '])

  failed = false
  const recovered = await suggest('/')
  assert.equal(recovered?.items[0]?.value, 'model')
  assert.match(recovered?.items.find(item => item.value === 'retry')?.label ?? '', /重试失败轮次/u)
})

test('bare and filtered slash rows share live labels without changing command ranking, hints or aliases', async () => {
  const s = messages().composer.status
  const status = {
    retry: s.retry(3), 'reload-plugins': s.reloadBusy, context: s.context(45), compact: s.context(45),
    switch: 'deepseek-v4', queue: s.queue(2), todo: s.todo(3, 4), jobs: s.jobs(1), tools: s.tools(9),
  }
  const { provider, base, suggest } = menu(() => status)
  const bare = await suggest('/')
  for (const [name, text] of Object.entries(status)) {
    const input = `/${name.slice(0, -1)}`
    const filtered = await suggest(input)
    assert.ok(filtered)
    const row = filtered.items.find(item => item.value === name)
    assert.ok(row)
    assert.equal(row.label.slice(name.length).trim(), text)
    assert.equal(bare?.items.find(item => item.value === name)?.label, row.label)
    assert.deepEqual(provider.applyCompletion([input], 0, input.length, row, filtered.prefix).lines, [`/${name} `])
  }
  const original = await base.getSuggestions(['/re'], 0, 3)
  const matches = await suggest('/re')
  assert.deepEqual(matches?.items.map(item => item.value), original?.items.map(item => item.value))
  assert.deepEqual(matches?.items.find(item => item.value === 'reload'), { value: 'reload', label: 'reload', description: 'Reload config' })
  assert.equal((await suggest('/que'))?.items[0]?.description, '<message> - Schedule a turn')
})

test('arguments, file mentions and empty searches never request a command status snapshot', async () => {
  const { suggest } = menu(() => assert.fail('unexpected status read'))
  assert.deepEqual(await suggest('/help /re'), { prefix: '/re', items: [{ value: 'retry', label: '/retry' }] })
  assert.equal(await suggest('/no-such-command'), null)
  assert.equal(await suggest('plain text'), null)
  const files = await suggest('/queue @./package.jso')
  assert.ok(files?.items.some(item => item.label === 'File · package.json'))
})

test('Tab completes bare paths and supersedes pending reference suggestions', async () => {
  const { provider, suggest } = menu()
  const pending = suggest('@./package.jso')
  const files = await provider.getForceFileSuggestions(['package.jso'], 0, 'package.jso'.length)
  assert.equal(await pending, null)
  assert.ok(files?.items.some(item => item.value === 'package.json'))
})

test('@file global search ranks root files ahead of deeply nested directories with the same prefix', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-files-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'package.json'), '{}')
  mkdirSync(join(dir, 'sub', 'packages', 'nested', 'package-manifest'), { recursive: true })
  const search = new WorkspaceFileSearch(dir, { maxEntries: 100, maxResults: 10, excludedDirectories: ['.git'] })
  const results = await search.list('PACK', new AbortController().signal)
  assert.equal(results[0]?.path, 'package.json')
})
