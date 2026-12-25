import assert from 'node:assert/strict'
import { once } from 'node:events'
import { deflateRawSync } from 'node:zlib'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { resolveConfig } from '../src/shared/config/config.js'
import { apply } from '../src/app/index.js'
import { createOcrTool } from '../src/tools/ocr.js'
import {
  mineruEffectiveEndpoint,
  mineruKeyRef,
  paddleEffectiveEndpoint,
  paddleKeyRef,
} from '../src/shared/contracts/provider-options.js'
import { createFakeContext, createFakeHost } from './helpers.js'

const pdf = Buffer.from('%PDF-1.7\n% test')
const input = { path: 'report.pdf' }
const page = { index: 0, text: 'first', finish_reason: 'stop' }
const recognition = { purpose: 'text_recognition', page_count: 1, pages: [page] }

async function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-ocr-'))
  const cwd = join(dir, 'workspace')
  mkdirSync(cwd)
  writeFileSync(join(cwd, input.path), pdf)
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const requests: Request[] = []
  const reply: { status: number, data: unknown } = { status: 200, data: recognition }
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    requests.push(new Request(`http://localhost${req.url}`, {
      method: req.method, headers: req.headers as Record<string, string>, body: Buffer.concat(chunks),
    }))
    res.writeHead(reply.status, { 'content-type': 'application/json' })
    res.end(`\n\n${JSON.stringify(reply.data)}`)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close() })
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const services = {
    deepseekAuth: {
      routeKind: (route: string) => route === 'official' ? 'api-key' : undefined,
      authorize: async ({ destination }: { destination: { path: string } }) => ({
        endpoint: origin + destination.path, headers: { authorization: 'Bearer native-test' },
      }),
    },
    credentials: { resolve: async (name: string) => name === 'OCR_TEST_KEY' ? { value: 'external-test' } : undefined },
  }
  const ctx = createFakeContext(services).ctx
  const exec = (provider = 'official') => ({ agent: { session: { header: { cwd } }, model: { current: () => ({ provider }) } } })
  const config = { ocrProvider: 'auto' as const, ocrMineruEndpoint: `${origin}/file_parse`, ocrPaddleEndpoint: `${origin}/layout-parsing` }
  return { ctx, exec, config, cwd, requests, reply }
}

test('active native OCR wins, sends exactly two fields and preserves ordered text and truncation', async t => {
  const { ctx, exec, config, requests, reply } = await fixture(t)
  const marker = '<｜ref｜>标题<｜/ref｜><｜box｜>[[52, 40, 948, 96]]<｜/box｜>'
  reply.data = { ...recognition, page_count: 2, pages: [{ index: 1, text: marker, finish_reason: 'length' }, page] }
  const tool = createOcrTool(ctx, resolveConfig(config))
  const result = await tool.execute(input, exec())
  assert.equal(result, `DeepSeek OCR · text_recognition\nPage 1/2\nfirst\n\nPage 2/2 (incomplete: length)\n${marker}`)
  assert.deepEqual(tool.output.render(input, result), [{ type: 'text', text: result }])
  const request = requests[0]!
  assert.equal(new URL(request.url).pathname, '/v1/tools/ocr')
  assert.equal(request.headers.get('authorization'), 'Bearer native-test')
  const form = await request.formData()
  assert.deepEqual([...form.keys()].sort(), ['file', 'purpose'])
  assert.equal(form.get('purpose'), 'text_recognition')
  const file = form.get('file') as File
  assert.equal(file.name, input.path)
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), pdf)
})

function makeZip(name: string, text: string, method: 0 | 8): Buffer {
  const content = Buffer.from(text)
  const compressed = method === 8 ? deflateRawSync(content) : content
  const nameBytes = Buffer.from(name)
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt16LE(0x0800, 6)
  local.writeUInt16LE(method, 8)
  local.writeUInt32LE(0, 14)
  local.writeUInt32LE(compressed.length, 18)
  local.writeUInt32LE(content.length, 22)
  local.writeUInt16LE(nameBytes.length, 26)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE(20, 4)
  central.writeUInt16LE(20, 6)
  central.writeUInt16LE(0x0800, 8)
  central.writeUInt16LE(method, 10)
  central.writeUInt32LE(compressed.length, 20)
  central.writeUInt32LE(content.length, 24)
  central.writeUInt16LE(nameBytes.length, 28)
  const centralSize = 46 + nameBytes.length
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(1, 8)
  eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(centralSize, 12)
  eocd.writeUInt32LE(30 + nameBytes.length + compressed.length, 16)
  return Buffer.concat([local, nameBytes, compressed, central, nameBytes, eocd])
}

