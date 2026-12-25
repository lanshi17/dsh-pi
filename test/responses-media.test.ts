import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import { AttachmentId, type FileAttachmentRef, type ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { FileBlock, ImageBlock } from '@deepseek-ai/dsh-llm'
import { resolveConfig } from '../src/shared/config/config.js'
import { ResponsesMedia } from '../src/providers/responses/media.js'
import { createFakeContext } from './helpers.js'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const pdf = Buffer.from('%PDF-1.7\n% test')
const auth = { authorization: 'Bearer native-test', 'content-type': 'application/json' }
const textOnly = { vision: false, documents: false }

async function fixture(t: TestContext) {
  const requests: Request[] = []
  const reply = { status: 200, body: undefined as unknown, expires: Math.floor(Date.now() / 1000) + 3600 }
  const onceUpload = Promise.withResolvers<void>()
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    requests.push(new Request(`http://localhost${req.url}`, {
      method: req.method, headers: req.headers as Record<string, string>, body: Buffer.concat(chunks),
    }))
    onceUpload.resolve()
    res.writeHead(reply.status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(reply.body ?? { id: `file-api-${requests.length}`, expires_at: reply.expires }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close() })
  const baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const options = { baseURL, headers: auth, documents: true, vision: true }
  const bytes = new Map<string, Buffer>()
  const reads: string[] = []
  function attachment(data: Buffer, name: string) {
    const attachmentId = AttachmentId('sha256:' + createHash('sha256').update(data).digest('hex'))
    bytes.set(attachmentId, data)
    return { attachmentId, name, bytes: data.byteLength }
  }
  const image: ImageBlock = { type: 'image', attachment: { ...attachment(png, 'view.png'), mediaType: 'image/png', width: 1, height: 1 } }
  function file(name: string, data: Buffer): FileBlock {
    return { type: 'file', attachment: attachment(data, name) }
  }
  const ctx = createFakeContext({
    credentials: { resolve: async (name: string) => name === 'OCR_TEST_KEY' ? { value: 'external-test' } : undefined },
    fs: { processPathFromHostPath: (path: string) => `/sandbox${path}` },
    attachments: {
      imageHostPath: () => '/image.png',
      async readImage(ref: ImageAttachmentRef) {
        reads.push(ref.attachmentId)
        return { ref, data: bytes.get(ref.attachmentId)! }
      },
      async *readFileStream(ref: FileAttachmentRef) {
        reads.push(ref.attachmentId)
        const data = bytes.get(ref.attachmentId)!
        yield data.subarray(0, 2)
        yield data.subarray(2)
      },
    },
  }).ctx
  return { options, requests, reply, image, file, reads, ctx, onceUpload }
}

test('document upload is ordered, expires and is shared by content only within the authorized deployment', async t => {
  const { options, ctx, requests, reads, file } = await fixture(t)
  const media = new ResponsesMedia(ctx, resolveConfig({ responsesFilePurpose: 'rich_layout_recognition' }))
  const document = file('report.pdf', pdf)
  const upload = media.forRequest(options)
  const items = await Promise.all([
    upload(document, 'user'), media.forRequest(options)(file('renamed.pdf', pdf), 'user'),
  ])
  const expected = { type: 'input_file', file_id: 'file-api-1' }
  assert.deepEqual(items, [expected, expected])
  assert.deepEqual(await media.forRequest(options)(document, 'user'), expected)
  assert.equal(reads.length, 1)
  assert.equal(requests.length, 1)
  const request = requests[0]!
  assert.equal(request.method, 'POST')
  assert.equal(new URL(request.url).pathname, '/files')
  assert.equal(request.headers.get('authorization'), auth.authorization)
  const body = await request.formData()
  assert.ok([...body.keys()].indexOf('purpose') < [...body.keys()].indexOf('file'))
  assert.equal(body.get('purpose'), 'rich_layout_recognition')
  assert.equal(body.get('expires_after[anchor]'), 'created_at')
  const lifetime = Number(body.get('expires_after[seconds]'))
  assert.ok(lifetime >= 3600 && lifetime <= 2592000)
  assert.deepEqual(Buffer.from(await (body.get('file') as File).arrayBuffer()), pdf)
  const rotated = media.forRequest({ ...options, headers: { Authorization: 'Bearer rotated' } })
  assert.equal((await rotated(document, 'user')).file_id, 'file-api-2')
  assert.equal((await media.forRequest({ ...options, baseURL: options.baseURL + '/different/' })(document, 'user')).file_id, 'file-api-3')
  assert.equal((await upload(file('report.pdf', Buffer.from('%PDF-2.0')), 'user')).file_id, 'file-api-4')
})

test('expired IDs are not reused, upload errors do not re-bill through an OCR fallback', async t => {
  const { options, ctx, requests, file, reply } = await fixture(t)
  const media = new ResponsesMedia(ctx, resolveConfig({ ocrMineruEndpoint: options.baseURL + '/external' }))
  const document = file('report.pdf', pdf)
  reply.expires = Math.floor(Date.now() / 1000) - 1
  await media.forRequest(options)(document, 'user')
  reply.body = { error: { message: 'password protected' } }
  reply.status = 400
  await assert.rejects(media.forRequest(options)(document, 'user'), /HTTP 400: password protected/u)
  assert.deepEqual(requests.map(r => new URL(r.url).pathname), ['/files', '/files'])
  reply.status = 200
  reply.body = { id: 'file-api-recovered' }
  assert.equal((await media.forRequest(options)(document, 'user')).file_id, 'file-api-recovered')
})

test('expired millisecond expires_at timestamps are not mistakenly multiplied into the future', async t => {
  const { options, ctx, requests, file, reply } = await fixture(t)
  const media = new ResponsesMedia(ctx, resolveConfig({ ocrProvider: 'auto' }))
  const document = file('report.pdf', pdf)
  reply.expires = Date.now() - 1_000
  assert.equal((await media.forRequest(options)(document, 'user')).file_id, 'file-api-1')
  assert.equal((await media.forRequest(options)(document, 'user')).file_id, 'file-api-2')
  assert.equal(requests.length, 2)
})

test('images use file IDs across supported roles; offload and disabled media do not transmit attachment bytes', async t => {
  const { options, ctx, image, file, requests, reads } = await fixture(t)
  const media = new ResponsesMedia(ctx, resolveConfig({ ocrProvider: 'auto' }))
  const project = media.forRequest(options)
  const omitted = await project({ ...image, offloaded: true }, 'user')
  assert.equal(omitted.type, 'input_text')
  assert.match(String(omitted.text), /omitted.*\/sandbox\/image.png/u)
  const disabled = new ResponsesMedia(ctx, resolveConfig({ responsesMedia: 'off' })).forRequest(options)
  assert.equal((await disabled(image, 'user')).type, 'input_text')
  assert.match(String((await disabled(file('document.pdf', pdf), 'user')).text), /document.pdf/u)
  await assert.rejects(project(image, 'assistant'), /assistant/u)
  await assert.rejects(project(file('report.pdf', pdf), 'tool'), /user message/u)
  assert.equal(reads.length, 0)
  for (const role of ['user', 'system', 'developer', 'tool']) {
    assert.deepEqual(await project(image, role), { type: 'input_image', file_id: 'file-api-1' })
  }
  assert.equal(requests.length, 1)
  const form = await requests[0]!.formData()
  assert.equal(form.get('purpose'), 'user_data')
  assert.deepEqual(Buffer.from(await (form.get('file') as File).arrayBuffer()), png)
})

test('limits apply to occurrences including cached references; typed plain files are not OCR documents', async t => {
  const { options, ctx, image, file, requests } = await fixture(t)
  const media = new ResponsesMedia(ctx, resolveConfig({ ocrProvider: 'auto' }))
  const project = media.forRequest(options)
  const source = file('app.ts', Buffer.from('const a = 1'))
  for (let i = 0; i < 20; i++) assert.equal((await project(source, 'user')).type, 'input_file')
  await assert.rejects(project(source, 'user'), /20 documents/u)
  assert.equal((await requests[0]!.formData()).get('purpose'), 'user_data')
  assert.deepEqual(await media.forRequest({ ...options, ...textOnly })(source, 'user'), { type: 'input_text', text: 'const a = 1' })
  const large = { ...image, attachment: { ...image.attachment, width: 5000 } }
  for (let i = 0; i < 14; i++) await project(i === 0 ? large : image, 'user')
  await assert.rejects(project(image, 'user'), /4096px/u)
  await assert.rejects(media.forRequest(options)({ ...image, attachment: { ...image.attachment, bytes: 64 * 1024 * 1024 + 1 } }, 'user'), /64 MiB/u)
  await assert.rejects(media.forRequest(options)(file('unknown.bin', Buffer.from([0, 255])), 'user'), /supported document/u)
  assert.equal(requests.length, 2)
})

test('text-only native OCR uses request credentials and one replayable result even when one caller cancels', async t => {
  const { options, ctx, requests, reply, image, onceUpload } = await fixture(t)
  const media = new ResponsesMedia(ctx, resolveConfig({ ocrProvider: 'auto', ocrMineruEndpoint: options.baseURL + '/external' }))
  const input = { ...options, ...textOnly, baseURL: options.baseURL + '/v1/' }
  reply.body = { purpose: 'text_recognition', page_count: 1, pages: [{ index: 0, text: 'extracted', finish_reason: 'stop' }] }
  const controller = new AbortController()
  const cancelled = media.forRequest({ ...input, signal: controller.signal })(image, 'user')
  const other = media.forRequest(input)(image, 'tool')
  await onceUpload.promise
  controller.abort()
  await assert.rejects(cancelled, { name: 'AbortError' })
  const item = await other
  assert.equal(item.type, 'input_text')
  assert.match(String(item.text), /extracted/u)
  assert.deepEqual(await media.forRequest(input)(image, 'user'), item)
  assert.equal(requests.length, 1)
  assert.equal(new URL(requests[0]!.url).pathname, '/v1/tools/ocr')
  assert.equal(requests[0]!.headers.get('authorization'), auth.authorization)
  assert.deepEqual([...(await requests[0]!.formData()).keys()], ['purpose', 'file'])
})

test('forced external OCR uses only its configured credentials; disabled OCR avoids upload on text-only routes', async t => {
  const { options, ctx, requests, reply, file } = await fixture(t)
  const document = file('report.pdf', pdf)
  const media = new ResponsesMedia(ctx, resolveConfig({
    responsesMedia: 'ocr', ocrProvider: 'paddle', ocrPaddleEndpoint: options.baseURL + '/layout', ocrPaddleApiKeyEnv: 'OCR_TEST_KEY',
  }))
  reply.body = { result: { layoutParsingResults: [{ markdown: { text: '# heading' } }] } }
  const outputs = await Promise.all([media.forRequest(options)(document, 'user'), media.forRequest(options)(document, 'user')])
  assert.deepEqual(outputs[0], { type: 'input_text', text: 'PaddleOCR\nPage 1/1\n# heading' })
  assert.deepEqual(outputs[0], outputs[1])
  const disabled = new ResponsesMedia(ctx, resolveConfig({ ocrProvider: 'off' }))
  assert.match(String((await disabled.forRequest({ ...options, ...textOnly })(document, 'user')).text), /report.pdf/u)
  assert.equal(requests.length, 1)
  const request = requests[0]!
  assert.equal(new URL(request.url).pathname, '/layout')
  assert.equal(request.headers.get('authorization'), 'token external-test')
  assert.deepEqual(await request.json(), { fileType: 0, file: pdf.toString('base64'), visualize: false })
})
