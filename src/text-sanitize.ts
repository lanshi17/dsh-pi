/**
 * Pure terminal-control text sanitization shared between core persistence/history
 * and the terminal UI layer.
 * @module dsh-pi/text-sanitize
 */

const TERMINAL_CONTROL_PATTERN = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/gu
const TERMINAL_OSC_PATTERN = /(?:\u001B\]|\u009D)(?:(?!\u0007|\u001B\\)[\s\S])*(?:\u0007|\u001B\\|$)/gu
const TERMINAL_CSI_PATTERN = /(?:\u001B\[|\u009B)[0-?]*[ -/]*[@-~]/gu
const TERMINAL_ESCAPE_PATTERN = /\u001B[@-_]/gu

/**
 * Escape external C0/C1 controls before application-owned ANSI is added.
 * Line feeds remain structural so transcript and tool output retain their layout.
 */
export function displayText(text: string): string {
  return text.replace(TERMINAL_CONTROL_PATTERN, control =>
    `\\x${control.charCodeAt(0).toString(16).padStart(2, '0')}`)
}

/** Escape external controls for terminal fields that must remain on one line. */
export function displayInlineText(text: string): string {
  return displayText(text).replaceAll('\n', '\\x0a')
}

/** Remove terminal controls from pasted text before storage or editing. */
export function sanitizePastedText(text: string): string {
  return text
    .replace(TERMINAL_OSC_PATTERN, '')
    .replace(TERMINAL_CSI_PATTERN, '')
    .replace(TERMINAL_ESCAPE_PATTERN, '')
    .replace(TERMINAL_CONTROL_PATTERN, '')
}

/** Strip SGR/OSC sequences from one rendered row while preserving spacing. */
export function stripAnsi(line: string): string {
  return line.replace(TERMINAL_OSC_PATTERN, '').replace(TERMINAL_CSI_PATTERN, '')
}
