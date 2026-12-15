import { closeSync, lstatSync, mkdirSync, openSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** One connection per service, shared by all modes of this installation. */
export function openDatabase(home = process.env.DSH_HOME): DatabaseSync {
  if (!home) throw new Error('DSH_HOME is not initialized. Start with dsh-pi.')
  mkdirSync(resolve(home), { recursive: true, mode: 0o700 })
  const root = realpathSync(home)
  const file = join(root, 'dsh-pi.sqlite')
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const path = file + suffix
    if (!suffix && !lstatSync(path, { throwIfNoEntry: false })) {
      try { closeSync(openSync(path, 'wx', 0o600)) } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== 'EEXIST') throw cause
      }
    }
    const info = lstatSync(path, { throwIfNoEntry: false })
    if (info && (!info.isFile() || info.nlink !== 1)) throw new Error(`Refusing redirected database: ${path}`)
  }
  const db = new DatabaseSync(file)
  try {
    db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      PRAGMA temp_store=MEMORY; PRAGMA secure_delete=ON; PRAGMA trusted_schema=OFF`)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
