import { truncateToWidth, type Component } from '@earendil-works/pi-tui'
import type { SessionEvent, UserMessage } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-subagent'
import { isPlainJsonRecord as isRecord } from '@deepseek-ai/dsh-tools'
import { recordedCall } from '../../orchestration/recorded-call.js'
import { parseArguments, type ParsedArguments } from './content.ts'
import { displayInlineText } from './text.ts'
import type { Palette } from './theme.ts'

/** One bounded transcript entry per assignment, independent of tool folding. */
class ChildRow implements Component {
  status = 'Planned'
  progress = ''
  timeline = ''
  tree?: string
  visible = false

  constructor(readonly name: string, readonly objective: string, private readonly palette: Palette) {}

  invalidate(): void {}

  render(width: number): string[] {
    const color = this.status === 'Verified' ? this.palette.success
      : this.status.startsWith('Failed') || this.status === 'Blocked' ? this.palette.error : this.palette.accent
    const heading = `Subagent ${this.name} · ${this.status} · ${this.objective}`
    const lines = [color(truncateToWidth(displayInlineText(heading), width, '…'))]
    const detail = [this.progress, this.timeline].filter(Boolean).join(' · ')
    if (detail) lines.push(this.palette.dim(truncateToWidth(`  ${displayInlineText(detail)}`, width, '…')))
    return lines
  }
}

/** Retain only a short public excerpt, never the child's transcript or reasoning. */
function excerpt(text: string): string {
  return truncateToWidth(displayInlineText(text.trim().slice(0, 512).replace(/\s+/gu, ' ')), 160, '…')
}

/** Fold the parent's native log in order, for both live rendering and replay. */
export class ChildActivity {
  private readonly byName = new Map<string, ChildRow>()
  private readonly bySession = new Map<string, ChildRow>()
  private readonly calls = new Map<string, { name: string; args: Record<string, unknown> }>()
  private readonly queued = new Set<string>()
  private readonly managed = new Set<ChildRow>()
  private readonly trees = new Map<string, unknown>()

  constructor(private readonly palette: Palette, private readonly append: (row: Component) => void) {}

  /** Recover assignment identity across /clear and /view without replaying past activity. */
  seed(event: SessionEvent): void {
    if (event.type === 'tool/call') {
      const call = recordedCall(event.data)
      if (call.name === 'dsh_decide') this.toolCall(call)
    } else if (event.type === 'tool/result' && this.calls.size) this.toolResult(event.data, false)
    else if (event.type === 'subagent/catalog') this.catalog(event.data, false)
  }

  /** An idle turn while managed children run is not the consolidated answer. */
  get awaitingDelivery(): boolean {
    for (const row of this.managed) if (row.visible && row.status === 'Running') return true
    return false
  }

  private show(row: ChildRow): void {
    if (row.visible) return
    row.visible = true
    this.append(row)
  }

  private catalog(child: SessionEvent<'subagent/catalog'>['data'], visible: boolean): void {
    const name = child.version === 3 ? child.name : child.childId
    const row = this.row(name, child.label ?? '')
    row.status = 'Running'
    this.bySession.set(child.childId, row)
    if (visible) this.show(row)
  }

  private row(name: string, objective: string): ChildRow {
    let row = this.byName.get(name)
    if (!row) {
      row = new ChildRow(name, excerpt(objective), this.palette)
      this.byName.set(name, row)
    }
    return row
  }

  /** Share the transcript card's parse. A proposed call has no effect until its result arrives. */
  toolCall(call: SessionEvent<'tool/call'>['data']): ParsedArguments {
    const parsed = parseArguments(call.arguments)
    const { name, callId } = recordedCall(call)
    if ((name === 'dsh_decide' || name === 'dsh_dispatch' || name === 'dsh_assess' || name === 'subagent' || name === 'subagent_fork'
      || name === 'send_message' || name === 'timeline_tasks') && isRecord(parsed.value)) {
      this.calls.set(callId, { name, args: parsed.value })
    }
    return parsed
  }

