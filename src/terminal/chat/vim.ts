/**
 * A small Vim layer for the prompt editor: normal/insert modes and the
 * motions that matter for editing a prompt. The editor itself is pi-tui's
 * emacs-style `Editor`, so normal-mode commands translate to the key
 * sequences it already binds (arrows, word moves, kill/undo) instead of
 * reimplementing a text buffer.
 * @module dsh-pi/terminal/chat/vim
 */

/** Keys the vim layer feeds back into the editor. */
const LEFT = '\x1b[D'
const RIGHT = '\x1b[C'
const UP = '\x1b[A'
const DOWN = '\x1b[B'
const HOME = '\x01'
const END = '\x05'
const DELETE = '\x04'
const BACKSPACE = '\x7f'
const KILL_END = '\x0b'
const WORD_RIGHT = '\x1bf'
const WORD_LEFT = '\x1bb'
const UNDO = '\x1f'
const NEWLINE = '\n'
const PAGE_UP = '\x1b[5~'
const PAGE_DOWN = '\x1b[6~'

/** Mutable mode state; one per editor. */
export interface VimState {
  mode: 'normal' | 'insert'
  /** Numeric prefix being typed in normal mode. */
  count: number
  /** Pending multi-key prefix (`d`, `g`). */
  pending: '' | 'd' | 'g'
}

/** What the editor should do with one already-decoded key. */
export interface VimDecision {
  /** Whether the vim layer consumed the key. */
  readonly handled: boolean
  /** Editor keys to replay, in order, when the command is a motion or edit. */
  readonly keys?: readonly string[]
  /** Mode after the key, when it changed. */
  readonly mode?: 'normal' | 'insert'
}

/** Fresh normal-mode state. */
export function createVimState(): VimState {
  return { mode: 'normal', count: 0, pending: '' }
}

/** Reset the count and pending prefix. */
function clear(state: VimState): void {
  state.count = 0
  state.pending = ''
}

/** Repeat one key `times` times. */
function repeat(key: string, times: number): string[] {
  return Array.from({ length: times }, () => key)
}

/**
 * Interpret one decoded input chunk in the current mode.
 *
 * In insert mode every key except `Esc` goes to the editor unchanged.
 * Normal mode consumes printable keys (so a stray `d` cannot type into the
 * prompt) and returns the editor keys a command maps onto.
 *
 * @param state - mode state, mutated for counts and pending prefixes.
 * @param data - one decoded key or paste chunk.
 * @returns whether the key was handled, the keys to replay, and any new mode.
 */
export function vimKey(state: VimState, data: string): VimDecision {
  // A bracketed paste always lands in insert mode, whatever the mode was.
  if (data.includes('\x1b[200~')) {
    state.mode = 'insert'
    clear(state)
    return { handled: false, mode: 'insert' }
  }
  if (state.mode === 'insert') {
    if (data === '\x1b') {
      state.mode = 'normal'
      clear(state)
      return { handled: true, mode: 'normal' }
    }
    return { handled: false }
  }
  // Enter still submits (and Ctrl+J still inserts a newline) from normal mode.
  if (data === '\r' || data === '\n' || data === '\t') {
    clear(state)
    return { handled: false }
  }
  if (data === '\x1b') {
    clear(state)
    return { handled: true }
  }
  if (/^[1-9]$/u.test(data) || (data === '0' && state.count > 0)) {
    state.count = Math.min(999, state.count * 10 + Number(data))
    return { handled: true }
  }
  const times = state.count === 0 ? 1 : state.count
  if (state.pending === 'd') {
    state.pending = ''
    state.count = 0
    return data === 'd'
      ? { handled: true, keys: Array.from({ length: times }, () => [HOME, KILL_END, DELETE]).flat() }
      : { handled: true }
  }
  if (state.pending === 'g') {
    state.pending = ''
    state.count = 0
    return data === 'g'
      ? { handled: true, keys: repeat(PAGE_UP, 64) }
      : { handled: true }
  }
  switch (data) {
    case 'h': clear(state); return { handled: true, keys: repeat(LEFT, times) }
    case 'l': clear(state); return { handled: true, keys: repeat(RIGHT, times) }
    case 'j': clear(state); return { handled: true, keys: repeat(DOWN, times) }
    case 'k': clear(state); return { handled: true, keys: repeat(UP, times) }
    case 'w': clear(state); return { handled: true, keys: repeat(WORD_RIGHT, times) }
    case 'b': clear(state); return { handled: true, keys: repeat(WORD_LEFT, times) }
    case '0': clear(state); return { handled: true, keys: [HOME] }
    case '$': clear(state); return { handled: true, keys: [END] }
    case 'G': clear(state); return { handled: true, keys: repeat(PAGE_DOWN, 64) }
    case 'd': state.pending = 'd'; state.count = 0; return { handled: true }
    case 'g': state.pending = 'g'; state.count = 0; return { handled: true }
    case 'i': state.mode = 'insert'; clear(state); return { handled: true, mode: 'insert' }
    case 'a': state.mode = 'insert'; clear(state); return { handled: true, keys: [RIGHT], mode: 'insert' }
    case 'I': state.mode = 'insert'; clear(state); return { handled: true, keys: [HOME], mode: 'insert' }
    case 'A': state.mode = 'insert'; clear(state); return { handled: true, keys: [END], mode: 'insert' }
    case 'o': state.mode = 'insert'; clear(state); return { handled: true, keys: [END, NEWLINE], mode: 'insert' }
    case 'O': state.mode = 'insert'; clear(state); return { handled: true, keys: [HOME, NEWLINE], mode: 'insert' }
    case 'x': clear(state); return { handled: true, keys: repeat(DELETE, times) }
    case 'X': clear(state); return { handled: true, keys: repeat(BACKSPACE, times) }
    case 'D': clear(state); return { handled: true, keys: [KILL_END] }
    case 'C': state.mode = 'insert'; clear(state); return { handled: true, keys: [KILL_END], mode: 'insert' }
    case 's': state.mode = 'insert'; clear(state); return { handled: true, keys: [DELETE], mode: 'insert' }
    case 'u': clear(state); return { handled: true, keys: [UNDO] }
    default:
      // Normal mode never types: unknown keys are swallowed.
      clear(state)
      return { handled: true }
  }
}
