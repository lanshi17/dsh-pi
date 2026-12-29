/** Publish a reviewed tree without ever staging the worktree or committing the user's index. */
import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { constants, existsSync } from 'node:fs'
import { copyFile, lstat, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { scrubbedParentEnv } from '@deepseek-ai/dsh-subprocess'
import { CommitError, isolate, type FileChange } from './commit-edits.ts'
import type { CommitPreview } from './commit.ts'

const run = promisify(execFile)
const limit = 8 * 1024 * 1024
const decode = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const stale = 'Repository changed since preview. Run /commit again.'

type Git = (args: string[], options?: { index?: string; input?: string; allowMissing?: boolean }) => Promise<string>

function gitAt(cwd: string): Git {
  const env = scrubbedParentEnv()
  // In particular, never inherit a hook's private index or alternate worktree.
  for (const key in env) if (key.startsWith('GIT_')) delete env[key]
  env.GIT_NO_REPLACE_OBJECTS = '1'
  return async (args, options = {}) => {
    const proc = run('git', args, {
      cwd, env: options.index ? { ...env, GIT_INDEX_FILE: options.index } : env,
      timeout: 15_000, maxBuffer: limit, windowsHide: true, encoding: 'buffer',
    })
    proc.child.stdin?.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE') proc.child.kill()
    }).end(options.input)
    try {
      return decode.decode((await proc).stdout)
    } catch (error) {
      const failure = error as { code?: number; stderr?: Buffer }
      if (options.allowMissing && failure.code === 1) return ''
      throw new CommitError(failure.stderr?.toString().trim() || (error as Error).message)
    }
  }
}

interface Repository {
  root: string
  dir: string
  git: Git
  index: string
}

async function state(repo: Repository) {
  const { dir, git, index } = repo
  if (['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer'].some(name => existsSync(join(dir, name)))) {
    throw new CommitError('Finish the current Git operation before committing.')
  }
  if (await git(['ls-files', '-u', '-z'])) throw new CommitError('Resolve merge conflicts before committing.')
  const head = (await git(['rev-parse', '--verify', '--quiet', 'HEAD'], { allowMissing: true })).trim()
  const branch = await git(['symbolic-ref', '-q', 'HEAD'], { allowMissing: true })
  if (!head && !branch) throw new CommitError('Cannot determine repository HEAD.')
  const digest = existsSync(index) ? createHash('sha256').update(await readFile(index)).digest('hex') : ''
  return { head, branch, digest }
}

function group(root: string, journal: readonly FileChange[]): Map<string, FileChange[]> {
  const groups = new Map<string, FileChange[]>()
  for (const change of journal) {
    if (change.before === change.after) continue
    const rel = relative(root, change.path)
    const parts = rel.split(sep)
    if (!rel || isAbsolute(rel) || parts.includes('..') || parts.some(p => p.toLowerCase() === '.git')
      || /[\x00-\x1f\x7f]/u.test(rel) || /^\.env/iu.test(basename(rel))) {
      throw new CommitError('Cannot safely commit an external, private or invalid path.')
    }
    const path = parts.join('/')
    const edits = groups.get(path) ?? []
    const prior = edits.at(-1)
    // Collapse consecutive results, but never bridge a gap that may contain
    // another author's work. Those changes are projected separately.
    if (prior && prior.after === change.before) {
      edits.pop()
      if (prior.before !== change.after) edits.push({ path, before: prior.before, after: change.after })
    } else edits.push(change)
    if (edits.length) groups.set(path, edits)
    else groups.delete(path)
  }
  return groups
}

interface Entry { mode: string; oid: string }

/** Both ls-tree and ls-files --stage use mode, object identity and a tab before the literal path. */
function entries(output: string): Map<string, Entry> {
  const result = new Map<string, Entry>()
  for (const record of output.split('\0')) {
    if (!record) continue
    const match = /^(100644|100755) (?:blob )?([a-f0-9]+)(?: 0)?\t(.+)$/u.exec(record)
    if (!match) throw new CommitError('Only regular, non-conflicted text files can be committed.')
    result.set(match[3]!, { mode: match[1]!, oid: match[2]! })
  }
  return result
}

function plain(text: string): string {
  if (text.includes('\0') || text.includes('\r\n') || text.startsWith('\uFEFF')) {
    throw new CommitError('Cannot verify binary, BOM or CRLF file changes against DSH text snapshots.')
  }
  return text
}

interface Snapshot { text: string | null; mode?: number }

async function onDisk(repo: Repository, path: string): Promise<Snapshot> {
  const full = join(repo.root, path)
  const parent = dirname(full)
  if (await realpath(parent) !== parent || (await repo.git(['-C', parent, 'rev-parse', '--show-toplevel'])).trimEnd() !== repo.root) {
    throw new CommitError(`Cannot attribute a symlink or nested repository: ${path}`)
  }
  const stat = await lstat(full).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return undefined
  })
  if (!stat) return { text: null }
  if (!stat.isFile() || stat.size > limit) throw new CommitError(`Cannot safely read ${path}.`)
  return { mode: stat.mode, text: plain(decode.decode(await readFile(full))) }
}

