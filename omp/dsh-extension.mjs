import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { AssistantMessageEventStream } from '@oh-my-pi/pi-ai';
import { DshTransport, describeError } from './dsh-transport.mjs';

const PROVIDER = 'dsh-bridge';
const MODEL = 'agent';
const TOOL_WIDGET = 'dsh-bridge-tool';
const GUIDE_WIDGET = 'dsh-bridge-guide';
const LOCAL_DISABLED = 'Local execution is disabled in dsh-pi. DSH owns agent tools and commands.';
const frontendCommands = new Map([
  ['help', 'Show what you can do in dsh-pi'],
  ['new', 'Start a new DSH conversation in this workspace'],
  ['dsh', 'Browse DSH commands or run a namespaced command'],
  ['model', 'Choose the DSH model for this session'],
  ['skills', 'List and load skills from the DSH skill registry'],
  ['providers', 'Check the DSH model and credential status'],
  ['login', 'See how to configure DSH credentials'],
  ['dsh-session', 'Find the DSH session ID and recent resumed history'],
  ['copy', 'Copy the last assistant reply'],
  ['queue', 'Queue a message for after the current turn'],
  ['hotkeys', 'Show terminal keyboard shortcuts'],
  ['quit', 'Exit dsh-pi'],
  ['changelog', 'Show the OMP changelog'],
]);
// `/models` stays invocable for compatibility but is not advertised: the one
// model command is `/model`, because DSH owns the route and the selector.
const frontendAliases = new Map([
  ['models', 'model'], ['provider', 'providers'], ['exit', 'quit'],
]);
// Hidden aliases resolve when typed by hand and never appear in completion, so
// typing `/model` cannot offer both `/model` and `/models`.
const hiddenAliases = new Set(['models']);
const sessionCommands = new Set(['fresh', 'restart', 'resume', 'fork', 'branch', 'tree', 'clear', 'delete', 'compact', 'handoff']);
const providerCommand = /^\/(?:dsh\s+\/?)?providers?\s*$/i;
const startHint = 'Type a message to chat, or type / to see commands.';
const dshHelp = 'Type / to browse and run commands directly (e.g. /pi status). /dsh / is also available for DSH-only commands.';
const helpLines = [
  startHint,
  dshHelp,
  '/new starts a fresh DSH conversation in this workspace.',
  '/model chooses the DSH route for this session.',
  '/skills lists DSH skills and loads one; /providers checks credentials.',
  '/dsh-session shows the ID for dsh-pi --resume <session-id>.',
  '/hotkeys shows keyboard shortcuts; /quit exits.',
];

