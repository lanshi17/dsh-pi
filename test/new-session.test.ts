/**
 * `/new` hands the process back to the launcher with a fresh-session request;
 * the checks here pin the refusals (running turn, no launcher), the durable
 * request, and the re-entry when the request cannot be written.
 * @module dsh-pi/test/new-session
 */

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import type { TUI } from '@earendil-works/pi-tui'
import type { Context } from '@deepseek-ai/cordis'
import { startNewSession, type NewSessionDeps } from '../src/terminal/chat/new-session.ts'
import type { HintEditor } from '../src/terminal/chat/helpers.ts'
import type { ScreenController } from '../src/terminal/screen.ts'

interface Harness {
  readonly deps: NewSessionDeps
  readonly notices: [string, string | undefined][]
  readonly exits: number[]
  readonly writes: unknown[]
  readonly screenCalls: string[]
  readonly uiCalls: string[]
}

function harness(options: {
  status?: 'idle' | 'running'
  cache?: { write(session: Session): Promise<void> }
  newSession?: () => Promise<void>
  cwd?: string
} = {}): Harness {
  const notices: [string, string | undefined][] = []
  const exits: number[] = []
  const writes: unknown[] = []
  const screenCalls: string[] = []
  const uiCalls: string[] = []
  const session = { id: 'main-session-1', header: { cwd: options.cwd ?? '/workspace' } } as unknown as Session
  const agent = { status: options.status ?? 'idle', session } as unknown as Agent
  const cache = options.cache ?? { write: async (value: Session) => { writes.push(value) } }
  const deps = {
    ctx: {
      get: (name: string) => (name === 'sessionProjectionCache' ? cache : undefined),
      logger: { warn() {} },
    } as unknown as Context,
    agent,
    runtime: {
      terminal: { drainInput: async () => {} },
      exit: (code: number) => { exits.push(code) },
      ...options.newSession === undefined ? {} : { newSession: options.newSession },
    },
    resolved: {},
    palette: {},
    overlayManager: {},
    requestRender() {},
    isDisposed: () => false,
    appendNotice: (message: string, kind?: string) => { notices.push([message, kind]) },
    ui: {
      stop: () => { uiCalls.push('stop') },
      start: () => { uiCalls.push('start') },
      requestRender: () => { uiCalls.push('requestRender') },
      setFocus: () => { uiCalls.push('setFocus') },
    } as unknown as TUI,
    editor: {} as HintEditor,
    screen: {
      leave: () => { screenCalls.push('leave') },
      enter: () => { screenCalls.push('enter') },
    } as unknown as ScreenController,
  } as unknown as NewSessionDeps
  return { deps, notices, exits, writes, screenCalls, uiCalls }
}

/** Run `body` with the launcher's request-file variable set (or unset). */
async function withHandoff(value: string | undefined, body: () => Promise<void>): Promise<void> {
  const previous = process.env.DSH_PI_HANDOFF_FILE
  if (value === undefined) delete process.env.DSH_PI_HANDOFF_FILE
  else process.env.DSH_PI_HANDOFF_FILE = value
  try {
    await body()
  } finally {
    if (previous === undefined) delete process.env.DSH_PI_HANDOFF_FILE
    else process.env.DSH_PI_HANDOFF_FILE = previous
  }
}

test('a running turn refuses /new before anything is torn down', async () => {
  const run = harness({ status: 'running' })
  await withHandoff(undefined, () => startNewSession(run.deps))
  assert.deepEqual(run.exits, [])
  assert.deepEqual(run.writes, [])
  assert.match(run.notices[0]?.[0] ?? '', /current turn/u)
  assert.equal(run.notices[0]?.[1], 'warning')
})

test('without a host registry /new explains the restart instead of exiting', async () => {
  const run = harness()
  await withHandoff(undefined, () => startNewSession(run.deps))
  assert.deepEqual(run.exits, [])
  assert.match(run.notices[0]?.[0] ?? '', /restart dsh-pi/u)
})

