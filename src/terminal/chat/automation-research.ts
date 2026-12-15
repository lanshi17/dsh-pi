/** Session-local ledger for the measurements reported by /autoresearch turns. */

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
    return [
      `Autoresearch iteration ${this.attempts + 1}. Goal: ${this.goal}`,
      this.last
        ? `Use the same benchmark and metric ${JSON.stringify(this.last.metric)} (${this.last.direction}). The incumbent baseline is ${this.best}.`
        : 'First establish a reproducible numeric baseline with tools. Specify the metric, unit and whether lower (min) or higher (max) is better.',
      'Run exactly one new, small, reversible experiment. Use tools to measure the candidate under the same conditions and run independent correctness checks. Report the actual commands and results.',
      'Keep only a strictly better candidate that passed verification. Otherwise revert only your experiment and verify restoration. Never disturb unrelated or pre-existing changes, commit, or bypass approvals.',
      'If blocked, unsafe, unable to measure or validate, or the goal is already met, explain why and end with AUTORESEARCH STOP. Do not invent data.',
      'Otherwise end with one AUTORESEARCH line and valid JSON (no code fence). Use direction min or max, numeric baseline and candidate, boolean verified and decision keep or revert. Replace every example value with your actual result:',
      'AUTORESEARCH {"metric":"latency (ms)","direction":"min","baseline":10,"candidate":12,"experiment":"batched reads","validation":"all output checks passed","verified":true,"decision":"revert"}',
    ].join('\n')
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
