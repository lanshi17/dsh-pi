/** In-band client clipboard reads over SSH. https://sw.kovidgoyal.net/kitty/clipboard/ */
import { randomUUID } from 'node:crypto'
import { Key, matchesKey } from '@earendil-works/pi-tui'
import { classifyMultiplexer, wrapScreenPassthrough, wrapTmuxPassthrough, type ClipboardMultiplexer } from './clipboard.ts'
import { CLIPBOARD_IMAGE_TYPES, decodeBase64, MAX_PASTED_IMAGE_BYTES, rasterPayload, type PastePayload } from './paste-attachments.ts'

const OSC = '\x1b]5522;'
const ST = '\x1b\\'
const LIST = '.'
const TEXT = ['text/plain;charset=utf-8', 'text/plain', 'UTF8_STRING']
const MAX_TEXT_BYTES = 64 * 1024 * 1024

interface Transfer {
  id?: string
  mime: string
  selected?: string
  primary: boolean
  password?: string
  chunks: Buffer[]
  bytes: number
  started: boolean
}

/** pi-tui emits one sequence at a time, but may flush incomplete OSCs after 10 ms. */
export class RemoteClipboard {
  private enabled = false
  private active = false
  private fragment = ''
  private pending?: Transfer
  private timer?: NodeJS.Timeout
  private queue: string[] = []

  constructor(
    private readonly writeRaw: (sequence: string) => void,
    private readonly input: (sequence: string) => void,
    private readonly receive: (payload: PastePayload) => void,
    private readonly failed: () => void,
    private readonly timeout = 5000,
    private readonly multiplexer: ClipboardMultiplexer = classifyMultiplexer(),
  ) {}

  private write(sequence: string): void {
    // Never replace bracketed paste in an outer terminal when a multiplexer
    // may drop its replies. Explicit reads can still try passthrough.
    if (this.multiplexer && sequence.startsWith('\x1b[')) return this.writeRaw(sequence)
    if (this.multiplexer === 'tmux') return this.writeRaw(wrapTmuxPassthrough(sequence))
    if (this.multiplexer === 'screen') return this.writeRaw(wrapScreenPassthrough(sequence))
    this.writeRaw(sequence)
  }

  start(): void {
    // tmux/screen/zellij drop or swallow unknown clipboard queries by default;
    // pasting there falls back to `dsh-pi attach` instead of probing.
    if (this.multiplexer !== null) return
    this.active = true
    this.write('\x1b[?5522$p')
  }

  stop(): void {
    this.active = false
    if (this.enabled) this.write('\x1b[?5522l')
    this.enabled = false
    this.fragment = ''
    this.queue = []
    this.finish()
  }

  /** Explicit Ctrl+V also works on terminals with reads but without paste events. */
  readImage(): void {
    if (!this.active || this.pending) return
    this.request(CLIPBOARD_IMAGE_TYPES.join(' '), false)
  }

  private request(mime: string, primary: boolean, password?: string): void {
    const id = randomUUID()
    this.pending = { id, mime, primary, password, chunks: [], bytes: 0, started: false }
    this.armTimeout()
    const location = primary ? ':loc=primary' : ''
    const token = password ? `:pw=${password}:name=UGFzdGUgZXZlbnQ=` : ''
    this.write(`${OSC}type=read:id=${id}${location}${token};${Buffer.from(mime).toString('base64')}${ST}`)
  }

  private armTimeout(): void {
    if (this.timer) this.timer.refresh()
    else this.timer = setTimeout(() => this.finish(), this.timeout)
  }

  private finish(payload?: PastePayload): void {
    clearTimeout(this.timer)
    this.timer = undefined
    this.pending = undefined
    this.fragment = ''
    if (!this.active) return
    if (payload) this.receive(payload)
    else this.failed()
    const queued = this.queue
    this.queue = []
    for (const key of queued) this.handleInput(key)
  }