async function cloudFixture(t: TestContext, mode: 'precise' | 'agent', zipMethod: 0 | 8 = 8) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-mineru-'))
  const cwd = join(dir, 'workspace')
  mkdirSync(cwd)
  writeFileSync(join(cwd, input.path), pdf)
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const requests: Request[] = []
  const uploads: Buffer[] = []
  const state = {
    zipMethod,
    createError: false,
    pollFailed: false,
    pollPending: 0,
  }
  let origin = ''
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    requests.push(new Request(`http://localhost${req.url}`, {
      method: req.method, headers: req.headers as Record<string, string>, body,
    }))
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const json = (data: unknown) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    if (req.method === 'PUT' && url.pathname.startsWith('/upload/')) {
      uploads.push(body)
      res.writeHead(200)
      res.end()
      return
    }
    if (req.method === 'GET' && url.pathname === '/result.zip') {
      const zip = makeZip('full.md', '# Precise result\n', state.zipMethod)
      res.writeHead(200, { 'content-type': 'application/zip', 'content-length': String(zip.length) })
      res.end(zip)
      return
    }
    if (req.method === 'GET' && url.pathname === '/result.md') {
      res.writeHead(200, { 'content-type': 'text/markdown' })
      res.end('# Agent result\n')
      return
    }
    if (mode === 'precise') {
      if (req.method === 'POST' && url.pathname === '/api/v4/file-urls/batch') {
        if (state.createError) return json({ code: 'A0202', msg: 'Token error' })
        return json({ code: 0, msg: 'ok', data: { batch_id: 'batch-1', file_urls: [`${origin}/upload/batch-1`] } })
      }
      if (req.method === 'GET' && url.pathname === '/api/v4/extract-results/batch/batch-1') {
        if (state.pollFailed) {
          return json({ code: 0, msg: 'ok', data: { batch_id: 'batch-1', extract_result: [{ file_name: 'report.pdf', state: 'failed', err_msg: 'bad pdf', err_code: -60010 }] } })
        }
        if (state.pollPending > 0) {
          state.pollPending -= 1
          return json({ code: 0, msg: 'ok', data: { batch_id: 'batch-1', extract_result: [{ file_name: 'report.pdf', state: 'running', err_msg: '' }] } })
        }
        return json({ code: 0, msg: 'ok', data: { batch_id: 'batch-1', extract_result: [{ file_name: 'report.pdf', state: 'done', err_msg: '', full_zip_url: `${origin}/result.zip` }] } })
      }
    } else {
      if (req.method === 'POST' && url.pathname === '/api/v1/agent/parse/file') {
        if (state.createError) return json({ code: -30002, msg: 'unsupported' })
        return json({ code: 0, msg: 'ok', data: { task_id: 'agent-task-1', file_url: `${origin}/upload/agent-1` } })
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/agent/parse/agent-task-1') {
        return json({ code: 0, msg: 'ok', data: { task_id: 'agent-task-1', state: 'done', markdown_url: `${origin}/result.md` } })
      }
    }
    json({ code: 404, msg: 'not found' })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close() })
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const ctx = createFakeContext({
    credentials: { resolve: async (name: string) => name === 'OCR_TEST_KEY' ? { value: 'external-test' } : undefined },
  }).ctx
  const exec = () => ({ agent: { session: { header: { cwd } }, model: { current: () => ({ provider: 'other' }) } } })
  return { ctx, exec, cwd, origin, requests, uploads, state }
}

