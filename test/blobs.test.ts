import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import {
  BLOB_THRESHOLD_BYTES,
  blobStats,
  collectBlobRefs,
  externalizeJsonStrings,
  hydrateBlobRefs,
  isBlobRef,
  listBlobs,
  readBlobText,
  removeBlob,
  writeBlobText,
} from '../src/blobs.js'

function home(t: TestContext): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-blobs-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

test('writes, deduplicates and reads content-addressed blobs', t => {
  const root = home(t)
  const text = 'large payload\n'.repeat(2000)
  const bytes = Buffer.byteLength(text, 'utf8')
  const hash = createHash('sha256').update(text, 'utf8').digest('hex')
  const ref = writeBlobText(text, root)
  assert.equal(ref.$dshBlob, hash)
  assert.equal(ref.bytes, bytes)
  assert.equal(isBlobRef(ref), true)
  const file = join(root, 'blobs', hash.slice(0, 2), hash)
  assert.equal(readFileSync(file, 'utf8'), text)
  assert.equal(statSync(file).mode & 0o077, 0)
  assert.deepEqual(writeBlobText(text, root), ref)
  assert.deepEqual(listBlobs(root), [{ hash, bytes }])
  assert.deepEqual(blobStats(root), { count: 1, bytes })
  assert.equal(readBlobText(ref, root), text)
  assert.equal(removeBlob(hash, root), true)
  assert.equal(removeBlob(hash, root), false)
  assert.deepEqual(listBlobs(root), [])
})

test('missing and corrupt blobs are refused rather than silently truncated', t => {
  const root = home(t)
  const text = 'x'.repeat(BLOB_THRESHOLD_BYTES + 1)
  const ref = writeBlobText(text, root)
  const file = join(root, 'blobs', ref.$dshBlob.slice(0, 2), ref.$dshBlob)
  writeFileSync(file, 'tampered')
  assert.throws(() => readBlobText(ref, root), /corrupt/u)
  rmSync(file)
  assert.throws(() => readBlobText(ref, root), /missing or unreadable/u)
})

test('only long well-formed JSON strings externalize and hydrate losslessly', t => {
  const root = home(t)
  const exact = 'y'.repeat(BLOB_THRESHOLD_BYTES)
  const over = 'z'.repeat(BLOB_THRESHOLD_BYTES + 1)
  const surrogate = '\ud800' + 's'.repeat(BLOB_THRESHOLD_BYTES)
  const value = { exact, over, surrogate, nested: [{ text: over }, 7, null, true], short: 'ok' }
  const encoded = externalizeJsonStrings(value, root) as Record<string, unknown>
  assert.equal(encoded.exact, exact)
  assert.equal(encoded.surrogate, surrogate, 'unpaired surrogates cannot round-trip through UTF-8 blobs')
  assert.equal(encoded.short, 'ok')
  assert.equal(isBlobRef(encoded.over), true)
  const nested = (encoded.nested as Array<Record<string, unknown>>)[0]
  assert.equal(isBlobRef(nested?.text), true)
  const refs = new Set<string>()
  collectBlobRefs(encoded, refs)
  assert.deepEqual([...refs], [(encoded.over as { $dshBlob: string }).$dshBlob])
  assert.deepEqual(hydrateBlobRefs(encoded, root), value)
})
