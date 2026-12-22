import assert from 'node:assert/strict'
import { test } from 'node:test'
import { legacySessionCompression } from '../src/sqlite-sessions.ts'

test('legacy JSONL import detects plain, zstd and v0 roots and refuses mixed encodings', () => {
  assert.equal(legacySessionCompression(['proj/session.v4.jsonl']), 'none')
  assert.equal(legacySessionCompression(['proj/session.jsonl']), 'none')
  assert.equal(legacySessionCompression(['proj/session.v4.jsonl.zstd']), 'zstd')
  assert.equal(legacySessionCompression(['proj/session.jsonl.zstd']), 'zstd')
  assert.equal(legacySessionCompression(['proj/notes.jsonl']), 'zstd')
  assert.throws(() => legacySessionCompression(['a/session.v4.jsonl', 'b/session.v4.jsonl.zstd']), /mixes plain and zstd/u)
})