test('MinerU preset helpers resolve default endpoints, keyless agent mode, and key references', () => {
  assert.equal(mineruEffectiveEndpoint({ ocrMineruPreset: 'custom', ocrMineruEndpoint: '' }), '')
  assert.equal(mineruEffectiveEndpoint({ ocrMineruPreset: 'precise', ocrMineruEndpoint: '' }), 'https://mineru.net/api/v4/file-urls/batch')
  assert.equal(mineruEffectiveEndpoint({ ocrMineruPreset: 'agent', ocrMineruEndpoint: '' }), 'https://mineru.net/api/v1/agent/parse/file')
  assert.equal(mineruEffectiveEndpoint({ ocrMineruPreset: 'agent', ocrMineruEndpoint: 'https://gateway.example/parse' }), 'https://gateway.example/parse')
  assert.equal(mineruKeyRef({ ocrMineruPreset: 'custom', ocrMineruEndpoint: '', ocrMineruApiKeyEnv: '' }), '')
  assert.equal(mineruKeyRef({ ocrMineruPreset: 'custom', ocrMineruEndpoint: '', ocrMineruApiKeyEnv: 'CUSTOM_KEY' }), 'CUSTOM_KEY')
  assert.equal(mineruKeyRef({ ocrMineruPreset: 'precise', ocrMineruEndpoint: '', ocrMineruApiKeyEnv: '' }), 'MINERU_API_KEY')
  assert.equal(mineruKeyRef({ ocrMineruPreset: 'precise', ocrMineruEndpoint: '', ocrMineruApiKeyEnv: 'OTHER_KEY' }), 'OTHER_KEY')
  assert.equal(mineruKeyRef({ ocrMineruPreset: 'agent', ocrMineruEndpoint: '', ocrMineruApiKeyEnv: 'OTHER_KEY' }), '')
  assert.equal(paddleEffectiveEndpoint({ ocrPaddlePreset: 'custom', ocrPaddleEndpoint: '' }), '')
  assert.equal(paddleEffectiveEndpoint({ ocrPaddlePreset: 'cloud', ocrPaddleEndpoint: '' }), 'https://paddleocr.aistudio-app.com/api/v2/ocr/jobs')
  assert.equal(paddleEffectiveEndpoint({ ocrPaddlePreset: 'cloud', ocrPaddleEndpoint: 'https://gateway.example/jobs' }), 'https://gateway.example/jobs')
  assert.equal(paddleKeyRef({ ocrPaddlePreset: 'custom', ocrPaddleEndpoint: '', ocrPaddleApiKeyEnv: '' }), '')
  assert.equal(paddleKeyRef({ ocrPaddlePreset: 'custom', ocrPaddleEndpoint: '', ocrPaddleApiKeyEnv: 'CUSTOM_KEY' }), 'CUSTOM_KEY')
  assert.equal(paddleKeyRef({ ocrPaddlePreset: 'cloud', ocrPaddleEndpoint: '', ocrPaddleApiKeyEnv: '' }), 'PADDLEOCR_API_KEY')
  assert.equal(paddleKeyRef({ ocrPaddlePreset: 'cloud', ocrPaddleEndpoint: '', ocrPaddleApiKeyEnv: 'OTHER_KEY' }), 'OTHER_KEY')
})

test('MinerU precise preset uploads the file, polls the batch API, and extracts full.md from stored and deflated ZIPs', async t => {
  const { ctx, exec, origin, requests, uploads, state } = await cloudFixture(t, 'precise')
  const endpoint = `${origin}/api/v4/file-urls/batch`
  const tool = createOcrTool(ctx, resolveConfig({
    ocrProvider: 'mineru', ocrMineruPreset: 'precise', ocrMineruEndpoint: endpoint, ocrMineruApiKeyEnv: 'OCR_TEST_KEY',
  }))
  assert.equal(await tool.execute(input, exec()), 'MinerU OCR\n# Precise result\n')
  assert.deepEqual(requests.map(request => `${request.method} ${new URL(request.url).pathname}`), [
    'POST /api/v4/file-urls/batch',
    'PUT /upload/batch-1',
    'GET /api/v4/extract-results/batch/batch-1',
    'GET /result.zip',
  ])
  assert.equal(requests[0]!.headers.get('authorization'), 'Bearer external-test')
  assert.deepEqual(await requests[0]!.json(), { files: [{ name: 'report.pdf' }], model_version: 'vlm', is_ocr: true })
  assert.deepEqual(uploads[0], pdf)
  assert.equal(requests[2]!.headers.get('authorization'), 'Bearer external-test')

  state.zipMethod = 0
  assert.equal(await tool.execute(input, exec()), 'MinerU OCR\n# Precise result\n')

  const pendingStart = requests.length
  state.pollPending = 1
  assert.equal(await tool.execute(input, exec()), 'MinerU OCR\n# Precise result\n')
  assert.deepEqual(requests.slice(pendingStart).map(request => `${request.method} ${new URL(request.url).pathname}`), [
    'POST /api/v4/file-urls/batch',
    'PUT /upload/batch-1',
    'GET /api/v4/extract-results/batch/batch-1',
    'GET /api/v4/extract-results/batch/batch-1',
    'GET /result.zip',
  ])

  state.pollPending = 5
  await assert.rejects(tool.execute(input, { ...exec(), signal: AbortSignal.timeout(500) }), { name: 'TimeoutError' })
  state.pollPending = 0

  const before = requests.length
  const missing = createOcrTool(ctx, resolveConfig({ ocrProvider: 'mineru', ocrMineruPreset: 'precise', ocrMineruEndpoint: endpoint }))
  await assert.rejects(missing.execute(input, exec()), /Missing mineru OCR credential MINERU_API_KEY/u)
  assert.equal(requests.length, before)

  state.createError = true
  await assert.rejects(tool.execute(input, exec()), /Token error/u)
  state.createError = false
  state.pollFailed = true
  await assert.rejects(tool.execute(input, exec()), /bad pdf/u)
})

