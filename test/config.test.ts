import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  Config,
  DEFAULT_PROJECT_COMMANDS,
  DEFAULT_PROJECT_MEMORY,
  DEFAULT_PROJECT_RULES,
  DEFAULT_USER_COMMANDS,
  DEFAULT_USER_MEMORY,
  DEFAULT_USER_RULES,
  DEFAULT_WEB_SEARCH_ENDPOINT,
  resolveConfig,
} from '../src/config.js'
import type { TriggerRuleConfig } from '../src/triggers.js'

test('schema defaults match the resolved view', () => {
  const resolved = resolveConfig({})
  assert.equal(resolved.persona, true)
  assert.equal(resolved.rules, true)
  assert.equal(resolved.skills, true)
  assert.equal(resolved.memory, true)
  assert.equal(resolved.commands, true)
  assert.equal(resolved.magicKeywords, true)
  assert.equal(resolved.magicKeywordsUltrathink, true)
  assert.equal(resolved.magicKeywordsChillax, true)
  assert.equal(resolved.projectRulesPath, DEFAULT_PROJECT_RULES)
  assert.equal(resolved.userRulesPath, DEFAULT_USER_RULES)
  assert.equal(resolved.projectMemoryPath, DEFAULT_PROJECT_MEMORY)
  assert.equal(resolved.userMemoryPath, DEFAULT_USER_MEMORY)
  assert.equal(resolved.projectCommandsDir, DEFAULT_PROJECT_COMMANDS)
  assert.equal(resolved.userCommandsDir, DEFAULT_USER_COMMANDS)
  assert.equal(resolved.personaText, '')
  assert.equal(resolved.typesafe, 'auto', 'judge auto-enables for configured free judge routes')
  assert.equal(resolved.ruleTool, true)
  assert.equal(resolved.ocrProvider, 'auto')
  assert.equal(resolved.ocrMineruPreset, 'custom')
  assert.equal(resolved.ocrPaddlePreset, 'custom')
  assert.equal(resolved.ocrMineruEndpoint, '')
  assert.equal(resolved.ocrPaddleEndpoint, '')
  assert.equal(resolved.webSearch, true)
  assert.equal(resolved.webSearchGuidance, true)
  assert.equal(resolved.webSearchEndpoint, DEFAULT_WEB_SEARCH_ENDPOINT)
  assert.equal(resolved.promptCommandPrefix, 'dsh-')
  assert.equal(resolved.transportRecoveryRetries, 3)
  assert.equal(resolved.transportRecoveryDelayMs, 12_000)
  assert.equal(resolved.queueWaitRetries, 4)
  assert.equal(resolved.queueWaitDelayMs, 20_000)
  assert.equal(resolved.queueWaitMaxDelayMs, 300_000)
  assert.equal(resolved.webhook, false)
  assert.equal(resolved.webhookPort, 8788)
  assert.equal(resolved.webhookPath, '/hooks/notify')
  assert.equal(resolved.webhookSecret, '')
  assert.equal(resolved.webhookToken, '')
  assert.equal(resolved.webhookRequireLoopbackHost, true)
  assert.equal(resolved.webhookMaxSkewSeconds, 300)
  assert.equal(resolved.notifyWebhookUrl, '')
  assert.equal(resolved.notifyWebhookTokenEnv, 'DSH_PI_NOTIFY_WEBHOOK_TOKEN')
  assert.equal(resolved.notifyWebhookTimeoutMs, 10_000)
  assert.equal(resolved.notifyWebsocket, false)
  assert.equal(resolved.notifyWebsocketUrl, 'wss://notify.lanshi.dev/ws')
  assert.equal(resolved.notifyWebsocketChannel, 'websocket')
  assert.equal(resolved.feishuEvents, false)
  assert.equal(resolved.feishuEventsTransport, 'webhook')
  assert.equal(resolved.feishuAppId, '')
  assert.equal(resolved.feishuAppSecretEnv, 'DSH_PI_FEISHU_APP_SECRET')
  assert.equal(resolved.feishuEventsPort, 8790)
  assert.equal(resolved.feishuEventsPath, '/feishu/events')
  assert.equal(resolved.feishuEncryptKey, '')
  assert.equal(resolved.feishuVerificationToken, '')
  assert.deepEqual(resolved.feishuAllowedChats, [])
  assert.equal(resolved.feishuEventsMaxSkewSeconds, 300)
  assert.deepEqual(resolved.triggers, [])
  assert.equal(resolved.triggersDefaultAction, 'enqueue')
})

