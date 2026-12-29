/**
 * Editor submission pipeline for one mounted terminal chat.
 *
 * Handles command interception, secret checks, attachments, skill/session
 * references and final dispatch. The chat closure supplies state accessors and
 * dispatch collaborators; this module owns the submission state machine.
 *
 * @module dsh-pi/terminal/app/submission
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent, InboxTarget, ModelSelection } from '@deepseek-ai/dsh-agent'
import type { ImageMediaType } from '@deepseek-ai/dsh-attachment'
import { errorChain, type ContentBlock, type MessageSource } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import { parseSessionReferenceText } from '@deepseek-ai/dsh-session-reference'
import type { TuiSlashCommand } from '../extension/types.ts'
import { currentLocale, messages } from '../core/i18n.ts'
import { redactSecrets } from '../../shared/runtime/secrets.js'
import { protectChatText } from '../../shared/runtime/session-secrets.js'
import { parseSkillCommand, SKILL_COMMAND_PREFIX } from '../chat/workspace/skill-invocation.ts'
import { expandPasteSubmission, pasteAttachmentContext, referencesAttachments } from '../chat/composer/paste-attachments.ts'
import { mergeRecalledBlocks, recalledMarkerKinds } from '../chat/session/queue.ts'
import { rememberPrompt, type PromptHistory } from '../chat/composer/prompt-history.ts'
import type { AttachmentEditor } from '../chat/composer/attachment-editor.ts'
import type { PromptPredictor } from '../chat/composer/prompt-prediction.ts'
import type { ChatAutomation } from '../chat/automation/automation.ts'
import type { GoalInterview } from '../chat/session/guided-goal.ts'
import type { TurnViewRange } from '../chat/session/turn-view.ts'
import { parseSkillRequest } from '../chat/marketplace/skill-search.ts'
import type { PreparedSkillInvocation } from './contracts.ts'

/** Recalled queue entries waiting to be merged into the next submission. */
export interface RecalledQueue {
  readonly targets: Set<InboxTarget>
  readonly extras: ContentBlock[]
}

/** State and collaborators the submission handler reads and mutates. */
export interface SubmissionDeps {
  readonly ctx: Context
  readonly agent: Agent
  readonly editor: AttachmentEditor
  readonly promptPredictor: PromptPredictor
  readonly automation: ChatAutomation
  readonly interview: GoalInterview
  readonly historyStore: PromptHistory
  readonly terminalSlashCommands: ReadonlyMap<string, TuiSlashCommand>
  readonly referenceControllers: Set<AbortController>
  readonly getViewRange: () => TurnViewRange | undefined
  readonly setSubmittedViewRange: (range: TurnViewRange | undefined) => void
  readonly getPromptHistory: () => readonly string[]
  readonly setPromptHistory: (history: string[]) => void
  readonly getRecalledQueue: () => RecalledQueue | undefined
  readonly setRecalledQueue: (queue: RecalledQueue | undefined) => void
  readonly isDisposed: () => boolean
  readonly isCommitting: () => boolean
  readonly isRestarting: () => boolean
  readonly getReloadInFlight: () => 'plugins' | 'config' | undefined
  readonly isAcceptingShellLines: () => boolean
  readonly currentSelection: () => ModelSelection | undefined
  readonly resetTurnView: () => void
  readonly scrollTranscriptTo: (edge: 'top' | 'bottom') => void
  readonly appendNotice: (text: string, tone?: 'info' | 'warning' | 'error') => void
  readonly appendTranscript: (message: string, kind?: 'info' | 'warning' | 'error') => void
  readonly requestRender: () => void
  readonly dispatchMessage: (
    content: ContentBlock[],
    attachedContext?: UserMessage,
    source?: MessageSource,
    preferredTarget?: InboxTarget,
  ) => void
  readonly loadSkillInvocation: (name: string, instructions: string) => Promise<PreparedSkillInvocation | undefined>
  readonly invokeSkill: (name: string, instructions: string) => void
  readonly runCommand: (text: string) => void
  readonly runShellLine: (command: string) => void
}

