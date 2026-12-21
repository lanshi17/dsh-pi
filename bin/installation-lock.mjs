import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

function openGate(home) {
  const file = join(home, 'state', 'instance.sqlite')
  for (const suffix of ['', '-journal', '-shm', '-wal']) {
    const info = lstatSync(file + suffix, { throwIfNoEntry: false })
    if (info && (!info.isFile() || info.nlink !== 1)) throw new Error('Invalid installation lock path')
  }
  return new DatabaseSync(file)
}

function acquire(operation) {
  try { operation() } catch (error) {
    if (error.errcode === 5 || error.errcode === 6) {
      throw new Error('Installation in use. Close other dsh-pi processes before offline maintenance.')
    }
    throw error
  }
}

/** An offline backup may omit the launcher lock. Never create one in a backup. */
export function copyOffline(home, copy) {
  if (!lstatSync(join(home, 'state', 'instance.sqlite'), { throwIfNoEntry: false })) return copy()
  const gate = openGate(home)
  try {
    acquire(() => gate.exec('BEGIN EXCLUSIVE'))
    return copy()
  } finally {
    gate.close()
  }
}

/** A separate SQLite read lock follows the launcher lifetime, even across child restarts.
 * Database replacement requires exclusive access. Crashes release OS locks automatically. */
export function holdInstallation(home) {
  const gate = openGate(home)
  function exclusive() {
    if (gate.isTransaction) gate.exec('ROLLBACK')
    gate.exec('BEGIN EXCLUSIVE')
  }
  function shared() {
    if (gate.isTransaction) gate.exec('ROLLBACK')
    gate.exec('BEGIN; SELECT count(*) FROM sqlite_schema')
  }
  acquire(() => {
    gate.exec('PRAGMA journal_mode=DELETE')
    shared()
  })
  const run = async action => {
    acquire(exclusive)
    try { return await action() } finally { acquire(shared) }
  }
  /** Close the lease when this launcher hands control to a new process for its whole lifetime. */
  run.release = () => {
    try {
      if (gate.isTransaction) gate.exec('ROLLBACK')
    } finally {
      gate.close()
    }
  }
  return run
}
