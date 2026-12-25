/**
 * Local images referenced from markdown (`![alt](path)` on their own line).
 * The terminal renders them through pi-tui's Kitty/Sixel path and falls back
 * to a text marker when the file is missing or the terminal has no graphics.
 * Only local files are read; URLs are left to the text renderer.
 * @module dsh-pi/terminal/chat/images
 */

import { readFileSync, statSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { homeDirectory } from '../../shared/text/utils.js'

/** One local image reference parsed from a markdown line. */
export interface ImageRef {
  readonly alt: string
  readonly path: string
}

/** A markdown document split around standalone image lines. */
export interface MarkdownPart {
  readonly kind: 'markdown' | 'image'
  readonly text: string
  readonly ref?: ImageRef
}

/** Loaded image bytes ready for the terminal renderer. */
export interface LocalImage {
  readonly base64: string
  readonly mime: string
  readonly filename: string
  readonly bytes: number
}

/** Largest file `/image` rendering will read. */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024

const IMAGE_LINE = /^\s*!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/u

const MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
}

/**
 * Parse one standalone markdown image line.
 * @param line - a single source line.
 * @returns the reference, or undefined for any other line.
 */
export function imageLine(line: string): ImageRef | undefined {
  const match = IMAGE_LINE.exec(line)
  if (match === null) return undefined
  const path = match[2] as string
  if (/^[a-z][a-z0-9+.-]*:/iu.test(path) && !/^[a-z]:[\\/]/iu.test(path)) return undefined
  return { alt: match[1] ?? '', path }
}

/**
 * Split markdown into ordinary segments and standalone image lines.
 * @param text - markdown source.
 * @returns ordered parts; image parts carry their reference.
 */
export function splitImages(text: string): MarkdownPart[] {
  const parts: MarkdownPart[] = []
  let buffer: string[] = []
  const flush = (): void => {
    if (buffer.length > 0) {
      parts.push({ kind: 'markdown', text: buffer.join('\n') })
      buffer = []
    }
  }
  for (const line of text.split('\n')) {
    const ref = imageLine(line)
    if (ref === undefined) {
      buffer.push(line)
      continue
    }
    flush()
    parts.push({ kind: 'image', text: line, ref })
  }
  flush()
  return parts
}

/**
 * Resolve one markdown path against the session workspace.
 * @param path - absolute, `~`-relative, or workspace-relative path.
 * @param cwd - session workspace.
 * @returns the absolute path.
 */
export function resolveImagePath(path: string, cwd: string): string {
  if (path.startsWith('~/')) return resolve(homeDirectory(), path.slice(2))
  return isAbsolute(path) ? path : resolve(cwd, path)
}

/**
 * Read one local image for the terminal renderer.
 * @param path - markdown path.
 * @param cwd - session workspace.
 * @param maxBytes - size cap.
 * @returns the encoded image, or undefined when unsupported, missing or too large.
 */
export function readLocalImage(path: string, cwd: string, maxBytes = MAX_IMAGE_BYTES): LocalImage | undefined {
  const absolute = resolveImagePath(path, cwd)
  const extension = /\.([a-z0-9]+)$/iu.exec(absolute)?.[1]?.toLowerCase()
  if (extension === undefined) return undefined
  const mime = MIME_BY_EXTENSION[extension]
  if (mime === undefined) return undefined
  try {
    const stats = statSync(absolute)
    if (!stats.isFile() || stats.size === 0 || stats.size > maxBytes) return undefined
    return {
      base64: readFileSync(absolute).toString('base64'),
      mime,
      filename: absolute,
      bytes: stats.size,
    }
  } catch {
    return undefined
  }
}
