/** A tool-free goal interview. Only confirmed answers become a durable goal. */
import type { CommandResult } from '@deepseek-ai/dsh-commands'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { currentLocale } from '../i18n.ts'
import { sanitizePastedText } from '../components/text.ts'

interface InterviewDeps {
  stream(options: GenerateOptions): AsyncIterable<StreamChunk>
  route(): Pick<GenerateOptions, 'provider' | 'model'> | undefined
  create(objective: string): Promise<CommandResult>
}

/** The interview never routes an answer as a command or tool invocation. */
export class GoalInterview {
  private draft: { objective: string; questions: string[]; answers: string[] } | undefined
  private interview: AbortController | undefined
  private starting = false

  constructor(private readonly deps: InterviewDeps) {}

  get active(): boolean { return !!this.draft || this.starting }

  cancel(): void {
    this.interview?.abort()
    this.interview = undefined
    this.draft = undefined
  }

  private describe(): string {
    const zh = currentLocale() === 'zh'
    const draft = this.draft!
    if (!draft.objective) return zh ? '你希望达成什么目标？输入 /guided-goal cancel 取消。' : 'What outcome do you want? /guided-goal cancel to stop.'
    if (this.interview) return zh ? '正在准备问题…' : 'Preparing questions…'
    const index = draft.answers.length
    if (index < draft.questions.length) return `${index + 1}/${draft.questions.length} · ${draft.questions[index]}\n/guided-goal cancel`
    return [this.summary(), zh ? '输入 /guided-goal start 确认，或 /guided-goal cancel 取消。' : 'Confirm with /guided-goal start or discard with /guided-goal cancel.'].join('\n')
  }

  private summary(): string {
    const { objective, answers, questions } = this.draft!
    return [objective, ...answers.map((answer, i) => `${questions[i]} ${answer}`)].join('\n')
  }

  async run(raw: string): Promise<CommandResult> {
    const argument = raw.trim()
    const zh = currentLocale() === 'zh'
    if (this.starting) return { kind: 'error', text: zh ? '目标启动中。' : 'Starting goal.' }
    if (argument === 'cancel') {
      this.cancel()
      return { kind: 'success', text: zh ? '已取消目标访谈。' : 'Goal interview cancelled.' }
    }
    if (argument === 'start') {
      if (!this.draft || !this.draft.questions.length || this.draft.answers.length !== this.draft.questions.length) {
        return { kind: 'error', text: zh ? '请先完成访谈。' : 'Finish the interview first.' }
      }
      this.starting = true
      try {
        const result = await this.deps.create(this.summary())
        if (result.kind === 'success') this.draft = undefined
        return result
      } finally {
        this.starting = false
      }
    }
    if (this.draft) return { kind: 'success', text: this.describe() }
    if (!this.deps.route()) return { kind: 'error', text: zh ? '先用 /model 选择模型。' : 'Select a model with /model first.' }
    this.draft = { objective: '', questions: [], answers: [] }
    if (!argument || argument === 'status') return { kind: 'success', text: this.describe() }
    return this.answer(argument)
  }

  get accepting(): boolean {
    return !!this.draft && !this.interview && (!this.draft.objective || this.draft.answers.length < this.draft.questions.length)
  }

  async answer(text: string): Promise<CommandResult> {
    const draft = this.draft!
    if (!this.accepting) return { kind: 'error', text: this.describe() }
    if (draft.objective) {
      draft.answers.push(text)
      return { kind: 'success', text: this.describe() }
    }
    const route = this.deps.route()
    if (!route) return { kind: 'error', text: 'Select a model with /model first.' }
    const zh = currentLocale() === 'zh'
    const controller = new AbortController()
    this.interview = controller
    draft.objective = text
    try {
      let result = ''
      for await (const chunk of this.deps.stream({
        ...route,
        system: `Interview the user about this project goal in ${zh ? 'Chinese' : 'English'}. Ask exactly two concise questions, one about scope and constraints and one about measurable acceptance criteria. Return only the questions, one per line. Do not execute the task.`,
        messages: [{ role: 'user', content: [{ type: 'text', text }] }],
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]), maxTokens: 400,
      })) {
        if (chunk.type === 'text-delta') result += chunk.text
        if (chunk.type === 'finish' && (chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted')) throw new Error(chunk.reason.failure.message)
      }
      const questions = sanitizePastedText(result).split('\n').map(line => line.replace(/^\s*(?:[-*]|\d+[.)、])?\s*/u, '').trim()).filter(Boolean)
      if (questions.length !== 2) throw new Error(zh ? '模型未返回两个问题。' : 'The model did not return two questions.')
      draft.questions = questions
    } catch (error) {
      if (!controller.signal.aborted) {
        this.draft = undefined
        throw error
      }
    } finally {
      if (this.interview === controller) this.interview = undefined
    }
    if (controller.signal.aborted) return { kind: 'success' }
    return { kind: 'success', text: this.describe() }
  }
}