/** Inspection commands that should not drop the turn in view. */
const VIEW_PRESERVING_COMMANDS = new Set([
  'changes', 'git', 'preview',
  'copy', 'details', 'find', 'help', 'hist', 'history', 'keys', 'model', 'save', 'scroll', 'search', 'secrets', 'status', 'theme', 'title', 'tool', 'view',
])

export type SubmissionCallback = (value: string) => void

/** Create the editor submission callback for one mounted chat; deps supplies chat state accessors and dispatch collaborators; returns callback invoked by the editor when the user submits a draft. */
export function createSubmissionHandler(deps: SubmissionDeps): SubmissionCallback {
  const {
    ctx,
    agent,
    editor,
    promptPredictor,
    automation,
    interview,
    historyStore,
    terminalSlashCommands,
    referenceControllers,
    appendNotice,
    appendTranscript,
    requestRender,
    dispatchMessage,
  } = deps

  return (value: string): void => {
    promptPredictor.clear()
    let text = value.trim()
    if (text === '') return
    // A submitted prompt is a jump to the live transcript. The inspection
    // commands below keep operating on the turn in view; every other command
    // (model-triggering workflows, unknown names, `/skill:`) returns live so new
    // output cannot be hidden behind a frozen turn.
    deps.setSubmittedViewRange(deps.getViewRange())
    const commandName = /^\/([a-z][a-z0-9-]*)/iu.exec(text)?.[1]?.toLowerCase()
    const keepsView = commandName !== undefined && VIEW_PRESERVING_COMMANDS.has(commandName)
    if (!keepsView) deps.resetTurnView()
    deps.scrollTranscriptTo('bottom')
    const draft = value
    const restoreSubmittedInput = (): void => {
      if (editor.getText() !== '') return
      editor.restoreSubmissionAttachments()
      editor.setText(draft)
    }
    if (deps.isCommitting() || deps.isRestarting()) {
      restoreSubmittedInput()
      appendNotice(messages().retryTurn.busy, 'warning')
      return
    }
    if (deps.getReloadInFlight() !== undefined) {
      restoreSubmittedInput()
      appendNotice(messages().notices.reloadRunning, 'warning')
      return
    }
    const attachmentInDraft = editor.pasteStore.ids.length > 0 || referencesAttachments(editor.displayRewrite(value))
    const skillInvocation = text.startsWith(SKILL_COMMAND_PREFIX)
      || (editor.pasteStore.ids.length > 0
        && /^\/skills(?:\s|$)/u.test(text)
        && parseSkillRequest(text.slice('/skills'.length)).kind === 'load')
    if ((text.startsWith('/') || text.startsWith('!')) && !skillInvocation && attachmentInDraft) {
      restoreSubmittedInput()
      appendNotice(messages().notices.attachmentCommand, 'warning')
      return
    }
    if (/^\/secrets(?:\s|$)/iu.test(text) && redactSecrets(text) !== text) {
      restoreSubmittedInput()
      appendNotice(currentLocale() === 'zh' ? '检测到密钥，请在遮罩输入框中输入。' : 'Secret detected. Enter it in the masked field.', 'warning')
      return
    }
    if (!interview.active && text.startsWith('!') && redactSecrets(text) !== text) {
      restoreSubmittedInput()
      appendNotice(currentLocale() === 'zh' ? '检测到密钥，未执行命令。请移除明文密钥。' : 'Secret detected. Remove the plaintext credential before running this command.', 'warning')
      return
    }
    try {
      value = protectChatText(value, String(agent.session.id))
      text = value.trim()
    } catch {
      restoreSubmittedInput()
      appendNotice(currentLocale() === 'zh' ? '临时密钥处理失败，消息未发送。' : 'Could not protect chat secrets. Message not sent.', 'error')
      return
    }
    if (interview.active && !text.startsWith('/')) {
      if (editor.pasteStore.ids.length || !interview.accepting) {
        restoreSubmittedInput()
        appendNotice(messages().controls.guided, 'warning')
        return
      }
      // Answers, including lines prefixed by !, are interview text, never shell input.
      editor.setText('')
      deps.setRecalledQueue(undefined)
      void interview.answer(text).then(result => {
        if (!deps.isDisposed() && result.text) appendTranscript(result.text, result.kind === 'error' ? 'error' : 'info')
      }, error => {
        if (!deps.isDisposed()) appendNotice(errorChain(error), 'error')
      }).finally(() => { requestRender(); automation.wake() })
      return
    }
    const terminalSlash = /^\/([^\s]+)(?:\s([\s\S]*))?$/u.exec(text)
    const registeredSlash = terminalSlash === null ? undefined : terminalSlashCommands.get(terminalSlash[1]!)
    if (registeredSlash !== undefined) {
      editor.addToHistory(text)
      editor.setText('')
      deps.setRecalledQueue(undefined)
      void Promise.resolve(registeredSlash.handler(terminalSlash?.[2] ?? '')).catch(error => {
        if (!deps.isDisposed()) appendNotice(errorChain(error), 'error')
      })
      return
    }
    // `/skill:<name>` carries a colon, which the command registry's name
    // grammar rejects, so it is intercepted before generic command routing.
    if (skillInvocation && editor.pasteStore.ids.length === 0) {
      editor.addToHistory(text)
      editor.setText('')
      deps.setRecalledQueue(undefined)
      const { name: skillName, instructions } = parseSkillCommand(text)
      if (skillName === '') appendNotice(messages().notices.skillUsage, 'warning')
      else deps.invokeSkill(skillName, instructions)
      return
    }
    if (text.startsWith('!')) {
      // `!cmd` runs the shell line inside the session, as the boot tip
      // promises. The command streams into a transcript card while the editor
      // stays live; the output never reaches the model unless the user quotes
      // it. Long output folds behind the same budget as tool cards.
      const command = text.slice(1).trim()
      if (command === '') {
        restoreSubmittedInput()
        appendNotice('Usage: !<shell command>', 'warning')
        return
      }
      if (!deps.isAcceptingShellLines()) {
        // A launcher-seeded prompt arrives through this same submit path, and
        // running its `!` line would execute shell nobody typed. Hand the line
        // back to the editor instead: the human decides whether to run it.
        restoreSubmittedInput()
        appendNotice('An initial prompt cannot run a shell line; press Enter to run it yourself.', 'warning')
        return
      }
      editor.addToHistory(text)
      editor.setText('')
      deps.setRecalledQueue(undefined)
      deps.runShellLine(command)
      return
    }
    if (!skillInvocation && value.startsWith('/')) {
      editor.addToHistory(text)
      editor.setText('')
      deps.setRecalledQueue(undefined)
      deps.runCommand(value)
      return
    }
    if (deps.currentSelection() === undefined) {
      // Without a route the host rejects the turn with an internal
      // provider/model error; name the fix instead and keep the text.
      restoreSubmittedInput()
      appendNotice(messages().notices.noModel, 'warning')
      return
    }
    // Clipboard attachments ride with the submission. `value` is the buffer
    // text as submitted — the stock form, `[paste #N +M lines]` — because the
    // stock submit path clears the editor before this callback runs. The
    // display rewrite maps those markers onto their kind labels before
    // expansion, so references in the log read the way the user saw them.
    const displayPrompt = editor.displayRewrite(value).trim()
    const currentRecalled = deps.getRecalledQueue()
    const preserved = currentRecalled === undefined ? undefined : recalledMarkerKinds(currentRecalled.extras)
    const expansion = expandPasteSubmission(displayPrompt, editor.pasteStore, preserved)
    const hasAttachments = expansion.parts.length > 0
    let attachmentContext: string
    try {
      attachmentContext = protectChatText(pasteAttachmentContext(expansion.parts), String(agent.session.id))
    } catch {
      restoreSubmittedInput()
      appendNotice(currentLocale() === 'zh' ? '临时密钥处理失败，消息未发送。' : 'Could not protect chat secrets. Message not sent.', 'error')
      return
    }
    const beginHandoff = (): void => {
      editor.disableSubmit = true
      editor.parkDraft()
    }

    /**
     * Build the submission's content blocks: the expanded user text first,
     * then one image block per referenced clipboard image in order, with the
     * pasted-text payloads carried as an attachment context block spliced in
     * after the text. The agent reads numbered references inline and
     * resolves it against these blocks; nothing is ever truncated.
     */
    const buildSubmissionContent = async (userText: string): Promise<{ content: ContentBlock[]; context: string } | { error: string }> => {
      const content: ContentBlock[] = []
      if (userText !== '') content.push({ type: 'text', text: userText })
      const imagePayloads = expansion.parts.flatMap(part => part.payload.kind === 'image' ? [part.payload] : [])
      if (imagePayloads.length || expansion.parts.some(part => part.payload.kind === 'file')) {
        const store = ctx.get('attachments')
        if (store === undefined) return { error: messages().notices.pasteNoStore }
        try {
          const refs = imagePayloads.length === 0 ? [] : await store.saveImages(imagePayloads.map(payload => ({
            data: Buffer.from(payload.data, 'base64'),
            mediaType: payload.mediaType as ImageMediaType,
          })))
          let image = 0
          for (const { payload } of expansion.parts) {
            if (payload.kind === 'image') content.push({ type: 'image', attachment: refs[image++]! })
            if (payload.kind === 'file') content.push({ type: 'file', attachment: await store.admitEncodedFile(payload) })
          }
        } catch (error: unknown) {
          return { error: messages().notices.pasteImageSave(errorChain(error)) }
        }
      }
      return { content, context: attachmentContext }
    }

    /**
     * Dispatch the final blocks. The attachment context (full pasted text)
     * rides inside the same user message directly after the user text, so
     * the durable log keeps the association and the agent resolves `#N`
     * references without a second channel.
     */
    const dispatchSubmission = (blocks: ContentBlock[], contextText: string, additionalContext?: UserMessage): void => {
      const recalled = deps.getRecalledQueue()
      deps.setRecalledQueue(undefined)
      const content = recalled === undefined ? blocks : mergeRecalledBlocks(blocks, recalled.extras)
      const target = recalled !== undefined && recalled.targets.size === 1 ? [...recalled.targets][0] : undefined
      if (contextText === '') {
        dispatchMessage(content, additionalContext, { kind: 'user' }, target)
        return
      }
      const merged = [...content]
      const firstText = merged.findIndex(block => block.type === 'text')
      const attachmentBlock: ContentBlock = { type: 'text', text: contextText }
      if (firstText < 0) merged.unshift(attachmentBlock)
      else merged.splice(firstText + 1, 0, attachmentBlock)
      dispatchMessage(merged, additionalContext, { kind: 'user' }, target)
    }

    /** Clear the editor and retire only the handed-off attachments once the message is gone. */
    const settleSubmittedEditor = (): void => {
      editor.addToHistory(displayPrompt)
      editor.settleSubmissionAttachments()
    }

    if (skillInvocation) {
      const request = text.startsWith(SKILL_COMMAND_PREFIX)
        ? parseSkillCommand(expansion.text)
        : (() => {
          const parsed = parseSkillRequest(expansion.text.slice('/skills'.length))
          return parsed.kind === 'load'
            ? { name: parsed.name, instructions: parsed.instructions }
            : { name: '', instructions: '' }
        })()
      if (request.name === '') {
        restoreSubmittedInput()
        appendNotice(messages().notices.skillUsage, 'warning')
        return
      }
      deps.setRecalledQueue(undefined)
      beginHandoff()
      void (async () => {
        const resolved = await deps.loadSkillInvocation(request.name, request.instructions)
        if (resolved === undefined) return undefined
        const built = await buildSubmissionContent(resolved.prompt)
        if ('error' in built) return built
        return { resolved, built }
      })().then((settled) => {
        if (deps.isDisposed()) return
        if (settled === undefined) {
          restoreSubmittedInput()
          return
        }
        if ('error' in settled) {
          restoreSubmittedInput()
          appendNotice(settled.error, 'error')
          return
        }
        settleSubmittedEditor()
        dispatchSubmission(settled.built.content, settled.built.context, settled.resolved.context)
      }, (error: unknown) => {
        if (deps.isDisposed()) return
        restoreSubmittedInput()
        appendNotice(`Skill "${request.name}" failed to load: ${errorChain(error)}`, 'error')
      }).finally(() => {
        editor.disableSubmit = false
        automation.wake()
        requestRender()
      })
      return
    }

    deps.setPromptHistory(rememberPrompt(deps.getPromptHistory(), displayPrompt))
    try { historyStore.append(displayPrompt) } catch (error) {
      appendNotice(`Could not save prompt history: ${errorChain(error)}`, 'warning')
    }
    let parsed: ReturnType<typeof parseSessionReferenceText>
    try {
      parsed = parseSessionReferenceText(expansion.text)
    } catch (error: unknown) {
      restoreSubmittedInput()
      appendNotice(`Invalid session reference: ${errorChain(error)}`, 'error')
      return
    }
    if (parsed.references.length === 0) {
      if (!hasAttachments) {
        settleSubmittedEditor()
        dispatchSubmission([{ type: 'text', text: parsed.text }], '')
        return
      }
      beginHandoff()
      void buildSubmissionContent(parsed.text).then((built) => {
        if (deps.isDisposed()) return
        if ('error' in built) {
          restoreSubmittedInput()
          appendNotice(built.error, 'error')
          return
        }
        settleSubmittedEditor()
        dispatchSubmission(built.content, built.context)
      }).finally(() => {
        editor.disableSubmit = false
        automation.wake()
        requestRender()
      })
      return
    }
    const sessionReferences = ctx.get('sessionReferenceResolver')
    if (sessionReferences === undefined) {
      restoreSubmittedInput()
      appendNotice(messages().notices.sessionRefUnavailable, 'error')
      return
    }
    // The service sizes and truncates referenced snapshots against the model
    // route of the step this prompt will enter.
    const route = deps.currentSelection()
    if (route === undefined) {
      restoreSubmittedInput()
      appendNotice(messages().notices.sessionRefNeedsModel, 'error')
      return
    }
    const controller = new AbortController()
    referenceControllers.add(controller)
    beginHandoff()
    void (async () => {
      let base: { content: ContentBlock[]; context: string } | undefined
      if (hasAttachments) {
        const built = await buildSubmissionContent(parsed.text)
        if ('error' in built) return built
        base = built
      }
      const prepared = await sessionReferences.prepare(
        agent,
        base === undefined ? [{ type: 'text', text: parsed.text }] : base.content,
        parsed.references,
        { provider: route.provider, model: route.model },
        controller.signal,
      )
      return { prepared, base }
    })().then((settled) => {
      if (deps.isDisposed()) return
      if ('error' in settled) {
        restoreSubmittedInput()
        appendNotice(settled.error, 'error')
        return
      }
      settleSubmittedEditor()
      // The snapshot travels with the prompt so a blocking admission hook
      // discards them together — see dispatchMessage's attached-context path.
      dispatchSubmission(settled.prepared.content, settled.base?.context ?? '', settled.prepared.additionalContext)
    }, (error: unknown) => {
      if (!deps.isDisposed() && !controller.signal.aborted) {
        restoreSubmittedInput()
        appendNotice(`Session reference failed: ${errorChain(error)}`, 'error')
      }
    }).finally(() => {
      referenceControllers.delete(controller)
      editor.disableSubmit = false
      automation.wake()
      requestRender()
    })
  }
}
