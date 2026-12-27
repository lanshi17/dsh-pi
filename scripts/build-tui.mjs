import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
if (process.platform === 'darwin') await import('./build-native.mjs')
await import('./build-rust.mjs')

// Preserve the upstream loader's resolution base for nested platform packages.
// Only Bun defines import.meta.dir. Both runtimes can resolve the public entry.
await build({
  entryPoints: ['@oh-my-pi/pi-natives'],
  outfile: 'lib/omp-native.js',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  define: { 'import.meta.dir': 'nativeDirPath', 'import.meta.url': 'nativeEntryURL', 'Bun.isMainThread': 'false' },
  banner: { js: `import { fileURLToPath as nativePath } from 'node:url';
const nativeEntryURL = import.meta.resolve('@oh-my-pi/pi-natives');
const nativeDirPath = nativePath(new URL('.', nativeEntryURL));` },
})

// DSH installs its resolver in Node's V8 context. Compile the public OMP API
// for that context, leaving the platform-specific N-API binary on disk.
const { metafile } = await build({
  metafile: true,
  entryPoints: ['./src/terminal/omp/index.ts'],
  outfile: 'lib/omp-tui.js',
  bundle: true,
  platform: 'node',
  minify: true,
  // The DSH host has no JavaScriptCore profiler. Use OMP's own opt-out.
  define: { 'Bun.env.PI_LOOP_SAMPLER': '"0"' },
  target: 'node22',
  format: 'esm',
  inject: ['./scripts/tui-runtime.mjs'],
  banner: { js: `import { createRequire as createNodeRequire } from 'node:module';
const require = createNodeRequire(import.meta.url);` },
  plugins: [{
    name: 'omp-node',
    setup(builder) {
      // OMP's standalone CLI installs global fatal/signal handlers at import
      // time and calls reallyExit, bypassing DSH's screen and session cleanup.
      builder.onResolve({ filter: /^\.\/postmortem$/ }, ({ importer }) =>
        /[/\\]pi-utils[/\\]src[/\\]index\.ts$/.test(importer)
          ? { path: join(import.meta.dirname, 'tui-shutdown.mjs') } : undefined)
      builder.onResolve({ filter: /^@oh-my-pi\/pi-utils\/postmortem$/ }, () => ({
        path: join(import.meta.dirname, 'tui-shutdown.mjs'),
      }))
      builder.onLoad({ filter: /[/\\]pi-utils[/\\]src[/\\]dirs\.ts$/ }, async ({ path }) => ({
        loader: 'ts',
        contents: (await readFile(path, 'utf8')).replace(' with { type: "json" }', ''),
      }))
      // Keep the host independent of OMP's agent and provider implementations.
      // The Node import check fails if any unsupported import survives bundling.
      builder.onResolve({ filter: /^(?:bun(?::sqlite)?$|@oh-my-pi\/(?:pi-ai|pi-agent-core|pi-catalog|snapcompact)(?:\/|$))/ },
        ({ path }) => ({ path, external: true, sideEffects: false }))
      builder.onResolve({ filter: /^bun:jsc$/ }, () => ({ path: join(import.meta.dirname, 'tui-jsc.mjs') }))
      // These subpaths share the root exports and load the addon on Windows.
      // Keep the Bun-only loader out of the Node TUI bundle.
      builder.onResolve({ filter: /^@oh-my-pi\/pi-natives(?:\/(?:path|sqlite-locks))?$/ }, () => ({
        path: './omp-native.js', external: true,
      }))
      builder.onResolve({ filter: /^bun:ffi$/ }, ({ importer }) =>
        importer.endsWith('tui-ffi.mjs') ? { path: 'bun:ffi', external: true }
          : { path: join(import.meta.dirname, 'tui-ffi.mjs') })
    },
  }],
})

if (Object.keys(metafile.inputs).some(file => file.endsWith('/pi-natives/native/loader-state.js'))) {
  throw new Error('TUI bundled a duplicate pi-natives loader. Route its import through omp-native.js.')
}

// Ship the license texts for the packages actually included in the bundle.
const packages = new Set(['node_modules/@oh-my-pi/pi-natives'])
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
