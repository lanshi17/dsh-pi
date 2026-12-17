/**
 * LaTeX math → Unicode text for the transcript. Terminal markdown has no
 * typesetting engine, so `$…$` and `$$…$$` are rewritten into the closest
 * Unicode spelling before rendering: symbols, superscripts, subscripts,
 * fractions and roots. Fenced code blocks and inline code spans are never
 * touched. When an expression cannot be mapped cleanly it is left as written
 * rather than half-converted.
 * @module dsh-pi/terminal/chat/math
 */

/** Greek letters and common operators. */
const SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ', lambda: 'λ',
  mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ',
  phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ',
  Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  sum: '∑', prod: '∏', int: '∫', oint: '∮', infty: '∞', partial: '∂', nabla: '∇',
  pm: '±', mp: '∓', times: '×', cdot: '·', div: '÷', ast: '∗', star: '⋆',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈', equiv: '≡',
  sim: '∼', propto: '∝', ll: '≪', gg: '≫',
  to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', Leftarrow: '⇐',
  leftrightarrow: '↔', mapsto: '↦',
  in: '∈', notin: '∉', subset: '⊂', supset: '⊃', subseteq: '⊆', supseteq: '⊇',
  cup: '∪', cap: '∩', emptyset: '∅', forall: '∀', exists: '∃', neg: '¬',
  land: '∧', lor: '∨', oplus: '⊕', otimes: '⊗',
  cdots: '⋯', ldots: '…', dots: '…', vdots: '⋮', ddots: '⋱',
  angle: '∠', perp: '⊥', parallel: '∥', degree: '°', prime: '′',
  langle: '⟨', rangle: '⟩', lceil: '⌈', rceil: '⌉', lfloor: '⌊', rfloor: '⌋',
  quad: ' ', qquad: '  ', ',': ' ', ';': ' ', ':': ' ', '!': '',
  left: '', right: '', bigl: '', bigr: '', Bigl: '', Bigr: '', displaystyle: '',
  '%': '%', '#': '#', '&': '&', '_': '_', '{': '{', '}': '}',
}

const SUPERSCRIPT: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷',
  '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾',
  n: 'ⁿ', i: 'ⁱ', x: 'ˣ', a: 'ᵃ', b: 'ᵇ', c: 'ᶜ', d: 'ᵈ', e: 'ᵉ', k: 'ᵏ',
  m: 'ᵐ', o: 'ᵒ', p: 'ᵖ', s: 'ˢ', t: 'ᵗ', u: 'ᵘ', v: 'ᵛ', w: 'ʷ', y: 'ʸ', z: 'ᶻ',
}

const SUBSCRIPT: Record<string, string> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇',
  '8': '₈', '9': '₉', '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎',
  a: 'ₐ', e: 'ₑ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', l: 'ₗ', m: 'ₘ', n: 'ₙ', o: 'ₒ', p: 'ₚ',
  r: 'ᵣ', s: 'ₛ', t: 'ₜ', u: 'ᵤ', v: 'ᵥ', x: 'ₓ',
}

/** Match one balanced `{…}` group starting at `from` (spaces skipped). */
function group(text: string, from: number): { body: string; next: number } | undefined {
  let index = from
  while (text[index] === ' ') index += 1
  if (text[index] !== '{') return undefined
  let depth = 0
  for (let cursor = index; cursor < text.length; cursor += 1) {
    if (text[cursor] === '{') depth += 1
    else if (text[cursor] === '}') {
      depth -= 1
      if (depth === 0) return { body: text.slice(index + 1, cursor), next: cursor + 1 }
    }
  }
  return undefined
}

/** One `\command` name starting at the backslash. */
function command(text: string, from: number): { name: string; next: number } {
  let cursor = from + 1
  if (cursor >= text.length) return { name: '', next: cursor }
  if (!/[A-Za-z]/u.test(text[cursor] as string)) return { name: text[cursor] as string, next: cursor + 1 }
  const start = cursor
  while (cursor < text.length && /[A-Za-z]/u.test(text[cursor] as string)) cursor += 1
  return { name: text.slice(start, cursor), next: cursor }
}

