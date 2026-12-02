/** A debug adapter that refuses `initialize` and exits; used to prove the */
/** handshake waiter cannot outlive the failed handshake. */

let buffer = Buffer.alloc(0)

function send(message) {
  const body = JSON.stringify(message)
  process.stdout.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)
}

process.stdin.on('data', chunk => {
  buffer = Buffer.concat([buffer, chunk])
  for (;;) {
    const headerEnd = buffer.indexOf('\r\n\r\n')
    if (headerEnd < 0) return
    const match = /Content-Length:\s*(\d+)/i.exec(buffer.subarray(0, headerEnd).toString('utf8'))
    if (match === null) return
    const length = Number(match[1])
    if (buffer.length < headerEnd + 4 + length) return
    const message = JSON.parse(buffer.subarray(headerEnd + 4, headerEnd + 4 + length).toString('utf8'))
    buffer = buffer.subarray(headerEnd + 4 + length)
    if (message.type !== 'request') continue
    if (message.command === 'initialize') {
      send({ seq: 1, type: 'response', request_seq: message.seq, command: 'initialize', success: false, message: 'adapter refuses to initialize' })
      setTimeout(() => { process.exit(0) }, 10)
      return
    }
    send({ seq: 2, type: 'response', request_seq: message.seq, command: message.command, success: true, body: {} })
  }
})
