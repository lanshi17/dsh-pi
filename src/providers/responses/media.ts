/** Serialize only host-admitted, immutable DSH attachments. Prompt text is never a file reference. */
import type { Context } from '@deepseek-ai/cordis'
import type { ResolvedConfig } from '../../shared/config/config.js'
import { responsesOcrTarget } from '../models/ocr.js'
import { ProviderMedia, type MediaDialect } from '../media.js'

const RESPONSES_DIALECT: MediaDialect = {
  label: 'Responses',
  shortLabel: 'Responses',
  filesApiLabel: 'Files API',
  imageRoles: ['user', 'system', 'developer', 'tool'],
  textBlock: value => ({ type: 'input_text', text: value }),
  uploadedBlock: (fileId, image) => ({ type: image ? 'input_image' : 'input_file', file_id: fileId }),
  modeOf: config => config.responsesMedia,
  purposeOf: config => config.responsesFilePurpose,
  ocrTarget: responsesOcrTarget,
}

/** One cache per mounted adapter; request limits count occurrences, not unique uploads. */
export class ResponsesMedia extends ProviderMedia {
  constructor(ctx: Context, config: ResolvedConfig) {
    super(ctx, config, RESPONSES_DIALECT)
  }
}
