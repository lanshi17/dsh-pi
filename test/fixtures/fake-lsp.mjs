/**
 * Minimal LSP server for tests: initialize, hover, definition, references,
 * diagnostics on didOpen, shutdown/exit.
 */
let buffer = ''
const versions = new Map()

function send(message) {
  const body = JSON.stringify(message)
  process.stdout.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)
}

function dispatch(message) {
  const { id, method, params } = message
  if (method === 'initialize') {
    send({ jsonrpc: '2.0', id, result: { capabilities: {} } })
    return
  }
  if (method === 'initialized') return
  if (method === 'textDocument/didOpen' || method === 'textDocument/didChange') {
    const uri = params.textDocument.uri
    const version = params.textDocument.version
    const previous = versions.get(uri)
    versions.set(uri, version)
    const diagnostics = [
      { range: { start: { line: 1, character: 2 }, end: { line: 1, character: 5 } }, severity: 1, message: 'fake error', source: 'fake' },
      { range: { start: { line: 3, character: 0 }, end: { line: 3, character: 1 } }, severity: 2, message: 'fake warning' },
    ]
    if (previous !== undefined && !(typeof version === 'number' && version > previous)) {
      diagnostics.push({
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
        severity: 1,
        message: `version regression: ${String(version)} <= ${String(previous)}`,
        source: 'fake',
      })
    }
    send({
      jsonrpc: '2.0',
      method: 'textDocument/publishDiagnostics',
      params: { uri, diagnostics },
    })
    return
  }
  if (method === 'textDocument/hover') {
    send({ jsonrpc: '2.0', id, result: { contents: { kind: 'markdown', value: '**hover** text' } } })
    return
  }
  if (method === 'textDocument/definition') {
    send({ jsonrpc: '2.0', id, result: [{ uri: params.textDocument.uri, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } }] })
    return
  }
  if (method === 'textDocument/references') {
    send({ jsonrpc: '2.0', id, result: [{ uri: params.textDocument.uri, range: { start: { line: 4, character: 1 }, end: { line: 4, character: 2 } } }] })
    return
  }
  if (method === 'shutdown') {
    send({ jsonrpc: '2.0', id, result: null })
    return
  }
  if (method === 'exit') {
    process.exit(0)
    return
  }
  if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code: -32601, message: `unknown method ${String(method)}` } })
}

process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => {
  buffer += chunk
  for (;;) {
    const headerEnd = buffer.indexOf('\r\n\r\n')
    if (headerEnd < 0) return
    const length = /Content-Length:\s*(\d+)/i.exec(buffer.slice(0, headerEnd))?.[1]
    if (length === undefined) {
      buffer = buffer.slice(headerEnd + 4)
      continue
    }
    const bodyStart = headerEnd + 4
    const bodyEnd = bodyStart + Number(length)
    if (buffer.length < bodyEnd) return
    const body = buffer.slice(bodyStart, bodyEnd)
    buffer = buffer.slice(bodyEnd)
    try {
      dispatch(JSON.parse(body))
    } catch {
      // Ignore malformed frames in the fixture.
    }
  }
})
