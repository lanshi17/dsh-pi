/**
 * `/provider add`: re-exports the core route parser and settings builder for
 * terminal slash commands.
 * @module dsh-pi/terminal/chat/provider-add
 */

export {
  parseProviderAdd,
  parseProviderRemove,
  providerSettingsValue,
  validProviderUrl,
  type ProviderAddProfile,
  type ProviderAddResult,
} from '../../../shared/providers/provider-add.js'