test('an in-process host swaps the conversation without exiting or handing off', async () => {
  const calls: string[] = []
  const run = harness({ newSession: async () => { calls.push('new') } })
  await withHandoff(undefined, () => startNewSession(run.deps))
  assert.deepEqual(calls, ['new'])
  assert.deepEqual(run.exits, [])
  assert.deepEqual(run.screenCalls, [])
  assert.deepEqual(run.uiCalls, [])
  assert.deepEqual(run.notices, [['Starting a new conversation…', undefined]])
})

test('a failed in-process swap reports it and keeps the conversation', async () => {
  const run = harness({ newSession: async () => { throw new Error('agent factory offline') } })
  await withHandoff(undefined, () => startNewSession(run.deps))
  assert.deepEqual(run.exits, [])
  const failure = run.notices.find(([message]) => message.startsWith('New conversation failed'))
  assert.match(failure?.[0] ?? '', /New conversation failed: agent factory offline/u)
  assert.equal(failure?.[1], 'error')
})

test('an idle /new checkpoints the session and requests a cold start', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-new-'))
  try {
    const file = join(dir, 'state', 'handoff.json')
    const run = harness()
    await withHandoff(file, () => startNewSession(run.deps))
    assert.deepEqual(run.writes.map(value => (value as { id: string }).id), ['main-session-1'])
    assert.deepEqual(run.screenCalls, ['leave'])
    assert.deepEqual(run.uiCalls, ['stop'])
    assert.deepEqual(run.exits, [0])
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { kind: 'new', cwd: '/workspace' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a failed checkpoint still starts the new conversation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-new-'))
  try {
    const file = join(dir, 'handoff.json')
    const run = harness({ cache: { write: async () => { throw new Error('disk full') } } })
    await withHandoff(file, () => startNewSession(run.deps))
    assert.deepEqual(run.exits, [0])
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).kind, 'new')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an idle /new at the user directory hands off to its tmp workspace', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-new-'))
  const previousHome = process.env.DSH_PI_HOST_HOME
  try {
    const home = join(dir, 'home')
    mkdirSync(home)
    process.env.DSH_PI_HOST_HOME = home
    const file = join(dir, 'handoff.json')
    const run = harness({ cwd: home })
    await withHandoff(file, () => startNewSession(run.deps))
    assert.deepEqual(run.writes.map(value => (value as { id: string }).id), ['main-session-1'])
    assert.deepEqual(run.exits, [0])
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).cwd, join(home, 'tmp'))
    assert.equal(existsSync(join(home, 'tmp')), true)
  } finally {
    if (previousHome === undefined) delete process.env.DSH_PI_HOST_HOME
    else process.env.DSH_PI_HOST_HOME = previousHome
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an idle /new at a repository root stays in place', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-new-'))
  try {
    const repo = join(dir, 'repo')
    mkdirSync(join(repo, '.git'), { recursive: true })
    const calls: string[] = []
    const run = harness({ cwd: repo, newSession: async () => { calls.push('new') } })
    await withHandoff(undefined, () => startNewSession(run.deps))
    assert.deepEqual(calls, ['new'])
    assert.equal(existsSync(join(repo, 'tmp')), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an explicit workspace at the user directory is not redirected', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-new-'))
  const previousHome = process.env.DSH_PI_HOST_HOME
  try {
    const home = join(dir, 'home')
    mkdirSync(home)
    process.env.DSH_PI_HOST_HOME = home
    const file = join(dir, 'handoff.json')
    const run = harness()
    await withHandoff(file, () => startNewSession(run.deps, { cwd: home }))
    assert.deepEqual(run.exits, [0])
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).cwd, home)
  } finally {
    if (previousHome === undefined) delete process.env.DSH_PI_HOST_HOME
    else process.env.DSH_PI_HOST_HOME = previousHome
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an unwritable request restores the terminal and reports the failure', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-new-'))
  try {
    const blocker = join(dir, 'not-a-directory')
    writeFileSync(blocker, 'x')
    const run = harness()
    // The request lives under a regular file, so the directory cannot be made.
    await withHandoff(join(blocker, 'handoff.json'), () => startNewSession(run.deps))
    assert.deepEqual(run.exits, [])
    assert.deepEqual(run.screenCalls, ['leave', 'enter'])
    assert.match(run.notices[0]?.[0] ?? '', /New conversation handoff failed: EEXIST/u)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
