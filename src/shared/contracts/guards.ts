/**
 * Canonical JSON shape guard shared by host and terminal modules.
 *
 * Field-level validation still belongs to each boundary; this guard only
 * proves that an unknown value is a plain object.
 *
 * @module dsh-pi/shared/guards
 */

/** Narrow an unknown value to a plain JSON object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