function commandCompletion(prefix, commands, dshOnly = false) {
  const query = prefix.trimStart().replace(/^\//, '').toLowerCase();
  const items = [];
  const add = (name, description) => {
    if (!name.startsWith(query)) return;
    const value = dshOnly ? `/${name}` : name;
    const item = { value, label: `/${name}`, description };
    if (name === query) items.unshift(item);
    else items.push(item);
  };
  if (!dshOnly) {
    for (const [name, description] of frontendCommands) add(name, description);
    if (query) {
      for (const [name, target] of frontendAliases) {
        if (!hiddenAliases.has(name)) add(name, frontendCommands.get(target));
      }
    }
  }
  for (const { name, description } of commands ?? []) {
    if (dshOnly || (!frontendCommands.has(name) && !frontendAliases.has(name))) add(name, description);
  }
  return items.length ? { items, prefix } : null;
}

function dshAutocomplete(base, getCommands, waitForCommands) {
  // Leave mentions and paths to the original provider outside command-name tokens.
  const isCommand = /^\s*\/[\w-]*$/;
  const methods = new Map([
    ['trySyncSlashCompletion', before => {
      const commands = getCommands();
      return commands && isCommand.test(before) ? commandCompletion(before, commands) : null;
    }],
    ['getSuggestions', async (lines, row, col, signal, onPartial) => {
      const before = (lines[row] ?? '').slice(0, col);
      if (lines.every((line, index) => index >= row || !line.trim())) {
        if (isCommand.test(before)) {
          const commands = getCommands();
          if (commands) return commandCompletion(before, commands);
          const local = commandCompletion(before, []);
          if (local) onPartial?.(local);
          return commandCompletion(before, await waitForCommands(signal));
        }
        const host = /^\s*\/dsh[ \t]+(\/?[\w-]*)$/i.exec(before);
        if (host) return commandCompletion(host[1], getCommands() ?? await waitForCommands(signal), true);
      }
      return base.getSuggestions(lines, row, col, signal, onPartial);
    }],
  ]);
  return new Proxy(base, {
    get(target, key) {
      if (methods.has(key)) return methods.get(key);
      const value = Reflect.get(target, key, target);
      if (typeof value !== 'function') return value;
      const method = value.bind(target);
      methods.set(key, method);
      return method;
    },
  });
}

function providerLines({ model, providers, auth }) {
  const lines = [`Current DSH model: ${model ?? 'not selected'}`];
  if (auth) lines.push(auth.configured ? 'API key: configured at launch.' : `API key at launch: missing ${auth.reference}. Use /login for setup.`);
  lines.push(`Registered providers: ${providers?.join(', ') || 'none'}`,
    'Change the model in dsh web → Models or in the DSH profile, then restart dsh-pi.');
  return lines;
}

function isBridge(model) {
  return model?.provider === PROVIDER && model.id === MODEL && model.api === PROVIDER;
}

function isLoginCommand(text) {
  return /^\/(?:dsh\s+\/?)?login(?:\s|:|$)/i.test(text);
}

function loginLines({ auth, model }) {
  if (auth) {
    return auth.configured
      ? ['DSH API key was configured at launch.',
        `To replace it, update ${auth.reference} in your shell or in dsh web → Models.`,
        'Restart dsh-pi after changing it. Do not paste credentials into the chat.']
      : ['DSH setup: API key required.',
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
  let readyInfo;
  let showStartupGuide = true;
  const setGuide = (ui, lines) => {
    showStartupGuide = false;
    ui.setWidget(GUIDE_WIDGET, lines);
  };
  const keepDshModel = ctx => {
    if (isBridge(ctx.model)) return true;
    ctx.abort();
    if (ctx.hasUI) ctx.ui.notify('dsh-pi only sends prompts through dsh-bridge/agent.', 'error');
    return false;
  };
  const modelOptionLabel = entry => `${entry.provider}/${entry.model}`;
  const modelOption = entry => ({
    label: modelOptionLabel(entry),
    description: [
      entry.name,
      entry.contextWindow === undefined ? undefined : `${String(entry.contextWindow)} ctx`,
      entry.reasoningEfforts?.length ? 'reasoning' : undefined,
    ].filter(Boolean).join(' · '),
  });
  const applySelection = (ctx, packet) => {
    const label = modelOptionLabel(packet.selection);
    if (readyInfo) readyInfo.model = label;
    if (ctx.hasUI) ctx.ui.setStatus(PROVIDER, `DSH: ${label}`);
    const effort = packet.reasoningEffortName === undefined ? '' : ` · reasoning ${packet.reasoningEffortName}`;
    ctx.ui.notify(`DSH model: ${label} (${packet.name})${effort}.${packet.warning === undefined ? '' : ` ${packet.warning}`}`,
      packet.warning === undefined ? 'info' : 'warning');
  };
  const selectRoute = async (ctx, provider, model, reasoningEffort) => {
    const packet = await transport.selectModel(provider, model, reasoningEffort);
    applySelection(ctx, packet);
  };
  const runModelCommand = async (ctx, raw) => {
    if (!transport) throw transportError ?? new Error('DSH transport was not initialized');
    await transport.ready();
    const argument = raw.trim();
    if (argument !== '') {
      const parts = argument.split(/\s+/u).filter(Boolean);
      if (parts.length > 2) {
        ctx.ui.notify('Usage: /model [provider/]model', 'warning');
        return;
      }
      let provider;
      let model;
      if (parts.length === 2) {
        [provider, model] = parts;
      } else {
        const routeArg = parts[0] ?? '';
        const slash = routeArg.indexOf('/');
        if (slash > 0 && slash < routeArg.length - 1) {
          provider = routeArg.slice(0, slash);
          model = routeArg.slice(slash + 1);
        } else {
          model = routeArg;
        }
      }
      if (model === undefined || model === '') {
        ctx.ui.notify('Usage: /model [provider/]model', 'warning');
        return;
      }
      if (provider === undefined) {
        const listing = await transport.models();
        const matches = listing.models.filter(entry => entry.model === model);
        if (matches.length === 0) {
          ctx.ui.notify(`Unknown DSH model "${model}". Run /model to list routes.`, 'warning');
          return;
        }
        if (matches.length > 1) {
          ctx.ui.notify(`"${model}" is advertised by ${matches.map(modelOptionLabel).join(', ')}; use /model provider/model.`, 'warning');
          return;
        }
        provider = matches[0].provider;
      }
      await selectRoute(ctx, provider, model);
      return;
    }
    const listing = await transport.models();
    if (listing.models.length === 0) {
      ctx.ui.notify('No models are advertised by the DSH profile. Configure a route in dsh web → Models or in the profile, then restart dsh-pi.', 'warning');
      return;
    }
    if (!ctx.hasUI) {
      const current = listing.current === undefined ? 'not selected' : `${listing.current.provider}/${listing.current.model}`;
      ctx.ui.notify([`Current DSH model: ${current}`, 'Available DSH models:', ...listing.models.map(entry => `  ${modelOptionLabel(entry)} — ${entry.name}`)].join('\n'));
      return;
    }
    const initialIndex = Math.max(0, listing.models.findIndex(entry =>
      entry.provider === listing.current?.provider && entry.model === listing.current?.model));
    const chosen = await ctx.ui.select('Select the DSH model', listing.models.map(modelOption), { initialIndex });
    if (chosen === undefined) return;
    const entry = listing.models.find(candidate => modelOptionLabel(candidate) === chosen);
    if (entry === undefined) return;
    let reasoningEffort;
    const efforts = entry.reasoningEfforts ?? [];
    if (efforts.length > 0) {
      const selectedEffort = entry.provider === listing.current?.provider && entry.model === listing.current?.model
        ? listing.current.reasoningEffort
        : entry.defaultReasoningEffort;
      const effortIndex = Math.max(0, efforts.findIndex(effort =>
        String(effort.id) === selectedEffort || effort.name === selectedEffort));
      const chosenEffort = await ctx.ui.select(
        `Reasoning effort for ${modelOptionLabel(entry)}`,
        efforts.map(effort => ({ label: effort.name, description: String(effort.id) })),
        { initialIndex: effortIndex },
      );
      if (chosenEffort === undefined) return;
      reasoningEffort = efforts.find(effort => effort.name === chosenEffort)?.id;
    }
    await selectRoute(ctx, entry.provider, entry.model, reasoningEffort);
  };
  const sendSkillPrompt = async (ctx, name, instructions) => {
    const packet = await transport.skill(name);
    const prompt = instructions === '' ? packet.content : `${packet.content}\n\n${instructions}`;
    pi.sendUserMessage(prompt);
    if (ctx.hasUI) setGuide(ctx.ui, undefined);
  };
  const runSkillsCommand = async (ctx, raw) => {
    if (!transport) throw transportError ?? new Error('DSH transport was not initialized');
    await transport.ready();
    const argument = raw.trim();
    if (argument !== '') {
      const space = argument.indexOf(' ');
      const name = space === -1 ? argument : argument.slice(0, space);
      const instructions = space === -1 ? '' : argument.slice(space + 1).trim();
      await sendSkillPrompt(ctx, name, instructions);
      return;
    }
    const listing = await transport.skills();
    if (listing.skills.length === 0) {
      ctx.ui.notify('No user-invocable skills are discoverable for this workspace and profile. DSH searched .dsh/skills, .agents/skills, ~/.dsh/skills, ~/.agents/skills and the dsh-pi bundle.', 'warning');
      return;
    }
    const incomplete = listing.complete ? '' : ' (discovery incomplete; showing what is available)';
    if (!ctx.hasUI) {
      ctx.ui.notify([`DSH skills (${String(listing.skills.length)})${incomplete}:`,
        ...listing.skills.map(skill => `  ${skill.name} — ${skill.source} · ${skill.description}`)].join('\n'));
      return;
    }
    const chosen = await ctx.ui.select(`DSH skills (${String(listing.skills.length)})${incomplete} — select one to load`,
      listing.skills.map(skill => ({ label: skill.name, description: `${skill.source} · ${skill.description}` })));
    if (chosen === undefined) return;
    await sendSkillPrompt(ctx, chosen, '');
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
      ctx.ui.addAutocompleteProvider(base => dshAutocomplete(base,
        () => readyInfo?.commands,
        async signal => (await transport.ready(signal).catch(() => undefined))?.commands ?? []));
      ctx.ui.setStatus(PROVIDER, 'DSH: connecting');
      void transport.ready().then(ready => {
        readyInfo = ready;
        ctx.ui.setStatus(PROVIDER, ready.model ? `DSH: ${ready.model}` : 'DSH');
        if (showStartupGuide) ctx.ui.setWidget(GUIDE_WIDGET, ready.auth?.configured === false ? loginLines(ready) : [startHint]);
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
    if (ctx.hasUI) ctx.ui.notify('Resume from the shell: dsh-pi --resume <session-id>. Use /dsh-session for this session’s ID. Start dsh-pi without options for a fresh session.', 'warning');
    return { cancel: true };
  };
  pi.on('session_before_switch', refuseSessionChange);
  pi.on('session_before_branch', refuseSessionChange);
  pi.on('session_before_tree', refuseSessionChange);
  pi.on('session_before_compact', refuseSessionChange);
  pi.on('input', async (event, ctx) => {
    const text = event.text.trimStart();
    if (ctx.hasUI && /^\/(?:help)?\s*$/i.test(text)) {
      setGuide(ctx.ui, helpLines);
      return { handled: true };
    }
    if (ctx.hasUI && /^\/dsh(?:\s+\/?\s*|:\/?\s*)?$/i.test(text)) {
      setGuide(ctx.ui, [dshHelp]);
      return { handled: true };
    }
    if (ctx.hasUI && (isLoginCommand(text) || providerCommand.test(text))) {
      try {
        const ready = await transport?.ready();
        if (!ready) throw transportError ?? new Error('DSH is unavailable.');
        setGuide(ctx.ui, isLoginCommand(text) ? loginLines(ready) : providerLines(ready));
      } catch (error) {
        ctx.ui.notify(describeError(error), 'error');
      }
      return { handled: true };
    }
    const modelCommand = /^\/(model|models)(?:[\s:]+([\s\S]*))?$/i.exec(text);
    if (modelCommand !== null) {
      try {
        await runModelCommand(ctx, modelCommand[2] ?? '');
      } catch (error) {
        ctx.ui.notify(describeError(error), 'error');
      }
      return { handled: true };
    }
    const skillsCommand = /^\/skills(?:[\s:]+([\s\S]*))?$/i.exec(text);
    if (skillsCommand !== null) {
      try {
        await runSkillsCommand(ctx, skillsCommand[1] ?? '');
      } catch (error) {
        ctx.ui.notify(describeError(error), 'error');
      }
      return { handled: true };
    }
    if (/^\/new$/i.test(text)) {
      const file = (process.env.DSH_PI_HANDOFF_FILE ?? '').trim();
      if (file === '') {
        ctx.ui.notify('This dsh-pi build cannot start a new conversation in place; restart dsh-pi.', 'warning');
        return { handled: true };
      }
      if (ctx.session?.isStreaming === true) {
        ctx.ui.notify('A new conversation requires the current turn to finish or be cancelled first.', 'warning');
        return { handled: true };
      }
      try {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, `${JSON.stringify({ kind: 'new', cwd: process.cwd() })}\n`);
        ctx.ui.notify('Starting a new conversation…');
        if (typeof ctx.shutdown === 'function') ctx.shutdown();
        else process.exit(0);
      } catch (error) {
        ctx.ui.notify(`New conversation failed: ${describeError(error)}`, 'error');
      }
      return { handled: true };
    }
    if (text.startsWith('!') || /^\$\$?\s/.test(text)) {
      ctx.ui.notify(LOCAL_DISABLED, 'warning');
      return { handled: true };
    }
    const invocation = /^\/([a-z][\w-]*)(?:[\s:]([\s\S]*))?$/i.exec(text);
    const command = invocation?.[1].toLowerCase();
    const name = command && (frontendAliases.get(command) ?? command);
    if (command === 'copy' && invocation[2]?.trim().toLowerCase() === 'local') {
      ctx.ui.notify('OMP session storage is disabled in dsh-pi.', 'warning');
      return { handled: true };
    }
    if (name && !frontendCommands.has(name)) {
      const ready = readyInfo ?? await transport?.ready().catch(() => undefined);
      if (ready?.commands?.some(entry => entry.name === name)) {
        if (event.images?.length) {
          ctx.ui.notify('DSH commands do not accept attachments.', 'warning');
          return { handled: true };
        }
        if (ctx.hasUI) setGuide(ctx.ui, undefined);
        // Route through the existing bridge command rather than an OMP command of the same name.
        return { text: `/dsh /${name}${invocation[2] ? ` ${invocation[2]}` : ''}` };
      }
      if (sessionCommands.has(name)) {
        refuseSessionChange(event, ctx);
        return { handled: true };
      }
      ctx.ui.notify(`Unknown dsh-pi command /${name}. Type / to see available commands.`, 'warning');
      return { handled: true };
    }
    if ((command === 'dsh' || command === 'dsh-session') && event.images?.length) {
      ctx.ui.notify('DSH commands do not accept attachments.', 'warning');
      return { handled: true };
    }
    if (ctx.hasUI) setGuide(ctx.ui, undefined);
    if (command && invocation[1] !== command) return { text: `/${command}${text.slice(invocation[1].length + 1)}` };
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