/** Prepare two sets of index records: HEAD + chat, and the user's index + chat. */
async function prepare(repo: Repository, head: string, changes: Map<string, FileChange[]>) {
  const { git } = repo
  const paths = [...changes.keys()]
  if (!paths.length) throw new CommitError('Nothing to commit: this chat’s edits cancel out.')
  const tracked = head ? entries(await git(['--literal-pathspecs', 'ls-tree', '-z', head, '--', ...paths])) : new Map<string, Entry>()
  const staged = entries(await git(['--literal-pathspecs', 'ls-files', '-s', '-z', '--', ...paths]))
  const zeros = '0'.repeat(head.length || (await git(['hash-object', '--stdin'])).trim().length)
  const disk = new Map<string, Snapshot>()
  let commitRecords = ''
  let indexRecords = ''
  for (const [path, edits] of changes) {
    const original = tracked.get(path)
    const pending = staged.get(path)
    const work = await onDisk(repo, path)
    disk.set(path, work)
    if (!original && await git(['check-ignore', '-z', '--stdin'], { input: `${path}\0`, allowMissing: true })) {
      throw new CommitError(`Refusing to commit ignored path: ${path}`)
    }
    const base = original ? plain(await git(['cat-file', 'blob', original.oid])) : null
    const index = pending?.oid === original?.oid ? base : pending ? plain(await git(['cat-file', 'blob', pending.oid])) : null
    const isolated = isolate(edits, base, index, work.text)
    const hash = async (text: string | null) => text === null ? zeros : (await git(['hash-object', '-w', '--stdin'], { input: plain(text) })).trim()
    const oid = await hash(isolated.head)
    const stagedOid = isolated.head === isolated.index ? oid : await hash(isolated.index)
    commitRecords += `${isolated.head === null ? '0' : original?.mode ?? '100644'} ${oid}\t${path}\0`
    indexRecords += `${isolated.index === null ? '0' : pending?.mode ?? '100644'} ${stagedOid}\t${path}\0`
  }
  return { disk, commitRecords, indexRecords }
}

/** Build a private index for the preview. No temporary files survive a cancelled confirmation. */
export async function previewChanges(cwd: string, journal: readonly FileChange[], validate: () => void, consume: () => void): Promise<CommitPreview> {
  const root = (await gitAt(cwd)(['rev-parse', '--show-toplevel'])).trimEnd()
  const git = gitAt(root)
  const dir = (await git(['rev-parse', '--absolute-git-dir'])).trimEnd()
  const repo = { root, git, dir, index: join(dir, 'index') }
  const before = await state(repo)
  validate()
  const { disk, commitRecords, indexRecords } = await prepare(repo, before.head, group(root, journal))
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-preview-'))
  let tree: string
  let patch: string
  try {
    const index = join(tmp, 'index')
    await git(['read-tree', before.head || '--empty'], { index })
    await git(['update-index', '-z', '--index-info'], { index, input: commitRecords })
    tree = (await git(['write-tree'], { index })).trim()
    patch = await git(['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--text', '--stat', '--patch', '-U0', ...(before.head ? [before.head] : []), '--'], { index })
  } finally {
    await rm(tmp, { force: true, recursive: true })
  }
  const split = patch.search(/^diff --git /mu)
  if (split < 0) throw new CommitError('Nothing to commit: no verified changes remain.')
  const revalidate = async () => {
    const current = await state(repo)
    if (current.head !== before.head || current.branch !== before.branch || current.digest !== before.digest) throw new CommitError(stale)
    for (const [path, snapshot] of disk) {
      const actual = await onDisk(repo, path)
      if (actual.mode !== snapshot.mode || actual.text !== snapshot.text) throw new CommitError(stale)
    }
    validate()
  }
  validate()
  return {
    stat: patch.slice(0, split).trimEnd(),
    diff: patch.slice(split),
    async commit(message) {
      validate()
      if (!message.trim()) throw new CommitError('A commit message is required.')
      const lock = `${repo.index}.lock`
      let published = false
      // Hold Git's normal writer lock while preparing the replacement index.
      // Never remove a lock that another process already owns.
      if (before.digest) await copyFile(repo.index, lock, constants.COPYFILE_EXCL)
      else await writeFile(lock, '', { flag: 'wx' })
      try {
        await revalidate()
        if (!before.digest) await git(['read-tree', '--empty'], { index: lock })
        await git(['update-index', '-z', '--index-info'], { index: lock, input: indexRecords })
        const hash = await createCommit(repo, tree, before.head, message, revalidate)
        const subject = message.trim().split('\n')[0]!
        await git(['update-ref', '-m', `commit: ${subject}`, 'HEAD', hash, before.head || '0'.repeat(hash.length)])
        consume()
        try {
          await rename(lock, repo.index)
          published = true
        } catch (error) {
          throw new CommitError(`Commit ${hash} succeeded but Git could not publish the index: ${(error as Error).message}`)
        }
        return { hash: hash.slice(0, 12), subject }
      } finally {
        if (!published) await rm(lock, { force: true })
      }
    },
  }
}

/** Hooks see only the proposed tree. Never publish a different tree or message behind the confirmation. */
async function createCommit(repo: Repository, tree: string, head: string, message: string, revalidate: () => Promise<void>): Promise<string> {
  const { git } = repo
  const tmp = await mkdtemp(join(tmpdir(), 'dsh-commit-'))
  try {
    const index = join(tmp, 'index')
    const file = join(tmp, 'COMMIT_EDITMSG')
    await git(['read-tree', tree], { index })
    await git(['hook', 'run', '--ignore-missing', 'pre-commit'], { index })
    const input = `${message.trim()}\n`
    await writeFile(file, input)
    await git(['hook', 'run', '--ignore-missing', 'prepare-commit-msg', '--', file, 'message'], { index })
    await git(['hook', 'run', '--ignore-missing', 'commit-msg', '--', file], { index })
    if ((await git(['write-tree'], { index })).trim() !== tree || await readFile(file, 'utf8') !== input) {
      throw new CommitError('A Git hook changed the reviewed commit. Review and commit manually.')
    }
    await revalidate()
    return (await git(['commit-tree', tree, ...(head ? ['-p', head] : [])], { input })).trim()
  } finally {
    await rm(tmp, { force: true, recursive: true })
  }
}
