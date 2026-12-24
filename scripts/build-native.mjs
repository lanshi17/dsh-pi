import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, renameSync } from 'node:fs'
import { join, resolve } from 'node:path'

const platform = `${process.platform}-${process.arch}`
if (process.platform !== 'darwin') throw new Error('The Command key probe only runs on macOS')
const library = 'libdsh_tui.dylib'

const target = resolve('native/target')
execFileSync('cargo', ['build', '--release', '--locked', '--target-dir', target], {
  cwd: 'native', stdio: 'inherit',
})
mkdirSync('lib', { recursive: true })
// A running session may still have the previous shared library mapped.
const output = `lib/dsh-tui.${platform}.node`
const temp = `${output}.${process.pid}.tmp`
copyFileSync(join(target, 'release', library), temp)
renameSync(temp, output)
