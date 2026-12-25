/**
 * `/bg` registry: start, log capture, exit reporting, limits and stop.
 * @module dsh-pi/test/background
 */

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { BackgroundJobs, type BackgroundTask } from '../src/terminal/chat/automation/background.ts'
import { createBackgroundCommands } from '../src/terminal/chat/commands/background-command.ts'
import type { PiPanelDeps } from '../src/terminal/components/panels.ts'

function waitFor(predicate: () => boolean, timeoutMs = 5_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs
    const tick = (): void => {
      if (predicate()) return resolve()
      if (Date.now() > deadline) return reject(new Error('timed out'))
      setTimeout(tick, 20)
    }
    tick()
  })
}

test('a command runs detached, logs and reports its exit', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-bg-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  const exits: BackgroundTask[] = []
  const jobs = new BackgroundJobs({ dir, cwd: dir, onExit: task => { exits.push(task) } })
  const task = jobs.start('printf bg-ok; exit 3')
  assert.equal(task.id, 'bg-1')
  assert.equal(task.status, 'running')
  assert.ok(task.pid !== undefined)
  await waitFor(() => exits.length === 1)
  assert.equal(exits[0]?.id, 'bg-1')
  assert.equal(exits[0]?.exitCode, 3)
  assert.equal(exits[0]?.status, 'exited')
  assert.equal(readFileSync(task.logPath, 'utf8'), 'bg-ok')
  assert.equal(jobs.list()[0]?.status, 'exited')
})

test('the limit refuses new commands and stop signals a running one', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-bg-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  const exits: BackgroundTask[] = []
  const jobs = new BackgroundJobs({ dir, cwd: dir, onExit: task => { exits.push(task) }, maxTasks: 1 })
  const task = jobs.start('sleep 30')
  assert.throws(() => jobs.start('true'), /Too many background commands/u)
  assert.equal(jobs.stop(task.id), true)
  await waitFor(() => exits.length === 1)
  assert.equal(exits[0]?.exitCode, 1, 'a signalled command reports failure')
  assert.equal(jobs.stop(task.id), false)
  assert.equal(jobs.stop('bg-404'), false)
})

test('list returns newest first and dispose drops tracking', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-bg-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  const jobs = new BackgroundJobs({ dir, cwd: dir, onExit: () => {} })
  const first = jobs.start('true')
  const second = jobs.start('true')
  assert.deepEqual(jobs.list().map(task => task.id), [second.id, first.id])
  jobs.dispose()
})

test('tail returns the last lines of a log', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-bg-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  const jobs = new BackgroundJobs({ dir, cwd: dir, onExit: () => {} })
  const task = jobs.start('printf "one\\ntwo\\nthree\\n"')
  await waitFor(() => jobs.list()[0]?.status === 'exited')
  assert.deepEqual(jobs.tail(task.id), ['one', 'two', 'three'])
  assert.deepEqual(jobs.tail(task.id, 2), ['two', 'three'])
  assert.throws(() => jobs.tail('bg-404'), /No background command/u)
})

test('restart runs the same command under a fresh id', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-bg-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  const exits: BackgroundTask[] = []
  const jobs = new BackgroundJobs({ dir, cwd: dir, onExit: task => { exits.push(task) } })
  const first = jobs.start('printf again')
  await waitFor(() => exits.length === 1)
  const second = jobs.restart(first.id)
  assert.equal(second.command, 'printf again')
  assert.notEqual(second.id, first.id)
  await waitFor(() => exits.length === 2)
  assert.equal(readFileSync(second.logPath, 'utf8'), 'again')
  assert.throws(() => jobs.restart('bg-404'), /No background command/u)
})

test('tail bounds reads on large logs and still returns trailing lines', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-bg-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  const jobs = new BackgroundJobs({ dir, cwd: dir, onExit: () => {} })
  const task = jobs.start('node -e "process.stdout.write(\'x\'.repeat(300000) + \'\\nline-a\\nline-b\\n\')"')
  await waitFor(() => jobs.list()[0]?.status === 'exited')
  assert.deepEqual(jobs.tail(task.id, 2), ['line-a', 'line-b'])
})

test('a new registry does not reuse ids or append to prior logs', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pi-bg-'))
  t.after(() => { rmSync(dir, { recursive: true, force: true }) })
  const first = new BackgroundJobs({ dir, cwd: dir, onExit: () => {} })
  const old = first.start('printf old-run')
  await waitFor(() => first.list()[0]?.status === 'exited')
  const second = new BackgroundJobs({ dir, cwd: dir, onExit: () => {} })
  const fresh = second.start('printf new-run')
  assert.notEqual(fresh.id, old.id)
  await waitFor(() => second.list()[0]?.status === 'exited')
  assert.equal(readFileSync(old.logPath, 'utf8'), 'old-run')
  assert.equal(readFileSync(fresh.logPath, 'utf8'), 'new-run')
})

test('/bg stop on an exited task reports already exited', async t => {
  const commands = createBackgroundCommands({
    enabled: true,
    cwd: process.cwd(),
    piPanelDeps: {} as PiPanelDeps,
    isDisposed: () => false,
    appendTranscript: () => {},
    requestRender: () => {},
    registerCleanup: () => {},
  })
  t.after(() => { commands.dispose() })
  const started = commands.runBg('printf exited-task')
  assert.equal(started.kind, 'success')
  const id = /Started (bg-\d+)/u.exec(started.text ?? '')?.[1]
  assert.ok(id !== undefined)
  await waitFor(() => commands.runBg('list').text?.includes(`${id}  exited`) === true)
  const stopped = commands.runBg(`stop ${id}`)
  assert.equal(stopped.kind, 'success')
  assert.match(stopped.text ?? '', /already exited/u)
})
