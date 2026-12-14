/**
 * Mouse-report decoding for the transcript viewport.
 *
 * `screen.ts` turns on button-event tracking (DEC 1002) with SGR encoding (DEC
 * 1006) while it owns the alternate screen, which delivers wheel notches, button
 * press/release and drags with a button held. The drag reports feed the in-app
 * selection engine (`mouse-selection.ts`); everything that is not consumed is
 * still a mouse report and must be swallowed, or a click would be typed into
 * the editor as escape-sequence garbage.
 *
 * A fast drag reaches the input listener as several reports coalesced into one
 * chunk: {@link splitMouseReports} breaks the run into the individual reports
 * the selection engine tracks, so the highlight follows the pointer instead of
 * freezing on the press cell.
 *
 * @module dsh-pi/terminal/chat/mouse
 */

/** SGR-encoded report: `CSI < b ; x ; y M|m`. */
const SGR_MOUSE = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/u
/** Legacy X10 report: `ESC [ M` plus three bytes, the first carrying the button. */
const X10_MOUSE = /^\x1b\[M([\s\S]{3})$/u

/** One decoded mouse report in terminal cells, 1-based like the wire format. */
export interface MouseReport {
  readonly button: number
  readonly x: number
  readonly y: number
  readonly release: boolean
}

/** Buttons 64/65 are wheel-up/wheel-down; modifiers are additive. */
const WHEEL_UP = 64
const WHEEL_DOWN = 65
/** Motion while a button is held is reported with bit 32. */
const MOTION_BIT = 32
export const MOUSE_LEFT = 0
export const MOUSE_MOTION = MOTION_BIT
const RELEASE_BUTTON = 3
/** Shift (4), meta/alt (8) and ctrl (16) are ORed into the button byte. */
const MODIFIER_BITS = 4 | 8 | 16

/** Whether the button byte is the "no button" code the protocols use for release. */
function isReleaseButton(button: number): boolean {
  return (button & ~MODIFIER_BITS & ~MOTION_BIT) === RELEASE_BUTTON
}

/** Decode one pure mouse report; unrelated or mixed input returns `undefined`. */
export function parseMouseReport(data: string): MouseReport | undefined {
  const sgr = SGR_MOUSE.exec(data)
  if (sgr !== null) {
    const button = Number(sgr[1])
    return {
      button,
      x: Number(sgr[2]),
      y: Number(sgr[3]),
      release: sgr[4] === 'm' || isReleaseButton(button),
    }
  }
  const x10 = X10_MOUSE.exec(data)
  const encoded = x10?.[1]
  if (encoded === undefined) return undefined
  const button = encoded.charCodeAt(0) - 32
  return {
    button,
    x: encoded.charCodeAt(1) - 32,
    y: encoded.charCodeAt(2) - 32,
    release: isReleaseButton(button),
  }
}

/**
 * Split one input chunk into consecutive mouse reports.
 *
 * Terminals deliver what the pty buffer held, so a fast drag arrives as a run
 * of SGR reports inside a single read. The reports carry no other bytes: a
 * chunk that mixes input or that cannot decode completely is not a report run
 * at all and yields an empty array, leaving the bytes to the normal input path.
 *
 * @param data - one decoded input chunk from the terminal.
 * @returns the decoded reports in wire order; empty when the chunk is not a
 *   pure run of one or more SGR reports.
 */
export function splitMouseReports(data: string): MouseReport[] {
  if (!data.startsWith('\x1b[<')) return []
  const reports: MouseReport[] = []
  const pattern = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/u
  let rest = data
  while (rest !== '') {
    const match = pattern.exec(rest)
    if (match === null) return []
    const button = Number(match[1])
    reports.push({
      button,
      x: Number(match[2]),
      y: Number(match[3]),
      release: match[4] === 'm' || isReleaseButton(button),
    })
    rest = rest.slice(match[0].length)
  }
  return reports
}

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

/**
 * Whether one input chunk is nothing but consecutive mouse reports.
 * @param data - one decoded input chunk from the terminal.
 * @returns whether every byte belongs to the mouse protocol.
 */
export function isMouseReportRun(data: string): boolean {
  return splitMouseReports(data).length > 0
}
