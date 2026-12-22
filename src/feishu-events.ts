/**
 * Shared Feishu / Lark message normalization, filtering and host settings for
 * the long-connection event source.
 *
 * @module dsh-pi/feishu-events
 */

/** Environment variable used when feishuAppId is empty. */
export const DEFAULT_FEISHU_APP_ID_ENV = 'DSH_PI_FEISHU_APP_ID'
/** Default credential reference holding the Feishu App Secret. */
export const DEFAULT_FEISHU_APP_SECRET_ENV = 'DSH_PI_FEISHU_APP_SECRET'

/** Resolved profile/environment settings for Feishu event tasks. */
export interface FeishuEventsSettings {
  readonly enabled: boolean
  readonly appId: string
  readonly appSecretEnv: string
  readonly allowedChats: readonly string[]
}

/** One validated Feishu message ready for the chat task sink. */
export interface FeishuEventTask {
  /** Feishu event id, also used for retry deduplication. */
  readonly id: string
  /** Feishu event type, currently `im.message.receive_v1`. */
  readonly event: string
  /** Message text delivered to the active chat session. */
  readonly prompt: string
  /** Chat id that originated the message. */
  readonly chatId: string
  /** `p2p` or `group`. */
  readonly chatType: string
  /** Sender open id, when present. */
  readonly userId: string
  /** Feishu message id, when present. */
  readonly messageId: string
  /** Server-side receive time, ISO-8601. */
  readonly receivedAt: string
}

/** Result returned by the task sink; false rejects the delivery for retry. */
export type FeishuTaskHandler = (task: FeishuEventTask) => boolean | void | Promise<boolean | void>

const DEFAULT_SETTINGS: FeishuEventsSettings = Object.freeze({
  enabled: false,
  appId: '',
  appSecretEnv: DEFAULT_FEISHU_APP_SECRET_ENV,
  allowedChats: [],
})

let activeSettings: FeishuEventsSettings = DEFAULT_SETTINGS

function cleanStrings(value: readonly string[] | undefined): readonly string[] {
  if (!Array.isArray(value)) return []
  const unique: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (trimmed !== '' && !unique.includes(trimmed)) unique.push(trimmed)
  }
  return unique
}

/**
 * Record the profile's Feishu event configuration.
 * @param settings - resolved host-row Feishu fields.
 */
export function setFeishuSettings(settings: Partial<FeishuEventsSettings> = {}): void {
  const appSecretEnv = typeof settings.appSecretEnv === 'string' ? settings.appSecretEnv.trim() : ''
  activeSettings = Object.freeze({
    enabled: settings.enabled === true,
    appId: typeof settings.appId === 'string' ? settings.appId.trim() : '',
    appSecretEnv: appSecretEnv === '' ? DEFAULT_FEISHU_APP_SECRET_ENV : appSecretEnv,
    allowedChats: Object.freeze(cleanStrings(settings.allowedChats)),
  })
}

/**
 * Read the active Feishu configuration. Credential references are resolved
 * asynchronously by the host inbound service.
 * @returns the active profile settings.
 */
export function getFeishuSettings(): FeishuEventsSettings {
  return activeSettings
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Extract plain text from a Feishu text message and strip mention placeholders.
 * @param content - JSON string from `message.content`.
 * @param mentions - optional `message.mentions` array carrying placeholder keys.
 * @returns cleaned text, or empty when the message has no usable text.
 */
export function extractFeishuMessageText(content: unknown, mentions?: unknown): string {
  if (typeof content !== 'string') return ''
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    return ''
  }
  if (!isRecord(parsed) || typeof parsed['text'] !== 'string') return ''
  let text = parsed['text']
  if (Array.isArray(mentions)) {
    for (const mention of mentions) {
      if (isRecord(mention) && typeof mention['key'] === 'string' && mention['key'] !== '') {
        text = text.replaceAll(mention['key'], '')
      }
    }
  }
  return text
    .replace(/<at\s+[^>]*>[\s\S]*?<\/at>/giu, ' ')
    .replace(/<at\s+[^>]*\/>/giu, ' ')
    .replace(/@_user_\d+/gu, ' ')
    .replace(/[ \t]+/gu, ' ')
    .replace(/[ \t]*\n[ \t]*/gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim()
}

/**
 * Decide whether one group/direct message may trigger a task.
 * @param message - chat id/type, sender type and mention count.
 * @param allowedChats - explicit chat allowlist; empty allows p2p, @ mentions and bot senders.
 * @returns true when the message is actionable.
 */
export function allowFeishuMessage(
  message: {
    readonly chatId: string
    readonly chatType: string
    readonly senderType: string
    readonly mentionCount: number
  },
  allowedChats: readonly string[],
): boolean {
  if (allowedChats.length > 0) return allowedChats.includes(message.chatId)
  if (message.chatType === 'group') {
    return message.senderType === 'app' || message.senderType === 'bot' || message.mentionCount > 0
  }
  return true
}
