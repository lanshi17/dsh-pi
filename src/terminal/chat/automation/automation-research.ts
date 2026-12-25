/** Session-local ledger for the measurements reported by /autoresearch turns. */
import { renderPrompt } from '../../../shared/text/prompts.ts'

interface Measurement {
  metric: string
  direction: 'min' | 'max'
  baseline: number
  candidate: number
  experiment: string
  validation: string
  verified: boolean
  decision: 'keep' | 'revert'
}

function readMeasurement(line: string): Measurement | undefined {
  if (!line.startsWith('AUTORESEARCH ')) return undefined
  let data: unknown
  try {
    data = JSON.parse(line.slice('AUTORESEARCH '.length))
  } catch (error) {
    if (error instanceof SyntaxError) return undefined
    throw error
  }
  if (!data || typeof data !== 'object') return undefined
  const report = data as Partial<Measurement>
  if (typeof report.metric !== 'string' || !report.metric.trim()
    || (report.direction !== 'min' && report.direction !== 'max')
    || !Number.isFinite(report.baseline) || !Number.isFinite(report.candidate)
    || typeof report.experiment !== 'string' || !report.experiment.trim()
    || typeof report.validation !== 'string' || !report.validation.trim()
    || typeof report.verified !== 'boolean'
    || (report.decision !== 'keep' && report.decision !== 'revert')) return undefined
  return report as Measurement
}

export class Research {
  readonly goal: string
  private last?: Measurement
  private baseline?: number
  private best?: number
  private attempts = 0
  private kept = 0

  constructor(goal: string) {
    this.goal = goal
  }

  prompt(): string {
    return renderPrompt('automation-research', {
      iteration: String(this.attempts + 1),
      goal: this.goal,
      baselineLine: this.last
        ? `Use the same benchmark and metric ${JSON.stringify(this.last.metric)} (${this.last.direction}). The incumbent baseline is ${this.best}.`
        : 'First establish a reproducible numeric baseline with tools. Specify the metric, unit and whether lower (min) or higher (max) is better.',
    })
  }

  /** Return a reason to stop, or advance only on a coherent, measured result. */
  record(answer: string, usedTools: boolean): string | undefined {
    const line = answer.slice(answer.lastIndexOf('\n') + 1).trim()
    if (line === 'AUTORESEARCH STOP') return 'the agent reported a stopping condition.'
    const report = readMeasurement(line)
    if (!report || !usedTools) return 'missing a valid measurement report or successful tool result. Review the experiment before resuming.'
    if (this.last && (report.metric !== this.last.metric || report.direction !== this.last.direction || report.baseline !== this.best)) {
      return 'the metric, direction or baseline changed. Check the benchmark before resuming.'
    }
    const better = report.direction === 'min' ? report.candidate < report.baseline : report.candidate > report.baseline
    const keep = better && report.verified
    if (keep !== (report.decision === 'keep')) return 'the keep/revert decision conflicts with the measurements or verification. Review the changes.'
    this.baseline ??= report.baseline
    this.best = keep ? report.candidate : report.baseline
    this.last = report
    this.attempts++
    if (keep) this.kept++
    return undefined
  }

  summary(): string {
    if (!this.last) return `${this.goal} · no measurements yet`
    return `${this.goal} · ${this.last.metric} (${this.last.direction}): ${this.baseline} → ${this.best} · ${this.kept}/${this.attempts} kept\nLast: ${this.last.experiment} · ${this.last.candidate} · ${this.last.decision} · ${this.last.validation}`
  }
}
