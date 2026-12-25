/**
 * One-directory path completion for slash-command arguments such as `/save`.
 * Unlike the `@file` index this is a plain shell-style listing: no fuzzy
 * traversal, no index lifetime, and directory results keep the completion open.
 * @module dsh-pi/terminal/chat/path-completion
 */

import { readdirSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { homeDirectory } from '../../../shared/text/utils.js'
import type { ArgumentSuggestion } from '../../core/slash.ts'

/** Maximum entries offered for one directory. */
const MAX_PATH_COMPLETIONS = 20

/**
 * Complete a relative or absolute path argument.
 *
 * @param prefix - path text after any command flags.
 * @param cwd - directory relative paths resolve against.
 * @param home - expansion target for a `~/` prefix (tests override it).
 * @returns matching entries, directories first; an empty array when the
 *   directory cannot be read.
 */
export function pathArgumentCompletions(prefix: string, cwd: string, home = homeDirectory()): ArgumentSuggestion[] {
  if (/\n/u.test(prefix)) return []
  const display = prefix.replaceAll('\\', '/')
  const slash = display.lastIndexOf('/')
  const directoryDisplay = slash < 0 ? '' : display.slice(0, slash + 1)
  const fragment = slash < 0 ? display : display.slice(slash + 1)
  const directory = directoryDisplay.startsWith('~/')
    ? resolve(home, directoryDisplay.slice(2))
    : isAbsolute(directoryDisplay)
      ? resolve(directoryDisplay)
      : resolve(cwd, directoryDisplay)
  let entries
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch {
    return []
  }
  const showHidden = fragment.startsWith('.')
  const matches = entries
    .filter(entry => showHidden || !entry.name.startsWith('.'))
    .filter(entry => entry.name.toLowerCase().startsWith(fragment.toLowerCase()))
    .map((entry) => {
      const isDirectory = entry.isDirectory()
        || (entry.isSymbolicLink()
          && statSync(join(directory, entry.name), { throwIfNoEntry: false })?.isDirectory() === true)
      return {
        value: `${directoryDisplay}${entry.name}${isDirectory ? '/' : ''}`,
        label: `${entry.name}${isDirectory ? '/' : ''}`,
        description: isDirectory ? 'Folder' : 'File',
        directory: isDirectory,
      }
    })
    .sort((left, right) => left.directory !== right.directory
      ? left.directory ? -1 : 1
      : left.label < right.label ? -1 : left.label > right.label ? 1 : 0)
    .slice(0, MAX_PATH_COMPLETIONS)
  return matches.map(({ value, label, description }) => ({ value, label, description }))
}
