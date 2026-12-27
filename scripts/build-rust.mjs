import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { join, resolve } from 'node:path'

const crates = [
  { dir: 'rust/lines-rs', name: 'lines-rs', module: 'lines_rs' },
]
const outputRoot = resolve('lib/rust')

function cargoAvailable() {
  try {
    execFileSync('cargo', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function artifact(releaseDir, module) {
  const candidates = process.platform === 'win32'
    ? [`${module}.dll`]
    : process.platform === 'darwin'
      ? [`lib${module}.dylib`, `lib${module}.so`]
      : [`lib${module}.so`]
  return candidates.map(name => join(releaseDir, name)).find(existsSync)
}

if (!cargoAvailable()) {
  if (process.env.DSH_PI_REQUIRE_RUST === '1') throw new Error('Rust toolchain is required to build native accelerators')
  console.warn('dsh-pi: cargo not found, skipping Rust accelerators (TypeScript fallbacks stay active)')
} else {
  for (const crate of crates) {
    const manifest = resolve(crate.dir, 'Cargo.toml')
    if (!existsSync(manifest)) continue
    execFileSync('cargo', ['build', '--release', '--locked', '--manifest-path', manifest], { stdio: 'inherit' })
    const releaseDir = resolve(crate.dir, 'target', 'release')
    const built = artifact(releaseDir, crate.module)
    if (built === undefined) throw new Error(`missing built artifact for ${crate.name} in ${releaseDir}`)
    const outDir = join(outputRoot, crate.name)
    mkdirSync(outDir, { recursive: true })
    const nodeOut = join(outDir, `${crate.module}.node`)
    const temp = `${nodeOut}.${process.pid}.tmp`
    copyFileSync(built, temp)
    renameSync(temp, nodeOut)
    copyFileSync(resolve(crate.dir, 'index.cjs'), join(outDir, 'index.cjs'))
  }
}
