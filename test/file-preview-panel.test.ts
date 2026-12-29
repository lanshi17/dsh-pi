import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { visibleWidth } from '#omp-tui'
import { FilePreview, type PreviewOptions } from '../src/terminal/chat/workspace/file-preview-panel.ts'
import { stripAnsi } from '../src/terminal/core/text.ts'
import { createPalette } from '../src/terminal/core/theme.ts'
import type { TuiOverlayHost } from '../src/terminal/extension/types.ts'
import { setLocale } from '../src/terminal/core/i18n.ts'

function panel(opts: Partial<PreviewOptions>, rows = 18) {
  let closed = false
  let invalidations = 0
  const controller = new AbortController()
  const host = {
    signal: controller.signal, viewport: { rows, columns: 100 }, theme: {} as TuiOverlayHost['theme'],
    display: (text: string) => text, invalidate() { invalidations++ },
    close() { closed = true; controller.abort() },
  }
  const view = new FilePreview(host, createPalette(true), {
    cwd: '/repo', source: 'chat', runner: async () => { throw new Error('unexpected Git') },
    cards: [], maxDiffEditLength: 1000, ...opts,
  })
  const render = (width = 98) => {
    const lines = view.render(width)
    assert.ok(lines.length <= rows - 2)
    for (const line of lines) assert.ok(visibleWidth(line) <= width, line)
    return lines.map(stripAnsi).join('\n')
  }
  const until = async (pattern: RegExp, width?: number) => {
    for (let i = 0; i < 100; i++) {
      const text = render(width)
      if (pattern.test(text)) return text
      await new Promise(resolve => setTimeout(resolve, 2))
    }
    assert.fail(render(width))
  }
  return { view, render, until, get closed() { return closed }, get invalidations() { return invalidations } }
}

test('the split and stacked views select edits, expand, switch to a file, refresh and return', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'dsh-preview-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  writeFileSync(join(cwd, '第二.md'), 'latest copy\n')
  const p = panel({ cwd, cards: [{ appliedDiffs: [
    { path: 'first.md', oldText: 'previous', newText: 'first edit' },
    { path: '第二.md', oldText: null, newText: 'second edit' },
  ] }] })
  const first = await p.until(/\+ first edit/u)
  assert.match(first, /- previous/u)
  assert.match(first, /第二\.md/u)
  p.view.handleInput('\x1b[B')
  assert.match(await p.until(/second edit/u, 38), /第二\.md/u)
  assert.match(p.render(32), /Esc close/u)
  p.view.handleInput('\r')
  assert.doesNotMatch(p.render(), /first\.md/u)
  p.view.handleInput('\t')
  await p.until(/latest copy/u)
  writeFileSync(join(cwd, '第二.md'), 'updated copy\n')
  p.view.handleInput('r')
  await p.until(/updated copy/u)
  p.view.handleInput('\x1b')
  assert.equal(p.closed, false)
  const split = p.render()
  const row = split.split('\n').findIndex(line => line.includes('❯') && line.includes('第二.md'))
  assert.ok(row > 0)
  assert.equal(p.view.handlePointer({ action: 'press', modifier: 'super', column: 9, row }), true)
  assert.doesNotMatch((await p.until(/updated copy/u)), /first\.md/u)
  p.view.handleInput('q')
  assert.ok(p.closed)
})

test('document preview jumps to the requested source line and scrolls with keys and wheel', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'dsh-preview-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  writeFileSync(join(cwd, 'docs.md'), Array.from({ length: 90 }, (_, i) => '内容-' + (i + 1)).join('\n'))
  const p = panel({ cwd, source: { path: 'docs.md', line: 64 } }, 12)
  const text = await p.until(/内容-64/u, 32)
  assert.doesNotMatch(text, /内容-1\b/u)
  p.view.handleInput('\x1b[H')
  assert.match(p.render(32), /内容-1\b/u)
  p.view.handlePointer({ action: 'down', column: 10, row: 4 })
  assert.doesNotMatch(p.render(32), /内容-1\b/u)
  p.view.handleInput('\x1b[F')
  assert.match(p.render(32), /内容-90/u)
  p.view.handleInput('\x1b[5~')
  assert.doesNotMatch(p.render(32), /内容-90/u)
  p.view.handleInput('\x1b[6~')
  assert.match(p.render(32), /内容-90/u)
  p.view.handleInput('\x1b')
  assert.ok(p.closed)
})

