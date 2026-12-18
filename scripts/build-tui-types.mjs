import { cp, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The published declarations reference #omp-tui. Keep that contract usable
// without installing the full OMP runtime and its native platform packages.
const source = fileURLToPath(new URL('../dist/types/', import.meta.resolve('@oh-my-pi/pi-tui')))
const out = 'lib/omp-types'
await cp(source, out, { recursive: true, filter: path => !path.endsWith('.map') })
const bindings = await readFile(join(dirname(fileURLToPath(import.meta.resolve('@oh-my-pi/pi-natives'))), 'index.d.ts'), 'utf8')
const declarations = ['Ellipsis', 'KeyEventType', 'SliceResult', 'ExtractSegmentsResult'].map(name => {
  const match = bindings.match(new RegExp(`^export (?:declare enum|interface) ${name} \\{[^}]*\\}`, 'm'))
  if (!match) throw new Error(`Missing native declaration ${name}`)
  return match[0]
})
await writeFile(join(out, 'native.d.ts'), declarations.join('\n') + '\n')
for (const file of ['keys.d.ts', 'utils.d.ts']) {
  const path = join(out, file)
  const text = await readFile(path, 'utf8')
  await writeFile(path, text.replaceAll('"@oh-my-pi/pi-natives"', '"./native.js"')
    .replace('export { DEFAULT_TAB_WIDTH } from "@oh-my-pi/pi-utils";', 'export declare const DEFAULT_TAB_WIDTH = 3;'))
}
