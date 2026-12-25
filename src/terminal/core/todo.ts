/**
 * `/todo`: the agent's current todo list, read from the durable log.
 *
 * The host's `todo` tool replaces the whole list with a `todo/write` event;
 * the latest snapshot is the current list. The terminal only reads it — the
 * model owns the list — so `/todo` is a status panel, not an editor.
 *
 * @module dsh-pi/terminal/chat/todo
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { PanelRow } from '../../shared/contracts/contracts.js'

/** One todo entry, matching the host's `todo/write` payload. */
export interface TodoItem {
  readonly content: string
  readonly status: 'pending' | 'in_progress' | 'completed'
}

/**
 * Fold the latest `todo/write` snapshot.
 * @param events - durable session events in log order.
 * @returns the newest list, or an empty list before the first write.
 */
export function latestTodos(events: readonly SessionEvent[]): TodoItem[] {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event === undefined) continue
    // The host projection resets the list at each turn boundary.
    if ((event.type as string) === 'turn/start') return []
    if ((event.type as string) !== 'todo/write') continue
    const todos = (event as { readonly data?: { readonly todos?: unknown } }).data?.todos
    if (!Array.isArray(todos)) return []
    return todos.flatMap((entry): TodoItem[] => {
      if (typeof entry !== 'object' || entry === null) return []
      const record = entry as Record<string, unknown>
      const content = record['content']
      const status = record['status']
      if (typeof content !== 'string' || content.trim() === '') return []
      if (status !== 'pending' && status !== 'in_progress' && status !== 'completed') return []
      return [{ content, status }]
    })
  }
  return []
}

/** Glyph per todo status. */
const GLYPH: Readonly<Record<TodoItem['status'], string>> = {
  pending: '○',
  in_progress: '◐',
  completed: '●',
}

/**
 * Build the `/todo` panel rows.
 * @param todos - current list.
 * @returns counts then one row per entry.
 */
export function todoRows(todos: readonly TodoItem[]): PanelRow[] {
  const counts = { pending: 0, in_progress: 0, completed: 0 }
  for (const todo of todos) counts[todo.status] += 1
  const rows: PanelRow[] = [
    { text: `${String(counts.completed)}/${String(todos.length)} done · ${String(counts.in_progress)} in progress`, tone: 'dim', selectable: false },
  ]
  if (todos.length === 0) {
    rows.push({ text: '', selectable: false }, { text: 'No todos yet.', tone: 'dim', selectable: false })
    return rows
  }
  rows.push({ text: '', selectable: false })
  for (const todo of todos) {
    rows.push({
      text: `${GLYPH[todo.status]} ${todo.content}`,
      tone: todo.status === 'completed' ? 'dim' : todo.status === 'in_progress' ? 'accent' : undefined,
      selectable: false,
    })
  }
  return rows
}