test('Markdown can switch to numbered source and follow a relative link without losing the first document', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'dsh-preview-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  mkdirSync(join(cwd, 'docs'))
  writeFileSync(join(cwd, 'docs', 'guide.md'), '# Instructions\n\nRead [details](example%20code.ts#L28).\n')
  writeFileSync(join(cwd, 'docs', 'example code.ts'), 'before\n'.repeat(27) + 'const value = 42\n')
  const p = panel({ cwd, source: { path: 'docs/guide.md' } })
  const page = await p.until(/Instructions/u)
  assert.doesNotMatch(page, /# Instructions/u)
  assert.match(page, /m File/u)
  p.view.handleInput('m')
  assert.match(p.render(), /1 │ # Instructions/u)
  p.view.handleInput('m')
  const lines = p.render().split('\n')
  const row = lines.findIndex(line => line.includes('details'))
  const column = lines[row]!.indexOf('details')
  assert.ok(p.view.handlePointer({ action: 'press', row, column, modifier: 'super' }))
  await p.until(/28 › const value = 42/u)
  p.view.handleInput('\x1b')
  assert.doesNotMatch(await p.until(/Instructions/u), /# Instructions/u)
  assert.equal(p.closed, false)
  p.view.handleInput('\x1b')
  assert.equal(p.closed, true)
})

test('late patch results cannot replace a different file or paint a closed overlay', async () => {
  const first = Promise.withResolvers<string>()
  const second = Promise.withResolvers<string>()
  const p = panel({ source: 'git', runner: async args => {
    const stdout = args[0] === 'rev-parse' ? '/repo\n'
      : args[0] === 'status' ? '## main\0 M a.md\0 M b.md\0'
      : args.at(-1) === 'a.md' ? await first.promise : await second.promise
    return { code: 0, stdout, stderr: '' }
  } })
  await p.until(/a\.md/u)
  p.view.handleInput('\x1b[B')
  first.resolve('+stale patch')
  second.resolve('+active patch')
  assert.doesNotMatch(await p.until(/active patch/u), /stale patch/u)
  p.view.handleInput('r')
  p.view.handleInput('\x03')
  const count = p.invalidations
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(p.invalidations, count)
})

test('a click selects a file, a drag preserves the selection, and Git scopes and names remain distinct', async () => {
  const p = panel({ source: 'git', runner: async args => {
    const stdout = args[0] === 'rev-parse' ? '/repo\n'
      : args[0] === 'status' ? '## main\0MM very/long/path/in/the/source/one.ts\0 M two.ts\0'
      : args.includes('--cached') ? '+first patch' : '+working copy'
    return { code: 0, stdout, stderr: '' }
  } })
  const first = await p.until(/first patch/u)
  assert.match(first, /Staged · 1/u)
  assert.match(first, /Unstaged · 2/u)
  assert.ok(first.split('\n').some(line => line.includes('❯') && line.includes('one.ts')))
  const row = first.split('\n').findIndex(line => line.includes('two.ts'))
  const send = (action: 'press' | 'drag' | 'release' | 'up') => p.view.handlePointer({ action, row, column: 8 })
  send('press')
  send('drag')
  send('release')
  assert.match(p.render(), /first patch/u)
  send('press')
  send('release')
  await p.until(/working copy/u)
  assert.match(p.render(), /3\/3/u)
  send('up')
  assert.match(p.render(), /2\/3/u)
})

test('switching to the file opens around the first changed source line', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'dsh-preview-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  writeFileSync(join(cwd, 'a.ts'), 'early\n'.repeat(80) + 'new value\n' + 'later\n'.repeat(80))
  const p = panel({ cwd, source: 'git', runner: async args => {
    const stdout = args[0] === 'rev-parse' ? cwd
      : args[0] === 'status' ? '## main\0 M a.ts\0'
      : 'diff --git a/a.ts b/a.ts\nindex aa..bb 100644\n--- a/a.ts\n+++ b/a.ts\n@@ -80,2 +80,2 @@\n early\n-old\n+new value\n'
    return { code: 0, stdout, stderr: '' }
  } })
  const patch = await p.until(/\+new value/u)
  assert.match(patch, /\+1 −1/u)
  assert.doesNotMatch(patch, /diff --git/u)
  p.view.handleInput('\t')
  await p.until(/81 › new value/u)
})

test('empty, unavailable and non-repository states stay readable in a small Chinese terminal', async () => {
  setLocale('zh')
  try {
    await panel({}, 9).until(/没有已完成/u, 34)
    await panel({ source: { path: 'missing' } }).until(/文件不可读/u)
    await panel({ source: 'changes', cwd: tmpdir(), runner: async () => ({ code: 128, stdout: '', stderr: 'not a git repository' }) })
      .until(/没有已完成/u)
  } finally {
    setLocale('en')
  }
})

test('the embedded preview owns its panel size without a dialog frame', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'dsh-preview-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  writeFileSync(join(cwd, 'a.md'), 'first line\nsecond line\n')
  const p = panel({ cwd, source: { path: 'a.md' }, cards: [] })
  await p.until(/first line/u, 32)
  const lines = p.view.render(32, 9)
  assert.equal(lines.length, 9)
  for (const line of lines) assert.equal(visibleWidth(line), 32)
  const page = lines.map(stripAnsi).join('\n')
  assert.doesNotMatch(page, /[╭╮╰╯]/u)
  assert.match(page, /a\.md/u)
  assert.match(page, /first line/u)
})

test('task previews label edges from the completed task cards only', async () => {
  const p = panel({ source: 'task', cards: [{ appliedDiffs: [
    { path: 'task.ts', oldText: 'old', newText: 'new' },
  ] }] })
  const text = await p.until(/\+ new/u)
  assert.match(text, /Task edits/u)
  assert.match(text, /task\.ts/u)
})
