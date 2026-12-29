import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { resolveConfig } from '../src/shared/config/config.js'
import type { CommandDefinitionLike, CommandInvocationLike } from '../src/shared/contracts/contracts.js'
import {
  commandRoots,
  expandCommandBody,
  loadPromptCommands,
  MAX_COMMAND_ARG_CHARS,
  MAX_COMMAND_BODY_CHARS,
  MAX_COMMAND_FILE_BYTES,
  readCommandFile,
  registerPromptCommands,
} from '../src/tools/custom-commands.js'

function fixture(): { root: string; project: string; user: string; config: ReturnType<typeof resolveConfig>; cleanup(): void } {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pi-commands-'))
  const project = join(root, 'project-commands')
  const user = join(root, 'user-commands')
  mkdirSync(project, { recursive: true })
  mkdirSync(user, { recursive: true })
  return {
    root,
    project,
    user,
    config: resolveConfig({ projectCommandsDir: project, userCommandsDir: user }),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}

function invocation(rawInput: string): CommandInvocationLike {
  return {
    agent: { session: { id: 'session-1' }, followup: () => {} },
    rawInput,
    signal: new AbortController().signal,
  }
}

test('discovers prompt commands with frontmatter and project precedence', t => {
  const { project, user, config, cleanup } = fixture()
  t.after(cleanup)
  writeFileSync(join(project, 'review-pr.md'), [
    '---',
    'name: review-pr',
    'description: Review a pull request',
    '---',
    '',
    'Review $ARGUMENTS with focus on $1.',
  ].join('\n'), 'utf8')
  writeFileSync(join(project, 'plain.md'), '# Plain prompt\n\nDo the plain thing.', 'utf8')
  writeFileSync(join(user, 'plain.md'), 'The user copy should lose to the project copy.', 'utf8')
  writeFileSync(join(user, 'user-only.md'), 'A user command.', 'utf8')
  writeFileSync(join(project, 'bad name.md'), 'invalid filename', 'utf8')
  writeFileSync(join(project, 'empty.md'), '---\nname: empty\n---\n', 'utf8')
  writeFileSync(join(project, '.hidden.md'), 'hidden', 'utf8')

  const commands = loadPromptCommands(config, {})
  assert.deepEqual(commands.map(command => command.command), ['dsh-plain', 'dsh-review-pr', 'dsh-user-only'])
  const plain = commands[0]
  assert.equal(plain?.scope, 'project')
  assert.equal(plain?.description, 'Plain prompt')
  assert.match(plain?.body ?? '', /Do the plain thing/u)
  const review = commands[1]
  assert.equal(review?.description, 'Review a pull request')
  assert.equal(commands[2]?.scope, 'user')

  assert.equal(loadPromptCommands(config, {}, project).length, 3, 'explicit cwd is used for the relative-command root')
  assert.deepEqual(commandRoots(config, '/work').map(root => root.scope), ['project', 'user'])
})

test('rejects oversized files and invalid names', t => {
  const { root, config, cleanup } = fixture()
  t.after(cleanup)
  const huge = join(root, 'huge.md')
  writeFileSync(huge, 'x'.repeat(MAX_COMMAND_FILE_BYTES + 1), 'utf8')
  assert.equal(readCommandFile(huge, 'project', {}), undefined)
  const bad = join(root, 'UPPER.md')
  writeFileSync(bad, 'body', 'utf8')
  assert.equal(readCommandFile(bad, 'project', {})?.command, 'dsh-upper')
  const body = join(root, 'too-long.md')
  writeFileSync(body, 'y'.repeat(MAX_COMMAND_BODY_CHARS + 1), 'utf8')
  assert.equal(readCommandFile(body, 'project', {}), undefined)
  assert.equal(loadPromptCommands(config, {}).length, 0)
})

test('promptCommandPrefix config can register bare command names', t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-commands-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'ship.md'), 'Ship $ARGUMENTS', 'utf8')
  const config = resolveConfig({ projectCommandsDir: dir, promptCommandPrefix: '', customCommandMaxFiles: 1 })
  const commands = loadPromptCommands(config, {})
  assert.equal(commands.length, 1)
  assert.equal(commands[0]?.command, 'ship')
})

test('expands arguments, positional parameters, and appends unplaced arguments', () => {
  assert.equal(expandCommandBody('Review $ARGUMENTS', '123 auth'), 'Review 123 auth')
  assert.equal(expandCommandBody('Focus $1 and $2', 'auth tests'), 'Focus auth and tests')
  assert.equal(expandCommandBody('Focus $3', 'auth tests'), 'Focus')
  assert.equal(expandCommandBody('{{args}}', 'x y'), 'x y')
  assert.equal(expandCommandBody('Do the thing.', 'extra words'), 'Do the thing.\n\nArguments: extra words')
  assert.equal(expandCommandBody('Do $ARGUMENTS.', ''), 'Do .')
  assert.equal(expandCommandBody('Run $ARGUMENTS', 'cost $1'), 'Run cost $1', 'arguments are not rescanned as placeholders')
  const long = expandCommandBody('$ARGUMENTS', 'a'.repeat(MAX_COMMAND_ARG_CHARS * 2))
  assert.equal(long.length, MAX_COMMAND_ARG_CHARS)
  assert.equal(expandCommandBody('x'.repeat(MAX_COMMAND_BODY_CHARS + 10), ''), 'x'.repeat(MAX_COMMAND_BODY_CHARS))
})

test('registers /dsh-<name> commands and queues the expanded prompt', t => {
  const { project, config, cleanup } = fixture()
  t.after(cleanup)
  writeFileSync(join(project, 'review-pr.md'), 'Review $1 please.', 'utf8')
  const files = loadPromptCommands(config, {})
  const registered: CommandDefinitionLike[] = []
  const disposers = registerPromptCommands({
    register(definition) {
      registered.push(definition)
      return () => {
        const index = registered.indexOf(definition)
        if (index !== -1) registered.splice(index, 1)
      }
    },
  }, files, {})
  assert.deepEqual(registered.map(command => command.name), ['dsh-review-pr'])
  assert.equal(registered[0]?.recordInput, true)

  const seen: unknown[] = []
  const agent = { session: { id: 's' }, followup: (message: unknown) => { seen.push(message) } }
  const result = registered[0]?.handler({ agent, rawInput: ' 42 ', signal: new AbortController().signal }) as {
    kind: string
    text?: string
  }
  assert.equal(result.kind, 'success')
  assert.match(result.text ?? '', /Queued \/dsh-review-pr/u)
  const message = seen[0] as { content: { text: string }[]; source: { kind: string } }
  assert.equal(message.source.kind, 'user')
  assert.equal(message.content[0]?.text, 'Review 42 please.')

  const missing = registered[0]?.handler({
    agent: { session: { id: 's' } },
    rawInput: 'x',
    signal: new AbortController().signal,
  }) as { kind: string; text: string }
  assert.equal(missing.kind, 'error')

  const broken = registered[0]?.handler({
    agent: { session: { id: 's' }, followup: () => { throw new Error('inbox closed') } },
    rawInput: 'x',
    signal: new AbortController().signal,
  }) as { kind: string; text: string }
  assert.equal(broken.kind, 'error')
  assert.match(broken.text, /inbox closed/u)

  for (const dispose of disposers) dispose()
  assert.equal(registered.length, 0)
})
