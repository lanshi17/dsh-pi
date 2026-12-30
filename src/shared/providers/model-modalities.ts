/**
 * Request input modalities shared by provider configuration, discovery and
 * catalog projections. DSH providers spell the same capability as `input` in
 * `llm-pi-ai` model profiles and `inputModalities` in resolved LLM metadata;
 * one normalizer keeps both sides limited to what the host accepts.
 *
 * @module dsh-pi/model-modalities
 */

/** Request input modalities a model entry may declare. */
export const MODEL_MODALITIES = ['text', 'image'] as const

/** One request input modality. */
export type ModelModality = (typeof MODEL_MODALITIES)[number]

/** Whether a value names a supported request input modality. */
export function isModelModality(value: unknown): value is ModelModality {
  return value === 'text' || value === 'image'
}

/** Keep supported modalities in canonical order; empty and non-array values mean no declaration. */
export function normalizeModelModalities(value: unknown): readonly ModelModality[] | undefined {
  if (!Array.isArray(value)) return undefined
  const selected = new Set(value.filter(isModelModality))
  const modalities = MODEL_MODALITIES.filter(modality => selected.has(modality))
  return modalities.length === 0 ? undefined : modalities
}
