import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-jobs'
import type {} from '@deepseek-ai/dsh-subagent'
import { isPlainJsonRecord } from '@deepseek-ai/dsh-tools'
import { parseAssessment, parseDecision, parseProposal, recognize, type Decision, type Intent } from './contracts.js'
import { INSPECTION_TOOLS, type Evidence, type Work } from './policy.js'
import { recordedCall } from '../shared/contracts/recorded-call.js'
import type { Recovery } from './recovery.js'

const EVIDENCE_TOOLS: ReadonlySet<string> = new Set([...INSPECTION_TOOLS, 'bash'])

/** A disposable view of committed Session events. Only successful tool results admit decisions. */
export class DecisionView {
  readonly work = new Map<string, Work>()
  readonly children = new Map<string, Work>()
  readonly evidence = new Map<string, Evidence>()
  readonly shellSuccess = new Set<string>()
  readonly pending = new Map<string, SessionEvent<'tool/call'>['data']>()
  intent?: Intent
  decision?: Decision
  request?: string
  recovery?: Recovery
  notice?: string
  spent = 0
  lastReminder = -1
  private lastSeq = -1

  apply(event: SessionEvent): void {
    if (typeof event.seq === 'number') {
      if (event.seq <= this.lastSeq) return
      this.lastSeq = event.seq
    }
    switch (event.type) {
      case 'user/message':
        this.applyUserMessage(event)
        break
      case 'assistant/message':
        if (!event.data.message.content.some(block => block.type === 'tool-call') && !this.decision) {
          this.decision = parseDecision({ kind: 'respond' })
        }
        break
      case 'subagent/catalog':
        this.applySubagentCatalog(event)
        break
      case 'tool/call':
        this.pending.set(event.data.callId, recordedCall(event.data))
        break
      case 'tool/result':
        this.applyToolResult(event)
        break
      case 'job/settled':
        this.applyJobSettled(event)
        break
    }
  }

  private hasUnverifiedSettledWork(): boolean {
    for (const item of this.work.values()) {
      if (item.settled !== undefined && item.assessment?.status !== 'verified') return true
    }
    return false
  }

  private applyUserMessage(event: SessionEvent<'user/message'>): void {
    const { source, content } = event.data
    if (source.kind === 'user') {
      const first = content.find(block => block.type === 'text')
      this.intent = recognize(first?.text ?? '')
      this.spent = 0
      this.request = event.data.id
      this.decision = undefined
    } else if (source.kind === 'subagent-settled') {
      const work = this.children.get(source.senderSessionId)
      if (work) {
        work.outcome = source.stopReason ?? 'unknown'
        work.settled = event.seq
        work.assessment = undefined
      }
    }
  }

  private applySubagentCatalog(event: SessionEvent<'subagent/catalog'>): void {
    if (event.data.version !== 3) return
    const work = this.work.get(event.data.name)
    if (work) {
      work.child = event.data.childId
      this.children.set(work.child, work)
    }
  }

  private applyDispatchError(content: SessionEvent<'tool/result'>['data']['message']['content']): void {
    const first = content[0]
    if (first?.type !== 'text' || !first.text.startsWith('Error: [')) return
    let receipts: unknown
    try { receipts = JSON.parse(first.text.slice(7)) } catch { return }
    if (!Array.isArray(receipts)) return
    for (const item of receipts) {
      const work = isPlainJsonRecord(item) && typeof item.id === 'string' ? this.work.get(item.id) : undefined
      if (work && !work.child) work.outcome = 'activation failed'
    }
  }

  private applyDecideResult(args: unknown, meta: unknown): void {
    const { intent, decision } = parseProposal(args)
    this.intent = intent
    this.decision = decision
    if (decision.kind !== 'delegate') return
    this.spent += decision.plan.tasks.length
    const tree = isPlainJsonRecord(meta) && typeof meta.tree === 'string' ? meta.tree : undefined
    for (const task of decision.plan.tasks) {
      this.work.set(task.id, { task, tree, request: this.request })
      const old = task.replaces && this.work.get(task.replaces)
      if (old) old.replacement = task.id
    }
  }

  private applyToolResult(event: SessionEvent<'tool/result'>): void {
    const { message, meta } = event.data
    const call = this.pending.get(message.toolCallId)
    this.pending.delete(message.toolCallId)
    if (!call) return
    if (message.isError) {
      if (call.name === 'dsh_dispatch') this.applyDispatchError(message.content)
      return
    }
    const tool = call.name
    if (tool !== 'dsh_decide' && !this.work.size) return
    let args: unknown
    try { args = JSON.parse(call.arguments) } catch { return }
    if (tool === 'dsh_decide') {
      this.applyDecideResult(args, meta)
    } else if (tool === 'dsh_assess') {
      const report = parseAssessment(args)
      const work = this.work.get(report.id)
      if (work) work.assessment = report
    } else if (tool === 'dsh_dispatch' && isPlainJsonRecord(meta) && Array.isArray(meta.failed)) {
      for (const id of meta.failed) {
        const work = typeof id === 'string' ? this.work.get(id) : undefined
        if (work && !work.child) work.outcome = 'activation failed'
      }
    } else if (this.hasUnverifiedSettledWork() && EVIDENCE_TOOLS.has(tool)) {
      const success = tool !== 'bash' || this.shellSuccess.delete(call.callId)
      this.evidence.set(call.callId, { tool, args: tool === 'read' ? args : undefined, seq: event.seq, success })
    }
  }

  private applyJobSettled(event: SessionEvent<'job/settled'>): void {
    const { jobId, kind, status, detail, toolCall } = event.data
    if (kind !== 'bash' || !toolCall || !this.hasUnverifiedSettledWork()) return
    const proof: Evidence = {
      tool: 'bash', args: undefined, seq: event.seq,
      success: status === 'completed' && /^exit code:\s*0\b/u.test(detail ?? ''),
    }
    this.evidence.set(toolCall.callId, proof)
    // The model sees the background job ID in the bash receipt; accept either identifier.
    this.evidence.set(jobId, proof)
  }

  recover(recovery: Recovery, seq: number): void {
    this.recovery = recovery
    this.notice = recovery.notice
    for (const [id, child] of recovery.children) {
      const work = this.children.get(id)
      if (!work || work.assessment?.status === 'verified') continue
      if (child.status === 'running') {
        work.outcome = undefined
        work.settled = undefined
      } else if (child.status !== 'unknown' || !work.outcome) {
        work.outcome = child.status
        work.settled = seq
      }
    }
  }
}