test('MinerU agent preset is keyless, uploads through the signed URL, and enforces its 10 MiB limit', async t => {
  const { ctx, exec, cwd, origin, requests, uploads } = await cloudFixture(t, 'agent')
  const endpoint = `${origin}/api/v1/agent/parse/file`
  const tool = createOcrTool(ctx, resolveConfig({
    ocrProvider: 'mineru', ocrMineruPreset: 'agent', ocrMineruEndpoint: endpoint, ocrMineruApiKeyEnv: 'OCR_TEST_KEY',
  }))
  assert.equal(await tool.execute(input, exec()), 'MinerU OCR\n# Agent result\n')
  assert.deepEqual(requests.map(request => `${request.method} ${new URL(request.url).pathname}`), [
    'POST /api/v1/agent/parse/file',
    'PUT /upload/agent-1',
    'GET /api/v1/agent/parse/agent-task-1',
    'GET /result.md',
  ])
  assert.equal(requests[0]!.headers.has('authorization'), false)
  assert.deepEqual(await requests[0]!.json(), { file_name: 'report.pdf' })
  assert.deepEqual(uploads[0], pdf)

  const before = requests.length
  writeFileSync(join(cwd, 'large.pdf'), pdf)
  truncateSync(join(cwd, 'large.pdf'), 10 * 1024 * 1024 + 1)
  await assert.rejects(tool.execute({ path: 'large.pdf' }, exec()), /10 MiB/u)
  assert.equal(requests.length, before)
})

async function paddleCloudFixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-paddle-cloud-'))
  const cwd = join(dir, 'workspace')
  mkdirSync(cwd)
  writeFileSync(join(cwd, input.path), pdf)
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const requests: Request[] = []
  const state = { pollPending: 0, failed: false, createError: false }
  let origin = ''
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    requests.push(new Request(`http://localhost${req.url}`, {
      method: req.method, headers: req.headers as Record<string, string>, body,
    }))
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const json = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    if (req.method === 'POST' && url.pathname === '/api/v2/ocr/jobs') {
      if (state.createError) return json(401, { message: 'invalid token' })
      return json(200, { data: { jobId: 'job-1' } })
    }
    if (req.method === 'GET' && url.pathname === '/api/v2/ocr/jobs/job-1') {
      if (state.failed) return json(200, { data: { state: 'failed', errorMsg: 'bad scan' } })
      if (state.pollPending > 0) {
        state.pollPending -= 1
        return json(200, { data: { state: 'running' } })
      }
      return json(200, { data: { state: 'done', resultUrl: { jsonUrl: `${origin}/result.jsonl` } } })
    }
    if (req.method === 'GET' && url.pathname === '/result.jsonl') {
      res.writeHead(200, { 'content-type': 'application/x-ndjson' })
      res.end([
        JSON.stringify({ result: { layoutParsingResults: [{ markdown: { text: '# Page one' } }] } }),
        JSON.stringify({ result: { layoutParsingResults: [{ markdown: { text: '# Page two' } }] } }),
        '',
      ].join('\n'))
      return
    }
    json(404, { message: 'not found' })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close() })
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const ctx = createFakeContext({
    credentials: { resolve: async (name: string) => name === 'OCR_TEST_KEY' ? { value: 'external-test' } : undefined },
  }).ctx
  const exec = () => ({ agent: { session: { header: { cwd } }, model: { current: () => ({ provider: 'other' }) } } })
  return { ctx, exec, origin, requests, state }
}

