/**
 * Markdown image references: standalone lines, local-only paths, size caps and
 * the terminal-ready payload.
 * @module dsh-pi/test/images
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { homeDirectory } from '../src/shared/text/utils.ts'
import { imageLine, readLocalImage, resolveImagePath, splitImages } from '../src/terminal/core/images.ts'

// 1x1 transparent PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

test('only standalone local image lines are references', () => {
  assert.deepEqual(imageLine('![dot](dot.png)'), { alt: 'dot', path: 'dot.png' })
  assert.deepEqual(imageLine('  ![a](~/x/y.webp "title")  '), { alt: 'a', path: '~/x/y.webp' })
  assert.equal(imageLine('![remote](https://example.com/a.png)'), undefined)
  assert.equal(imageLine('text ![inline](a.png)'), undefined)
  assert.equal(imageLine('[link](a.png)'), undefined)
})

test('splitting keeps prose segments around images', () => {
  const parts = splitImages('before\n![dot](dot.png)\nafter')
  assert.deepEqual(parts.map(part => part.kind), ['markdown', 'image', 'markdown'])
  assert.equal(parts[1]?.ref?.path, 'dot.png')
  assert.equal(parts[2]?.text, 'after')
})

test('paths resolve against the workspace and home', () => {
  assert.equal(resolveImagePath('a.png', '/work'), '/work/a.png')
  assert.equal(resolveImagePath('/abs/a.png', '/work'), '/abs/a.png')
  assert.equal(resolveImagePath('~/a.png', '/work'), resolve(homeDirectory(), 'a.png'))
})

test('local images load with a mime type and respect the size cap', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-image-'))
  try {
    const file = join(dir, 'dot.png')
    writeFileSync(file, PNG)
    const loaded = readLocalImage('dot.png', dir)
    assert.equal(loaded?.mime, 'image/png')
    assert.equal(loaded?.bytes, PNG.length)
    assert.equal(Buffer.from(loaded?.base64 ?? '', 'base64').equals(PNG), true)
    assert.equal(readLocalImage('dot.png', dir, 10), undefined, 'oversize is refused')
    assert.equal(readLocalImage('missing.png', dir), undefined)
    writeFileSync(join(dir, 'note.txt'), 'x')
    assert.equal(readLocalImage('note.txt', dir), undefined, 'unsupported extensions are refused')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
