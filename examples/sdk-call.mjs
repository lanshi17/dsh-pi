/**
 * Call dsh-pi from application code with its bundled SDK client.
 *
 * Source checkout: run `bun run build` first so the package export exists.
 * Installed package: `node examples/sdk-call.mjs "Summarize this repository"`.
 */

import { DshPiHarness } from '@deepseek-harness-pi/dsh-pi/sdk'

const prompt = process.argv.slice(2).join(' ').trim() || 'Summarize this repository in one sentence.'
const provider = process.env['DSH_PI_SDK_PROVIDER']
const model = process.env['DSH_PI_SDK_MODEL']
const harness = new DshPiHarness({
  ...provider === undefined || provider === '' ? {} : { provider },
  ...model === undefined || model === '' ? {} : { model },
})

try {
  const result = await harness.run(prompt, {
    onNotification: (notification) => {
      if (notification.method === 'session.event' && notification.params['event'] !== undefined) {
        // Forward or persist raw notifications here if the host needs streaming UI.
      }
    },
  })
  process.stdout.write(`${result.finalResponse}\n`)
} finally {
  await harness.close()
}
