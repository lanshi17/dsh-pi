/** Canonical DSH mutation results and conservative, line-level ownership. */
import { diffLines } from 'diff'
import { isAbsolute } from 'node:path'

export class CommitError extends Error {}

export interface FileChange {
  readonly path: string
  readonly before: string | null
  readonly after: string | null
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function mutation(value: unknown): value is FileChange {
  return record(value) && typeof value.path === 'string' && isAbsolute(value.path)
    && (value.before === null || typeof value.before === 'string')
    && (value.after === null || typeof value.after === 'string')
    && !(value.before === null && value.after === null)
}

/** `value`, unlike `meta.diffs`, contains complete, applied file images. */
export function toolChanges(name: string, value: unknown): FileChange[] {
  if (!record(value)) return []
  if (name === 'edit' || name === 'write') {
    if (!mutation(value) || value.after === null || value.before === value.after) return []
    // An update can report a null before-image when the provider's byte cap
    // is exceeded. It is not evidence that the agent created the file.
    if (name === 'edit' ? value.before === null : value.operation !== (value.before === null ? 'create' : 'update')) return []
    return [value]
  }
  if (name !== 'apply_patch' || value.phase !== 'commit' || value.cancelled !== false || !Array.isArray(value.operations)) return []
  const changes: FileChange[] = []
  for (const op of value.operations) {
    if (!record(op) || op.status !== 'completed' || !Array.isArray(op.changes)) return []
    const [first, second] = op.changes
    if (!mutation(first) || op.changes.length !== (op.kind === 'move' ? 2 : 1)) return []
    switch (op.kind) {
      case 'add': if (first.after === null) return []; break
      case 'update': if (first.before === null || first.after === null) return []; break
      case 'delete': if (first.after !== null) return []; break
      case 'move':
        if (first.after === null || !mutation(second) || second.after !== null) return []
        changes.push(second)
        break
      default: return []
    }
    if (first.before !== first.after) changes.push(first)
  }
  return changes
}

interface Hunk {
  start: number
  end: number
  text: string
}

/** Offsets into the common base, including newline bytes in each line. */
function hunks(base: string, to: string): Hunk[] {
  const changes = diffLines(base, to, { maxEditLength: 4096 })
  if (changes === undefined) throw new CommitError('Changes too large to attribute safely. Review and commit manually.')
  const result: Hunk[] = []
  let offset = 0
  let pending: Hunk | undefined
  for (const part of changes) {
    if (part.added || part.removed) {
      if (pending === undefined) {
        pending = { start: offset, end: offset, text: '' }
        result.push(pending)
      }
      if (part.added) pending.text += part.value
      else pending.end += part.value.length
    } else pending = undefined
    if (!part.added) offset += part.value.length
  }
  return result
}

/** A repeated line on either side of a gap admits another equally valid alignment. */
function ambiguousGap(base: string, hunk: Hunk): boolean {
  const { start, end, text } = hunk
  const removed = base.slice(start, end)
  if (start > 0) {
    const previous = base.slice(start === 1 ? 0 : base.lastIndexOf('\n', start - 2) + 1, start)
    if (removed === previous || text === previous || removed.endsWith(`\n${previous}`) || text.endsWith(`\n${previous}`)) return true
  }
  if (end < base.length) {
    const next = base.indexOf('\n', end)
    const following = base.slice(end, next === -1 ? base.length : next + 1)
    if (removed.startsWith(following) || text.startsWith(following)) return true
  }
  return false
}

function unique(text: string, context: string): boolean {
  if (context === '') return false
  const needle = `\n${context}`
  const first = text.indexOf(needle)
  return text.startsWith(context) ? first === -1 : first !== -1 && first === text.lastIndexOf(needle)
}

/**
 * Apply only base → edited to a different file image. Each owned change must
 * lie in an unchanged, uniquely aligned span of base → target. Never use
 * fuzzy patch matching: Git's preferred alignment of duplicate lines need
 * not identify the line the tool actually touched.
 */
function project(base: string | null, edited: string | null, target: string | null, path: string): string | null {
  if (base === target) return edited
  if (base === edited) return target
  const conflict = new CommitError(`Cannot isolate this chat's changes to ${path}: overlapping or ambiguous edits. Review and commit manually.`)
  if (base === null || edited === null || target === null) throw conflict
  const foreign = hunks(base, target)
  if (foreign.some(hunk => ambiguousGap(base, hunk))) throw conflict
  let index = 0
  let shift = 0
  let left = 0
  let verified = false
  let cursor = 0
  let result = ''
  for (const own of hunks(base, edited)) {
    let next = foreign[index]
    while (next !== undefined && next.end <= own.start) {
      if (next.start === own.start && own.start === own.end) throw conflict
      shift += next.text.length - (next.end - next.start)
      left = next.end
      next = foreign[++index]
      verified = false
    }
    const right = next?.start ?? base.length
    if (own.end > right || (own.start === own.end && own.start === right && next !== undefined)) throw conflict
    // A pure append still has an unambiguous EOF anchor when a user's
    // staged/unstaged tail fills the entire preceding span. Never join two
    // unfinished lines or duplicate an insertion already in the target.
    const append = own.start === base.length && left === base.length && base.endsWith('\n')
      && target.endsWith('\n') && !target.endsWith(own.text)
    if (!verified && !append) {
      const span = base.slice(left, right)
      if (!unique(base, span) || !unique(target, span)) throw conflict
      verified = true
    }
    result += target.slice(cursor, own.start + shift) + own.text
    cursor = own.end + shift
  }
  return result + target.slice(cursor)
}

/** Verify that every edit survives on disk, then transplant it to HEAD and index independently. */
export function isolate(changes: readonly FileChange[], head: string | null, index: string | null, work: string | null): {
  head: string | null
  index: string | null
} {
  for (let i = changes.length - 1; i >= 0; i--) {
    const { path, before, after } = changes[i]!
    work = project(after, before, work, path)
  }
  for (const { path, before, after } of changes) {
    const same = head === index
    head = project(before, after, head, path)
    index = same ? head : project(before, after, index, path)
  }
  return { head, index }
}
