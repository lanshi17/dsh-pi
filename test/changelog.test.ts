/**
 * `/changelog`: finding, parsing and selecting release sections.
 * @module dsh-pi/test/changelog
 */

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { findChangelog, parseChangelog, readChangelog, selectChangelog } from '../src/terminal/chat/commands/changelog.ts'

const SAMPLE = `# Changelog

intro line

## 0.3.0

- third

## 0.2.0

- second

## 0.1.0

- first
`

test('parseChangelog splits releases and ignores the preamble', () => {
  const sections = parseChangelog(SAMPLE)
  assert.deepEqual(sections.map(section => section.title), ['0.3.0', '0.2.0', '0.1.0'])
  assert.deepEqual(sections[0]?.lines, ['- third'])
  assert.deepEqual(parseChangelog('no headings'), [])
})

test('selectChangelog takes the requested count', () => {
  const sections = parseChangelog(SAMPLE)
  assert.deepEqual(selectChangelog(sections, { last: 1 }).map(section => section.title), ['0.3.0'])
  assert.deepEqual(selectChangelog(sections, { last: 99 }).map(section => section.title), ['0.3.0', '0.2.0', '0.1.0'])
  assert.deepEqual(selectChangelog(sections, { full: true }).length, 3)
})

test('findChangelog walks up and readChangelog renders rows', t => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-changelog-'))
  t.after(() => { rmSync(root, { recursive: true, force: true }) })
  const nested = join(root, 'a', 'b')
  mkdirSync(nested, { recursive: true })
  assert.equal(findChangelog(nested), undefined)
  writeFileSync(join(root, 'CHANGELOG.md'), SAMPLE)
  assert.equal(findChangelog(nested), join(root, 'CHANGELOG.md'))
  const result = readChangelog([nested], { last: 1 })
  assert.equal(result?.releases, 1)
  assert.match(result!.rows.map(row => row.text).join('\n'), /0\.3\.0/u)
  assert.match(result!.rows.map(row => row.text).join('\n'), /third/u)
  assert.equal(readChangelog([join(root, 'a', 'b', 'missing')], { full: true })?.releases, 3)
})
