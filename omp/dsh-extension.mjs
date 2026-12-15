import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
// OMP's runtime provides @oh-my-pi/pi-ai to trusted extensions (legacy pi-ai shim).
import { AssistantMessageEventStream } from '@oh-my-pi/pi-ai';
import { DshTransport, describeError } from './dsh-transport.mjs';
import { createResumePicker } from './dsh-resume-picker.mjs';
import { historyCard, historyReplay, matchSession, sessionOptions, workspaceLabel } from './dsh-sessions.mjs';
import { turnUsage } from './dsh-usage.mjs';
import { welcomeLines } from './dsh-welcome.mjs';

const PROVIDER = 'dsh-bridge';
const MODEL = 'agent';
const BRIDGE_ROUTE = `${PROVIDER}/${MODEL}`;
const TOOL_WIDGET = 'dsh-bridge-tool';
const FANOUT_WIDGET = 'dsh-fanout-progress';
const GUIDE_WIDGET = 'dsh-bridge-guide';
/** dsh-pi's own version, for the startup brand; empty when the package is unreadable. */
const VERSION = (() => {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : '';
  } catch {
    return '';
  }
})();
const LOCAL_DISABLED = 'Local execution is disabled in dsh-pi. DSH owns agent tools and commands.';
/** Explicit opt-ins for the deprecated OMP frontend; defaults keep DSH as the only tool/session owner. */
const ALLOW_LOCAL = process.env.DSH_PI_OMP_ALLOW_LOCAL === '1';
const ALLOW_SESSION = process.env.DSH_PI_OMP_ALLOW_SESSION === '1';
/** The picker's text styling; OMP draws extension rows as given, so it is raw ANSI. */
const PICKER_STYLE = {
  dim: text => `\x1b[2m${text}\x1b[0m`,
  accent: text => `\x1b[36m${text}\x1b[0m`,
  selected: text => `\x1b[1;36m${text}\x1b[0m`,
  warning: text => `\x1b[33m${text}\x1b[0m`,
  error: text => `\x1b[31m${text}\x1b[0m`,
};
/** Pins shared with the in-tree terminal (`/pin` there, `⌥P` here). */
const PINS_FILE = join(homedir(), '.dsh-pi', 'pins.json');
const MAX_PINS = 200;
const frontendCommands = new Map([
  ['help', 'Show what you can do in dsh-pi'],
  ['new', 'Start a new DSH conversation in this workspace'],
  ['resume', 'Reopen a persisted DSH session'],
  ['dsh', 'Browse DSH commands: /dsh /<command>'],
  ['supervisor', 'Fan out a task to local DSH subagents'],
  ['model', 'Choose the DSH model for this session'],
  ['skills', 'List or search DSH skills; /skills <name> loads one'],
  ['providers', 'Check the DSH model and credential status'],
  ['login', 'See how to configure DSH credentials'],
  ['dsh-session', 'Find the DSH session ID and recent resumed history'],
  ['copy', 'Copy the last assistant reply'],
  ['queue', 'Queue a message for after the current turn'],
  ['hotkeys', 'Show terminal keyboard shortcuts'],
  ['quit', 'Exit dsh-pi'],
  ['changelog', 'Show the OMP changelog'],
]);
// omp's `/skills` verbs that need its remote registry (skills.omp.sh) or its
// managed learned-skill store; DSH resolves skills from local roots only, so
// these are reported instead of being looked up as skill names.
const unsupportedSkillVerbs = new Set(['install', 'update', 'learned', 'forget']);
const sessionCommands = new Set(['fresh', 'restart', 'fork', 'branch', 'tree', 'clear', 'delete', 'compact', 'handoff']);
const providerCommand = /^\/providers\s*$/i;
const dshCommand = /^\/dsh\s+\/([a-z][\w-]*)(?:\s+([\s\S]*))?$/i;
const dshUsage = 'Usage: /dsh /<command> [arguments]';
const startHint = 'Type a message to chat, or type / to see commands.';
const dshHelp = [
  'Type /dsh and a space to browse DSH commands; Tab inserts a name.',
  'Examples: /dsh /pi status · /dsh /plan off · /dsh /supervisor',
  'Use /dsh for DSH commands mentioned in command output, too.',
];
const helpLines = [
  startHint,
  ...dshHelp,
  '/model selects the route; /providers checks it; /login shows setup.',
  '/new starts fresh; /resume [id|title] reopens a session.',
  '/dsh-session shows the current session ID.',
  '/supervisor <task> fans out to local subagents.',
  '/skills lists skills; /skill:<name> loads one.',
  '/hotkeys shows keyboard shortcuts; /quit exits.',
];

