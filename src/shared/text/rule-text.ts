/**
 * Pure normalization helpers shared by rules, memory and custom tool paths.
 *
 * Keeping these string/path helpers in `shared/text/` lets lower layers
 * (`storage`, `tools`) reuse them without depending on `security/`.
 *
 * @module dsh-pi/shared/text/rule-text
 */

/**
 * Flatten one rule or memory line and strip terminal controls.
 * @param raw - raw text from a command, file, or model.
 * @returns a single normalized line.
 */
export function sanitizeRuleText(raw: string): string {
  return raw
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/u, '')
    .replace(/[\x00-\x1f\x7f-\x9f]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}
