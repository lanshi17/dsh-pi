/** Serialize only host-admitted, immutable DSH attachments for Anthropic Messages. */
import type { Context } from '@deepseek-ai/cordis'
import type { ResolvedConfig } from '../../shared/config/config.js'
import { anthropicOcrTarget } from '../models/ocr.js'
import { ProviderMedia, type MediaDialect } from '../media.js'

const ANTHROPIC_DIALECT: MediaDialect = {
  label: 'Anthropic Messages',
  shortLabel: 'Anthropic',
  filesApiLabel: 'Anthropic Files API',
  imageRoles: ['user', 'tool'],
  extraUploadHeaders: { 'anthropic-beta': 'files-api-2025-04-14' },
  textBlock: value => ({ type: 'text', text: value }),
  uploadedBlock: (fileId, image) => image
    ? { type: 'image', source: { type: 'file', file_id: fileId } }
    : { type: 'document', source: { type: 'file', file_id: fileId } },
  modeOf: config => config.anthropicMedia,
  purposeOf: config => config.anthropicFilePurpose,
  ocrTarget: anthropicOcrTarget,
}

/** One cache per mounted adapter; request limits count occurrences, not unique uploads. */
export class AnthropicMedia extends ProviderMedia {
  constructor(ctx: Context, config: ResolvedConfig) {
    super(ctx, config, ANTHROPIC_DIALECT)
  }
}