function commandCompletion(prefix, commands, dshOnly = false, skills = []) {
  const query = prefix.trimStart().replace(/^\//, '').toLowerCase();
  // Enter can run the selected completion. A retired spelling must not auto-run /providers.
  if (!dshOnly && query === 'provider') return null;
  const items = [];
  const add = (name, description) => {
    if (!name.toLowerCase().startsWith(query)) return;
    // OMP treats slash-prefixed values as literal insertions, so include the argument separator.
    const value = dshOnly ? `/${name} ` : name;
    const item = { value, label: `/${name}`, description };
    if (name === query) items.unshift(item);
    else items.push(item);
  };
  if (dshOnly) {
    for (const { name, description } of commands ?? []) add(name, description);
  } else {
    for (const [name, description] of frontendCommands) add(name, description);
    // Show skill entries when explicitly searching for skills, not in the root menu.
    if (query.startsWith('skill')) {
      for (const skill of skills) add(`skill:${skill.name}`, skill.description ? `${skill.source} · ${skill.description}` : skill.source);
    }
  }
  return items.length ? { items, prefix } : null;
}

const modelArgument = /^\s*\/model[\s:]+([\s\S]*)$/i;
const modelOptionLabel = entry => `${entry.provider}/${entry.model}`;

function modelArgumentAt(lines, row, col) {
  const match = modelArgument.exec((lines[row] ?? '').slice(0, col));
  if (!match) return undefined;
  for (let index = 0; index < row; index++) {
    if (lines[index].trim()) return undefined;
  }
  return match[1];
}

function modelCompletions(models, prefix) {
  const query = prefix.toLowerCase();
  const items = [];
  for (const entry of models) {
    const route = modelOptionLabel(entry);
    const lower = route.toLowerCase();
    if (lower === BRIDGE_ROUTE || lower === query) continue;
    const matchesRoute = lower.startsWith(query) || entry.model.toLowerCase().startsWith(query);
    if (!matchesRoute && !entry.name.toLowerCase().startsWith(query)) continue;
    items.push({ value: route, label: route, description: entry.name,
      // Enter on `/model ` should open the picker, not insert the first row.
      descriptionMatch: query === '' || !matchesRoute });
  }
  return items.length ? { items, prefix } : null;
}

function dshAutocomplete(base, getCommands, waitForCommands, getSkills, listModels) {
  // Leave mentions and paths to the original provider outside DSH commands.
  const isCommand = /^\s*\/[\w:.-]*$/;
  const dshPrefix = /^\s*\/dsh[ \t]+(\/?[\w-]*)$/i;
  const methods = new Map([
    ['trySyncSlashCompletion', before => {
      const host = dshPrefix.exec(before);
      if (host) return commandCompletion(host[1], getCommands(), true);
      return isCommand.test(before) ? commandCompletion(before, [], false, getSkills()) : null;
    }],
    // OMP's model mention palette otherwise handles `/model ` before getSuggestions.
    ['trySyncMentionCompletion', (lines, row, col, lock) => modelArgumentAt(lines, row, col) === undefined
      ? base.trySyncMentionCompletion?.(lines, row, col, lock) ?? null : null],
    ['trySyncModelMentionCompletion', (lines, row, col) => modelArgumentAt(lines, row, col) === undefined
      ? base.trySyncModelMentionCompletion?.(lines, row, col) ?? { kind: 'unhandled' } : { kind: 'unhandled' }],
    ['shouldTriggerFileCompletion', (lines, row, col) => modelArgumentAt(lines, row, col) === undefined
      && (base.shouldTriggerFileCompletion?.(lines, row, col) ?? true)],
    ['getSuggestions', async (lines, row, col, signal, onPartial) => {
      const before = (lines[row] ?? '').slice(0, col);
      const route = modelArgumentAt(lines, row, col);
      if (route !== undefined) {
        if (/\s/.test(route)) return null;
        const listing = await listModels();
        return signal?.aborted ? null : modelCompletions(listing.models, route);
      }
      if (lines.every((line, index) => index >= row || !line.trim())) {
        const host = dshPrefix.exec(before);
        if (host) return commandCompletion(host[1], getCommands() ?? await waitForCommands(signal), true);
        if (isCommand.test(before)) return commandCompletion(before, [], false, getSkills());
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
    'Switch the route with /model; credentials stay in dsh web → Models or the DSH profile.');
  return lines;
}

function isBridge(model) {
  return model?.provider === PROVIDER && model.id === MODEL && model.api === PROVIDER;
}

function isLoginCommand(text) {
  return /^\/login\s*$/i.test(text);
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
  const command = dshCommand.exec(text);
  if (command || /^\/(?:dsh|dsh-session)(?:[\s:]|$)/i.test(text)) {
    if (images?.length) throw new Error('DSH commands do not accept attachments');
    if (command) {
      const [, name, args] = command;
      return { type: 'command', input: `/${name.toLowerCase()}${args ? ` ${args}` : ''}` };
    }
    if (/^\/dsh-session\s*$/i.test(text)) return { type: 'session' };
    throw new Error(/^\/dsh-session\b/i.test(text) ? 'Usage: /dsh-session' : dshUsage);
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

/**
 * OMP presentation port for one provider stream: tool/progress widgets and
 * interactive dialogs stay outside the model-transport code, and the stream
 * only hands typed packets to this object.
 */
function createStreamPresenter(ui, track) {
  const tools = new Map();
  let progress;
  const clean = value => value.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
  const renderTools = () => {
    if (!ui) return;
    if (tools.size === 0) {
      ui.setWidget(TOOL_WIDGET, undefined);
      return;
    }
    ui.setWidget(TOOL_WIDGET, [...tools.values()].map(tool => `DSH tool: ${clean(tool.name)} (${tool.status})`));
  };
  return {
    tool(packet) {
      const key = packet.callId ?? packet.name;
      if (packet.status === 'start') tools.set(key, { name: packet.name, status: 'running' });
      else tools.set(key, { name: packet.name, status: packet.status });
      renderTools();
      if (packet.status !== 'start') {
        tools.delete(key);
        renderTools();
      }
    },
    progress(packet) {
      if (!ui) return;
      progress ??= new Map();
      progress.set(packet.key, clean(packet.text));
      ui.setWidget(FANOUT_WIDGET, ['Fan-out', ...progress.values()]);
    },
    async question({ title, options }, dialogSignal) {
      if (!ui) return { error: new Error(`DSH requested an interactive answer in headless mode: ${title}`), answer: null };
      try {
        const work = options.length ? ui.select(title, options, { signal: dialogSignal }) :
          ui.input(title, undefined, { signal: dialogSignal });
        return { answer: (await track(work)) ?? null };
      } catch (error) {
        return { ...(dialogSignal.aborted ? {} : { error }), answer: null };
      }
    },
    dispose() {
      tools.clear();
      progress = undefined;
      if (!ui) return;
      ui.setWidget(TOOL_WIDGET, undefined);
      ui.setWidget(FANOUT_WIDGET, undefined);
    },
  };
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
  const presenter = createStreamPresenter(ui, work => stream.trackLocalWork(work));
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
            presenter.tool(packet);
          } else if (packet.type === 'command-progress') {
            presenter.progress(packet);
          } else {
            delta(packet.type, packet.text);
          }
        },
        async onQuestion(question, dialogSignal) {
          const result = await presenter.question(question, dialogSignal);
          if (result.error !== undefined) dialogFailure = result.error;
          return result.answer;
        },
      });
      // DSH bills the calls, so its usage replaces the zeroes OMP would show.
      // Applied before the reason checks: a cancelled or dialog-failed turn
      // still billed the steps it ran, and OMP adds any message usage to its
      // session totals (an aborted message is only excluded from the meter).
      const usage = turnUsage(completion.usage, message.usage.cost);
      if (usage !== undefined) message.usage = usage;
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
    presenter.dispose();
    stream.end();
  }
}

export default function dshExtension(pi) {
  let transport;
  let transportError;
  let admission;
  let readyInfo;
  let pendingCatalog;
  // Discovered skills as `skill:<name>` command entries. Filled after the
  // bridge answers its ready packet and refreshed by `/skills`; completion
  // reads it synchronously on every keystroke.
  let skillCatalog = [];
  let showStartupGuide = true;
  /** Whether the OMP selector is on screen, so a second `/resume` cannot stack one. */
  let resumePickerOpen = false;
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
  // Concurrent completions and the picker share one read; later reads see live settings.
  const listModels = () => pendingCatalog ??= transport.models().finally(() => { pendingCatalog = undefined; });
  const modelOption = entry => ({
    label: modelOptionLabel(entry),
    description: [
      entry.name,
      entry.contextWindow === undefined ? undefined : `${String(entry.contextWindow)} ctx`,
      entry.reasoningEfforts?.length ? 'reasoning' : undefined,
    ].filter(Boolean).join(' · '),
  });
  /**
   * Replace the placeholder window the bridge model is registered with by the
   * exact capacity the DSH route resolves to.
   *
   * OMP reads the session model's `contextWindow` every paint to draw the
   * context meter and to size compaction, so patching the live object is what
   * makes the footer report 1M (or whatever the route really serves) instead
   * of the registration-time 128k. Non-bridge routes and frozen metadata are
   * left alone.
   */
  const applyRouteCapacity = (ctx, packet) => {
    const model = ctx.model;
    if (!isBridge(model) || packet === undefined) return;
    try {
      let changed = false;
      if (typeof packet.contextWindow === 'number' && packet.contextWindow > 0
        && model.contextWindow !== packet.contextWindow) {
        model.contextWindow = packet.contextWindow;
        changed = true;
      }
      if (typeof packet.maxTokens === 'number' && packet.maxTokens > 0
        && model.maxTokens !== packet.maxTokens) {
        model.maxTokens = packet.maxTokens;
        changed = true;
      }
      if (changed && ctx.hasUI) ctx.ui.setStatus(PROVIDER, readyInfo?.model ? `DSH: ${readyInfo.model}` : 'DSH');
    } catch {
      // A frozen model keeps the registered placeholder; the route still runs.
    }
  };
  const applySelection = (ctx, packet) => {
    const label = modelOptionLabel(packet.selection);
    if (readyInfo) readyInfo.model = label;
    applyRouteCapacity(ctx, packet);
    if (ctx.hasUI) ctx.ui.setStatus(PROVIDER, `DSH: ${label}`);
    const effort = packet.reasoningEffortName === undefined ? '' : ` · reasoning ${packet.reasoningEffortName}`;
    ctx.ui.notify(`DSH model: ${label} (${packet.name})${effort}.${packet.warning === undefined ? '' : ` ${packet.warning}`}`,
      packet.warning === undefined ? 'info' : 'warning');
  };
  const selectRoute = async (ctx, provider, model, reasoningEffort) => {
    if (`${provider}/${model}` === BRIDGE_ROUTE) {
      ctx.ui.notify(`${BRIDGE_ROUTE} is internal to dsh-pi. Run /model to select a DSH route.`, 'warning');
      return;
    }
    const packet = await transport.selectModel(provider, model, reasoningEffort);
    applySelection(ctx, packet);
  };
  const runModelCommand = async (ctx, raw) => {
    if (!transport) throw transportError ?? new Error('DSH transport was not initialized');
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
        const listing = await listModels();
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
    const listing = await listModels();
    if (listing.models.length === 0) {
      ctx.ui.notify('No models are advertised by the DSH profile. Configure a provider in dsh web → Models for this profile, then run /model again.', 'warning');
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
    const space = argument.indexOf(' ');
    const first = space === -1 ? argument : argument.slice(0, space);
    const rest = space === -1 ? '' : argument.slice(space + 1).trim();
    // omp's `/skills` verbs, backed by the local DSH registry: `search` narrows
    // the catalog, `installed` is the plain picker. Every other first token is a
    // skill name, which is what `/skills <name> [instructions]` has always meant.
    const verb = first.toLowerCase();
    if (unsupportedSkillVerbs.has(verb)) {
      ctx.ui.notify(`/skills ${verb} needs omp's remote skill registry; dsh-pi resolves skills locally. Use /skills, /skills search <query> or /skills <name>.`, 'warning');
      return;
    }
    if (argument !== '' && verb !== 'search' && verb !== 'installed') {
      await sendSkillPrompt(ctx, first, rest);
      return;
    }
    if (verb === 'search' && rest === '') {
      ctx.ui.notify('Usage: /skills search <query>', 'warning');
      return;
    }
    const query = verb === 'search' ? rest : undefined;
    const listing = await transport.skills();
    skillCatalog = listing.skills;
    if (listing.skills.length === 0) {
      ctx.ui.notify('No user-invocable skills are discoverable for this workspace and profile. DSH searched .dsh/skills, .agents/skills, ~/.dsh/skills, ~/.agents/skills and the dsh-pi bundle.', 'warning');
      return;
    }
    const terms = query === undefined ? [] : query.toLowerCase().split(/\s+/u).filter(term => term !== '');
    const rows = terms.length === 0 ? listing.skills : listing.skills.filter((skill) => {
      const haystack = `${skill.name}\n${skill.description}\n${skill.source}`.toLowerCase();
      return terms.every(term => haystack.includes(term));
    });
    if (rows.length === 0) {
      ctx.ui.notify(`No skills match "${query}". Run /skills to list the catalog.`, 'warning');
      return;
    }
    const incomplete = listing.complete ? '' : ' (discovery incomplete; showing what is available)';
    const title = query === undefined ? `DSH skills (${String(rows.length)})` : `DSH skills matching "${query}" (${String(rows.length)})`;
    if (!ctx.hasUI) {
      ctx.ui.notify([`${title}${incomplete}:`,
        ...rows.map(skill => `  ${skill.name} — ${skill.source} · ${skill.description}`)].join('\n'));
      return;
    }
    const chosen = await ctx.ui.select(`${title}${incomplete} — select one to load`,
      rows.map(skill => ({ label: skill.name, description: `${skill.source} · ${skill.description}` })));
    if (chosen === undefined) return;
    await sendSkillPrompt(ctx, chosen, '');
  };
  /**
   * Draw the history a resumed session already holds above the prompt.
   *
   * OMP keeps no conversation of its own here, so a resumed frontend starts on
   * an empty transcript while DSH continues with the full log. Replaying the
   * bounded tail as one read-only custom card restores what the user saw
   * without sending it to the model a second time.
   */
  const replayHistory = (history, sessionId) => {
    if (!Array.isArray(history) || history.length === 0) return;
    if (typeof pi.sendMessage !== 'function') return;
    const replay = historyReplay(history);
    if (replay.messages.length === 0) return;
    try {
      pi.sendMessage(historyCard(sessionId, replay.messages, { omitted: replay.omitted }), { triggerTurn: false });
    } catch {
      // An OMP build without display-only custom messages keeps `/dsh-session`
      // as the way to read the earlier conversation.
    }
  };
  /**
   * Reopen one persisted session: hand its id to the launcher.
   *
   * OMP cannot replace its own process, so the choice is written to the
   * handoff file and this process exits; `bin/dsh-pi` re-execs the frontend in
   * the session's workspace with `DSH_RESUME_SESSION` set, and the bridge's
   * next `ready` packet replays the history.
   */
  const resumeInto = (ctx, target) => {
    if (target.id === readyInfo?.sessionId) {
      ctx.ui.notify('That session is already attached to this dsh-pi.', 'warning');
      return;
    }
    const file = (process.env.DSH_PI_HANDOFF_FILE ?? '').trim();
    if (file === '') {
      ctx.ui.notify(`Resume from the shell: dsh-pi --resume ${target.id}`, 'warning');
      return;
    }
    if (ctx.session?.isStreaming === true) {
      ctx.ui.notify('Resuming requires the current turn to finish or be cancelled first.', 'warning');
      return;
    }
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify({
        kind: 'resume',
        id: target.id,
        ...target.cwd === undefined ? {} : { cwd: target.cwd },
      })}\n`);
      ctx.ui.notify(`Reopening DSH session ${target.id.slice(0, 8)}`
        + `${target.cwd === undefined ? '' : ` in ${workspaceLabel(target.cwd)}`}…`);
      if (typeof ctx.shutdown === 'function') ctx.shutdown();
      else process.exit(0);
    } catch (error) {
      ctx.ui.notify(`Resume failed: ${describeError(error)}`, 'error');
    }
  };
  /**
   * Pinned session ids, read tolerantly: a missing or corrupt store costs the
   * pins, never the picker.
   */
  const readPins = () => {
    try {
      const parsed = JSON.parse(readFileSync(PINS_FILE, 'utf8'));
      const raw = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.pinned) ? parsed.pinned : [];
      return raw.filter(id => typeof id === 'string' && id !== '');
    } catch {
      return [];
    }
  };
  /** Flip one session's pin; undefined when the store cannot be written. */
  const togglePin = (id) => {
    const current = readPins();
    const pinned = !current.includes(id);
    const next = (pinned ? [id, ...current.filter(entry => entry !== id)] : current.filter(entry => entry !== id))
      .slice(0, MAX_PINS);
    try {
      mkdirSync(dirname(PINS_FILE), { recursive: true });
      writeFileSync(PINS_FILE, `${JSON.stringify({ version: 1, pinned: next }, null, 2)}\n`);
      return pinned;
    } catch {
      return undefined;
    }
  };
  /**
   * `/resume`: the persisted DSH sessions in a pi-style picker — search box,
   * workspace/all-workspaces scopes, pinned rows first, an optional preview of
   * the highlighted session and the same key footer the in-tree terminal uses.
   *
   * `/resume <id-or-title>` skips the picker. The picker is opened after this
   * handler returns: an extension input handler has a 30 s budget, and a view
   * still open when it expires would close and let OMP's own `/resume` run
   * underneath it.
   */
  const runResumeCommand = async (ctx, raw) => {
    // One in flight at a time: the flag is set before the listing request so a
    // second `/resume` cannot race it into the transport's single-request slot.
    if (resumePickerOpen) {
      ctx.ui.notify('The resume list is already open.', 'warning');
      return;
    }
    resumePickerOpen = true;
    try {
      if (!transport) throw transportError ?? new Error('DSH transport was not initialized');
      await transport.ready();
      const argument = raw.trim();
      const listing = await transport.sessions();
      if (listing.sessions.length === 0) {
        ctx.ui.notify('No persisted DSH sessions yet; a finished conversation appears here.', 'warning');
        return;
      }
      // The attached session is where the user already is, so it is not offered;
      // `/resume <its id>` still resolves and says so.
      const others = listing.sessions.filter(session => session.id !== readyInfo?.sessionId);
      if (argument !== '') {
        const match = matchSession(argument, listing.sessions, { currentId: readyInfo?.sessionId });
        if (match.error !== undefined) {
          ctx.ui.notify(match.error, 'warning');
          return;
        }
        resumeInto(ctx, match.session);
        return;
      }
      if (others.length === 0) {
        ctx.ui.notify('This is the only persisted DSH session; /new starts another and dsh-pi --resume reopens saved ones.', 'warning');
        return;
      }
      if (!ctx.hasUI) {
        ctx.ui.notify([`DSH sessions — newest activity first:`,
          ...sessionOptions(others, {}).map(option => `  ${option.label}`),
          'Run /resume <id> from an interactive dsh-pi to reopen one.'].join('\n'));
        return;
      }
      const chosen = await ctx.ui.custom((view, _theme, _keybindings, finish) => createResumePicker({
        sessions: others,
        workspace: process.cwd(),
        pinned: readPins(),
        height: () => view.size().rows,
        loadPreview: id => transport.preview(id).then(packet => packet.lines),
        togglePin,
        done: finish,
        requestRender: () => view.requestRender(),
        style: PICKER_STYLE,
      }), { overlay: true });
      if (chosen !== undefined) resumeInto(ctx, chosen);
    } catch (error) {
      ctx.ui.notify(describeError(error), 'error');
    } finally {
      resumePickerOpen = false;
    }
  };
  /**
   * Everything `/resume` does, detached from the input handler so the listing
   * request and the selector are not on the handler's 30 s budget.
   */
  const resumeCommand = (ctx, raw) => {
    void runResumeCommand(ctx, raw).catch((error) => {
      if (ctx.hasUI) ctx.ui.notify(describeError(error), 'error');
    });
  };

  pi.registerProvider(PROVIDER, {
    baseUrl: 'https://dsh-bridge.invalid/',
    // OMP requires a nonempty value to register a model; stdio never uses it.
    apiKey: 'local',
    api: PROVIDER,
    models: [{
      id: MODEL, name: 'DSH agent', reasoning: false, input: ['text', 'image'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      // Registration placeholder until the ready packet carries the route's
      // exact capacity. Deliberately conservative: a route whose adapter
      // reports no window keeps this one instead of claiming a larger window
      // the meter could not justify.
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
        async signal => (await transport.ready(signal).catch(() => undefined))?.commands ?? [],
        () => skillCatalog, listModels));
      ctx.ui.setStatus(PROVIDER, 'DSH: connecting');
      void transport.ready().then(ready => {
        readyInfo = ready;
        applyRouteCapacity(ctx, ready);
        replayHistory(ready.history, ready.sessionId);
        // Skills are async and optional: an unavailable registry leaves the
        // rest of the command menu intact, and `/skills` retries on demand.
        void transport.skills().then((listing) => { skillCatalog = listing.skills; }, () => {});
        ctx.ui.setStatus(PROVIDER, ready.model ? `DSH: ${ready.model}` : 'DSH');
        if (showStartupGuide) {
          // oh-my-pi's own welcome card is disabled in frontend.yml, so the
          // frontend draws the same lockup with DSH's full name. The first
          // prompt, or a guide command, replaces it through `setGuide`.
          const details = ready.auth?.configured === false ? loginLines(ready) : undefined;
          const hint = details === undefined ? startHint : undefined;
          ctx.ui.setWidget(GUIDE_WIDGET, (_ui, theme) => ({
            // The live theme knows the terminal's real depth; 16-color
            // terminals get the same 256-color ramp oh-my-pi's mark uses.
            render: width => welcomeLines(width, {
              version: VERSION,
              depth: theme.depth === 'truecolor' ? 'truecolor' : 'ansi256',
              hint,
              details,
            }),
          }));
        }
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
  if (!ALLOW_LOCAL) {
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
  }
  const refuseSessionChange = (_event, ctx) => {
    if (ctx.hasUI) ctx.ui.notify('OMP session switching is disabled in dsh-pi; DSH owns the conversation. Use /resume to reopen a persisted session or /new for a fresh one, or start dsh-pi --resume <session-id> from the shell.', 'warning');
    return { cancel: true };
  };
  if (!ALLOW_SESSION) {
    pi.on('session_before_switch', refuseSessionChange);
    pi.on('session_before_branch', refuseSessionChange);
    pi.on('session_before_tree', refuseSessionChange);
    pi.on('session_before_compact', refuseSessionChange);
  }
  pi.on('input', async (event, ctx) => {
    const text = event.text.trimStart();
    if (ctx.hasUI && /^\/(?:help)?\s*$/i.test(text)) {
      setGuide(ctx.ui, helpLines);
      return { handled: true };
    }
    if (ctx.hasUI && /^\/dsh\s*$/i.test(text) && !event.images?.length) {
      setGuide(ctx.ui, dshHelp);
      ctx.ui.setEditorText('/dsh ');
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
    const modelCommand = /^\/model(?:[\s:]+([\s\S]*))?$/i.exec(text);
    if (modelCommand !== null) {
      try {
        await runModelCommand(ctx, modelCommand[1] ?? '');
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
    // `/skill:<name> [instructions]` is the direct form of the entries the
    // completion menu offers, so selecting one and pressing Enter loads it.
    const skillSlash = /^\/skill:([^\s:]+)(?:\s+([\s\S]*))?$/i.exec(text);
    if (skillSlash !== null) {
      try {
        await sendSkillPrompt(ctx, skillSlash[1], (skillSlash[2] ?? '').trim());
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
    const directSupervisor = /^\/supervisor(?:[\s:]([\s\S]*))?$/i.exec(text);
    const dshRequest = dshCommand.exec(text);
    const dshName = dshRequest?.[1].toLowerCase();
    if (directSupervisor || dshName === 'supervisor') {
      if (event.images?.length) {
        ctx.ui.notify('DSH commands do not accept attachments.', 'warning');
        return { handled: true };
      }
      const args = (directSupervisor ? directSupervisor[1] : dshRequest[2])?.trim() ?? '';
      if (/^agents$/iu.test(args) || /^--agent(?:=|\s|$)/u.test(args)) {
        ctx.ui.notify('/supervisor only runs local fan-outs; A2A agents are not supported.', 'warning');
        return { handled: true };
      }
      if (ctx.hasUI) setGuide(ctx.ui, undefined);
      return { text: `/dsh /supervisor${args === '' ? '' : ` ${args}`}` };
    }
    const resumeRequest = /^\/resume(?:[\s:]+([\s\S]*))?$/i.exec(text);
    if (resumeRequest !== null) {
      resumeCommand(ctx, resumeRequest[1] ?? '');
      return { handled: true };
    }
    if (!ALLOW_LOCAL && (text.startsWith('!') || /^\$\$?\s/.test(text))) {
      ctx.ui.notify(LOCAL_DISABLED, 'warning');
      return { handled: true };
    }
    const invocation = /^\/([a-z][\w-]*)(?:[\s:]([\s\S]*))?$/i.exec(text);
    const command = invocation?.[1].toLowerCase();
    if (!ALLOW_SESSION && command === 'copy' && invocation[2]?.trim().toLowerCase() === 'local') {
      ctx.ui.notify('OMP session storage is disabled in dsh-pi.', 'warning');
      return { handled: true };
    }
    if (command && !frontendCommands.has(command)) {
      if (sessionCommands.has(command)) {
        if (ALLOW_SESSION) return;
        refuseSessionChange(event, ctx);
        return { handled: true };
      }
      const dshCommandKnown = readyInfo?.commands?.some(entry => entry.name.toLowerCase() === command) === true;
      if (dshCommandKnown) {
        if (ctx.hasUI) setGuide(ctx.ui, undefined);
        const rest = invocation[2] ? ` ${invocation[2]}` : '';
        return { text: `/dsh /${command}${rest}` };
      }
      ctx.ui.notify(`Unknown dsh-pi command /${command}. Type / for terminal commands or /dsh followed by a space for DSH commands.`, 'warning');
      return { handled: true };
    }
    if ((command === 'dsh' || command === 'dsh-session') && event.images?.length) {
      ctx.ui.notify('DSH commands do not accept attachments.', 'warning');
      return { handled: true };
    }
    if (command === 'dsh' && !dshRequest) {
      ctx.ui.notify(dshUsage, 'warning');
      return { handled: true };
    }
    if (ctx.hasUI) setGuide(ctx.ui, undefined);
    if (command && invocation[1] !== command) return { text: `/${command}${text.slice(invocation[1].length + 1)}` };
  });
  pi.registerCommand('dsh', {
    description: dshUsage,
    handler: args => pi.sendUserMessage(`/dsh${args ? ` ${args}` : ''}`),
  });
  pi.registerCommand('dsh-session', {
    description: 'Show the attached DSH session ID and its resumed history',
    handler: args => pi.sendUserMessage(`/dsh-session${args ? ` ${args}` : ''}`),
  });
}
