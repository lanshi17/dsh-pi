import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, renameSync } from 'node:fs'
import { join, resolve } from 'node:path'

const platform = `${process.platform}-${process.arch}`
const library = { linux: 'libdsh_tui.so', darwin: 'libdsh_tui.dylib', win32: 'dsh_tui.dll' }[process.platform]
if (!library) throw new Error(`Unsupported TUI platform ${platform}`)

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