test('webhook config keeps valid custom values and bounds', () => {
  const config = resolveConfig({
    webhook: true,
    webhookPort: 9000,
    webhookPath: '/hooks/ops',
    webhookSecret: 'secret-value',
    webhookToken: 'token-value',
    webhookRequireLoopbackHost: false,
    webhookMaxSkewSeconds: 60,
  })
  assert.equal(config.webhook, true)
  assert.equal(config.webhookPort, 9000)
  assert.equal(config.webhookPath, '/hooks/ops')
  assert.equal(config.webhookSecret, 'secret-value')
  assert.equal(config.webhookToken, 'token-value')
  assert.equal(config.webhookRequireLoopbackHost, false)
  assert.equal(config.webhookMaxSkewSeconds, 60)

  const invalid = resolveConfig({
    webhookPort: 0,
    webhookMaxSkewSeconds: 0,
  })
  assert.equal(invalid.webhookPort, 8788)
  assert.equal(invalid.webhookMaxSkewSeconds, 300)
})

test('outbound notification webhook config keeps values and clamps the timeout', () => {
  const config = resolveConfig({
    notifyWebhookUrl: 'https://notify.lanshi.dev/notify',
    notifyWebhookTokenEnv: 'CUSTOM_WEBHOOK_TOKEN',
    notifyWebhookTimeoutMs: 2_500,
  })
  assert.equal(config.notifyWebhookUrl, 'https://notify.lanshi.dev/notify')
  assert.equal(config.notifyWebhookTokenEnv, 'CUSTOM_WEBHOOK_TOKEN')
  assert.equal(config.notifyWebhookTimeoutMs, 2_500)

  const clamped = resolveConfig({ notifyWebhookTimeoutMs: 1, notifyWebhookTokenEnv: '' })
  assert.equal(clamped.notifyWebhookTimeoutMs, 100)
  assert.equal(clamped.notifyWebhookTokenEnv, 'DSH_PI_NOTIFY_WEBHOOK_TOKEN')
  const websocket = resolveConfig({
    notifyWebsocket: true,
    notifyWebsocketUrl: 'wss://notify.lanshi.dev/ws',
    notifyWebsocketChannel: '',
  })
  assert.equal(websocket.notifyWebsocket, true)
  assert.equal(websocket.notifyWebsocketChannel, '')
})

test('Feishu event receiver config keeps valid values, filters chats and clamps bounds', () => {
  const config = resolveConfig({
    feishuEvents: true,
    feishuEventsTransport: 'long-connection',
    feishuAppId: 'cli_demo',
    feishuAppSecretEnv: 'CUSTOM_FEISHU_SECRET',
    feishuEventsPort: 9002,
    feishuEventsPath: '/feishu/hooks',
    feishuEncryptKey: 'encrypt-key',
    feishuVerificationToken: 'verify-token',
    feishuAllowedChats: ['oc 1', 'oc 1', '  ', 'oc 2'],
    feishuEventsMaxSkewSeconds: 600,
  })
  assert.equal(config.feishuEvents, true)
  assert.equal(config.feishuEventsTransport, 'long-connection')
  assert.equal(config.feishuAppId, 'cli_demo')
  assert.equal(config.feishuAppSecretEnv, 'CUSTOM_FEISHU_SECRET')
  assert.equal(config.feishuEventsPort, 9002)
  assert.equal(config.feishuEventsPath, '/feishu/hooks')
  assert.equal(config.feishuEncryptKey, 'encrypt-key')
  assert.equal(config.feishuVerificationToken, 'verify-token')
  assert.deepEqual(config.feishuAllowedChats, ['oc 1', 'oc 2'])
  assert.equal(config.feishuEventsMaxSkewSeconds, 600)

  const invalid = resolveConfig({
    feishuEventsPort: 0,
    feishuEventsMaxSkewSeconds: 0,
    feishuEventsTransport: 'bogus' as 'webhook',
  })
  assert.equal(invalid.feishuEventsTransport, 'webhook')
  assert.equal(invalid.feishuEventsPort, 8790)
  assert.equal(invalid.feishuEventsMaxSkewSeconds, 300)
})