  private toolResult({ message, meta }: SessionEvent<'tool/result'>['data'], visible = true): void {
    const call = this.calls.get(message.source.callId)
    if (!call) return
    this.calls.delete(message.source.callId)
    const { name, args } = call
    if (name === 'dsh_dispatch') {
      // A partial wave returns structured metadata. A wholly failed wave throws
      // its per-task receipts, which native DSH records as an error text block.
      const first = message.content[0]
      const failed = message.isError && first?.type === 'text' && first.text.startsWith('Error: [')
        ? parseArguments(first.text.slice(7)).value : isRecord(meta) ? meta.failed : undefined
      if (Array.isArray(failed)) {
        for (const item of failed) this.failedLaunch(isRecord(item) ? item.id : item)
      }
      return
    }
    if (message.isError) {
      if (name === 'subagent' || name === 'subagent_fork') this.failedLaunch(args.name)
      return
    }
    if (name === 'dsh_decide') {
      const decision = args.decision
      if (!isRecord(decision) || decision.kind !== 'delegate' || !isRecord(decision.plan) || !Array.isArray(decision.plan.tasks)) return
      for (const task of decision.plan.tasks) {
        if (isRecord(task) && typeof task.id === 'string' && typeof task.objective === 'string') {
          const row = this.row(task.id, task.objective)
          this.managed.add(row)
          if (isRecord(meta) && typeof meta.tree === 'string') row.tree = meta.tree
          if (visible) this.show(row)
        }
      }
      // dsh_decide writes the tree before returning its successful result.
      if (isRecord(meta) && typeof meta.tree === 'string') this.timeline(meta.tree, this.trees.get(meta.tree))
    } else if (name === 'dsh_assess' && typeof args.id === 'string') {
      const row = this.byName.get(args.id)
      if (!row) return
      if (args.status === 'verified') row.status = 'Verified'
      else if (args.status === 'failed') row.status = 'Failed review'
      else if (args.status === 'blocked') row.status = 'Blocked'
      if (typeof args.conclusion === 'string') row.progress = excerpt(args.conclusion)
      this.show(row)
    } else if (name === 'send_message' && typeof args.agent === 'string') {
      const row = this.byName.get(args.agent)
      if (row) {
        row.status = 'Running'
        row.progress = 'Follow-up delivered'
        this.show(row)
      }
    } else if (name === 'timeline_tasks' && isRecord(meta) && isRecord(meta.timeline)) {
      this.timeline(meta.timeline.tree, meta.timeline.tasks)
    }
  }

  private failedLaunch(id: unknown): void {
    const row = typeof id === 'string' ? this.byName.get(id) : undefined
    if (row?.status !== 'Planned') return
    row.status = 'Failed to start'
    this.show(row)
  }

  /** Timeline's full tree covers batches larger than the six-task presentation receipt. */
  private timeline(tree: unknown, tasks: unknown): void {
    if (!Array.isArray(tasks)) return
    for (const task of tasks) {
      if (!isRecord(task) || typeof task.id !== 'string' || typeof task.status !== 'string') continue
      const row = this.byName.get(task.id)
      if (!row || (row.tree && tree !== row.tree)) continue
      const progress = typeof task.after === 'number' ? ` ${Math.round(task.after * 100)}%`
        : Array.isArray(task.done) ? ` ${task.done[0]}/${task.done[1]}` : ''
      const note = typeof task.note === 'string' && task.note ? ` · ${excerpt(task.note)}` : ''
      row.timeline = `Timeline ${task.status}${progress}${note}`
    }
  }

  private message({ id, source, content }: UserMessage, queued: boolean): boolean {
    if (source.kind !== 'agent-message' && source.kind !== 'subagent-settled') return false
    const row = this.bySession.get(source.senderSessionId)
    if (!row) return false
    // The same message reappears at the step boundary, possibly after a newer update.
    if (queued) this.queued.add(id)
    else if (this.queued.delete(id)) return true
    this.show(row)
    if (source.kind === 'agent-message') {
      for (const block of content) {
        if (block.type !== 'text') continue
        const text = excerpt(block.text.replace(/^Agent \S+ sent a message:\s*/u, ''))
        if (text) {
          row.progress = text
          break
        }
      }
    } else {
      const reason = source.stopReason
      row.status = reason === 'completed' ? 'Completed · awaiting review'
        : reason === undefined ? 'Settled' : `Failed (${reason})`
      if (reason === undefined) row.progress = excerpt(source.summary)
      else if (reason === 'completed' && !row.progress) {
        const closing = content[2]
        if (closing?.type === 'text') row.progress = excerpt(closing.text)
      }
    }
    return true
  }

  /** Returns true for child messages already represented by a row. */
  observe(event: SessionEvent): boolean {
    switch (event.type) {
      case 'subagent/catalog': this.catalog(event.data, true); break
      case 'agent/inbox/spliced':
        for (const message of event.data.inserted) this.message(message, true)
        break
      case 'user/message':
        if (event.data.source.kind === 'user') this.managed.clear()
        return this.message(event.data, false)
      case 'tool/result': this.toolResult(event.data); break
      default: {
        // Optional Timeline records are ignorable plugin events in the native log.
        if ((event.type as string) !== 'plugin:timeline/tree' || event.ignorable !== true) break
        const data: unknown = event.data
        if (isRecord(data) && isRecord(data.tree)) {
          if (typeof data.tree.id === 'string') this.trees.set(data.tree.id, data.tree.tasks)
          this.timeline(data.tree.id, data.tree.tasks)
        }
      }
    }
    return false
  }
}
