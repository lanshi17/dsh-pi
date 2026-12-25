/**
 * Session pin store: tolerant reads, atomic writes, toggling, caps and the
 * pinned-first ordering the resume picker applies.
 * @module dsh-pi/test/pins
 */

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  MAX_PINNED_SESSIONS,
  isPinnableId,
  normalizePinnedIds,
  orderPinnedFirst,
  pinSession,
  pinsFilePath,
  readPins,
  unpinSession,
  writePins,
} from '../src/terminal/chat/workspace/pins.ts'

function tempStore(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-pins-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  mkdirSync(join(dir, 'nested'), { recursive: true })
  return join(dir, 'nested', 'pins.json')
}

test('isPinnableId accepts bounded ids without whitespace or controls', () => {
  assert.equal(isPinnableId('sess_01ABC'), true)
  assert.equal(isPinnableId('x'.repeat(200)), true)
  assert.equal(isPinnableId(''), false)
  assert.equal(isPinnableId('x'.repeat(201)), false)
  assert.equal(isPinnableId('two words'), false)
  assert.equal(isPinnableId('line\nbreak'), false)
  assert.equal(isPinnableId('nul\u0000byte'), false)
})

test('normalizePinnedIds trims, deduplicates and caps', () => {
  assert.deepEqual(normalizePinnedIds({ pinned: [' a ', 'b', 'a', 7, '', 'c d'] }), ['a', 'b'])
  assert.deepEqual(normalizePinnedIds(['x', 'x', 'y']), ['x', 'y'])
  assert.deepEqual(normalizePinnedIds({ other: ['x'] }), [])
  assert.deepEqual(normalizePinnedIds(null), [])
  const many = Array.from({ length: MAX_PINNED_SESSIONS + 10 }, (_, index) => `id-${String(index)}`)
  assert.equal(normalizePinnedIds(many).length, MAX_PINNED_SESSIONS)
})

test('readPins tolerates a missing or corrupt store', t => {
  const file = tempStore(t)
  assert.deepEqual(readPins(file), [])
  writeFileSync(file, '{not json', 'utf8')
  assert.deepEqual(readPins(file), [])
  writeFileSync(file, JSON.stringify({ pinned: ['kept', 'also'] }), 'utf8')
  assert.deepEqual(readPins(file), ['kept', 'also'])
  writeFileSync(file, JSON.stringify(['bare', 'array']), 'utf8')
  assert.deepEqual(readPins(file), ['bare', 'array'])
})

test('writePins round-trips through an atomic replacement', t => {
  const file = tempStore(t)
  writePins(file, ['one', 'two'])
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as { version: number, pinned: string[] }
  assert.equal(parsed.version, 1)
  assert.deepEqual(parsed.pinned, ['one', 'two'])
  assert.deepEqual(readPins(file), ['one', 'two'])
})

test('pinSession prepends once and reports whether it changed', t => {
  const file = tempStore(t)
  assert.equal(pinSession(file, 'first'), true)
  assert.equal(pinSession(file, 'second'), true)
  assert.equal(pinSession(file, 'first'), false)
  assert.deepEqual(readPins(file), ['second', 'first'])
})

test('pinSession refuses an invalid id before touching the store', t => {
  const file = tempStore(t)
  assert.throws(() => pinSession(file, 'bad id'), /Invalid session id/u)
  assert.deepEqual(readPins(file), [])
})

test('pinSession keeps the newest pins when the cap is reached', t => {
  const file = tempStore(t)
  for (let index = 0; index < MAX_PINNED_SESSIONS + 5; index += 1) pinSession(file, `id-${String(index)}`)
  const pins = readPins(file)
  assert.equal(pins.length, MAX_PINNED_SESSIONS)
  assert.equal(pins[0], `id-${String(MAX_PINNED_SESSIONS + 4)}`)
  assert.equal(pins.at(-1), 'id-5')
})

test('unpinSession removes one entry and reports whether it changed', t => {
  const file = tempStore(t)
  writePins(file, ['a', 'b', 'c'])
  assert.equal(unpinSession(file, 'b'), true)
  assert.deepEqual(readPins(file), ['a', 'c'])
  assert.equal(unpinSession(file, 'b'), false)
})

test('orderPinnedFirst is a stable partition', () => {
  const items = ['a', 'b', 'c', 'd']
  assert.deepEqual(orderPinnedFirst(items, item => item === 'c' || item === 'a'), ['a', 'c', 'b', 'd'])
  assert.deepEqual(orderPinnedFirst(items, () => false), ['a', 'b', 'c', 'd'])
})

test('pinsFilePath lives beside the user settings', () => {
  assert.equal(pinsFilePath('/home/person'), join('/home/person', '.dsh-pi', 'pins.json'))
})
