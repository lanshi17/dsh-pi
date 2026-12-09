import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { dshInvocation } from '../bin/dsh-child.mjs';
import { isTurnUsage } from './dsh-usage.mjs';

const READY_TIMEOUT_MS = 30_000;
const CANCEL_TIMEOUT_MS = 3_000;
const CLOSE_TIMEOUT_MS = 5_500;
const FAILED_CLOSE_TIMEOUT_MS = 1_000;

const METADATA_REPLIES = new Map([
  ['models', 'models'], ['skills', 'skills'], ['skill', 'skill-content'],
  ['sessions', 'sessions'], ['preview', 'preview'], ['select-model', 'model-selected'],
]);
const METADATA_RESPONSE_TYPES = new Set(METADATA_REPLIES.values());

export function describeError(error) {
  return error instanceof Error ? error.message : String(error);
}

function withAbort(wait, signal) {
  if (!signal) return wait;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    wait.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

function protocolError(message) {
  return new Error(`DSH bridge protocol error: ${message}`);
}

export class DshTransport {
  #child;
  #ready = Promise.withResolvers();
  #closed = Promise.withResolvers();
  #hello;
  #readyTimer;
  #killTimer;
  #failure;
  #closing = false;
  #active;
  #pending = new Map();

  constructor() {
    const patch = process.env.DSH_PI_OMP_PATCH;
    if (!patch) throw new Error('DSH_PI_OMP_PATCH is not set; start this extension through dsh-pi');
    const { command, args, env } = dshInvocation(['--profile', process.env.DSH_PI_PROFILE || 'dsh-pi', '--patch', patch]);
    this.#child = spawn(command, args, {
      env,
      stdio: ['pipe', 'pipe', 'inherit'],
      shell: false,
    });
    // Early startup failures are also delivered to later request/ready callers.
    void this.#ready.promise.catch(() => {});
    this.#readyTimer = setTimeout(() => this.#fail(new Error('Timed out waiting for DSH bridge readiness')), READY_TIMEOUT_MS);
    this.#readyTimer.unref();
    const lines = createInterface({ input: this.#child.stdout, crlfDelay: Infinity });
    lines.on('line', line => {
      if (this.#closing || this.#failure || !line) return;
      try {
        this.#receive(JSON.parse(line));
      } catch (error) {
        this.#fail(protocolError(describeError(error)));
      }
    });
    lines.on('error', error => this.#fail(new Error(`DSH stdout failed: ${describeError(error)}`)));
    this.#child.stdin.on('error', error => this.#fail(new Error(`DSH stdin failed: ${describeError(error)}`)));
    this.#child.once('error', error => this.#fail(new Error(`Could not start DSH: ${describeError(error)}`)));
    this.#child.once('close', (code, signal) => {
      clearTimeout(this.#killTimer);
      this.#closed.resolve();
      if (!this.#closing) this.#fail(new Error(`DSH bridge exited (${signal ?? `status ${code}`})`), false);
    });
  }

  async ready(signal) {
    if (this.#failure) throw this.#failure;
    if (this.#closing) throw new Error('DSH bridge is closed');
    return await withAbort(this.#ready.promise, signal);
  }

  async request(packet, { signal, onUpdate, onQuestion }) {
    const reply = METADATA_REPLIES.get(packet.type);
    const exclusive = reply === undefined || packet.type === 'select-model';
    await this.ready(signal);
    if (exclusive && this.#active?.cancelled) await withAbort(this.#active.result.promise.catch(() => {}), signal);
    signal?.throwIfAborted();
    if (this.#failure) throw this.#failure;
    if (this.#closing) throw new Error('DSH bridge is closed');
    if (exclusive && this.#active) throw new Error('DSH is still processing another request');
    const id = randomUUID();
    const result = Promise.withResolvers();
    const active = { id, result, reply, onUpdate, onQuestion };
    this.#pending.set(id, active);
    if (exclusive) this.#active = active;
    if (reply !== undefined) {
      // The host does not cancel metadata work: stop waiting, but consume its reply.
      this.#send({ ...packet, id });
      return await withAbort(result.promise, signal);
    }
    const cancel = () => {
      active.cancelled = true;
      this.#dismissDialog(active);
      this.#send({ type: 'cancel', id });
      active.cancelTimer = setTimeout(() => {
        this.#fail(new Error('DSH did not acknowledge cancellation; the bridge was closed'));
      }, CANCEL_TIMEOUT_MS);
      active.cancelTimer.unref();
    };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      this.#send({ ...packet, id });
      return await result.promise;
    } finally {
      signal?.removeEventListener('abort', cancel);
      clearTimeout(active.cancelTimer);
    }
  }

  /** Read the host's advertised routes and durable selection. */
  async models(signal) {
    const packet = await this.request({ type: 'models' }, { signal });
    if (packet?.type !== 'models') throw protocolError('expected a model catalog');
    return packet;
  }

  /** Ask the host to record and persist one exact route. */
  async selectModel(provider, model, reasoningEffort, signal) {
    const packet = await this.request({
      type: 'select-model', provider, model,
      ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
    }, { signal });
    if (packet?.type !== 'model-selected') throw protocolError('expected a model selection');
    return packet;
  }

  /** Read the host skill registry's user-invocable catalog. */
  async skills(signal) {
    const packet = await this.request({ type: 'skills' }, { signal });
    if (packet?.type !== 'skills') throw protocolError('expected a skill catalog');
    return packet;
  }

  /** Load one user-invocable skill's rendered model-facing body. */
  async skill(name, signal) {
    const packet = await this.request({ type: 'skill', name }, { signal });
    if (packet?.type !== 'skill-content') throw protocolError('expected skill content');
    return packet;
  }

  /** Read the host's persisted sessions, newest activity first. */
  async sessions(signal) {
    const packet = await this.request({ type: 'sessions' }, { signal });
    if (packet?.type !== 'sessions') throw protocolError('expected a session list');
    return packet;
  }

  /** Read the newest lines of one persisted session, for the picker's preview. */
  async preview(sessionId, signal) {
    const packet = await this.request({ type: 'preview', sessionId }, { signal });
    if (packet?.type !== 'preview') throw protocolError('expected a session preview');
    return packet;
  }

  async close() {
    if (this.#closing) return await this.#closed.promise;
    this.#closing = true;
    clearTimeout(this.#readyTimer);
    const error = new Error('DSH bridge is closed');
    this.#ready.reject(error);
    this.#rejectPending(error);
    if (this.#child.exitCode === null && this.#child.signalCode === null && this.#child.pid !== undefined) {
      if (!this.#failure) {
        this.#child.stdin.end('{"type":"close"}\n');
        this.#scheduleKill(CLOSE_TIMEOUT_MS);
      }
    }
    await this.#closed.promise;
  }

  #send(packet) {
    try {
      this.#child.stdin.write(`${JSON.stringify(packet)}\n`);
    } catch (error) {
      this.#fail(new Error(`Could not write to DSH: ${describeError(error)}`));
    }
  }

  #fail(error, terminate = true) {
    if (this.#closing || this.#failure) return;
    this.#failure = error;
    clearTimeout(this.#readyTimer);
    this.#ready.reject(error);
    this.#rejectPending(error);
    if (terminate && this.#child.pid !== undefined) {
      this.#child.stdin.destroy();
      this.#child.kill();
      this.#scheduleKill(FAILED_CLOSE_TIMEOUT_MS);
    }
  }

  #scheduleKill(timeout) {
    this.#killTimer = setTimeout(() => {
      this.#child.kill('SIGKILL');
      this.#child.stdout.destroy();
      this.#child.stdin.destroy();
    }, timeout);
    this.#killTimer.unref();
  }

  #rejectPending(error) {
    for (const active of this.#pending.values()) {
      this.#dismissDialog(active);
      active.result.reject(error);
    }
    this.#pending.clear();
    this.#active = undefined;
  }

  #settle(error, packet) {
    const active = this.#pending.get(packet.id);
    this.#pending.delete(packet.id);
    if (this.#active === active) this.#active = undefined;
    this.#dismissDialog(active);
    if (error) active.result.reject(error);
    else active.result.resolve(packet);
  }

  #receive(packet) {
    if (!packet || typeof packet.type !== 'string') throw new Error('missing packet type');
    if (packet.type === 'ready') {
      if (this.#hello || typeof packet.sessionId !== 'string' || !packet.sessionId ||
          (packet.model !== undefined && typeof packet.model !== 'string') ||
          (packet.providers !== undefined && (!Array.isArray(packet.providers) || packet.providers.some(id => typeof id !== 'string'))) ||
          (packet.commands !== undefined && (!Array.isArray(packet.commands) || !packet.commands.every(command =>
            command && typeof command.name === 'string' && /^\S+$/.test(command.name) && typeof command.description === 'string'))) ||
          (packet.contextWindow !== undefined && (typeof packet.contextWindow !== 'number' || !(packet.contextWindow > 0))) ||
          (packet.maxTokens !== undefined && (typeof packet.maxTokens !== 'number' || !(packet.maxTokens > 0))) ||
          (packet.auth !== undefined && (!packet.auth || typeof packet.auth.configured !== 'boolean' ||
            typeof packet.auth.reference !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(packet.auth.reference))) ||
          (packet.history !== undefined && (!Array.isArray(packet.history) || !packet.history.every(message =>
            message && (message.role === 'user' || message.role === 'assistant') && typeof message.text === 'string')))) {
        throw new Error('invalid ready packet');
      }
      this.#hello = packet;
      clearTimeout(this.#readyTimer);
      this.#ready.resolve(packet);
      return;
    }
    if (packet.type === 'error') {
      if (typeof packet.message !== 'string' || !packet.message) throw new Error('invalid error message');
      const error = new Error(packet.message);
      if (packet.id === undefined) {
        this.#fail(error);
        return;
      }
      if (!this.#pending.has(packet.id)) throw new Error('error for an unknown request');
      this.#settle(error, packet);
      return;
    }
    const active = this.#pending.get(packet.id);
    if (!active) throw new Error('response for an unknown request');
    if (active.reply === undefined ? METADATA_RESPONSE_TYPES.has(packet.type) : active.reply !== packet.type) {
      throw new Error(`unexpected ${packet.type} response`);
    }
    switch (packet.type) {
      case 'models':
        if (!Array.isArray(packet.models) || !packet.models.every(model =>
          model && typeof model.provider === 'string' && model.provider &&
          typeof model.model === 'string' && model.model &&
          typeof model.name === 'string' &&
          (model.description === undefined || typeof model.description === 'string') &&
          (model.contextWindow === undefined || typeof model.contextWindow === 'number') &&
          (model.reasoningEfforts === undefined || (Array.isArray(model.reasoningEfforts) && model.reasoningEfforts.every(effort =>
            effort && typeof effort.id === 'string' && typeof effort.name === 'string'))) &&
          (model.defaultReasoningEffort === undefined || typeof model.defaultReasoningEffort === 'string'))) {
          throw new Error('invalid model catalog');
        }
        if (packet.current !== undefined && (typeof packet.current !== 'object' || packet.current === null ||
          typeof packet.current.provider !== 'string' || typeof packet.current.model !== 'string' ||
          (packet.current.reasoningEffort !== undefined && typeof packet.current.reasoningEffort !== 'string'))) {
          throw new Error('invalid current model');
        }
        this.#settle(undefined, packet);
        return;
      case 'model-selected':
        if (typeof packet.selection !== 'object' || packet.selection === null ||
          typeof packet.selection.provider !== 'string' || typeof packet.selection.model !== 'string' ||
          (packet.selection.reasoningEffort !== undefined && typeof packet.selection.reasoningEffort !== 'string') ||
          typeof packet.name !== 'string' ||
          (packet.reasoningEffortName !== undefined && typeof packet.reasoningEffortName !== 'string') ||
          (packet.warning !== undefined && typeof packet.warning !== 'string') ||
          (packet.contextWindow !== undefined && (typeof packet.contextWindow !== 'number' || !(packet.contextWindow > 0))) ||
          (packet.maxTokens !== undefined && (typeof packet.maxTokens !== 'number' || !(packet.maxTokens > 0)))) {
          throw new Error('invalid model selection');
        }
        this.#settle(undefined, packet);
        return;
      case 'sessions':
        if (typeof packet.complete !== 'boolean' || !Array.isArray(packet.sessions) || !packet.sessions.every(session =>
          session && typeof session.id === 'string' && session.id &&
          (session.title === undefined || typeof session.title === 'string') &&
          (session.cwd === undefined || typeof session.cwd === 'string') &&
          typeof session.updatedAt === 'number' && Number.isFinite(session.updatedAt))) {
          throw new Error('invalid session list');
        }
        this.#settle(undefined, packet);
        return;
      case 'preview':
        if (typeof packet.sessionId !== 'string' || !packet.sessionId || !Array.isArray(packet.lines)
          || !packet.lines.every(line => typeof line === 'string')) {
          throw new Error('invalid session preview');
        }
        this.#settle(undefined, packet);
        return;
      case 'skills':
        if (typeof packet.complete !== 'boolean' || !Array.isArray(packet.skills) || !packet.skills.every(skill =>
          skill && typeof skill.name === 'string' && skill.name &&
          typeof skill.description === 'string' &&
          typeof skill.source === 'string' &&
          typeof skill.provider === 'string' &&
          (skill.path === undefined || typeof skill.path === 'string'))) {
          throw new Error('invalid skill catalog');
        }
        this.#settle(undefined, packet);
        return;
      case 'skill-content':
        if (typeof packet.name !== 'string' || !packet.name || typeof packet.content !== 'string' || !packet.content) {
          throw new Error('invalid skill content');
        }
        this.#settle(undefined, packet);
        return;
      case 'text':
      case 'thinking':
        if (typeof packet.text !== 'string') throw new Error(`invalid ${packet.type} delta`);
        break;
      case 'tool':
        if (typeof packet.name !== 'string' || !['start', 'done', 'error'].includes(packet.status)) {
          throw new Error('invalid tool status');
        }
        break;
      case 'command-progress':
        if (typeof packet.key !== 'string' || !packet.key || typeof packet.text !== 'string') {
          throw new Error('invalid command progress');
        }
        break;
      case 'question':
        if (typeof packet.title !== 'string' || typeof packet.questionId !== 'string' || !packet.questionId ||
            !Array.isArray(packet.options) || !packet.options.every(option => typeof option === 'string')) {
          throw new Error('invalid question');
        }
        if (active.dialog) throw new Error('overlapping questions');
        if (!active.cancelled) {
          const dialog = { id: packet.questionId, controller: new AbortController() };
          active.dialog = dialog;
          void this.#answer(active, packet, dialog);
        }
        return;
      case 'question-withdrawn':
        if (typeof packet.questionId !== 'string' || !packet.questionId) throw new Error('invalid question withdrawal');
        if (active.dialog?.id === packet.questionId) this.#dismissDialog(active);
        return;
      case 'done':
        if (!['completed', 'cancelled'].includes(packet.reason) ||
            (packet.text !== undefined && typeof packet.text !== 'string') ||
            (packet.usage !== undefined && !isTurnUsage(packet.usage))) throw new Error('invalid completion');
        if (active.dialog) throw new Error('completion with an unanswered question');
        this.#settle(undefined, packet);
        return;
      default:
        throw new Error(`unknown packet type ${packet.type}`);
    }
    if (!active.cancelled) active.onUpdate(packet);
  }

  #dismissDialog(active) {
    const dialog = active.dialog;
    active.dialog = undefined;
    dialog?.controller.abort();
  }

  async #answer(active, packet, dialog) {
    let value = null;
    try {
      value = await active.onQuestion(packet, dialog.controller.signal) ?? null;
    } catch {
      // A UI failure must never turn into approval.
    }
    if (active.dialog !== dialog) return;
    active.dialog = undefined;
    this.#send({ type: 'answer', id: active.id, questionId: dialog.id, value });
  }
}
