/** Run after building the checkout with bun run build. */
import { Agent, Runner } from '@deepseek-harness-pi/dsh-pi/adk'

const agent = new Agent({
  name: 'reviewer',
  instruction: 'Review the proposed change. Cite the files that support your findings.',
})
const runner = new Runner({ agent })
const newMessage = process.argv.slice(2).join(' ').trim() || 'Review the current Git diff.'

try {
  for await (const event of runner.runAsync({ newMessage })) {
    if (event.type === 'final') {
      console.error(event.sessionId, event.result.finishReason)
      console.log(event.result.finalResponse)
      if (event.result.finishReason === 'error') process.exitCode = 1
    }
  }
} finally {
  await runner.close()
}