  /** Keep replies out of editors and preserve input order during a transfer. */
  handleInput(data: string): void {
    const mode = /^\x1b\[\?5522;([0-4])\$y$/u.exec(data)
    if (mode) {
      if (this.active && !this.enabled && /[123]/u.test(mode[1]!)) {
        this.enabled = true
        this.write('\x1b[?5522h')
      }
      return
    }
    if (this.fragment || data.startsWith(OSC) || (data.startsWith('\x1b]') && OSC.startsWith(data))) {
      const packet = this.fragment + data
      if (!packet.endsWith(ST) && !packet.endsWith('\x07')) {
        if (packet.length > 8192) return this.finish()
        this.fragment = packet
        this.armTimeout()
        return
      }
      this.fragment = ''
      if (!this.pending) {
        clearTimeout(this.timer)
        this.timer = undefined
      }
      this.packet(packet.slice(OSC.length, packet.endsWith(ST) ? -2 : -1))
      return
    }
    if (!this.pending) return this.input(data)
    if (matchesKey(data, Key.ctrl('c'))) {
      this.queue = []
      this.finish()
      this.input(data)
      return
    }
    this.queue.push(data)
  }

  private packet(body: string): void {
    const [header, encoded, extra] = body.split(';')
    const fields = new Map<string, string>()
    for (const pair of header!.split(':')) {
      const sep = pair.indexOf('=')
      if (sep > 0) fields.set(pair.slice(0, sep), pair.slice(sep + 1))
    }
    if (fields.get('type') !== 'read') return
    const id = fields.get('id')
    const status = fields.get('status')
    const password = fields.get('pw')
    if (status !== undefined && /^E(?:N|P|B|I|F)/u.test(status)) {
      if (this.pending === undefined || id === undefined || id === this.pending.id) this.finish()
      return
    }
    if (!id && this.enabled && this.pending?.id) {
      // A second paste event can arrive before the first read completes.
      this.queue.push(`${OSC}${body}${ST}`)
      return
    }
    if (!this.pending && !id && this.enabled && status === 'OK') {
      this.pending = { mime: LIST, primary: fields.get('loc') === 'primary', password, chunks: [], bytes: 0, started: false }
    }
    const transfer = this.pending
    if (!transfer || id !== transfer.id) return
    if (extra !== undefined || (password !== undefined && (transfer.password !== password || !decodeBase64(password, 1024)))) return this.finish()
    this.armTimeout()
    if (status === 'OK' && !transfer.started) {
      transfer.started = true
      return
    }
    if (!transfer.started) return this.finish()
    if (status === 'DATA') {
      const mime = decodeBase64(fields.get('mime') ?? '', 128)?.toString()
      if (!mime || !transfer.mime.split(' ').includes(mime)) return this.finish()
      // Ctrl+V can request several formats. Keep the first available raster only.
      if (transfer.mime.includes(' ')) {
        transfer.selected ??= mime
        if (transfer.selected !== mime) return
      }
      const chunk = decodeBase64(encoded ?? '', 4096)
      if (!chunk) return this.finish()
      const limit = mime === LIST ? 65536 : TEXT.includes(mime) ? MAX_TEXT_BYTES : MAX_PASTED_IMAGE_BYTES
      transfer.bytes += chunk.length
      if (transfer.bytes > limit) return this.finish()
      transfer.chunks.push(chunk)
      return
    }
    if (status !== 'DONE' || !transfer.bytes) return this.finish()
    const bytes = Buffer.concat(transfer.chunks, transfer.bytes)
    if (transfer.mime === LIST) {
      const offers = new Set(bytes.toString().trim().split(/\s+/u))
      const mime = [...CLIPBOARD_IMAGE_TYPES, ...TEXT].find(type => offers.has(type))
      if (!mime) return this.finish()
      return this.request(mime, transfer.primary, transfer.password)
    }
    if (TEXT.includes(transfer.mime)) {
      let text: string
      try {
        text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
      } catch {
        return this.finish()
      }
      return this.finish({ kind: 'text', text })
    }
    this.finish(rasterPayload(bytes.toString('base64'), transfer.selected ?? transfer.mime))
  }
}
