/**
 * `/local`: open a Markdown file under the workspace's `.dsh-pi/` directory in
 * the user's external editor.
 *
 * oh-my-pi opens `local://` session artifacts through its internal URL router;
 * dsh-pi has no such router, so the analogue is the workspace's own `.dsh-pi/`
 * tree — handoff notes, durable rules and scratch files. Names resolve inside
 * that root only, so a name taken from the transcript can never escape the
 * workspace.
 *
 * @module dsh-pi/terminal/chat/local-file
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

/** Longest file name accepted, in characters. */
export const MAX_LOCAL_NAME_CHARS = 200

/** Most files the picker lists. */
export const MAX_LOCAL_FILES = 200

/** Directory names never scanned for local files. */
const SKIPPED_DIRECTORIES = new Set(['exports', 'node_modules', '.git'])

/** One parsed external-editor command. */
export interface EditorCommand {
  readonly command: string
  readonly args: readonly string[]
}

/** A resolved file inside the local root. */
export interface LocalTarget {
  /** Absolute path handed to the editor. */
  readonly path: string
  /** Root-relative name shown to the user, using `/` separators. */
  readonly name: string
}

/** Resolution result for one typed name. */
export type LocalResolve = { readonly target: LocalTarget } | { readonly error: string }

/**
 * The local root for one workspace.
 * @param cwd - session workspace.
 * @returns the absolute `.dsh-pi` directory.
 */
export function localRoot(cwd: string): string {
  return join(cwd, '.dsh-pi')
}

/**
 * Resolve a typed name inside the local root.
 * @param root - absolute local root.
 * @param rawName - text after `/local`.
 * @returns the absolute target, or a usage error.
 */
export function resolveLocalTarget(root: string, rawName: string): LocalResolve {
  const name = rawName.trim()
  if (name === '') return { error: 'Name a file, for example /local notes.' }
  if (name.length > MAX_LOCAL_NAME_CHARS) {
    return { error: `File name is longer than ${String(MAX_LOCAL_NAME_CHARS)} characters.` }
  }
  if (/[\u0000-\u001f\u007f]/u.test(name)) return { error: 'File name contains control characters.' }
  if (isAbsolute(name)) return { error: 'Name a file inside .dsh-pi, not an absolute path.' }
  const withExtension = /\.[A-Za-z0-9]+$/u.test(name) ? name : `${name}.md`
  const path = resolve(root, withExtension)
  const rel = relative(root, path)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    return { error: 'Name a file inside .dsh-pi.' }
  }
  return { target: { path, name: rel.split(sep).join('/') } }
}

/**
 * List the Markdown files the picker offers, sorted by root-relative name.
 * @param root - absolute local root.
 * @returns up to {@link MAX_LOCAL_FILES} names; a missing root lists nothing.
 */
export function listLocalFiles(root: string): string[] {
  const files: string[] = []
  const walk = (directory: string): void => {
    let entries: string[]
    try {
      entries = readdirSync(directory).sort()
    } catch {
      return
    }
    for (const entry of entries) {
      if (files.length >= MAX_LOCAL_FILES) return
      if (SKIPPED_DIRECTORIES.has(entry)) continue
      const path = join(directory, entry)
      let isDirectory = false
      try {
        isDirectory = statSync(path).isDirectory()
      } catch {
        continue
      }
      if (isDirectory) {
        walk(path)
        continue
      }
      if (!entry.toLowerCase().endsWith('.md')) continue
      files.push(relative(root, path).split(sep).join('/'))
    }
  }
  walk(root)
  return files
}

/**
 * Create one local file (and its parent directories) when it does not exist.
 * @param path - absolute target inside the local root.
 */
export function createLocalFile(path: string): void {
  mkdirSync(dirname(path), { recursive: true })
  if (!existsSync(path)) writeFileSync(path, '', 'utf8')
}

/**
 * Split one editor command line into an executable and its arguments.
 * Double quotes, single quotes and backslash escapes are honored; an empty or
 * blank value yields `undefined`.
 * @param value - `$VISUAL` or `$EDITOR` contents.
 * @returns the parsed command, or `undefined`.
 */
export function parseEditorCommand(value: string | undefined): EditorCommand | undefined {
  if (value === undefined) return undefined
  const args: string[] = []
  let current = ''
  let quote: '"' | "'" | undefined
  let started = false
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index] as string
    if (quote !== undefined) {
      if (character === quote) {
        quote = undefined
        continue
      }
      current += character
      continue
    }
    if (character === '"' || character === "'") {
      quote = character
      started = true
      continue
    }
    if (character === '\\' && index + 1 < value.length) {
      index += 1
      current += value[index] as string
      started = true
      continue
    }
    if (/\s/u.test(character)) {
      if (started) args.push(current)
      current = ''
      started = false
      continue
    }
    current += character
    started = true
  }
  if (started) args.push(current)
  const [command, ...rest] = args
  if (command === undefined || command === '') return undefined
  return { command, args: rest }
}

/**
 * The configured editor: `$VISUAL` wins over `$EDITOR`, the usual convention.
 * @param env - process environment.
 * @returns the parsed command, or `undefined` when neither is usable.
 */
export function editorCommandFromEnv(env: NodeJS.ProcessEnv): EditorCommand | undefined {
  return parseEditorCommand(env['VISUAL']) ?? parseEditorCommand(env['EDITOR'])
}

/**
 * Run the editor on one file with the terminal handed over to it.
 * @param editor - parsed editor command.
 * @param path - absolute file path.
 * @returns the exit status, or the spawn failure.
 */
export function runEditor(editor: EditorCommand, path: string): { readonly status: number | null, readonly error?: string } {
  // POSIX `sh -c` uses the first extra argument as `$0` and the next one as
  // `$1`. A shell wrapper spells `$0` in the command line itself, so append
  // the file without duplicating that command name.
  const args = [...editor.args, path]
  const result = spawnSync(editor.command, args, { stdio: 'inherit' })
  if (result.error !== undefined) return { status: null, error: result.error.message }
  return { status: result.status }
}