test('trigger rules normalize conditions and default actions', () => {
  const config = resolveConfig({
    triggers: [
      {
        id: ' ops ',
        enabled: false,
        when: {
          sources: ['notify-websocket', 'notify-websocket', '  '],
          levels: ['warning', 'error'],
          tagsAny: ['ops'],
          titleContains: '  GPU  ',
          metadata: { host: 'node-1', retries: 2, nested: { ignored: true } },
          unknownField: 'ignored',
        },
        action: 'ignore',
        reply: 'none',
        promptTemplate: ' triggers/ops-alert ',
      },
      { action: 'bogus', reply: 'bogus', promptTemplate: '' },
    ] as unknown as TriggerRuleConfig[],
    triggersDefaultAction: 'ignore',
  })
  assert.equal(config.triggersDefaultAction, 'ignore')
  assert.deepEqual(config.triggers, [
    {
      id: 'ops',
      enabled: false,
      when: {
        sources: ['notify-websocket'],
        levels: ['warning', 'error'],
        tagsAny: ['ops'],
        titleContains: 'GPU',
        metadata: { host: 'node-1', retries: '2' },
      },
      action: 'ignore',
      reply: 'none',
      promptTemplate: 'triggers/ops-alert',
    },
    { action: 'enqueue' },
  ])
  const malformed = resolveConfig({ triggers: 'nope' as unknown as [], triggersDefaultAction: 'bogus' as 'enqueue' })
  assert.deepEqual(malformed.triggers, [])
  assert.equal(malformed.triggersDefaultAction, 'enqueue')
})

test('resolveConfig reads DSH volatile references live', () => {
  let keywords = true
  let rulesPath = '/first/rules.md'
  const config = resolveConfig({
    // DSH hands a volatile field over as a stable reference, not a snapshot.
    magicKeywords: { get: () => keywords } as unknown as boolean,
    projectRulesPath: { get: () => rulesPath } as unknown as string,
  })
  assert.equal(config.magicKeywords, true)
  assert.equal(config.projectRulesPath, '/first/rules.md')

  keywords = false
  rulesPath = '   '
  assert.equal(config.magicKeywords, false)
  assert.equal(config.projectRulesPath, DEFAULT_PROJECT_RULES)
})

test('hook and trust overrides stay visible in the resolved config', () => {
  const config = resolveConfig({
    hookEvents: ['pre-tool', 'turn-end'],
    toolsTrustPath: '~/trust/tools.json',
    hooksTrustPath: '~/trust/hooks.json',
    projectHooksPath: 'custom/hooks.json',
    userHooksPath: '~/custom-hooks.json',
  })
  assert.deepEqual(config.hookEvents, ['pre-tool', 'turn-end'])
  assert.equal(config.toolsTrustPath, '~/trust/tools.json')
  assert.equal(config.hooksTrustPath, '~/trust/hooks.json')
  assert.equal(config.projectHooksPath, 'custom/hooks.json')
  assert.equal(config.userHooksPath, '~/custom-hooks.json')
  assert.deepEqual(resolveConfig({}).hookEvents, ['session-start', 'pre-tool', 'post-tool', 'turn-end'])
})

test('typesafe sub-switches preserve opt-outs independently of the runtime master switch', () => {
  const optedIn = resolveConfig({ typesafe: true })
  assert.equal(optedIn.typesafe, true)
  assert.equal(optedIn.typesafeApprovals, true)
  assert.equal(optedIn.typesafeQuestions, true)
  assert.equal(resolveConfig({ typesafe: true, typesafeApprovals: false }).typesafeApprovals, false)
  const standard = Config as unknown as { '~standard': { validate(input: unknown): { value: unknown } } }
  for (const input of [
    {},
    { typesafe: false },
    { typesafe: false, typesafeApprovals: false },
    { typesafe: true },
    { typesafe: true, typesafeApprovals: false },
    { typesafe: 'auto' as const },
  ]) {
    const validated = resolveConfig(standard['~standard'].validate(input).value as Parameters<typeof resolveConfig>[0])
    const direct = resolveConfig(input)
    assert.deepEqual(
      [validated.typesafe, validated.typesafeApprovals, validated.typesafeQuestions],
      [direct.typesafe, direct.typesafeApprovals, direct.typesafeQuestions],
      JSON.stringify(input),
    )
  }
})

