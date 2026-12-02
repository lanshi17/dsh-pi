import { randomUUID } from 'node:crypto';
import { AssistantMessageEventStream } from '@oh-my-pi/pi-ai';
import { DshTransport, describeError } from './dsh-transport.mjs';

const PROVIDER = 'dsh-bridge';
const MODEL = 'agent';
const TOOL_WIDGET = 'dsh-bridge-tool';
const LOGIN_WIDGET = 'dsh-bridge-login';
const LOCAL_DISABLED = 'Local execution is disabled in dsh-pi. DSH owns agent tools and commands.';
const frontendCommands = new Set(['dsh', 'dsh-session', 'copy', 'hotkeys', 'changelog', 'queue', 'quit', 'exit']);
const sessionCommands = new Set(['new', 'fresh', 'restart', 'resume', 'fork', 'branch', 'tree', 'clear', 'delete', 'compact', 'handoff']);
const providerCommand = /^\/(?:dsh\s+\/?)?(?:providers?|models?)\s*$/i;
const helpText = 'dsh-pi commands: /providers (models), /login (credentials), /dsh-session (session ID), /dsh /pi status, /hotkeys, /quit.';

function providerLines({ model, providers }) {
  return [`Current DSH model: ${model ?? 'not selected'}`,
    `Registered providers: ${providers?.join(', ') || 'none'}`,
    'Change the model in `dsh web` → Models or in the DSH profile, then restart dsh-pi.',
    'Use /login for credential setup.'];
}

function isBridge(model) {
  return model?.provider === PROVIDER && model.id === MODEL && model.api === PROVIDER;
}

function isLoginCommand(text) {
  return /^\/(?:dsh\s+\/?)?login(?:\s|:|$)/i.test(text);
}

function loginLines({ auth, model }) {
  if (auth) {
    return [auth.configured ? 'DSH API key was configured at launch.' : 'DSH setup: API key required.',
      `Set ${auth.reference} in your shell before launching dsh-pi,`,
      'or run `dsh web` and save the key in the Models page.',
      'Restart dsh-pi after setup. Do not paste credentials into the chat.'];
  }
  if (model?.startsWith('deepseek-account/')) {
    return ['DSH manages the DeepSeek account for this model.',
      'Run `dsh web` to sign in to your DeepSeek account, then restart dsh-pi.'];
  }
  return ['DSH manages model credentials, not OMP.',
    'Run `dsh web` and open Models, or configure your DSH profile.'];
}

function promptRequest(text, images) {
  if (isLoginCommand(text)) return { type: 'login' };
  if (providerCommand.test(text)) return { type: 'providers' };
  const command = /^\/(dsh|dsh-session)(?:[\s:]([\s\S]*))?$/.exec(text);
  if (command) {
    if (images?.length) throw new Error('DSH commands do not accept attachments');
    const args = command[2]?.trim() ?? '';
    if (command[1] === 'dsh-session') {
      if (args) throw new Error('Usage: /dsh-session');
      return { type: 'session' };
    }
    if (!args || args === '/') throw new Error('Usage: /dsh <command>');
    return { type: 'command', input: args.startsWith('/') ? args : `/${args}` };
  }
  const content = [];
  if (text) content.push({ type: 'text', text });
  for (const { data, mimeType } of images ?? []) content.push({ type: 'image', data, mimeType });
  if (!content.length) throw new Error('Only user prompts can start a DSH turn');
  return { type: 'prompt', content };
}

function describeSession({ sessionId, model, history }) {
  const heading = `DSH session: ${sessionId}${model ? `\nModel: ${model}` : ''}`;
  if (!history?.length) return heading;
  return `${heading}\n\nHistory at attach time:\n\n${history.map(({ role, text }) =>
    `**${role === 'user' ? 'User' : 'Assistant'}:**\n\n${text}`).join('\n\n')}`;
}

