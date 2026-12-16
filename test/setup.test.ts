/**
 * `/setup` checklist rows: ready state, missing pieces and their hints.
 * @module dsh-pi/test/setup
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { visibleWidth } from '@earendil-works/pi-tui'
import { setupRows, type SetupFacts } from '../src/terminal/chat/setup.ts'
import { setLocale } from '../src/terminal/i18n.ts'

function facts(overrides: Partial<SetupFacts> = {}): SetupFacts {
  return {
    version: '0.11.2',
    providers: ['opencode-go'],
    model: { provider: 'opencode-go', model: 'deepseek-v4.1-flash', effort: 'high' },
    workspace: '/work',
    branch: 'main',
    sandbox: { mode: 'workspace-write', root: '/work', extras: [] },
    editor: { command: 'nvim', args: [] },
    terminal: { images: 'kitty', trueColor: true, hyperlinks: true },
    commands: 60,
    skills: 4,
    sessionStore: true,
    planMode: false,
    ...overrides,
  }
}

function row(rows: ReturnType<typeof setupRows>, label: string): ReturnType<typeof setupRows>[number] | undefined {
  return rows.find(entry => entry.text.startsWith(`${label} `))
}

test('a ready session reports every surface without hints', () => {
  const rows = setupRows(facts())
  assert.equal(row(rows, 'Providers')?.tone, 'success')
  assert.match(row(rows, 'Providers')?.text ?? '', /1 registered · opencode-go/u)
  assert.equal(row(rows, 'Model')?.tone, 'success')
  assert.match(row(rows, 'Model')?.text ?? '', /opencode-go\/deepseek-v4\.1-flash · effort high/u)
  assert.match(row(rows, 'Workspace')?.text ?? '', /^Workspace\s+\/work$/u)
  assert.equal(row(rows, 'Branch')?.tone, undefined)
  assert.equal(row(rows, 'Editor')?.tone, 'success')
  assert.equal(row(rows, 'Color')?.tone, 'success')
  assert.equal(row(rows, 'Hyperlinks')?.tone, 'success')
  assert.equal(row(rows, 'Images')?.tone, 'success')
  assert.match(row(rows, 'Commands')?.text ?? '', /60 registered/u)
  assert.match(row(rows, 'Skills')?.text ?? '', /4 available/u)
  assert.equal(row(rows, 'Sessions')?.tone, 'success')
  assert.equal(row(rows, 'Plan mode')?.tone, 'dim')
  assert.match(row(rows, 'Version')?.text ?? '', /0\.11\.2/u)
  assert.ok(!rows.some(entry => entry.text === 'Next steps'), 'no hints when everything is ready')
})

test('a missing provider route is a warning with a hint', () => {
  const rows = setupRows(facts({ providers: [], model: undefined }))
  assert.equal(row(rows, 'Providers')?.tone, 'warning')
  assert.match(row(rows, 'Providers')?.text ?? '', /none registered/u)
  assert.ok(rows.some(entry => entry.text === 'Next steps'))
  assert.ok(rows.some(entry => entry.text.includes('Add a provider route')))
  assert.ok(rows.some(entry => entry.text.includes('/model')))
})

test('a route outside the registered providers is called out', () => {
  const rows = setupRows(facts({ providers: ['other'], model: { provider: 'gone', model: 'm' } }))
  assert.equal(row(rows, 'Model')?.tone, 'warning')
  assert.ok(rows.some(entry => entry.text.includes('"gone" is not registered')))
})

test('missing editor, sandbox and branch each explain themselves', () => {
  const rows = setupRows(facts({ editor: undefined, sandbox: undefined, branch: undefined }))
  assert.equal(row(rows, 'Editor')?.tone, 'warning')
  assert.ok(rows.some(entry => entry.text.includes('$VISUAL or $EDITOR')))
  assert.equal(row(rows, 'Sandbox')?.tone, 'dim')
  assert.match(row(rows, 'Sandbox')?.text ?? '', /no sandbox policy mounted/u)
  assert.equal(row(rows, 'Branch')?.tone, 'dim')
  assert.match(row(rows, 'Branch')?.text ?? '', /not a git repository/u)
})

test('a missing session store is a warning with a hint', () => {
  const rows = setupRows(facts({ sessionStore: false }))
  assert.equal(row(rows, 'Sessions')?.tone, 'warning')
  assert.ok(rows.some(entry => entry.text.includes('session-query')))
})

test('plan mode, unknown counts and plain terminals render honestly', () => {
  const rows = setupRows(facts({
    planMode: true,
    commands: undefined,
    skills: undefined,
    terminal: { images: 'none', trueColor: false, hyperlinks: false },
  }))
  assert.equal(row(rows, 'Plan mode')?.tone, 'accent')
  assert.match(row(rows, 'Plan mode')?.text ?? '', /on$/u)
  assert.match(row(rows, 'Commands')?.text ?? '', /unknown/u)
  assert.match(row(rows, 'Skills')?.text ?? '', /unknown/u)
  assert.equal(row(rows, 'Color')?.tone, 'dim')
  assert.match(row(rows, 'Color')?.text ?? '', /256-color/u)
  assert.equal(row(rows, 'Hyperlinks')?.tone, 'dim')
  assert.equal(row(rows, 'Images')?.tone, 'dim')
})

test('the sandbox line carries mode, root and extra roots', () => {
  const rows = setupRows(facts({ sandbox: { mode: 'read-only', root: '/srv', extras: ['/tmp/x', '/tmp/y'] } }))
  const text = row(rows, 'Sandbox')?.text ?? ''
  assert.match(text, /read-only/u)
  assert.match(text, /root \/srv/u)
  assert.match(text, /extra \/tmp\/x, \/tmp\/y/u)
})

test('Chinese setup labels align by visible width and omit duplicate title when framed', () => {
  try {
    setLocale('zh')
    const rows = setupRows(facts({ terminal: { images: 'none', trueColor: true, hyperlinks: false } }), false)
    assert.ok(!rows.some(entry => entry.text === '就绪检查'), 'framed panel omits redundant title row')
    const valueColumns = rows.map(entry => {
      const split = entry.text.indexOf('  ')
      assert.ok(split > 0, `expected two-space column separator in ${entry.text}`)
      const valueStart = entry.text.slice(split).search(/\S/u)
      return visibleWidth(entry.text.slice(0, split + valueStart))
    })
    assert.equal(new Set(valueColumns).size, 1, `expected uniform value column across CJK and ASCII labels, got ${JSON.stringify(valueColumns)}`)
    assert.match(row(rows, '图片')?.text ?? '', /\s无$/u)
  } finally {
    setLocale('en')
  }
})
