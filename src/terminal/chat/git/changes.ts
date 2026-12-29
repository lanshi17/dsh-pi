/** Data for the changes overlay. Git and completed tool cards describe different scopes. */
import type { FileDiff } from '@deepseek-ai/dsh-tools'
import { prefixBytes } from '../../../shared/text/utils.ts'
import type { Palette } from '../../core/theme.ts'
import { renderDiff } from '../../components/transcript/transcript.ts'
import { messages } from '../../core/i18n.ts'
import {
  branchSummary, gitStatusGroups, patchTone, readGitStatus, runGitCommand, type GitRunner,
} from './git.ts'
import { PREVIEW_BYTES, PREVIEW_LINES, previewText, readPreviewFile, type PreviewDocument } from '../workspace/file-preview.ts'
import { repositoryRoot } from './worktree.ts'

export interface ChangedFile {
  readonly path: string
  readonly code: string
  readonly scope: keyof ReturnType<typeof gitStatusGroups> | 'chat'
  readonly origin?: string
  readonly hunks?: readonly FileDiff[]
}

export interface Changes {
  readonly root: string
  readonly title: string
  readonly files: readonly ChangedFile[]
  readonly empty: string
}

/** Porcelain paths are always relative to the repository root. */
export async function gitChanges(runner: GitRunner, cwd: string): Promise<Changes> {
  const root = await repositoryRoot(runner, cwd)
  const status = await readGitStatus(runner, root, 'all')
  const groups = gitStatusGroups(status)
  const files: ChangedFile[] = []
  for (const scope of ['conflicts', 'staged', 'unstaged', 'untracked'] as const) {
    for (const entry of groups[scope]) {
      files.push({ scope, path: entry.path, origin: entry.origin, code: entry.index + entry.worktree })
    }
  }
  return { root, files, title: 'Git · ' + branchSummary(status), empty: messages().filePreview.clean }
}

/** Both live and replayed cards expose only successful result-time diffs. */
export function chatChanges(
  root: string,
  cards: Iterable<{ readonly appliedDiffs: readonly FileDiff[] }>,
  title?: string,
): Changes {
  const paths = new Map<string, FileDiff[]>()
  for (const card of cards) {
    for (const diff of card.appliedDiffs) {
      const hunks = paths.get(diff.path) ?? []
      hunks.push(diff)
      paths.set(diff.path, hunks)
    }
  }
  const files = Array.from(paths, ([path, hunks]): ChangedFile => ({ path, scope: 'chat', code: '±', hunks }))
  const t = messages().filePreview
  return { root, files, title: title ?? t.chat, empty: t.noEdits }
}

/** The panel already names the file. Keep mode/rename metadata and the actual hunks. */
function gitPatch(patch: string, palette: Palette): PreviewDocument {
  const doc = previewText(patch)
  const lines: string[] = []
  let next: number | undefined
  let firstLine: number | undefined
  let added = 0
  let removed = 0
  for (const line of doc.lines) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/u.exec(line)
    if (hunk) next = Number(hunk[1])
    if (next === undefined && /^(?:diff --git |index |--- |\+\+\+ )/u.test(line)) continue
    if (next !== undefined && (line.startsWith('+') || line.startsWith('-'))) {
      firstLine ??= Math.max(1, next)
      if (line.startsWith('+')) {
        added++
        next++
        lines.push(palette.success(line))
      } else {
        removed++
        lines.push(palette.error(line))
      }
    } else {
      if (next !== undefined && line.startsWith(' ')) next++
      const tone = patchTone(line)
      lines.push(tone ? palette[tone](line) : line)
    }
  }
  return { lines, truncated: doc.truncated, stats: firstLine ? { added, removed, firstLine } : undefined }
}

export async function readChangeDiff(
  runner: GitRunner, root: string, file: ChangedFile, palette: Palette, maxDiffEditLength: number,
): Promise<PreviewDocument> {
  if (file.scope === 'untracked') {
    const doc = await readPreviewFile(root, file.path)
    return { ...doc, lines: doc.lines.map(line => palette.success('+ ' + line)), stats: { added: doc.lines.length, removed: 0 } }
  }
  if (file.hunks) {
    const lines: string[] = []
    let remaining = PREVIEW_BYTES
    let added = 0
    let removed = 0
    let approximate = false
    for (const hunk of file.hunks) {
      const oldSize = Buffer.byteLength(hunk.oldText ?? '')
      const newSize = Buffer.byteLength(hunk.newText)
      // Let a short side give its unused half to the larger one.
      const oldLimit = Math.max(Math.floor(remaining / 2), remaining - newSize)
      const rendered = renderDiff({
        oldText: hunk.oldText === null ? null : prefixBytes(hunk.oldText, oldLimit),
        newText: prefixBytes(hunk.newText, remaining - Math.min(oldLimit, oldSize)),
      }, maxDiffEditLength, palette)
      added += rendered.added
      removed += rendered.removed
      approximate ||= rendered.approximate
      if (lines.length && lines.length < PREVIEW_LINES) lines.push('')
      for (const line of rendered.lines) {
        if (lines.length >= PREVIEW_LINES) return { lines, truncated: true }
        lines.push(line)
      }
      remaining -= oldSize + newSize
      if (remaining < 0) return { lines, truncated: true }
    }
    return { lines, truncated: false, stats: approximate ? undefined : { added, removed } }
  }
  // Pass each raw path separately. Git pathspec magic is active even after "--".
  const staged = file.scope === 'staged'
  const patch = await runGitCommand(runner, root, [
    '--literal-pathspecs', '-c', 'core.quotePath=false', 'diff', '--no-ext-diff', '--no-textconv', '--no-color',
    ...staged ? ['--cached'] : [], '--', file.path, ...file.origin && staged ? [file.origin] : [],
  ])
  return gitPatch(patch, palette)
}
