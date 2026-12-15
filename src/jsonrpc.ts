/**
 * Content-Length framing shared by the LSP and DAP clients.
 *
 * Both protocols use the same base framing (a `Content-Length` header block
 * followed by a JSON body) and differ only in their message vocabulary, so the
 * byte-level piece lives here and the clients own semantics.
 *
 * @module dsh-pi/jsonrpc
 */

/**
 * Encode one JSON-RPC message as a framed buffer.
 * @param message - message object.
 * @returns the frame text, ready for stdin.
 */
export function encodeJsonRpcFrame(message: unknown): string {
  const body = JSON.stringify(message)
  return `Content-Length: ${String(Buffer.byteLength(body))}\r\n\r\n${body}`
}

/**
 * Create a stateful reader that turns stdout chunks into messages.
 *
 * `Content-Length` is a UTF-8 byte count, so frames are accumulated and
 * sliced as bytes rather than UTF-16 code units; non-ASCII JSON (file paths,
 * hover text, diagnostics) would otherwise mis-frame. String chunks are
 * accepted for callers and tests that already decoded the stream.
 * @param onMessage - called once per complete frame with the parsed JSON value.
 * @returns a chunk consumer; malformed frames are skipped.
 */
export function createJsonRpcFrameReader(onMessage: (message: unknown) => void): (chunk: string | Buffer) => void {
  let buffer: Buffer = Buffer.alloc(0)
  return (chunk: string | Buffer): void => {
    const part = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
    if (part.length === 0) return
    buffer = buffer.length === 0 ? Buffer.from(part) : Buffer.concat([buffer, part])
    for (;;) {
      const headerEnd = buffer.indexOf('\r\n\r\n')
      if (headerEnd < 0) return
      const header = buffer.subarray(0, headerEnd).toString('ascii')
      const length = /Content-Length:\s*(\d+)/iu.exec(header)?.[1]
      if (length === undefined) {
        buffer = buffer.subarray(headerEnd + 4)
        continue
      }
      const bodyStart = headerEnd + 4
      const bodyEnd = bodyStart + Number(length)
      if (buffer.length < bodyEnd) return
      const body = buffer.subarray(bodyStart, bodyEnd).toString('utf8')
      buffer = buffer.subarray(bodyEnd)
      let parsed: unknown
      try {
        parsed = JSON.parse(body)
      } catch {
        continue
      }
      onMessage(parsed)
    }
  }
}
