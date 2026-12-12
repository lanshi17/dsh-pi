/**
 * Mouse-report decoding for the transcript viewport.
 *
 * The channel reports the wheel and nothing else it acts on: `screen.ts` turns on
 * normal tracking (DEC 1000) with SGR encoding (DEC 1006) for the alternate
 * screen, which delivers wheel notches plus button press/release. Pointer motion
 * is not requested, so no drag or hover reaches this module and the terminal
 * keeps its own selection. Everything that is not a wheel notch is still a mouse
 * report and must be swallowed, or a click would be typed into the editor as
 * escape-sequence garbage.
 *
 * @module dsh-pi/terminal/chat/mouse
 */

/** SGR-encoded report: `CSI < b ; x ; y M|m`. */
const SGR_MOUSE = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/u
/** Legacy X10 report: `ESC [ M` plus three bytes, the first carrying the button. */
const X10_MOUSE = /^\x1b\[M([\s\S]{3})$/u

/** Buttons 64/65 are wheel-up/wheel-down; modifiers are additive. */
const WHEEL_UP = 64
const WHEEL_DOWN = 65
/** Shift (4), meta/alt (8) and ctrl (16) are ORed into the button byte. */
const MODIFIER_BITS = 4 | 8 | 16

/**
 * The wheel direction carried by one input chunk.
 *
 * A terminal may batch a report with other bytes, in which case the chunk is not
 * a pure report and is left to the normal input path.
 *
 * @param data - one decoded input chunk from the terminal.
 * @returns `-1` for wheel-up (older output), `1` for wheel-down (newer), or
 *   `undefined` when the chunk is not a wheel notch.
 */
export function mouseWheelDirection(data: string): -1 | 1 | undefined {
  const sgr = SGR_MOUSE.exec(data)
  if (sgr !== null) {
    const button = Number(sgr[1]) & ~MODIFIER_BITS
    if (button === WHEEL_UP) return -1
    if (button === WHEEL_DOWN) return 1
    return undefined
  }
  const x10 = X10_MOUSE.exec(data)
  if (x10 !== null) {
    const button = (x10[1]?.charCodeAt(0) ?? 0) - 32
    const base = button & ~MODIFIER_BITS
    if (base === WHEEL_UP) return -1
    if (base === WHEEL_DOWN) return 1
  }
  return undefined
}

/**
 * Whether one input chunk is a mouse report of any kind.
 *
 * @param data - one decoded input chunk from the terminal.
 * @returns whether the chunk belongs to the mouse protocol.
 */
export function isMouseReport(data: string): boolean {
  return SGR_MOUSE.test(data) || X10_MOUSE.test(data)
}
