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
 * @param onMessage - called once per complete frame with the parsed JSON value.
 * @returns a chunk consumer; malformed frames are skipped.
 */
export function createJsonRpcFrameReader(onMessage: (message: unknown) => void): (chunk: string) => void {
  let buffer = ''
  return (chunk: string): void => {
    buffer += chunk
    for (;;) {
      const headerEnd = buffer.indexOf('\r\n\r\n')
      if (headerEnd < 0) return
      const length = /Content-Length:\s*(\d+)/iu.exec(buffer.slice(0, headerEnd))?.[1]
      if (length === undefined) {
        buffer = buffer.slice(headerEnd + 4)
        continue
      }
      const bodyStart = headerEnd + 4
      const bodyEnd = bodyStart + Number(length)
      if (buffer.length < bodyEnd) return
      const body = buffer.slice(bodyStart, bodyEnd)
      buffer = buffer.slice(bodyEnd)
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
