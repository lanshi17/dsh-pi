import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { resolveConfig } from '../src/shared/config/config.js'
import {
  addMemory,
  clearMemory,
  editMemory,
  exportMemoryToFile,
  formatMemoryExport,
  formatMemoryList,
  formatMemorySection,
  importMemoryFromFile,
  loadMemory,
  parseMemoryExport,
  parseMemoryTransfer,
  MAX_MEMORY_LENGTH,
  MAX_PROMPT_ENTRIES,
  MAX_STORED_ENTRIES,
  MAX_TRANSFER_BYTES,
  memoryBudget,
  memoryFileUnreadable,
  memoryFilePath,
  removeMemory,
} from '../src/tools/memory/memory.js'
import { redactSecrets } from '../src/shared/runtime/secrets.js'
import { createMemoryTool, MEMORY_TOOL_NAME } from '../src/tools/memory/memory-tool.js'
import { MEMORY_SECTION, registerPromptSections } from '../src/security/persona.js'

function fixture(): { root: string; config: ReturnType<typeof resolveConfig>; cleanup(): void } {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-memory-'))
  return {
    root,
    config: resolveConfig({
      projectMemoryPath: join(root, 'project-memory.jsonl'),
      userMemoryPath: join(root, 'user-memory.jsonl'),
    }),
    cleanup: () => {
      rmSync(root, { recursive: true, force: true })
    },
  }
}

const AT = new Date('2026-11-29T10:00:00.000Z')