/** Whether a fraction needs parentheses around one side. */
function needsParens(side: string): boolean {
  return /[+\- ]/u.test(side.trim())
}

/** Map one script body to Unicode, or fall back to `^(…)` / `_(…)`. */
function script(body: string, table: Record<string, string>, marker: '^' | '_'): string {
  const characters = [...body]
  if (characters.every(char => table[char] !== undefined)) return characters.map(char => table[char]).join('')
  return `${marker}(${body})`
}

/**
 * Convert one math expression (without its `$` delimiters).
 * @param expression - LaTeX source.
 * @returns Unicode text, or the input when it cannot be mapped.
 */
const MAX_MATH_DEPTH = 32

export function convertExpression(expression: string, depth = 0): string {
  if (depth >= MAX_MATH_DEPTH) return expression.trim()
  let output = ''
  let index = 0
  while (index < expression.length) {
    const char = expression[index] as string
    if (char === '\\') {
      const { name, next } = command(expression, index)
      index = next
      if (name === 'frac') {
        const numerator = group(expression, index)
        const denominator = numerator === undefined ? undefined : group(expression, numerator.next)
        if (numerator === undefined || denominator === undefined) return expression
        const top = convertExpression(numerator.body, depth + 1)
        const bottom = convertExpression(denominator.body, depth + 1)
        output += `${needsParens(top) ? `(${top})` : top}/${needsParens(bottom) ? `(${bottom})` : bottom}`
        index = denominator.next
        continue
      }
      if (name === 'sqrt') {
        const body = group(expression, index)
        if (body === undefined) return expression
        output += `√(${convertExpression(body.body, depth + 1)})`
        index = body.next
        continue
      }
      if (name === 'text' || name === 'mathrm' || name === 'mathbf' || name === 'operatorname' || name === 'mathit') {
        const body = group(expression, index)
        if (body === undefined) return expression
        output += body.body
        index = body.next
        continue
      }
      output += SYMBOLS[name] ?? name
      continue
    }
    if (char === '^' || char === '_') {
      const body = group(expression, index + 1)
      if (body !== undefined) {
        output += script(convertExpression(body.body, depth + 1), char === '^' ? SUPERSCRIPT : SUBSCRIPT, char)
        index = body.next
        continue
      }
      const single = expression[index + 1]
      if (single !== undefined) {
        output += script(single, char === '^' ? SUPERSCRIPT : SUBSCRIPT, char)
        index += 2
        continue
      }
      index += 1
      continue
    }
    if (char === '{') {
      const body = group(expression, index)
      if (body !== undefined) {
        output += convertExpression(body.body, depth + 1)
        index = body.next
        continue
      }
    }
    if (char === '}') {
      index += 1
      continue
    }
    output += char
    index += 1
  }
  return output.replace(/\s{2,}/gu, ' ').trim()
}

/** Whether an expression looks like math rather than prose between dollars. */
function looksLikeMath(expression: string): boolean {
  return /[\\^_=<>√∑∫∞≈≤≥≠±×÷]/u.test(expression) || /^[\s\d.,+\-*/()]+$/u.test(expression)
}

/** Convert math inside one non-code text segment. */
function convertSegment(segment: string): string {
  const block = segment.replace(/\$\$([\s\S]+?)\$\$/gu, (match, body: string) => {
    const converted = convertExpression(body)
    return converted === '' ? match : converted
  })
  return block.replace(/(?<!\\)\$([^$\n]+?)\$(?!\$)/gu, (match, body: string) => {
    if (!looksLikeMath(body)) return match
    const converted = convertExpression(body)
    return converted === '' ? match : converted
  })
}

/**
 * Rewrite LaTeX math in markdown prose, leaving code untouched.
 * @param text - markdown source.
 * @returns the text with math converted.
 */
export function mathToUnicode(text: string): string {
  if (!text.includes('$')) return text
  // Fenced blocks first, then inline code inside each prose segment.
  return text.split(/(```[\s\S]*?```)/u).map((part, index) => {
    if (index % 2 === 1) return part
    return part.split(/(`[^`]*`)/u).map((piece, position) => position % 2 === 1 ? piece : convertSegment(piece)).join('')
  }).join('')
}
