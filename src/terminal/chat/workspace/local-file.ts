/**
 * `/local`: edit Markdown notes, rules and handoffs in this workspace's private
 * data directory, never in the source tree.
 *
 * @module dsh-pi/terminal/chat/local-file
 */

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync, type Dirent } from 'node:fs'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { checkedDataPath, workspaceDataDir } from '../../../shared/config/data-paths.js'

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

/** The local root for one workspace; cwd is session workspace; returns the absolute data directory. */
export function localRoot(cwd: string, dshHome: string | undefined = process.env['DSH_HOME']): string {
  return workspaceDataDir(cwd, dshHome)
}

/** Resolve a typed name inside the local root; root is absolute local root; rawName is text after `/local`; returns the absolute target, or a usage error. */
export function resolveLocalTarget(root: string, rawName: string, anchor: string = process.env['DSH_HOME'] || root): LocalResolve {
  const name = rawName.trim()
  if (name === '') return { error: 'Name a file, for example /local notes.' }
  if (name.length > MAX_LOCAL_NAME_CHARS) {
    return { error: `File name is longer than ${String(MAX_LOCAL_NAME_CHARS)} characters.` }
  }
  if (/[\u0000-\u001f\u007f]/u.test(name)) return { error: 'File name contains control characters.' }
  if (isAbsolute(name)) return { error: 'Name a workspace data file, not an absolute path.' }
  const withExtension = /\.[A-Za-z0-9]+$/u.test(name) ? name : `${name}.md`
  try {
    const path = checkedDataPath(root, withExtension, anchor)
    return { target: { path, name: relative(root, path).split(sep).join('/') } }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

/** List the Markdown files the picker offers, sorted by root-relative name; root is absolute local root; returns up to {@link MAX_LOCAL_FILES} names; a missing root lists nothing. */
export function listLocalFiles(root: string, anchor: string = process.env['DSH_HOME'] || dirname(root)): string[] {
  const files: string[] = []
  const walk = (directory: string): void => {
    let entries: Dirent[]
    try {
      entries = readdirSync(checkedDataPath(dirname(root), directory, anchor), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (files.length >= MAX_LOCAL_FILES) return
      if (SKIPPED_DIRECTORIES.has(entry.name)) continue
      const path = join(directory, entry.name)
      if (entry.isDirectory()) {
        walk(path)
        continue
      }
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue
      files.push(relative(root, path).split(sep).join('/'))
    }
  }
  walk(root)
  return files.sort()
}

/** Create one local file (and its parent directories) when it does not exist; path is absolute target inside the local root. */
export function createLocalFile(path: string, anchor: string = process.env['DSH_HOME'] || dirname(path)): void {
  checkedDataPath(dirname(path), path, anchor)
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  if (!existsSync(path)) writeFileSync(path, '', { flag: 'wx', mode: 0o600 })
}

/** Split one editor command line into an executable and its arguments; double quotes, single quotes and backslash escapes are honored; an empty or blank value yields `undefined`; value is `$VISUAL` or `$EDITOR` contents; returns the parsed command, or `undefined`. */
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

/** The configured editor: `$VISUAL` wins over `$EDITOR`, the usual convention; env is process environment; returns the parsed command, or `undefined` when neither is usable. */
export function editorCommandFromEnv(env: NodeJS.ProcessEnv): EditorCommand | undefined {
  return parseEditorCommand(env['VISUAL']) ?? parseEditorCommand(env['EDITOR'])
}

/** Run the editor on one file with the terminal handed over to it; editor is parsed editor command; path is absolute file path; returns the exit status, or the spawn failure. */
export function runEditor(editor: EditorCommand, path: string): { readonly status: number | null, readonly error?: string } {
  // POSIX `sh -c` uses the first extra argument as `$0` and the next one as
  // `$1`. A shell wrapper spells `$0` in the command line itself, so append
  // the file without duplicating that command name.
  const args = [...editor.args, path]
  const result = spawnSync(editor.command, args, { stdio: 'inherit' })
  if (result.error !== undefined) {
    const code = (result.error as NodeJS.ErrnoException).code
    const message = result.error.message
    return { status: null, error: code !== undefined && !message.includes(code) ? `${message} (${code})` : message }
  }
  return { status: result.status }
}
