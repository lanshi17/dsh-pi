/**
 * Minimal DAP adapter for tests: initialize/initialized, launch (entry stop),
 * setBreakpoints, stepping (breakpoint stop), threads, stack, scopes,
 * variables, evaluate and disconnect.
 */
let buffer = ''
let seq = 0
let program = '/tmp/fake-program'

function send(message) {
  const body = JSON.stringify({ seq: ++seq, ...message })
  process.stdout.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)
}

function respond(request, body = {}) {
  send({ type: 'response', request_seq: request.seq, success: true, command: request.command, body })
}

function event(name, body) {
  send({ type: 'event', event: name, body })
}

function dispatch(message) {
  const { type, command, arguments: args } = message
  if (type !== 'request') return
  switch (command) {
    case 'initialize':
      respond(message, { supportsConfigurationDoneRequest: true })
      event('initialized', {})
      return
    case 'launch':
      program = typeof args.program === 'string' ? args.program : program
      respond(message)
      setTimeout(() => event('stopped', { reason: 'entry', threadId: 1 }), 5)
      return
    case 'attach':
      respond(message)
      setTimeout(() => event('stopped', { reason: 'attach', threadId: 1 }), 5)
      return
    case 'configurationDone':
      respond(message)
      return
    case 'setBreakpoints': {
      const lines = Array.isArray(args.breakpoints) ? args.breakpoints.map(entry => entry.line) : []
      respond(message, { breakpoints: lines.map(line => ({ verified: true, line })) })
      return
    }
    case 'continue':
    case 'next':
    case 'stepIn':
    case 'stepOut':
      respond(message, { allThreadsContinued: true })
      setTimeout(() => event('stopped', { reason: 'breakpoint', threadId: 1 }), 5)
      return
    case 'pause':
      respond(message)
      setTimeout(() => event('stopped', { reason: 'pause', threadId: 1 }), 5)
      return
    case 'threads':
      respond(message, { threads: [{ id: 1, name: 'main' }] })
      return
    case 'stackTrace':
      respond(message, {
        stackFrames: [
          { id: 1, name: 'main', source: { path: program }, line: 3, column: 1 },
          { id: 2, name: 'caller', source: { path: '/tmp/x.js' }, line: 9, column: 2 },
        ],
      })
      return
    case 'scopes':
      respond(message, { scopes: [{ name: 'Locals', variablesReference: 1 }] })
      return
    case 'variables':
      respond(message, { variables: [{ name: 'x', value: '1', type: 'number', variablesReference: 0 }] })
      return
    case 'evaluate':
      respond(message, { result: '42', type: 'number' })
      return
    case 'disconnect':
      respond(message)
      setTimeout(() => process.exit(0), 5)
      return
    default:
      send({ type: 'response', request_seq: message.seq, success: false, command, message: `unknown command ${String(command)}` })
  }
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
