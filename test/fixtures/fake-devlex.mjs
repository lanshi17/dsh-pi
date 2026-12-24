// Minimal DevLex MCP stdio server for the dsh-pi test suite.
import readline from 'node:readline'

const rl = readline.createInterface({ input: process.stdin })
process.stderr.write('fake-devlex ready\n')

function send(message) {
  process.stdout.write(JSON.stringify(message) + '\n')
}

function payloadFor(query, args) {
  const mode = typeof args.mode === 'string' ? args.mode : 'resolve'
  const domain = typeof args.domain === 'string' ? args.domain : undefined
  return {
    query,
    mode,
    domain_filter: domain ?? null,
    retriever: 'hybrid_dense_fts5',
    reranker: 'Qwen/Qwen3-Reranker-0.6B',
    catalog_concepts: 3000,
    results: query.includes('no-match') ? [] : [{
      concept_id: 'visual.glassmorphism',
      canonical_term: 'Glassmorphism',
      chinese_term: '毛玻璃效果',
      domain: domain ?? 'visual_design',
      domain_label: 'Visual Design',
      concept_type: 'visual_style',
      register: 'professional',
      score: 0.91,
      definition: 'A translucent surface with background blur, subtle border and depth.',
      aliases: ['Frosted Glass', '毛玻璃'],
      slang: ['像苹果官网那样通透的毛玻璃'],
      related_terms: ['Depth', 'Blur'],
      confusable_terms: ['Neumorphism'],
      disambiguation: 'Glassmorphism uses translucency and blur; Neumorphism uses soft extruded shadows.',
      search_keywords: ['glassmorphism UI', 'frosted glass web design'],
    }],
    ...mode === 'reverse' ? {
      suggested_search_keywords: {
        general_english: ['glassmorphism UI', 'frosted glass web design'],
        platforms: ['Dribbble', 'Behance', 'Awwwards', 'GitHub'],
      },
    } : {},
  }
}

rl.on('line', line => {
  if (line.trim() === '') return
  let req
  try {
    req = JSON.parse(line)
  } catch {
    return
  }
  const id = req.id
  const params = req.params ?? {}
  if (req.method === 'notifications/initialized') return
  if (req.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'devlex', version: '0.1.0' },
      },
    })
    return
  }
  if (req.method === 'tools/list') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        tools: [{
          name: 'resolve_term',
          description: 'Resolve developer jargon and terminology.',
          inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
        }],
      },
    })
    return
  }
  if (req.method === 'tools/call') {
    const name = params.name
    const args = params.arguments ?? {}
    if (name !== 'resolve_term') {
      send({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: `Unknown tool: ${name}` }] } })
      return
    }
    const query = String(args.query ?? '')
    if (query.includes('mcp-error')) {
      send({ jsonrpc: '2.0', id, error: { code: -32602, message: 'query must be a non-empty string' } })
      return
    }
    if (query.includes('slow')) {
      setTimeout(() => {
        send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(payloadFor(query, args)) }] } })
      }, 500)
      return
    }
    if (query.includes('bad-json')) {
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'not json' }] } })
      return
    }
    if (query.includes('tool-error')) {
      send({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: 'DevLex retrieval failed' }] } })
      return
    }
    const payload = payloadFor(query, args)
    send({
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: JSON.stringify(payload) }],
        structuredContent: payload,
      },
    })
    return
  }
  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${String(req.method)}` } })
  }
})
