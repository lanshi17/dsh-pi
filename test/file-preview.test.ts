import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { Markdown, visibleWidth } from '#omp-tui'
import { parseFileLocation, pathAtColumn, pathAtPosition, readPreviewFile, PREVIEW_BYTES } from '../src/terminal/chat/file-preview.ts'
import { createPalette, markdownTheme } from '../src/terminal/components/theme.ts'
import { stripAnsi } from '../src/terminal/components/text.ts'

test('paths are picked by terminal cell across styles, wide characters, mentions and punctuation', () => {
  const prefix = '修复了 🧪：'
  const line = prefix + '\x1b[31msrc/文\x1b[0m件.ts:42:3，见 @"docs/my guide.md"。'
  const start = visibleWidth(prefix)
  for (const offset of [0, 4, 5, 7, 12, 14]) {
    assert.deepEqual(pathAtColumn(line, start + offset), { path: 'src/文件.ts', line: 42 })
  }
  assert.equal(pathAtColumn(line, start - 1), undefined)
  assert.equal(pathAtColumn(line, start + 16), undefined)
  assert.deepEqual(pathAtColumn(line, visibleWidth(line) - 6), { path: 'docs/my guide.md' })
  assert.deepEqual(pathAtColumn('see (README.md#L19-L21).', 9), { path: 'README.md', line: 19 })
  assert.deepEqual(pathAtColumn(' @src/index.ts and docs/a.md', 5), { path: 'src/index.ts' })
  assert.deepEqual(pathAtColumn('File: ./Makefile', 11), { path: './Makefile' })
  assert.deepEqual(pathAtColumn(' dsh > see guide.md:64▏  ', 14), { path: 'guide.md', line: 64 })
  assert.equal(pathAtColumn('No file here', 5), undefined)
  assert.equal(pathAtColumn('No file here', 0), undefined)
  assert.deepEqual(pathAtColumn('read Makefile', 6), { path: 'Makefile' })
  assert.deepEqual(pathAtColumn('see src/routes/(main)/[slug]/page.tsx:4', 26), { path: 'src/routes/(main)/[slug]/page.tsx', line: 4 })
  assert.equal(pathAtColumn('a.ts', 4), undefined)
  assert.equal(pathAtColumn('a.ts', -1), undefined)
})

test('rendered Markdown preserves the full local destination across code styles and link labels', () => {
  for (const flavor of ['ansi', 'nord'] as const) {
    const palette = createPalette(true, 'dark', flavor)
    const click = (source: string, needle: string) => {
      const [row] = new Markdown(source, 0, 0, markdownTheme(palette)).render(100)
      const text = stripAnsi(row!)
      const at = text.indexOf(needle)
      assert.notEqual(at, -1, text)
      return pathAtColumn(row!, visibleWidth(text.slice(0, at)), palette)
    }
    const path = '项目/中文 文档.md'
    for (const word of ['项目', '文档']) {
      assert.deepEqual(click('请看`' + path + '`:42。', word), { path, line: 42 })
    }
    for (const word of ['使用说明', 'guide']) {
      assert.deepEqual(click('阅读 [使用说明](./docs/my%20guide.md#L4)', word), { path: './docs/my guide.md', line: 4 })
    }
    assert.equal(click('参考 [remote.md](https://example.org/page)', 'remote.md'), undefined)
    assert.deepEqual(click('`cat src/input.ts`', 'input'), { path: 'src/input.ts' })
  }
})

test('local Markdown destinations and OSC 8 links resolve without activating remote schemes', () => {
  const osc = '\x1b]8;;docs/a%20b.md#L3\x07\x1b[4m说明\x1b[24m\x1b]8;;\x1b\\'
  assert.deepEqual(pathAtColumn(osc + ' test.ts', 3), { path: 'docs/a b.md', line: 3 })
  assert.deepEqual(pathAtColumn(osc + ' test.ts', 7), { path: 'test.ts' })
  assert.deepEqual(pathAtColumn('[Guide](./docs/a.md)', 3), { path: './docs/a.md' })
  assert.deepEqual(pathAtColumn('[Guide](./docs/a.md#read-this)', 3), { path: './docs/a.md' })
  assert.deepEqual(parseFileLocation('"a b.md":3'), { path: 'a b.md', line: 3 })
  assert.deepEqual(parseFileLocation('  src/example.ts:8:4  '), { path: 'src/example.ts', line: 8 })
  const path = join(tmpdir(), 'a b.md')
  assert.deepEqual(parseFileLocation(pathToFileURL(path).href + '#L7'), { path, line: 7 })
  for (const bad of ['', 'https://site.org/file.md', 'file://other/dir/a.md', '//remote/file.md', 'bad\nfile', 'data:test']) {
    assert.equal(parseFileLocation(bad), undefined)
  }
  assert.equal(pathAtColumn('https://example.org/name.ts', 20), undefined)
  assert.equal(pathAtColumn('\x1b]8;;https://example.org\x07a.ts\x1b]8;;\x07', 1), undefined)
})

test('clicking any visible part of a hard-wrapped path recovers its line reference', () => {
  const palette = createPalette(true)
  const width = 22
  const path = 'src/very/long/long/path/to/the/files/中文文档.ts'
  for (const delimiter of ['', '\x60']) {
    const document = '请看 ' + delimiter + path + ':231' + delimiter + ' foo'
    const rows = new Markdown(document, 0, 0, markdownTheme(palette)).render(width)
    assert.equal(rows.length, 4)
    for (const row of [1, 2, 3]) {
      assert.deepEqual(pathAtPosition(i => rows[i], row, 1, width, palette), { path, line: 231 })
    }
    assert.equal(pathAtPosition(i => rows[i], 0, 1, width, palette), undefined)
    assert.equal(pathAtPosition(i => rows[i], 12, 0, width, palette), undefined)
    assert.equal(pathAtPosition(i => rows[i], 2, width - 1, width, palette), undefined)
  }
})

test('document reads are bounded, UTF-8 only and stay inside the root through symlinks', async t => {
  const temp = mkdtempSync(join(tmpdir(), 'dsh-preview-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const root = join(temp, 'repo')
  mkdirSync(root)
  writeFileSync(join(root, 'example.txt'), '你好\r\n\tok\x1b[2J\r\n')
  const document = await readPreviewFile(root, 'example.txt')
  assert.deepEqual(document, { lines: ['你好', '    ok\\x1b[2J'], truncated: false })
  writeFileSync(join(root, 'large.txt'), 'x'.repeat(PREVIEW_BYTES - 1) + '中文')
  const limited = await readPreviewFile(root, 'large.txt')
  assert.equal(limited.truncated, true)
  assert.doesNotMatch(limited.lines.join(''), /\uFFFD/u)
  writeFileSync(join(root, 'empty.txt'), '')
  assert.deepEqual((await readPreviewFile(root, 'empty.txt')).lines, [])
  for (const data of [Buffer.from([0x61, 0x00, 0x62]), Buffer.from([0xfe, 0xff])]) {
    writeFileSync(join(root, 'bin'), data)
    await assert.rejects(readPreviewFile(root, 'bin'), /binary|UTF-8/iu)
  }
  writeFileSync(join(temp, 'outside.txt'), 'hidden')
  symlinkSync('..', join(root, 'outside'), 'dir')
  for (const bad of ['.', '../outside.txt', 'outside/outside.txt', 'missing.md']) {
    await assert.rejects(readPreviewFile(root, bad))
  }
})