test('PaddleOCR cloud preset submits a multipart job, polls it, and converts JSONL pages to Markdown', async t => {
  const { ctx, exec, origin, requests, state } = await paddleCloudFixture(t)
  const endpoint = `${origin}/api/v2/ocr/jobs`
  const tool = createOcrTool(ctx, resolveConfig({
    ocrProvider: 'paddle', ocrPaddlePreset: 'cloud', ocrPaddleEndpoint: endpoint, ocrPaddleApiKeyEnv: 'OCR_TEST_KEY',
  }))
  assert.equal(await tool.execute(input, exec()), 'PaddleOCR\nPage 1/2\n# Page one\n\nPage 2/2\n# Page two')
  assert.deepEqual(requests.map(request => `${request.method} ${new URL(request.url).pathname}`), [
    'POST /api/v2/ocr/jobs',
    'GET /api/v2/ocr/jobs/job-1',
    'GET /result.jsonl',
  ])
  assert.equal(requests[0]!.headers.get('authorization'), 'bearer external-test')
  const form = await requests[0]!.formData()
  assert.equal(form.get('model'), 'PaddleOCR-VL-1.8')
  assert.deepEqual(JSON.parse(String(form.get('optionalPayload'))), {
    useDocOrientationClassify: false,
    useDocUnwarping: false,
    useChartRecognition: false,
  })
  const file = form.get('file') as File
  assert.equal(file.name, 'report.pdf')
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), pdf)
  assert.equal(requests[1]!.headers.get('authorization'), 'bearer external-test')

  const before = requests.length
  const missing = createOcrTool(ctx, resolveConfig({
    ocrProvider: 'paddle', ocrPaddlePreset: 'cloud', ocrPaddleEndpoint: endpoint, ocrPaddleApiKeyEnv: 'OCR_TEST_ABSENT_KEY',
  }))
  await assert.rejects(missing.execute(input, exec()), /Missing paddle OCR credential OCR_TEST_ABSENT_KEY/u)
  assert.equal(requests.length, before)

  state.failed = true
  await assert.rejects(tool.execute(input, exec()), /bad scan/u)
  state.failed = false

  state.pollPending = 5
  await assert.rejects(tool.execute(input, { ...exec(), signal: AbortSignal.timeout(500) }), { name: 'TimeoutError' })
  state.pollPending = 0

  state.createError = true
  await assert.rejects(tool.execute(input, exec()), /PaddleOCR HTTP 401: invalid token/u)
  state.createError = false
})

test('rich layout accepts Office and image formats and honors the 1000-page boundary', async t => {
  const { ctx, exec, cwd, requests, reply } = await fixture(t)
  const tool = createOcrTool(ctx, resolveConfig({ ocrProvider: 'auto' }))
  const purpose = 'rich_layout_recognition'
  reply.data = { ...recognition, purpose }
  for (const [path, signature] of Object.entries({
    'a.docx': 'PK\x03\x04', 'b.pptx': 'PK\x03\x04', 'c.doc': '\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1', 'd.ppt': '\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1',
    'a.png': '\x89PNG\r\n\x1a\n', 'b.jpg': '\xff\xd8\xff', 'c.webp': 'RIFF1234WEBP', 'd.gif': 'GIF89a', 'e.bmp': 'BM', 'f.tiff': 'II\x2a\x00',
  })) {
    writeFileSync(join(cwd, path), signature, 'latin1')
    assert.match(String(await tool.execute({ path, purpose }, exec())), /rich_layout_recognition/u)
    assert.equal((await requests.at(-1)!.formData()).get('purpose'), purpose)
  }
  const pages = Array.from({ length: 1000 }, (_, index) => ({ ...page, index }))
  reply.data = { ...recognition, pages, page_count: pages.length }
  assert.match(String(await tool.execute(input, exec())), /Page 1000\/1000\nfirst$/u)
  reply.data = { ...recognition, pages: [...pages, { ...page, index: 1000 }], page_count: 1001 }
  await assert.rejects(tool.execute(input, exec()), /page count/u)
})

