/** Optional build workflow. Each graph node runs one SDK agent over one ADK turn. */
import { Annotation, END, START, StateGraph } from '@langchain/langgraph'
import { Agent as StepAgent, Runner as StepRunner, Usage, type Model } from '@openai/agents'
import { loadPrompt, renderPrompt } from '../shared/text/prompts.js'
import type { Runner } from './adk.js'
import type { RunOptions } from './sdk.js'

export interface BuildStep {
  name: string
  instruction: string
}

export interface StepResult {
  name: string
  sessionId: string
  finalResponse: string
}

export interface BuildRequest extends RunOptions {
  task: string
  steps?: readonly BuildStep[]
  onStep?: (step: StepResult) => void
}

const State = Annotation.Root({
  sessionId: Annotation<string>(),
  finalResponse: Annotation<string>(),
})

export async function runBuild(runner: Runner, request: BuildRequest): Promise<StepResult> {
  const { task, onStep, steps = ['plan', 'implement', 'verify'].map(name => ({
    name, instruction: loadPrompt(`agent-build/${name}`),
  })), ...options } = request
  if (!task.trim() || !steps.length || steps.some(step => !step.name.trim() || !step.instruction.trim())) {
    throw new TypeError('Build requires a task and non-empty named steps')
  }
  const sdk = new StepRunner({ tracingDisabled: true })
  const graph = new StateGraph<typeof State, typeof State.State, typeof State.Update, string>(State)
  let previous: string = START
  for (const [index, { name, instruction }] of steps.entries()) {
    const id = `step_${index}`
    graph.addNode(id, async ({ sessionId }: typeof State.State) => {
      const model: Model = {
        async getResponse({ systemInstructions, input }) {
          const message = typeof input === 'string' ? input : input[0]
          const text = typeof message === 'string' ? message
            : message?.type === 'message' && message.role === 'user' ? message.content : undefined
          if (typeof text !== 'string' || !systemInstructions) throw new Error('Expected a single text build task')
          const result = await runner.run({
            ...options, sessionId,
            newMessage: renderPrompt('agent-build/step', { instruction: systemInstructions, task: text }),
          })
          if (result.finishReason !== 'completed' || !result.finalResponse.trim()
            || result.finalResponse.trimStart().startsWith('[BLOCKED]')) {
            throw new Error(`${name} stopped in ${sessionId} (${result.finishReason}): ${result.finalResponse}`)
          }
          return {
            usage: new Usage(),
            output: [{ type: 'message', role: 'assistant', status: 'completed',
              content: [{ type: 'output_text', text: result.finalResponse }] }],
          }
        },
        async *getStreamedResponse() {
          throw new Error('Use ADK onNotification for live build events')
        },
      }
      const agent = StepAgent.create({ name, instructions: instruction, model })
      const output = await sdk.run(agent, task, { maxTurns: 1 })
      const finalResponse = output.finalOutput
      if (typeof finalResponse !== 'string') throw new Error(`${name} produced no text`)
      onStep?.({ name, sessionId, finalResponse })
      return { finalResponse }
    })
    graph.addEdge(previous, id)
    previous = id
  }
  graph.addEdge(previous, END)
  const sessionId = runner.harness.session(options.sessionId).id
  const result = await graph.compile().invoke({ sessionId, finalResponse: '' }, { recursionLimit: steps.length + 2 })
  return { name: steps[steps.length - 1]!.name, sessionId, finalResponse: result.finalResponse }
}
