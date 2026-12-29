import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { resolveConfig } from '../src/shared/config/config.js'
import {
  addMemory,
  loadMemory,
  memoryFilePath,
  searchMemory,
} from '../src/tools/memory/memory.js'
import {
  LOCAL_EMBEDDING_DIM,
  LOCAL_EMBEDDING_MODEL,
  localEmbedding,
  vectorSearchMemory,
} from '../src/tools/memory/memory-vectors.js'
import { createMemoryTool } from '../src/tools/memory/memory-tool.js'

function fixture(t: TestContext, input: Record<string, unknown> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-memory-vectors-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const config = resolveConfig({
    projectMemoryPath: join(root, 'project-memory.jsonl'),
    userMemoryPath: join(root, 'user-memory.jsonl'),
    ...input,
  })
  return { root, config }
}

function cachePath(config: ReturnType<typeof resolveConfig>, root: string): string {
  const file = memoryFilePath('project', config, root)
  return `${file}.vectors.json`
}

test('local embedding is deterministic, normalized and separates unrelated text', () => {
  const first = localEmbedding('Deploy uses pnpm workspaces')
  assert.deepEqual(first, localEmbedding('deploy uses pnpm workspaces'))
  assert.equal(first.length, LOCAL_EMBEDDING_DIM)
  assert.ok(Math.abs(first.reduce((total, value) => total + value * value, 0) - 1) < 1e-9)
  const unrelated = localEmbedding('Prefer terse final answers')
  const cosine = first.reduce((total, value, at) => total + value * (unrelated[at] ?? 0), 0)
  assert.ok(Math.abs(cosine) < 0.2, `unrelated cosine ${cosine}`)
  assert.deepEqual(localEmbedding(''), new Array(LOCAL_EMBEDDING_DIM).fill(0))
})

test('searchMemory adds semantic-only matches without duplicating exact ones', t => {
  const { root, config } = fixture(t)
  addMemory('project', 'Deployment uses pnpm workspaces', config, root)
  addMemory('project', 'Prefer pnpm for package installs', config, root)
  addMemory('project', 'Prefer terse final answers', config, root)
  addMemory('project', 'Tests run with bun test', config, root)
  const set = loadMemory(config, root)
  const result = searchMemory(set, 'pnpm workspaces', config)
  assert.equal(typeof result, 'string')
  assert.match(String(result), /Deployment uses pnpm workspaces/u)
  assert.equal(String(result).split('Deployment uses pnpm workspaces').length, 2, 'an exact hit never repeats as related')
  const hybrid = searchMemory(set, 'deployment pnpm', config)
  assert.match(String(hybrid), /1 match for "deployment pnpm":/u)
  assert.match(String(hybrid), /Semantically related \(local-hash-v1\):/u)
  assert.match(String(hybrid), /Prefer pnpm for package installs/u)
  assert.match(String(hybrid), /similarity \d\.\d\d/u)
  assert.equal(String(hybrid).split('Deployment uses pnpm workspaces').length, 2, 'exact rows appear once')
  const fuzzy = searchMemory(set, 'deploymnt pnpm', config)
  assert.match(String(fuzzy), /No exact matches for "deploymnt pnpm"; semantically related memory:/u)
  assert.match(String(fuzzy), /Deployment uses pnpm workspaces/u)
  const none = searchMemory(set, 'zzzzxxxxyyyy qqqq9999', config)
  assert.equal(String(none), 'No memory matches "zzzzxxxxyyyy qqqq9999".')
})

test('the derived vector cache is content-addressed and rebuilds when model metadata changes', t => {
  const { root, config } = fixture(t)
  addMemory('project', 'Cache me across searches', config, root)
  const set = loadMemory(config, root)
  searchMemory(set, 'cache', config)
  const file = cachePath(config, root)
  assert.equal(existsSync(file), true)
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as { version: number; model: string; dim: number; vectors: Record<string, unknown> }
  assert.equal(parsed.version, 1)
  assert.equal(parsed.model, LOCAL_EMBEDDING_MODEL)
  assert.equal(parsed.dim, LOCAL_EMBEDDING_DIM)
  const hash = createHash('sha256').update('Cache me across searches').digest('hex')
  assert.deepEqual(Object.keys(parsed.vectors), [hash])

  writeFileSync(file, JSON.stringify({ version: 1, model: 'old-model', dim: 7, vectors: { bogus: [1, 2, 3] } }), 'utf8')
  const rebuilt = searchMemory(set, 'cache', config)
  assert.equal(typeof rebuilt, 'string')
  const after = JSON.parse(readFileSync(file, 'utf8')) as { model: string; dim: number; vectors: Record<string, unknown> }
  assert.equal(after.model, LOCAL_EMBEDDING_MODEL)
  assert.equal(after.dim, LOCAL_EMBEDDING_DIM)
  assert.deepEqual(Object.keys(after.vectors), [hash])
})