test('a different model uses the configured keyless MinerU first, or its own Bearer key when requested', async t => {
  const { ctx, exec, config, requests, reply } = await fixture(t)
  reply.data = { results: { report: { md_content: '# Extracted' } } }
  const tool = createOcrTool(ctx, resolveConfig(config))
  assert.equal(await tool.execute(input, exec('gateway')), 'MinerU OCR\n# Extracted')
  const request = requests[0]!
  assert.equal(new URL(request.url).pathname, '/file_parse')
  assert.equal(request.headers.has('authorization'), false)
  const form = await request.formData()
  assert.equal((form.get('files') as File).name, input.path)
  assert.equal(form.get('return_md'), 'true')
  const forced = createOcrTool(ctx, resolveConfig({ ...config, ocrProvider: 'mineru', ocrMineruApiKeyEnv: 'OCR_TEST_KEY' }))
  await forced.execute(input, exec())
  assert.equal(requests[1]!.headers.get('authorization'), 'Bearer external-test')
})

test('PaddleOCR posts PDF and image content with separate token and keyless modes', async t => {
  const { ctx, exec, config, cwd, requests, reply } = await fixture(t)
  reply.data = { errorCode: 0, result: { layoutParsingResults: [{ markdown: { text: '# Paddle' } }] } }
  const forced = createOcrTool(ctx, resolveConfig({ ...config, ocrProvider: 'paddle', ocrPaddleApiKeyEnv: 'OCR_TEST_KEY' }))
  assert.equal(await forced.execute(input, exec()), 'PaddleOCR\nPage 1/1\n# Paddle')
  assert.equal(requests[0]!.headers.get('authorization'), 'token external-test')
  assert.deepEqual(await requests[0]!.json(), { file: pdf.toString('base64'), fileType: 0, visualize: false })
  writeFileSync(join(cwd, 'scan.png'), '\x89PNG\r\n\x1a\n', 'latin1')
  const tool = createOcrTool(ctx, resolveConfig({ ocrProvider: 'auto', ocrPaddleEndpoint: config.ocrPaddleEndpoint.replace('layout-parsing', 'ocr') }))
  reply.data = { result: { ocrResults: [{ prunedResult: { rec_texts: ['a', 'b'] } }] } }
  assert.equal(await tool.execute({ path: 'scan.png' }, exec('other')), 'PaddleOCR\nPage 1/1\na\nb')
  assert.equal(requests[1]!.headers.has('authorization'), false)
  assert.equal((await requests[1]!.json() as { fileType: number }).fileType, 1)
  reply.data = { errorCode: 100, errorMsg: 'failed to decode' }
  await assert.rejects(tool.execute(input, exec('other')), /failed to decode/u)
})

test('HTTP failures, in-band errors and invalid pages never trigger a second upload', async t => {
  const { ctx, exec, config, requests, reply } = await fixture(t)
  const tool = createOcrTool(ctx, resolveConfig(config))
  for (const status of [200, 400, 402, 408, 413, 429, 500, 503, 504]) {
    reply.status = status
    reply.data = { error: { message: 'OCR did not finish in time' } }
    await assert.rejects(tool.execute(input, exec()), new RegExp(`HTTP ${status}: OCR did not finish in time`, 'u'))
  }
  reply.status = 200
  reply.data = { ...recognition, page_count: 2, pages: [page, page] }
  await assert.rejects(tool.execute(input, exec()), /Invalid DeepSeek OCR page/u)
  assert.equal(requests.length, 10)
  assert.ok(requests.every(request => new URL(request.url).pathname === '/v1/tools/ocr'))
})

test('workspace escapes, excessive size, missing credentials and cancellation fail before upload', async t => {
  const { ctx, exec, config, cwd, requests } = await fixture(t)
  const tool = createOcrTool(ctx, resolveConfig(config))
  writeFileSync(join(cwd, '../outside.pdf'), pdf)
  symlinkSync(join(cwd, '../outside.pdf'), join(cwd, 'link.pdf'))
  for (const path of ['../outside.pdf', 'link.pdf']) await assert.rejects(tool.execute({ path }, exec()), /inside the session workspace/u)
  await assert.rejects(tool.execute({ ...input, purpose: 'other' }, exec()), /purpose/u)
  await assert.rejects(tool.execute(input, { ...exec(), signal: AbortSignal.abort() }), { name: 'AbortError' })
  const missing = createOcrTool(ctx, resolveConfig({ ...config, ocrMineruApiKeyEnv: 'OCR_TEST_ABSENT_KEY' }))
  await assert.rejects(missing.execute(input, exec('other')), /Missing mineru OCR credential/u)
  await assert.rejects(createOcrTool(ctx, resolveConfig({ ocrProvider: 'auto' })).execute(input, exec('other')), /No OCR endpoint/u)
  truncateSync(join(cwd, input.path), 100 * 1024 * 1024 + 1)
  await assert.rejects(tool.execute(input, exec()), /100 MiB/u)
  assert.equal(requests.length, 0)
})

