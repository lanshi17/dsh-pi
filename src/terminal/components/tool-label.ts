/**
 * Human-facing tool tags shared by transcript cards, activity summaries, tool
 * pickers and exported session logs. File editing/reading and shell families
 * collapse to one stable tag, OCR and web search get dedicated tags, and every
 * other tool keeps its registered name.
 * @module dsh-pi/terminal/components/tool-label
 */

const EDIT_TOOLS = new Set(['edit', 'write', 'apply_patch'])
const READ_TOOLS = new Set(['read', 'read_image'])
const COMMAND_TOOLS = new Set(['bash', 'sh', 'shell'])
const OCR_TOOLS = new Set(['dsh_ocr', 'ocr'])
const WEB_SEARCH_TOOLS = new Set(['web_search', 'deepseek_web_search', 'websearch'])
const BROWSER_TOOLS = new Set(['browser'])

/** Palette color roles available to distinguish tool tags. */
export const TOOL_LABEL_TONES = ['accent', 'brand', 'code', 'success', 'warning', 'error'] as const
/** One palette color role used to distinguish a tool tag. */
export type ToolLabelTone = (typeof TOOL_LABEL_TONES)[number] | 'text'

/** Stable fallback tone so arbitrary tool names stay visually distinct. */
function fallbackTone(name: string): ToolLabelTone {
  let hash = 0
  for (const character of name) hash = (hash * 31 + character.codePointAt(0)!) >>> 0
  const tones = ['accent', 'brand', 'code', 'success', 'warning'] as const
  return tones[hash % tones.length] as ToolLabelTone
}

/**
 * Resolve the palette color role for one tool tag.
 * @param name - Registered model-facing tool name.
 * @returns A distinct role for the refined file/command/search/browser tags,
 * or a stable fallback role for other tools.
 */
export function toolCallTone(name: string): ToolLabelTone {
  if (EDIT_TOOLS.has(name)) return 'warning'
  if (READ_TOOLS.has(name)) return 'code'
  if (OCR_TOOLS.has(name)) return 'accent'
  if (WEB_SEARCH_TOOLS.has(name)) return 'brand'
  if (COMMAND_TOOLS.has(name)) return 'success'
  if (BROWSER_TOOLS.has(name)) return 'error'
  return fallbackTone(name)
}

/**
 * Resolve the display label for one tool call.
 * @param name - Registered model-facing tool name.
 * @returns Refined title-cased tag (`Edit`, `Read`, `OCR`, `Websearch`,
 * `Bash`, `Browser`), or the title-cased name for other tools.
 */
export function toolCallLabel(name: string): string {
  if (EDIT_TOOLS.has(name)) return 'Edit'
  if (READ_TOOLS.has(name)) return 'Read'
  if (OCR_TOOLS.has(name)) return 'OCR'
  if (WEB_SEARCH_TOOLS.has(name)) return 'Websearch'
  if (COMMAND_TOOLS.has(name)) return 'Bash'
  if (BROWSER_TOOLS.has(name)) return 'Browser'
  return name === '' ? name : `${name[0]!.toUpperCase()}${name.slice(1)}`
}