test('memoryEmbeddingProvider off keeps lexical-only search and dsh_memory search works with runtime embeddings', async t => {
  const requests: Array<{ url: string; body: { model: string; input: string[] }; auth: string | null }> = []
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { model: string; input: string[] }
    const headers = new Headers(init?.headers)
    requests.push({ url: String(input), body, auth: headers.get('Authorization') })
    const data = body.input.map((text, index) => ({
      index,
      embedding: text.includes('pnpm') ? [1, 0, 0] : text.includes('terse') ? [0.95, 0.3122498999, 0] : [0, 0, 1],
    }))
    return new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  const { root, config } = fixture(t, {
    memoryEmbeddingProvider: 'remote',
    memoryEmbeddingEndpoint: 'https://embeddings.example/v1/embeddings',
    memoryEmbeddingModel: 'test-embed',
    memoryEmbeddingApiKeyEnv: 'EMBED_KEY',
    memoryEmbeddingMinScore: 0.9,
  })
  addMemory('project', 'Deploy uses pnpm workspaces', config, root)
  addMemory('project', 'Prefer terse final answers', config, root)
  const tool = createMemoryTool(config, () => root, {
    fetch: fakeFetch,
    resolveKey: ref => ref === 'EMBED_KEY' ? 'secret-value' : undefined,
  })
  const searched = await tool.execute({ action: 'search', query: 'pnpm workspaces' }, {})
  const text = String(searched)
  assert.match(text, /1 match for "pnpm workspaces":/u)
  assert.match(text, /Semantically related \(test-embed\):/u)
  assert.match(text, /Prefer terse final answers/u)
  assert.equal(requests.every(request => request.url === 'https://embeddings.example/v1/embeddings'), true)
  assert.equal(requests.every(request => request.body.model === 'test-embed'), true)
  assert.equal(requests.some(request => request.body.input.includes('Deploy uses pnpm workspaces')), true)
  assert.equal(requests.some(request => request.auth === 'Bearer secret-value'), true)
  const file = cachePath(config, root)
  const cache = JSON.parse(readFileSync(file, 'utf8')) as { model: string; dim: number; vectors: Record<string, unknown> }
  assert.equal(cache.model, 'remote:test-embed@https://embeddings.example/v1/embeddings')
  assert.equal(cache.dim, 3)
  assert.equal(Object.keys(cache.vectors).length, 2)

  const off = fixture(t, { memoryEmbeddingProvider: 'off' })
  addMemory('project', 'Deploy uses pnpm workspaces', off.config, off.root)
  const offSet = loadMemory(off.config, off.root)
  const lexical = searchMemory(offSet, 'pnpm', off.config)
  assert.equal(typeof lexical, 'string')
  assert.equal(String(lexical).includes('Semantically related'), false)
  assert.equal(vectorSearchMemory(loadMemory(off.config, off.root).all, 'pnpm', off.config), undefined)
})

test('remote configuration mistakes degrade to a visible warning and local output stays unchanged', async t => {
  const { root, config } = fixture(t, {
    memoryEmbeddingProvider: 'remote',
    memoryEmbeddingEndpoint: 'http://embeddings.example/v1/embeddings',
    memoryEmbeddingModel: 'test-embed',
  })
  addMemory('project', 'Deploy uses pnpm workspaces', config, root)
  const set = loadMemory(config, root)
  const result = await Promise.resolve(searchMemory(set, 'pnpm', config))
  assert.match(result, /1 match for "pnpm":/u)
  assert.match(result, /Vector search unavailable: .*HTTPS or loopback HTTP/u)
  const plain = fixture(t)
  addMemory('project', 'Deploy uses pnpm workspaces', plain.config, plain.root)
  const local = searchMemory(loadMemory(plain.config, plain.root), 'pnpm', plain.config)
  assert.match(String(local), /1 match for "pnpm":/u)
  assert.equal(String(local).includes('Vector search unavailable'), false)
})
