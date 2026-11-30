/**
 * Mermaid → terminal text. The transcript has no diagram engine, so a
 * ` ```mermaid ` block is parsed into nodes and edges and drawn as Unicode:
 * a vertical flow for a simple chain, otherwise a structured node/edge list
 * that still reads as a diagram. Unknown directives are preserved as notes
 * instead of being silently dropped.
 * @module dsh-pi/terminal/chat/mermaid
 */

/** One node in a parsed flowchart. */
export interface MermaidNode {
  readonly id: string
  readonly label: string
}

/** One edge in a parsed flowchart. */
export interface MermaidEdge {
  readonly from: string
  readonly to: string
  readonly label?: string
  readonly arrow: string
}

/** Parsed flowchart. */
export interface MermaidGraph {
  readonly direction: 'down' | 'right'
  readonly nodes: readonly MermaidNode[]
  readonly edges: readonly MermaidEdge[]
  /** Lines that were not understood, kept for the reader. */
  readonly notes: readonly string[]
}

/** Extract a node id, label and shape from one token. */
function parseNodeToken(token: string): { id: string; label?: string } | undefined {
  const match = /^([A-Za-z0-9_]+)\s*(?:\[([^\]]*)\]|\(([^)]*)\)|\{([^}]*)\})?$/u.exec(token.trim())
  if (match === null) return undefined
  const id = match[1] as string
  const label = match[2] ?? match[3] ?? match[4]
  return label === undefined ? { id } : { id, label }
}

/**
 * Parse a Mermaid flowchart.
 * @param source - block body without the fence.
 * @returns nodes, edges, direction and unparsed notes.
 */
export function parseMermaid(source: string): MermaidGraph {
  let direction: 'down' | 'right' = 'down'
  const labels = new Map<string, string>()
  const edges: MermaidEdge[] = []
  const notes: string[] = []
  for (const raw of source.split('\n')) {
    const line = raw.trim()
    if (line === '' || line.startsWith('%%')) continue
    const header = /^(?:flowchart|graph)\s+(TD|TB|LR|RL|BT)$/u.exec(line)
    if (header !== null) {
      direction = header[1] === 'LR' || header[1] === 'RL' ? 'right' : 'down'
      continue
    }
    const edge = /^([A-Za-z0-9_]+(?:\[[^\]]*\]|\([^)]*\)|\{[^}]*\})?)\s*(-->|---|==>|-\.->|--)\s*(?:\|([^|]*)\|\s*)?([A-Za-z0-9_]+(?:\[[^\]]*\]|\([^)]*\)|\{[^}]*\})?)$/u.exec(line)
    if (edge !== null) {
      const from = parseNodeToken(edge[1] as string)
      const to = parseNodeToken(edge[4] as string)
      if (from !== undefined && to !== undefined) {
        if (from.label !== undefined) labels.set(from.id, from.label)
        if (to.label !== undefined) labels.set(to.id, to.label)
        edges.push({
          from: from.id,
          to: to.id,
          ...edge[3] === undefined ? {} : { label: edge[3].trim() },
          arrow: edge[2] as string,
        })
        continue
      }
    }
    const node = parseNodeToken(line)
    if (node !== undefined) {
      if (node.label !== undefined) labels.set(node.id, node.label)
      continue
    }
    if (/^(?:subgraph|end|classDef|class|style|linkStyle|click)\b/u.test(line)) continue
    notes.push(line)
  }
  for (const edge of edges) {
    if (!labels.has(edge.from)) labels.set(edge.from, edge.from)
    if (!labels.has(edge.to)) labels.set(edge.to, edge.to)
  }
  return {
    direction,
    nodes: [...labels].map(([id, label]) => ({ id, label })),
    edges,
    notes,
  }
}