test('the registered tool falls back before upload when native authorization is unavailable', async t => {
  const { exec, config, requests, reply } = await fixture(t)
  const host = createFakeHost()
  const fake = createFakeContext({
    ...host.services,
    deepseekAuth: { routeKind: () => 'api-key', authorize: async () => undefined },
  })
  apply(fake.ctx, config)
  t.after(() => fake.disposeAll())
  const tool = host.tools.find(item => item.name === 'dsh_ocr')
  assert.ok(tool)
  reply.data = { results: { report: { md_content: 'recognized' } } }
  assert.equal(await tool.execute(input, exec()), 'MinerU OCR\nrecognized')
  const native = createOcrTool(fake.ctx, resolveConfig({ ...config, ocrProvider: 'native' }))
  await assert.rejects(native.execute(input, exec()), /No native OCR/u)
  assert.equal(requests.length, 1)
  assert.equal(requests[0]!.headers.has('authorization'), false)
  const command = host.commands.find(item => item.name === 'dsh')!
  const result = await command.handler({ rawInput: ' config', signal: new AbortController().signal })
  assert.match(result.text ?? '', /OCR\s+auto · MinerU on · PaddleOCR on/u)
  fake.disposeAll()
  assert.ok(!host.tools.includes(tool))
})

test('the shared host removes OCR from the model catalog when turned off', () => {
  const host = createFakeHost()
  const fake = createFakeContext(host.services)
  apply(fake.ctx, { ocrProvider: 'off' })
  assert.ok(!host.tools.some(tool => tool.name === 'dsh_ocr'))
  fake.disposeAll()
})

test('dsh-pi/ocr-settings bridge persists volatile OCR fields and toggles dsh_ocr live', async () => {
  const host = createFakeHost()
  let ocrProvider = 'auto'
  let mineruEndpoint = ''
  const mutations: Array<{ namespace: string, changes: unknown[] }> = []
  const settings = {
    async mutate(namespace: string, changes: Array<{ op: string, path: string[], value?: unknown }>) {
      mutations.push({ namespace, changes })
      for (const change of changes) {
        if (change.op === 'set' && change.path[0] === 'ocrProvider') ocrProvider = String(change.value)
        if (change.op === 'set' && change.path[0] === 'ocrMineruEndpoint') mineruEndpoint = String(change.value)
      }
    },
  }
  const fake = createFakeContext({ ...host.services, settings })
  apply(fake.ctx, {
    ocrProvider: { get: () => ocrProvider } as unknown as 'off',
    ocrMineruEndpoint: { get: () => mineruEndpoint } as unknown as string,
  })
  assert.ok(host.tools.some(tool => tool.name === 'dsh_ocr'))

  const bridge = fake.ctx.bail('dsh-pi/ocr-settings')
  assert.ok(bridge)
  assert.equal(bridge.values.ocrProvider, 'auto')

  await bridge.save({ ocrProvider: 'off' })
  assert.ok(!host.tools.some(tool => tool.name === 'dsh_ocr'))

  await bridge.save({ ocrProvider: 'mineru', ocrMineruEndpoint: 'https://mineru.example/file_parse' })
  assert.ok(host.tools.some(tool => tool.name === 'dsh_ocr'))
  assert.equal(mutations.length, 2)
  assert.equal(mutations[0]?.namespace, 'dsh-pi')

  const refreshed = fake.ctx.bail('dsh-pi/ocr-settings')
  assert.equal(refreshed?.values.ocrProvider, 'mineru')
  assert.equal(refreshed?.values.ocrMineruEndpoint, 'https://mineru.example/file_parse')

  await refreshed!.save({ ocrProvider: 'off' })
  assert.ok(!host.tools.some(tool => tool.name === 'dsh_ocr'))
  fake.disposeAll()
})
