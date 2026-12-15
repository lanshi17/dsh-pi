import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** A separate SQLite read lock follows the launcher lifetime, even across child restarts.
 * Database replacement requires exclusive access. Crashes release OS locks automatically. */
export function holdInstallation(home) {
  const file = join(home, 'state', 'instance.sqlite')
  for (const suffix of ['', '-journal', '-shm', '-wal']) {
    const info = lstatSync(file + suffix, { throwIfNoEntry: false })
    if (info && (!info.isFile() || info.nlink !== 1)) throw new Error('Invalid installation lock path')
  }
  const gate = new DatabaseSync(file)
  function exclusive() {
    if (gate.isTransaction) gate.exec('ROLLBACK')
    gate.exec('BEGIN EXCLUSIVE')
  }
  function shared() {
    if (gate.isTransaction) gate.exec('ROLLBACK')
    gate.exec('BEGIN; SELECT count(*) FROM sqlite_schema')
  }
  function acquire(operation) {
    try { operation() } catch (error) {
      if (error.errcode === 5 || error.errcode === 6) {
        throw new Error('Installation in use. Close other dsh-pi processes before offline maintenance.')
      }
      throw error
    }
  }
  acquire(() => {
    gate.exec('PRAGMA journal_mode=DELETE')
    shared()
  })
  return async action => {
    acquire(exclusive)
    try { return await action() } finally { acquire(shared) }
  }
}
