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

/** Largest single JSON-RPC frame body accepted from a child server (32 MiB). */
export const MAX_JSONRPC_FRAME_BYTES = 32 * 1024 * 1024
/** Largest header block tolerated before discarding corrupt framing noise. */
const MAX_JSONRPC_HEADER_BYTES = 16 * 1024

/**
 * Create a stateful reader that turns stdout chunks into messages.
 *
 * `Content-Length` is a UTF-8 byte count, so frames are accumulated and
 * sliced as bytes rather than UTF-16 code units; non-ASCII JSON (file paths,
 * hover text, diagnostics) would otherwise mis-frame. String chunks are
 * accepted for callers and tests that already decoded the stream.
 * @param onMessage - called once per complete frame with the parsed JSON value.
 * @returns a chunk consumer; malformed or oversized frames are dropped.
 */
export function createJsonRpcFrameReader(onMessage: (message: unknown) => void): (chunk: string | Buffer) => void {
  let buffer: Buffer = Buffer.alloc(0)
  return (chunk: string | Buffer): void => {
    const part = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
    if (part.length === 0) return
    if (buffer.length + part.length > MAX_JSONRPC_FRAME_BYTES + MAX_JSONRPC_HEADER_BYTES) {
      buffer = Buffer.alloc(0)
      return
    }
    buffer = buffer.length === 0 ? Buffer.from(part) : Buffer.concat([buffer, part])
    for (;;) {
      const headerEnd = buffer.indexOf('\r\n\r\n')
      if (headerEnd < 0) {
        if (buffer.length > MAX_JSONRPC_HEADER_BYTES) buffer = Buffer.alloc(0)
        return
      }
      const header = buffer.subarray(0, headerEnd).toString('ascii')
      const length = /Content-Length:\s*(\d+)/iu.exec(header)?.[1]
      if (length === undefined) {
        buffer = headerEnd + 4 >= buffer.length ? Buffer.alloc(0) : Buffer.from(buffer.subarray(headerEnd + 4))
        continue
      }
      const contentLength = Number(length)
      if (!Number.isSafeInteger(contentLength) || contentLength < 0 || contentLength > MAX_JSONRPC_FRAME_BYTES) {
        buffer = Buffer.alloc(0)
        return
      }
      const bodyStart = headerEnd + 4
      const bodyEnd = bodyStart + contentLength
      if (buffer.length < bodyEnd) return
      const body = buffer.subarray(bodyStart, bodyEnd).toString('utf8')
      // Release the backing ArrayBuffer once the buffered frames are drained.
      buffer = bodyEnd >= buffer.length ? Buffer.alloc(0) : Buffer.from(buffer.subarray(bodyEnd))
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
