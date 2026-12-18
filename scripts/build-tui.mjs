import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// DSH installs its resolver in Node's V8 context. Compile the public OMP API
// for that context, leaving the platform-specific N-API binary on disk.
const { metafile } = await build({
  metafile: true,
  entryPoints: ['@oh-my-pi/pi-tui'],
  outfile: 'lib/omp-tui.js',
  bundle: true,
  platform: 'node',
  external: ["bun:ffi"],
  target: 'node22',
  format: 'esm',
  inject: ['./scripts/tui-runtime.mjs'],
  banner: { js: `import { createRequire as createNodeRequire, findPackageJSON } from 'node:module';
import { dirname as packageDir } from 'node:path';
const require = createNodeRequire(import.meta.url);
const nativeManifest = findPackageJSON('@oh-my-pi/pi-natives', import.meta.resolve('@oh-my-pi/pi-tui'));` },
  plugins: [{
    name: 'omp-node',
    setup(builder) {
      // OMP's standalone CLI installs global fatal/signal handlers at import
      // time and calls reallyExit, bypassing DSH's screen and session cleanup.
      builder.onResolve({ filter: /^\.\/postmortem$/ }, ({ importer }) =>
        /[/\\]pi-utils[/\\]src[/\\]index\.ts$/.test(importer)
          ? { path: join(import.meta.dirname, 'tui-shutdown.mjs') } : undefined)
      // Glob and YAML only occur in unused pi-utils exports. Keep a build
      // failure if a future TUI actually starts using either import.
      builder.onResolve({ filter: /^bun$/ }, () => ({ path: 'bun', external: true, sideEffects: false }))
      builder.onLoad({ filter: /[/\\]dirs\.ts$/ }, async ({ path }) => ({
        loader: 'ts',
        contents: (await readFile(path, 'utf8')).replace(' with { type: "json" }', ''),
      }))
      builder.onLoad({ filter: /[/\\]loader-state\.js$/ }, async ({ path }) => ({
        contents: (await readFile(path, 'utf8'))
          .replaceAll('createRequire(import.meta.url)', 'createRequire(nativeManifest)')
          .replaceAll('import.meta.dir', 'packageDir(nativeManifest) + "/native"'),
      }))
      // OMP already guards its optional console and ttyname calls. Resolve
      // FFI at the call site so Node can use those built-in fallback paths.
      builder.onLoad({ filter: /[/\\](terminal|ttyid|stderr-guard|process-name)\.ts$/ }, async ({ path }) => ({
        loader: 'ts',
        contents: (await readFile(path, 'utf8'))
          .replace(/^import \{[^}]+\} from "bun:ffi";$/m, '')
          .replace(/\b(FFIType|dlopen|CString|ptr)\b(?!:)/g, (name, _, offset, source) =>
            source[offset - 1] === '.' ? name : `require("bun:ffi").${name}`),
      }))
    },
  }],
})

// Ship the license texts for the packages actually included in the bundle.
const packages = new Set()
for (const file of Object.keys(metafile.outputs['lib/omp-tui.js'].inputs)) {
  const root = file.match(/^(.+\/node_modules\/(?:@[^/]+\/)?[^/]+|node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1]
  if (root) packages.add(root)
}
const notices = await Promise.all([...packages].sort().map(async root => {
  const { name, version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const license = await readFile(join(root, name === 'isexe' ? 'LICENSE.md' : 'LICENSE'), 'utf8')
  return `${name} ${version}\n\n${license}`
}))
await writeFile('lib/omp-tui.LICENSE.txt', notices.join('\n'))