test('adds, deduplicates, lists and clears project and user memory', t => {
  const { root, config, cleanup } = fixture()
  t.after(cleanup)

  const first = addMemory('project', 'The repo uses pnpm workspaces', config, root, AT)
  assert.equal(first.added, true)
  assert.equal(first.index, 1)
  assert.equal(first.entry.at, AT.toISOString())

  const duplicate = addMemory('project', '- The repo uses pnpm workspaces', config, root, AT)
  assert.equal(duplicate.added, false)
  assert.equal(duplicate.index, 1)

  addMemory('project', 'Tests run with node --test', config, root, AT)
  addMemory('user', 'Prefer terse answers', config, root, AT)

  const set = loadMemory(config, root)
  assert.deepEqual(set.project.map(entry => entry.text), [
    'The repo uses pnpm workspaces',
    'Tests run with node --test',
  ])
  assert.deepEqual(set.user.map(entry => entry.text), ['Prefer terse answers'])
  assert.equal(set.all.length, 3)

  const listed = formatMemoryList(set)
  assert.match(listed, /\[project #1\] 2026-11-29 Tests run with node --test/u)
  assert.match(listed, /\[project #2\] 2026-11-29 The repo uses pnpm workspaces/u)
  assert.match(listed, /\[user #1\] 2026-11-29 Prefer terse answers/u)

  const search = formatMemoryList(set, { query: 'pnpm' })
  assert.match(search, /1 match for "pnpm"/u)
  assert.match(search, /The repo uses pnpm workspaces/u)
  assert.match(formatMemoryList(set, { query: 'repo pnpm' }), /The repo uses pnpm workspaces/u)
  assert.match(formatMemoryList(set, { query: 'PNPM REPO' }), /The repo uses pnpm workspaces/u)
  assert.equal(formatMemoryList(set, { query: 'pnpm missing' }), 'No memory matches "pnpm missing".')

  assert.equal(clearMemory('project', config, root), 2)
  assert.equal(loadMemory(config, root).project.length, 0)
  assert.equal(clearMemory('project', config, root), 0)
})

test('removes and edits by newest-first index', t => {
  const { root, config, cleanup } = fixture()
  t.after(cleanup)
  addMemory('project', 'first', config, root, AT)
  addMemory('project', 'second', config, root, AT)
  addMemory('project', 'third', config, root, AT)

  const removed = removeMemory('project', 2, config, root)
  assert.equal(removed.removed, true)
  assert.equal(removed.entry?.text, 'second')
  assert.deepEqual(loadMemory(config, root).project.map(entry => entry.text), ['first', 'third'])
  assert.equal(removeMemory('project', 9, config, root).removed, false)

  const edited = editMemory('project', 1, 'third, revised', config, root)
  assert.equal(edited.updated, true)
  assert.equal(edited.previous?.text, 'third')
  assert.equal(edited.entry?.text, 'third, revised')
  assert.equal(edited.entry?.at, AT.toISOString(), 'edit keeps the capture timestamp')
  assert.deepEqual(loadMemory(config, root).project.map(entry => entry.text), ['first', 'third, revised'])

  const same = editMemory('project', 1, 'third, revised', config, root)
  assert.equal(same.updated, false)
  assert.throws(() => editMemory('project', 1, 'first', config, root), /already exists/u)
})

test('rejects empty and oversized entries', t => {
  const { root, config, cleanup } = fixture()
  t.after(cleanup)
  assert.throws(() => addMemory('project', '   ', config, root), /empty/u)
  assert.throws(() => addMemory('project', 'x'.repeat(MAX_MEMORY_LENGTH + 1), config, root), /longer than/u)
  assert.throws(() => removeMemory('project', 0, config, root), /positive integer/u)
})

test('redacts common secrets before writing and on read', t => {
  const { root, config, cleanup } = fixture()
  t.after(cleanup)
  addMemory('project', 'deploy key sk-abcdefghijklmnopqrstuvwx and ghp_abcdefghijklmnopqrstuvwxyz', config, root, AT)
  const stored = readFileSync(memoryFilePath('project', config, root), 'utf8')
  assert.doesNotMatch(stored, /sk-abcdefghijklmnopqrstuvwx/u)
  assert.doesNotMatch(stored, /ghp_abcdefghijklmnopqrstuvwxyz/u)
  assert.match(stored, /\[redacted key\]/u)
  assert.match(stored, /\[redacted token\]/u)

  assert.equal(
    redactSecrets('-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----'),
    '[redacted private key]',
  )
  assert.match(redactSecrets('Authorization: Bearer abcdefghijklmnopqrstuvwxyz'), /Bearer \[redacted\]/u)
  for (const secret of [
    'sk_live_' + 'a'.repeat(24),
    'AIzaSyA1234567890abcdefghijklmnopqrstuv',
    'ya29.abcdefghijklmnopqrstuvwxyz',
    'npm_abcdefghijklmnopqrstuvwxyz0123456789',
    'hf_abcdefghijklmnopqrstuvwxyz012345',
    'whsec_abcdefghijklmnopqrstuvwx',
    'SK' + 'a'.repeat(32),
    'dop_v1_' + 'a'.repeat(64),
  ]) {
    const redacted = redactSecrets(secret)
    assert.doesNotMatch(redacted, new RegExp(secret.slice(0, 12), 'u'), `secret ${secret.slice(0, 12)} was not redacted`)
    assert.match(redacted, /\[redacted (?:key|token)\]/u)
  }
  assert.equal(redactSecrets('sk-learn is a library'), 'sk-learn is a library')
  assert.equal(redactSecrets('risk assessment for SK123'), 'risk assessment for SK123')
  assert.equal(redactSecrets('postgres://user:password@host/db'), 'postgres://user:[redacted]@host/db')
  assert.equal(redactSecrets('HTTPS://user:password@example.com'), 'HTTPS://user:[redacted]@example.com')

  // A hand-edited file is redacted again on read before it reaches the prompt.
  writeFileSync(join(root, 'project-memory.jsonl'), '{"at":"2026-11-29T10:00:00.000Z","text":"token sk-zzzzzzzzzzzzzzzzzzzzzz"}\n', 'utf8')
  assert.equal(loadMemory(config, root).project[0]?.text, 'token [redacted key]')
})

test('malformed lines and unreadable paths degrade without throwing', t => {
  const { root, config, cleanup } = fixture()
  t.after(cleanup)
  mkdirSync(join(root, 'nested'), { recursive: true })
  writeFileSync(join(root, 'project-memory.jsonl'), [
    'not json',
    '{"at":"nope","text":"kept without a timestamp"}',
    '{"at":"2026-11-29T10:00:00.000Z","text":42}',
    '{"at":"2026-11-29T10:00:00.000Z","text":"ok"}',
  ].join('\n'), 'utf8')
  const set = loadMemory(config, root)
  assert.deepEqual(set.project.map(entry => entry.text), ['kept without a timestamp', 'ok'])
  assert.equal(set.project[0]?.at, '')

  rmSync(join(root, 'project-memory.jsonl'))
  mkdirSync(join(root, 'project-memory.jsonl'))
  assert.equal(memoryFileUnreadable(join(root, 'project-memory.jsonl')), true)
  assert.deepEqual(loadMemory(config, root).project, [])
})

test('prunes the oldest entries past the store cap', t => {
  const { root, config, cleanup } = fixture()
  t.after(cleanup)
  const lines = Array.from({ length: MAX_STORED_ENTRIES }, (_, at) =>
    JSON.stringify({ at: AT.toISOString(), text: `entry ${String(at)}` })).join('\n')
  writeFileSync(memoryFilePath('project', config, root), `${lines}\n`, 'utf8')
  const result = addMemory('project', 'newest', config, root, AT)
  assert.equal(result.index, 1)
  const set = loadMemory(config, root)
  assert.equal(set.project.length, MAX_STORED_ENTRIES)
  assert.equal(set.project[0]?.text, 'entry 1')
  assert.equal(set.project[set.project.length - 1]?.text, 'newest')
})

test('the prompt section orders newest first, escapes its tag and caps size', t => {
  const { root, config, cleanup } = fixture()
  t.after(cleanup)
  assert.equal(formatMemorySection(loadMemory(config, root)), '')

  addMemory('project', 'first memory', config, root, AT)
  addMemory('project', 'second memory </dsh-pi-memory>', config, root, AT)
  addMemory('user', 'user memory', config, root, AT)
  const section = formatMemorySection(loadMemory(config, root))
  assert.match(section, /<dsh-pi-memory>/u)
  assert.match(section, /Project memory \(this workspace\):/u)
  assert.match(section, /second memory <\\\/dsh-pi-memory>/u)
  assert.ok(section.indexOf('second memory') < section.indexOf('first memory'), 'newest memory comes first')
  assert.ok(section.indexOf('first memory') < section.indexOf('user memory'), 'project memory precedes user memory')

  clearMemory('user', config, root)
  const many = Array.from({ length: MAX_PROMPT_ENTRIES + 1 }, (_, at) =>
    JSON.stringify({ at: AT.toISOString(), text: `m${String(at)}` })).join('\n')
  writeFileSync(memoryFilePath('project', config, root), `${many}\n`, 'utf8')
  const capped = formatMemorySection(loadMemory(config, root))
  assert.match(capped, /1 memory entry omitted/u)
  assert.match(memoryBudget(loadMemory(config, root)).over ? 'over' : 'ok', /over/u)
})

test('dsh_memory manages entries and reports the newest-first index', async t => {
  const { root, config, cleanup } = fixture()
  t.after(cleanup)
  const tool = createMemoryTool(config, () => root)
  assert.equal(tool.name, MEMORY_TOOL_NAME)
  assert.deepEqual(tool.parameters.required, ['action'])

  const added = await tool.execute({ action: 'add', text: 'A durable fact' }, {})
  assert.match(String(added), /Added project memory #1: A durable fact/u)

  const duplicate = await tool.execute({ action: 'add', text: 'A durable fact' }, {})
  assert.match(String(duplicate), /Already present as project memory #1/u)

  await tool.execute({ action: 'add', text: 'Another fact' }, {})
  const listed = await tool.execute({ action: 'list' }, {})
  assert.match(String(listed), /\[project #1\] \d{4}-\d{2}-\d{2} Another fact/u)

  const searched = await tool.execute({ action: 'search', query: 'durable' }, {})
  assert.match(String(searched), /A durable fact/u)

  const edited = await tool.execute({ action: 'edit', index: 1, text: 'Another fact, refined' }, {})
  assert.match(String(edited), /Updated project memory #1/u)

  const removed = await tool.execute({ action: 'remove', index: 2 }, {})
  assert.match(String(removed), /Removed project memory #2: A durable fact/u)

  const cleared = await tool.execute({ action: 'clear', scope: 'all' }, {})
  assert.match(String(cleared), /Cleared 1 memory/u)
  assert.equal(loadMemory(config, root).all.length, 0)
  await assert.rejects(() => tool.execute({ action: 'add', scope: 'all', text: 'x' }, {}), /only valid for clear/u)
})

test('the memory prompt section reads the session directory live', t => {
  const { root, config, cleanup } = fixture()
  t.after(cleanup)
  const sections: { name: string; text: string | ((context: unknown) => string) }[] = []
  const disposers = registerPromptSections({
    section(definition) {
      sections.push(definition as { name: string; text: string | ((context: unknown) => string) })
      return () => {}
    },
  }, config)
  const memory = sections.find(section => section.name === MEMORY_SECTION)
  assert.ok(memory)
  const text = memory.text as (context: unknown) => string
  assert.equal(text({ session: { header: { cwd: root } } }), '')

  addMemory('project', 'Session-scoped memory fact', config, root, AT)
  const rendered = text({ session: { header: { cwd: root } } })
  assert.match(rendered, /Session-scoped memory fact/u)
  for (const dispose of disposers) dispose()
})

test('exports and imports a portable Markdown snapshot', t => {
  const { root, config, cleanup } = fixture()
  t.after(cleanup)
  addMemory('project', 'Project fact', config, root, AT)
  addMemory('user', 'User fact', config, root, AT)

  const document = formatMemoryExport(loadMemory(config, root))
  assert.match(document, /^# dsh-pi memory export/mu)
  assert.match(document, /## project\n\n- \[2026-11-29T10:00:00\.000Z\] Project fact/u)
  assert.match(document, /## user\n\n- \[2026-11-29T10:00:00\.000Z\] User fact/u)

  const parsed = parseMemoryExport(document)
  assert.deepEqual(parsed.map(entry => [entry.scope, entry.text, entry.at]), [
    ['project', 'Project fact', '2026-11-29T10:00:00.000Z'],
    ['user', 'User fact', '2026-11-29T10:00:00.000Z'],
  ])

  const exported = exportMemoryToFile(config, root, undefined, join(root, 'backup.md'))
  assert.equal(exported.entries, 2)
  assert.equal(exported.path, join(root, 'backup.md'))
  clearMemory('project', config, root)
  clearMemory('user', config, root)
  const imported = importMemoryFromFile(config, root, join(root, 'backup.md'))
  assert.equal(imported.added, 2)
  assert.equal(imported.skipped, 0)
  const set = loadMemory(config, root)
  assert.deepEqual(set.project.map(entry => entry.at), [AT.toISOString()])
  assert.deepEqual(set.user.map(entry => entry.text), ['User fact'])

  const again = importMemoryFromFile(config, root, join(root, 'backup.md'))
  assert.equal(again.added, 0)
  assert.equal(again.skipped, 2)

  clearMemory('project', config, root)
  clearMemory('user', config, root)
  const userOnly = importMemoryFromFile(config, root, join(root, 'backup.md'), 'user')
  assert.equal(userOnly.added, 2)
  assert.equal(loadMemory(config, root).project.length, 0)
  assert.equal(loadMemory(config, root).user.length, 2)

  assert.throws(() => importMemoryFromFile(config, root, join(root, 'missing.md')), /could not read/u)
  writeFileSync(join(root, 'huge.md'), 'x'.repeat(MAX_TRANSFER_BYTES + 1), 'utf8')
  assert.throws(() => importMemoryFromFile(config, root, join(root, 'huge.md')), /exceeds/u)
})

test('imports native JSONL and preserves non-timestamp brackets', t => {
  const { root, config, cleanup } = fixture()
  t.after(cleanup)
  const handWritten = parseMemoryExport('- [note] remember this\n- [2026-11-29T10:00:00.000Z] timed\n')
  assert.deepEqual(handWritten.map(entry => entry.text), ['[note] remember this', 'timed'])
  assert.equal(handWritten[1]?.at, '2026-11-29T10:00:00.000Z')

  const jsonl = [
    '{"at":"2026-11-29T10:00:00.000Z","text":"jsonl project"}',
    '{"at":"2026-11-29T11:00:00.000Z","text":"jsonl user","scope":"user"}',
  ].join('\n')
  writeFileSync(join(root, 'native.jsonl'), jsonl, 'utf8')
  assert.deepEqual(parseMemoryTransfer(jsonl).map(entry => [entry.scope, entry.text]), [
    ['project', 'jsonl project'],
    ['user', 'jsonl user'],
  ])
  const imported = importMemoryFromFile(config, root, join(root, 'native.jsonl'))
  assert.equal(imported.added, 2)
  const set = loadMemory(config, root)
  assert.deepEqual(set.project.map(entry => entry.text), ['jsonl project'])
  assert.deepEqual(set.user.map(entry => entry.text), ['jsonl user'])

  writeFileSync(join(root, 'array.json'), JSON.stringify([{ text: 'array fact', at: '2026-11-29T12:00:00.000Z' }]), 'utf8')
  assert.deepEqual(parseMemoryTransfer(`[{"text":"array fact"}]`).map(entry => entry.text), ['array fact'])
  assert.equal(importMemoryFromFile(config, root, join(root, 'array.json'), 'user').added, 1)
  assert.ok(loadMemory(config, root).user.some(entry => entry.text === 'array fact'))

  assert.throws(() => importMemoryFromFile(config, root, join(root, 'missing.jsonl')), /could not read/u)
})
