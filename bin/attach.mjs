/** Encode a local file or clipboard image for a single bracketed paste over SSH. */
import { spawnSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { basename, extname } from 'node:path'
import { promisify } from 'node:util'
import { nativeClipboardCommands } from '../lib/types/terminal/core/clipboard.js'
import { MAX_PASTED_IMAGE_BYTES, decodeAttachmentUri, readClipboardImage } from '../lib/types/terminal/chat/composer/paste-attachments.js'

const images = new Map([['.png', 'png'], ['.jpg', 'jpeg'], ['.jpeg', 'jpeg'], ['.gif', 'gif'], ['.webp', 'webp']])

export async function copyAttachment(args) {
  const code = args.includes('--code')
  const stdout = args.includes('--stdout')
  const files = args.filter(arg => arg !== '--code' && arg !== '--stdout')
  if (files.length > 1 || files[0]?.startsWith('-') || (code && !files.length)) {
    throw new Error('usage: dsh-pi attach [--stdout] [--code] [file]')
  }
  let header, data
  if (files.length) {
    const file = files[0]
    const stats = statSync(file)
    if (!stats.isFile() || !stats.size || stats.size > MAX_PASTED_IMAGE_BYTES) throw new Error('expected a non-empty file up to 8 MiB')
    data = readFileSync(file)
    const image = images.get(extname(file).toLowerCase())
    header = image && !code ? `image/${image}` : `application/x-dsh-${code ? 'code' : 'file'};name=${encodeURIComponent(basename(file))}`
  } else {
    const image = await readClipboardImage()
    if (!image) throw new Error('no readable clipboard image, supply a local file path')
    header = image.mimeType
    data = image.data
  }
  const uri = `data:${header};base64,${data.toString('base64')}`
  if (!decodeAttachmentUri(uri)) throw new Error('invalid attachment or larger than 8 MiB. Code must be UTF-8')
  if (stdout) {
    if (process.stdout.isTTY) throw new Error('pipe --stdout to a clipboard writer')
    await promisify(process.stdout.write.bind(process.stdout))(uri)
    return
  }
  const writer = nativeClipboardCommands()[0]
  if (writer) {
    const result = spawnSync(writer.command, writer.args, {
      input: uri, stdio: ['pipe', 'ignore', 'inherit'], env: { ...process.env, ...writer.env }, timeout: 15000,
    })
    if (result.error) throw result.error
    if (result.status !== 0) throw new Error(`${writer.command} could not write the clipboard`)
  } else if (process.stdout.isTTY) {
    // Fallback for a client terminal without wl-copy/xclip: OSC 52 writes the
    // terminal's own clipboard directly. Some terminals cap the payload.
    await promisify(process.stdout.write.bind(process.stdout))(`\x1b]52;c;${Buffer.from(uri).toString('base64')}\x07`)
  } else {
    throw new Error('no clipboard writer found, pipe --stdout to a local clipboard command')
  }
  process.stderr.write('Attachment copied. Paste in the remote dsh-pi prompt.\n')
}