/** One centered-boxed label. */
function box(label: string): string[] {
  const width = Math.max(3, [...label].length + 2)
  const pad = Math.max(0, width - 2 - [...label].length)
  const left = Math.floor(pad / 2)
  const right = pad - left
  return [
    `┌${'─'.repeat(width)}┐`,
    `│ ${' '.repeat(left)}${label}${' '.repeat(right)} │`,
    `└${'─'.repeat(width)}┘`,
  ]
}

/** A single chain path through the graph, or undefined when it branches. */
function linearPath(graph: MermaidGraph): string[] | undefined {
  if (graph.edges.length === 0 || graph.nodes.length === 0) return undefined
  if (graph.edges.length !== graph.nodes.length - 1) return undefined
  const outgoing = new Map<string, MermaidEdge[]>()
  const incoming = new Map<string, number>()
  for (const edge of graph.edges) {
    outgoing.set(edge.from, [...outgoing.get(edge.from) ?? [], edge])
    incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1)
  }
  if ([...outgoing.values()].some(list => list.length > 1)) return undefined
  if ([...incoming.values()].some(count => count > 1)) return undefined
  const start = graph.nodes.find(node => !incoming.has(node.id))
  if (start === undefined) return undefined
  const path: string[] = []
  let cursor: string | undefined = start.id
  while (cursor !== undefined) {
    if (path.includes(cursor)) return undefined
    path.push(cursor)
    cursor = outgoing.get(cursor)?.[0]?.to
  }
  return path.length === graph.nodes.length ? path : undefined
}

/**
 * Render a parsed flowchart as text lines.
 * @param graph - parsed graph.
 * @returns display lines.
 */
export function renderGraph(graph: MermaidGraph): string[] {
  const lines: string[] = []
  const labels = new Map(graph.nodes.map(node => [node.id, node.label]))
  const path = linearPath(graph)
  if (path !== undefined) {
    const arrows = new Map(graph.edges.map(edge => [`${edge.from}->${edge.to}`, edge]))
    for (const [index, id] of path.entries()) {
      lines.push(...box(labels.get(id) ?? id))
      const edge = arrows.get(`${id}->${path[index + 1] ?? ''}`)
      if (index < path.length - 1) {
        lines.push(graph.direction === 'right' ? '   →' : '   ↓')
        if (edge?.label !== undefined) lines.push(`  ${edge.label}`)
      }
    }
    return lines
  }
  lines.push('nodes:')
  for (const node of graph.nodes) lines.push(`  ● ${node.label}${node.label === node.id ? '' : ` (${node.id})`}`)
  if (graph.edges.length > 0) {
    lines.push('edges:')
    for (const edge of graph.edges) {
      lines.push(`  ${labels.get(edge.from) ?? edge.from} ──▶ ${labels.get(edge.to) ?? edge.to}${edge.label === undefined ? '' : ` · ${edge.label}`}`)
    }
  }
  return lines
}

/**
 * Render one mermaid block body.
 * @param source - block body.
 * @returns display lines (never empty).
 */
export function renderMermaid(source: string): string[] {
  const graph = parseMermaid(source)
  const body = renderGraph(graph)
  return graph.notes.length === 0 ? body : [...body, ...graph.notes.map(note => `  ? ${note}`)]
}

/**
 * Split markdown into ordinary segments and mermaid blocks.
 * @param text - markdown source.
 * @returns ordered segments.
 */
export function markdownSegments(text: string): { kind: 'markdown' | 'mermaid'; text: string }[] {
  const pattern = /```mermaid[ \t]*\n([\s\S]*?)```/gu
  const segments: { kind: 'markdown' | 'mermaid'; text: string }[] = []
  let cursor = 0
  for (const match of text.matchAll(pattern)) {
    const at = match.index ?? 0
    if (at > cursor) segments.push({ kind: 'markdown', text: text.slice(cursor, at) })
    segments.push({ kind: 'mermaid', text: match[1] ?? '' })
    cursor = at + match[0].length
  }
  if (cursor < text.length) segments.push({ kind: 'markdown', text: text.slice(cursor) })
  return segments
}