async function streamDsh(stream, model, transport, transportError, admission, options) {
  const message = {
    role: 'assistant', api: model.api, provider: model.provider, model: model.id,
    content: [], timestamp: Date.now(), stopReason: 'stop',
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
  const signal = options?.signal;
  const ui = admission?.ctx.hasUI ? admission.ctx.ui : undefined;
  let block;
  let hadText = false;
  let cancelled = false;
  let dialogFailure;
  function finishBlock() {
    if (!block) return;
    stream.push({ type: `${block.type}_end`, contentIndex: message.content.length - 1,
      content: block[block.type], partial: message });
    block = undefined;
  }
  function delta(type, text) {
    if (!text) return;
    if (type === 'text') hadText = true;
    if (block?.type !== type) {
      finishBlock();
      block = { type, [type]: '' };
      message.content.push(block);
      stream.push({ type: `${type}_start`, contentIndex: message.content.length - 1, partial: message });
    }
    block[type] += text;
    stream.push({ type: `${type}_delta`, contentIndex: message.content.length - 1, delta: text, partial: message });
  }
  stream.push({ type: 'start', partial: message });
  try {
    if (!admission) throw new Error('Unadmitted OMP request: only a new user submission can start a DSH turn');
    if (!transport) throw transportError ?? new Error('DSH transport was not initialized');
    signal?.throwIfAborted();
    const request = promptRequest(admission.text, admission.images);
    if (request.type === 'session') {
      delta('text', describeSession(await transport.ready(signal)));
    } else if (request.type === 'login') {
      delta('text', loginLines(await transport.ready(signal)).join('\n'));
    } else if (request.type === 'providers') {
      delta('text', providerLines(await transport.ready(signal)).join('\n'));
    } else {
      // Only OMP's admission is used; don't forward its synthetic context, history or tools.
      await options?.onPayload?.(request, model, signal);
      const completion = await transport.request(request, {
        signal,
        onUpdate(packet) {
          if (packet.type === 'tool') {
            const status = { start: 'running', done: 'done', error: 'failed' }[packet.status];
            ui?.setWidget(TOOL_WIDGET, [`DSH tool: ${packet.name.replace(/[\x00-\x1f\x7f]/g, ' ')} (${status})`]);
          } else {
            delta(packet.type, packet.text);
          }
        },
        async onQuestion({ title, options }, dialogSignal) {
          if (!ui) {
            dialogFailure = new Error(`DSH requested an interactive answer in headless mode: ${title}`);
            return null;
          }
          try {
            const work = options.length ? ui.select(title, options, { signal: dialogSignal }) :
              ui.input(title, undefined, { signal: dialogSignal });
            const answer = await stream.trackLocalWork(work);
            return answer ?? null;
          } catch (error) {
            if (!dialogSignal.aborted) dialogFailure = error;
            return null;
          }
        },
      });
      cancelled = completion.reason === 'cancelled';
      if (cancelled) throw new Error('DSH request cancelled');
      if (dialogFailure) throw dialogFailure;
      if (!hadText && completion.text) delta('text', completion.text);
    }
    signal?.throwIfAborted();
    finishBlock();
    stream.push({ type: 'done', reason: 'stop', message });
  } catch (error) {
    finishBlock();
    message.stopReason = cancelled || signal?.aborted ? 'aborted' : 'error';
    message.errorMessage = describeError(error);
    stream.push({ type: 'error', reason: message.stopReason, error: message });
  } finally {
    ui?.setWidget(TOOL_WIDGET, undefined);
    stream.end();
  }
}

export default function dshExtension(pi) {
  let transport;
  let transportError;
  let admission;
  const keepDshModel = ctx => {
    if (isBridge(ctx.model)) return true;
    ctx.abort();
    if (ctx.hasUI) ctx.ui.notify('dsh-pi only sends prompts through dsh-bridge/agent.', 'error');
    return false;
  };
  pi.registerProvider(PROVIDER, {
    baseUrl: 'https://dsh-bridge.invalid/',
    // OMP requires a nonempty value to register a model; stdio never uses it.
    apiKey: 'local',
    api: PROVIDER,
    models: [{
      id: MODEL, name: 'DSH agent', reasoning: false, input: ['text', 'image'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 128_000, maxTokens: 16_000,
    }],
    streamSimple(model, context, options) {
      const stream = new AssistantMessageEventStream();
      const accepted = isBridge(model) && admission && options?.sessionId === admission.sessionId &&
        context.systemPrompt?.includes(admission.marker) ? admission : undefined;
      if (accepted) admission = undefined;
      void streamDsh(stream, model, transport, transportError, accepted, options);
      return stream;
    },
  });

  pi.on('session_start', async (_event, ctx) => {
    try {
      await pi.setActiveTools([]);
      transport = new DshTransport();
    } catch (error) {
      transportError = error;
      if (ctx.hasUI) ctx.ui.notify(describeError(error), 'error');
      return;
    }
    if (ctx.hasUI) {
      ctx.ui.setStatus(PROVIDER, 'DSH: connecting');
      void transport.ready().then(ready => {
        ctx.ui.setStatus(PROVIDER, ready.model ? `DSH: ${ready.model}` : 'DSH');
        if (ready.auth?.configured === false) ctx.ui.setWidget(LOGIN_WIDGET, loginLines(ready));
      }, error => {
        ctx.ui.setStatus(PROVIDER, 'DSH: unavailable');
        ctx.ui.notify(describeError(error), 'error');
      });
    }
  });
  const closeTransport = async () => {
    admission = undefined;
    await transport?.close();
  };
  // A before-shutdown hook can run even when OMP stays open. Close only on teardown.
  pi.on('session_shutdown', closeTransport);
  pi.on('before_agent_start', (event, ctx) => {
    admission = undefined;
    if (event.reason === 'revive' || !keepDshModel(ctx)) return;
    const marker = `dsh-bridge-admission:${randomUUID()}`;
    admission = { ctx, marker, sessionId: ctx.sessionManager.getSessionId(), text: event.prompt, images: event.images };
    // One committed user delivery can authorize one request, never a synthetic retry or helper request.
    return { systemPrompt: [marker] };
  });
  pi.on('agent_end', () => { admission = undefined; });
  pi.on('before_provider_request', (_event, ctx) => {
    if (!keepDshModel(ctx)) return {};
  });
  pi.on('tool_call', () => ({ block: true, reason: LOCAL_DISABLED }));

  const refusedExecution = () => ({ result: {
    output: LOCAL_DISABLED, exitCode: 1, cancelled: false, truncated: false,
    totalLines: 1, totalBytes: LOCAL_DISABLED.length, outputLines: 1, outputBytes: LOCAL_DISABLED.length,
  } });
  pi.on('user_bash', refusedExecution);
  pi.on('user_python', () => {
    const result = refusedExecution().result;
    return { result: { ...result, displayOutputs: [], stdinRequested: false } };
  });
  const refuseSessionChange = (_event, ctx) => {
    if (ctx.hasUI) ctx.ui.notify('DSH owns session history. Restart dsh-pi to open or resume a DSH session.', 'warning');
    return { cancel: true };
  };
  pi.on('session_before_switch', refuseSessionChange);
  pi.on('session_before_branch', refuseSessionChange);
  pi.on('session_before_tree', refuseSessionChange);
  pi.on('session_before_compact', refuseSessionChange);
  pi.on('input', async (event, ctx) => {
    const text = event.text.trimStart();
    if (ctx.hasUI && /^\/help\s*$/i.test(text)) {
      ctx.ui.notify(helpText, 'info');
      return { handled: true };
    }
    if (ctx.hasUI && (isLoginCommand(text) || providerCommand.test(text))) {
      try {
        const ready = await transport?.ready();
        if (!ready) throw transportError ?? new Error('DSH is unavailable.');
        ctx.ui.setWidget(LOGIN_WIDGET, isLoginCommand(text) ? loginLines(ready) : providerLines(ready));
      } catch (error) {
        ctx.ui.notify(describeError(error), 'error');
      }
      return { handled: true };
    }
    if (text.startsWith('!') || /^\$\$?\s/.test(text)) {
      ctx.ui.notify(LOCAL_DISABLED, 'warning');
      return { handled: true };
    }
    const invocation = /^\/([a-z][\w-]*)(?:[\s:]([\s\S]*))?$/i.exec(text);
    const command = invocation?.[1];
    if (command === 'copy' && invocation[2]?.trim().toLowerCase() === 'local') {
      ctx.ui.notify('OMP session storage is disabled in dsh-pi.', 'warning');
      return { handled: true };
    }
    if (command && !frontendCommands.has(command)) {
      if (sessionCommands.has(command)) {
        refuseSessionChange(event, ctx);
        return { handled: true };
      }
      ctx.ui.notify(`Unknown dsh-pi command /${command}. Type /help for available commands.`, 'warning');
      return { handled: true };
    }
    if ((command === 'dsh' || command === 'dsh-session') && event.images?.length) {
      ctx.ui.notify('DSH commands do not accept attachments.', 'warning');
      return { handled: true };
    }
  });
  pi.registerCommand('dsh', {
    description: 'Run a DSH command: /dsh <command>',
    handler: args => pi.sendUserMessage(`/dsh${args ? ` ${args}` : ''}`),
  });
  pi.registerCommand('dsh-session', {
    description: 'Show the attached DSH session ID and its resumed history',
    handler: args => pi.sendUserMessage(`/dsh-session${args ? ` ${args}` : ''}`),
  });
}