test('resolveConfig ignores malformed row values', () => {
  const config = resolveConfig({
    persona: 'no' as unknown as boolean,
    magicKeywords: null as unknown as boolean,
    personaText: 42 as unknown as string,
    projectRulesPath: false as unknown as string,
  })
  assert.equal(config.persona, true)
  assert.equal(config.magicKeywords, true)
  assert.equal(config.personaText, '')
  assert.equal(config.projectRulesPath, DEFAULT_PROJECT_RULES)
})

test('resolveConfig validates union fields and hookEvents against their declared allowlists', () => {
  const config = resolveConfig({
    ocrProvider: 'invalid' as unknown as 'auto',
    ocrMineruPreset: 'invalid' as unknown as 'custom',
    ocrPaddlePreset: 'invalid' as unknown as 'custom',
    responsesMedia: 'nope' as unknown as 'auto',
    responsesFilePurpose: 'bad' as unknown as 'text_recognition',
    responsesWebSearch: 'weird' as unknown as 'auto',
    anthropicMedia: 'nope' as unknown as 'auto',
    anthropicFilePurpose: 'bad' as unknown as 'text_recognition',
    anthropicWebSearch: 'weird' as unknown as 'auto',
    anthropicSafetyCheck: 'extreme' as unknown as 'off',
    hookEvents: ['not-a-real-hook'],
  })
  assert.equal(config.ocrProvider, 'auto')
  assert.equal(config.ocrMineruPreset, 'custom')
  assert.equal(config.ocrPaddlePreset, 'custom')
  assert.equal(config.responsesMedia, 'auto')
  assert.equal(config.responsesFilePurpose, 'text_recognition')
  assert.equal(config.responsesWebSearch, 'auto')
  assert.equal(config.anthropicMedia, 'auto')
  assert.equal(config.anthropicFilePurpose, 'text_recognition')
  assert.equal(config.anthropicWebSearch, 'auto')
  assert.equal(config.anthropicSafetyCheck, 'off')
  assert.deepEqual(config.hookEvents, ['session-start', 'pre-tool', 'post-tool', 'turn-end'])
})

test('OCR and web search provider fields read volatile references live and validate engine lists', () => {
  let ocr: 'auto' | 'mineru' | 'off' = 'auto'
  let mineruPreset: 'custom' | 'precise' = 'custom'
  let paddlePreset: 'custom' | 'cloud' = 'custom'
  let webMode: 'auto' | 'native' | 'external' = 'auto'
  let engines: string[] = ['tavily', 'duckduckgo', 'tavily', 'not-an-engine']
  let mailto = 'ops@example.test'
  const config = resolveConfig({
    ocrProvider: { get: () => ocr } as unknown as 'auto',
    ocrMineruPreset: { get: () => mineruPreset } as unknown as 'custom',
    ocrPaddlePreset: { get: () => paddlePreset } as unknown as 'custom',
    responsesWebSearch: { get: () => webMode } as unknown as 'auto',
    webSearchEngines: { get: () => engines } as unknown as string[],
    webSearchOpenAlexMailto: { get: () => mailto } as unknown as string,
  })
  assert.equal(config.ocrProvider, 'auto')
  assert.equal(config.ocrMineruPreset, 'custom')
  assert.equal(config.ocrPaddlePreset, 'custom')
  assert.equal(config.responsesWebSearch, 'auto')
  assert.deepEqual(config.webSearchEngines, ['tavily', 'duckduckgo'])
  assert.equal(config.webSearchOpenAlexMailto, 'ops@example.test')

  ocr = 'mineru'
  mineruPreset = 'precise'
  paddlePreset = 'cloud'
  webMode = 'external'
  engines = ['exa', 'bing']
  mailto = ''
  assert.equal(config.ocrProvider, 'mineru')
  assert.equal(config.ocrMineruPreset, 'precise')
  assert.equal(config.ocrPaddlePreset, 'cloud')
  assert.equal(config.responsesWebSearch, 'external')
  assert.deepEqual(config.webSearchEngines, ['exa', 'bing'])
  assert.equal(config.webSearchOpenAlexMailto, '')
})
