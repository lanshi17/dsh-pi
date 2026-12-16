import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { resolveConfig } from '../src/config.js'
import { apply } from '../src/index.js'
import { createOcrTool } from '../src/ocr.js'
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
  const config = { ocrMineruEndpoint: `${origin}/file_parse`, ocrPaddleEndpoint: `${origin}/layout-parsing` }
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

test('rich layout accepts Office and image formats and honors the 1000-page boundary', async t => {
  const { ctx, exec, cwd, requests, reply } = await fixture(t)
  const tool = createOcrTool(ctx, resolveConfig({}))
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
  const tool = createOcrTool(ctx, resolveConfig({ ocrPaddleEndpoint: config.ocrPaddleEndpoint.replace('layout-parsing', 'ocr') }))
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
  await assert.rejects(createOcrTool(ctx, resolveConfig({})).execute(input, exec('other')), /No OCR endpoint/u)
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
  let ocrProvider = 'off'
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
  assert.ok(!host.tools.some(tool => tool.name === 'dsh_ocr'))

  const bridge = fake.ctx.bail('dsh-pi/ocr-settings')
  assert.ok(bridge)
  assert.equal(bridge.values.ocrProvider, 'off')

  await bridge.save({ ocrProvider: 'mineru', ocrMineruEndpoint: 'https://mineru.example/file_parse' })
  assert.ok(host.tools.some(tool => tool.name === 'dsh_ocr'))
  assert.equal(mutations.length, 1)
  assert.equal(mutations[0]?.namespace, 'dsh-pi')

  const refreshed = fake.ctx.bail('dsh-pi/ocr-settings')
  assert.equal(refreshed?.values.ocrProvider, 'mineru')
  assert.equal(refreshed?.values.ocrMineruEndpoint, 'https://mineru.example/file_parse')

  await refreshed!.save({ ocrProvider: 'off' })
  assert.ok(!host.tools.some(tool => tool.name === 'dsh_ocr'))
  fake.disposeAll()
})
