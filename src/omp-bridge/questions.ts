import { randomUUID } from 'node:crypto'
import { UserQuestionError, type AskUserQuestionAnswer, type AskUserQuestionItem } from '@deepseek-ai/dsh-user-questions'
import type { Response } from './protocol.js'

type Question = Extract<Response, { type: 'question' }>
type Withdrawal = Extract<Response, { type: 'question-withdrawn' }>
interface PendingQuestion {
  frame: Question
  signal: AbortSignal
  settle(value: string | null): void
}

/** Several tools can ask concurrently, but the frontend has one dialog at a time. */
export class Questions {
  private readonly queue: PendingQuestion[] = []
  private displayed?: PendingQuestion

  constructor(private readonly send: (response: Question | Withdrawal) => void) {}

  answer(id: string, questionId: string, value: string | null): void {
    const pending = this.displayed
    if (pending?.frame.id !== id || pending.frame.questionId !== questionId) return
    const options = pending.frame.options
    pending.settle(value !== null && (options.length === 0 || options.includes(value)) ? value : null)
  }

  ask(id: string, title: string, options: string[], signal: AbortSignal): Promise<string | null> {
    if (signal.aborted) return Promise.resolve(null)
    const { promise, resolve } = Promise.withResolvers<string | null>()
    const frame: Question = { type: 'question', id, questionId: randomUUID(), title, options }
    const onAbort = (): void => { pending.settle(null) }
    const pending: PendingQuestion = {
      frame,
      signal,
      settle: (value) => {
        signal.removeEventListener('abort', onAbort)
        this.queue.splice(this.queue.indexOf(pending), 1)
        if (this.displayed === pending) {
          this.displayed = undefined
          if (signal.aborted) this.send({ type: 'question-withdrawn', id, questionId: frame.questionId })
        }
        resolve(signal.aborted ? null : value)
        this.showNext()
      },
    }
    signal.addEventListener('abort', onAbort, { once: true })
    this.queue.push(pending)
    this.showNext()
    return promise
  }

  private showNext(): void {
    const next = this.queue[0]
    if (this.displayed !== undefined || next === undefined || next.signal.aborted) return
    this.displayed = next
    this.send(next.frame)
  }

  async answerBatch(id: string, items: readonly AskUserQuestionItem[], signal: AbortSignal): Promise<AskUserQuestionAnswer> {
    const answers: AskUserQuestionAnswer['answers'] = []
    const dismissed = () => new UserQuestionError('The user declined to answer the question', signal.aborted ? 'ASK_ABORTED' : 'ASK_CANCELLED')
    for (const item of items) {
      const labels = item.options?.map(option => option.label) ?? []
      const descriptions = item.options?.flatMap(option => option.description === undefined ? [] : [`${option.label}: ${option.description}`]) ?? []
      const title = [item.header, item.question, item.detail, ...descriptions].filter(Boolean).join('\n\n')
      let other = item.intent === undefined && labels.length > 0 ? 'Other (type an answer)' : undefined
      while (other !== undefined && labels.includes(other)) other += '.'
      const first = await this.ask(id, title, other === undefined ? labels : [...labels, other], signal)
      if (first === null || signal.aborted) throw dismissed()
      if (labels.length === 0 || first === other) {
        const custom = first === other ? await this.ask(id, title, [], signal) : first
        if (custom === null || signal.aborted) throw dismissed()
        answers.push({ id: item.id, selected: [], custom })
        continue
      }
      const selected = [first]
      let custom: string | undefined
      if (item.multiSelect === true) {
        let finish = 'Finish selecting'
        while (labels.includes(finish)) finish += '.'
        while (selected.length < labels.length) {
          const options = [...labels.filter(label => !selected.includes(label)), finish]
          if (other !== undefined) options.push(other)
          const next = await this.ask(id, `${title}\n\nSelected: ${selected.join(', ')}`, options, signal)
          if (next === null || signal.aborted) throw dismissed()
          if (next === finish) break
          if (next === other) {
            const typed = await this.ask(id, title, [], signal)
            if (typed === null || signal.aborted) throw dismissed()
            custom = typed
            break
          }
          selected.push(next)
        }
      }
      answers.push({ id: item.id, selected, ...(custom === undefined ? {} : { custom }) })
    }
    return { answers }
  }
}
