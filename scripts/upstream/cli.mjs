import { appendFile, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { plan } from './releases.mjs'
import { diff } from './diff.mjs'
import { sync } from './sync.mjs'
import { verify, verifyBuild } from './verify.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'))
const [action, scope, ...args] = process.argv.slice(2)
const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
  'dry-run': { type: 'boolean' }, json: { type: 'boolean' }, latest: { type: 'boolean' },
} })
const channels = scope === 'all' ? ['omp', 'dsh'] : [scope]
if (!['omp', 'dsh', 'all'].includes(scope) || !['check', 'diff', 'sync', 'natives', 'verify'].includes(action) ||
    (scope === 'all' && !['check', 'verify'].includes(action)) || positionals.length > 1 ||
    (positionals.length && (scope === 'all' || !['check', 'diff', 'sync'].includes(action))) ||
    (values['dry-run'] && action !== 'sync') || (values.json && action !== 'check') ||
    (values.latest && (action !== 'diff' || positionals.length))) {
  throw new Error('Usage: bun run {omp,dsh}:{check,diff,sync} [exact-version] [--json (check) | --latest (diff) | --dry-run (sync)]')
}

async function main() {
  if (positionals.length && positionals[0] === 'latest') throw new Error('Use --latest for a read-only diff, or specify an exact version')
  if (action === 'verify') return verify(root, pkg, scope)
  if (action === 'natives') return verifyBuild(root, pkg)
  const results = await Promise.all(channels.map(channel => plan(pkg, channel, values.latest ? 'latest' : positionals[0])))
  const summaries = results.map(({ metadata, ...summary }) => summary)
  if (values.json) return console.log(JSON.stringify(summaries, null, 2))
  for (const result of results) {
    const { channel, current, target, latest, packages, issues, runtime, engine } = result
    console.log(`${channel.toUpperCase()} ${current} → ${target} (latest ${latest}, ${packages.length} packages, ${runtime} ${engine ?? 'unspecified'})`)
    if (target !== latest && !positionals.length) console.log(`Outside automatic selection: ${latest}. Inspect with bun run ${channel}:diff --latest`)
    for (const issue of issues) console.log(`Blocked: ${issue}`)
    if (action === 'diff') {
      console.log((await diff(root, result)).join('\n'))
    }
    if (action === 'sync') {
      if (current !== target && !issues.length) console.log((await diff(root, result)).join('\n'))
      if (current === target && latest !== target && process.env.GITHUB_STEP_SUMMARY) {
        const upstream = await plan(pkg, channel, 'latest')
        console.log(`Review ${latest} manually. ${upstream.issues.join(', ')}`)
        console.log((await diff(root, upstream)).join('\n'))
      }
      console.log((await sync(root, result, values['dry-run'])).join('\n'))
      if (process.env.GITHUB_OUTPUT && !values['dry-run']) {
        await appendFile(process.env.GITHUB_OUTPUT, `updated=${current !== target}\nversion=${target}\n`)
      }
    }
  }
}

await main()
