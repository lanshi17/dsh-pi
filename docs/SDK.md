# SDK Integration

English | [中文](SDK.zh-CN.md)

dsh-pi exposes DSH's SDK face in both directions:

- **Server** — `dsh-pi sdk` serves DSH's built-in `sdk` stdio JSON-RPC profile with the dsh-pi host row, SQLite sessions, encrypted credentials, saved provider catalog and shared skill roots mounted through `bin/sdk.patch.yml`.
- **Client** — the `@deepseek-harness-pi/dsh-pi/sdk` package export provides `DshPiHarness`, `DshPiSession` and `DshPiClient`. It spawns `dsh-pi sdk`, speaks the DSH SDK wire protocol, and owns the runtime subprocess.

The SDK runtime shares one DSH agent loop with the TUI, headless and ACP surfaces. Stdout carries only newline-delimited JSON-RPC frames; build and profile diagnostics go to stderr.

## Server

```sh
dsh-pi sdk                          # serve SDK JSON-RPC over stdio
dsh-pi sdk --help                   # DSH SDK app help
dsh-pi --profile sdk                # same surface for DSH SDK dshBin launches
```

`dsh-pi sdk` delegates to `dsh --profile sdk` and prepends `bin/sdk.patch.yml`, the saved `dsh-pi` provider catalog, and any caller patches. It uses the same private data directory reported by `dsh-pi data`, so sessions, encrypted credentials and saved routes are shared with the terminal. `DSH_HOME` supplied by the caller does not redirect that directory: dsh-pi's launcher owns and isolates its data home. Start a second dsh-pi installation for an isolated store.

The SDK profile includes the dsh-pi persona, rules and bundled skills. Optional built-in plugins follow the launcher-wide enablement state on the next launch. Profile changes require a restart because the shipped SDK profile disables HMR.

## Call dsh-pi from TypeScript or JavaScript

Use the bundled client when application code should drive dsh-pi without adding a separate SDK package:

```ts
import { DshPiHarness } from '@deepseek-harness-pi/dsh-pi/sdk'

const harness = new DshPiHarness()
try {
  const result = await harness.run('Summarize this repository in one sentence.')
  console.log(result.finalResponse)
} finally {
  await harness.close()
}
```

The client resolves the dsh-pi launcher from its own package. When `provider` and `model` are omitted, it reads the saved default route from `dsh-pi data models` and falls back to `deepseek-official` / `deepseek-flash`. Pass both explicitly to select another route:

```ts
const harness = new DshPiHarness({
  provider: 'deepseek-official',
  model: 'deepseek-flash',
  cwd: '/absolute/path/to/workspace',
  reasoningEffort: 'high',
  maxTokens: 16_384,
})
```

### Sessions, commands, images and streaming

```ts
const session = harness.session('review-1')
const first = await session.run('Inspect the failing tests.', {
  timeZone: 'Asia/Shanghai',
  onNotification: (notification) => {
    if (notification.method === 'session.event') {
      const event = notification.params['event']
      // Stream tool updates or assistant deltas here.
      void event
    }
  },
})
const second = await session.run('/compact')
const cwd = await session.getWorkingDirectory()
await session.wait()
```

`session.run()` routes text through native command handling (`/compact`, `/plan`, `/goal`, `/permission <preset>`), sends image blocks through the runtime attachment store, and collects notifications until the input settles. `harness.run()` is the same path on a fresh or named session:

```ts
const result = await harness.run([
  { type: 'text', text: 'Describe this screenshot.' },
  { type: 'image', data: imageBase64, mimeType: 'image/png' },
], { sessionId: 'review-1' })
```

`session.wait()` waits for an existing session and its managed descendants without sending input; the low-level client exposes the same protocol call as `client.waitForSession(sessionId)`.

Restore a persisted dsh-pi session with `await harness.resumeSession(sessionId)`; pass `{ permissionMode: 'workspace-write' }` to persist a configured preset before execution. Fresh SDK sessions follow the shipped `danger-full-access` default unless the runtime environment or profile overrides it. Closing or disposing the harness is required so the runtime subprocess is reaped:

```ts
const restored = await harness.resumeSession(savedSessionId)
console.log((await restored.run('Continue from the last decision.')).finalResponse)
await harness.close()
```

### Questions and approvals

Provide `onUserQuestion` for `ask_user_question`. When `approvalRequests` is enabled, pass `onRequest` in the harness options or install one handler after `client.start()` and before `harness.start()`; grant one operation at a time with `allowed-once`, `rejected` or `cancelled`:

```ts
const harness = new DshPiHarness({
  approvalRequests: true,
  onRequest: async (method, params) => {
    if (method !== 'approval/request') throw new Error(`Unsupported request: ${method}`)
    return { outcome: 'allowed-once' }
  },
  onUserQuestion: async (request, { signal }) => ({
    answers: request.questions.map(question => ({
      id: question.id,
      selected: [question.options?.[0]?.label ?? 'Continue'],
    })),
  }),
})
await harness.start()
```

Without an approval handler, approval-required tools fail closed as unavailable. Observe the user-question `AbortSignal` to release host work when the runtime cancels or closes the question.

### Low-level client

`DshPiClient` exposes the protocol directly for callers that manage subscription and session lifecycles:

```ts
import { DshPiClient } from '@deepseek-harness-pi/dsh-pi/sdk'

const client = new DshPiClient({ requestTimeoutMs: 60_000 })
const subscription = client.subscribeSessionTree('review-1')
try {
  await client.initialize({ cwd: process.cwd(), provider: 'deepseek-official', model: 'deepseek-flash' })
  const messageId = await client.prompt('review-1', [{ type: 'text', text: 'Check the diff.' }])
  for (;;) {
    const notification = await subscription.next()
    if (notification.method === 'session.status'
      && notification.params['sessionId'] === 'review-1'
      && notification.params['status'] === 'idle') break
  }
  void messageId
  console.log(await client.getWorkingDirectory('review-1'))
} finally {
  subscription.close()
  await client.close()
}
```

The client exports typed failures: `JsonRpcResponseError`, `RequestTimeoutError`, `SdkProtocolError` and `TransportClosedError`. `close()` is idempotent and terminal: it sends protocol `shutdown`, closes stdin, and escalates SIGTERM/SIGKILL until the child exits.

The runnable example is [`examples/sdk-call.mjs`](../examples/sdk-call.mjs):

```sh
bun run build
node examples/sdk-call.mjs "Summarize this repository"
```

## Use DSH's official SDK clients

`dsh-pi --profile sdk` accepts the argv grammar used by DSH SDK clients, so DSH's official clients can use dsh-pi as their runtime executable.

TypeScript (`@deepseek-ai/dsh-sdk-client`):

```ts
import { DeepSeekHarness } from '@deepseek-ai/dsh-sdk-client'

const harness = new DeepSeekHarness({
  dshBin: '/absolute/path/to/@deepseek-harness-pi/dsh-pi/bin/dsh-pi',
  provider: 'deepseek-official',
  model: 'deepseek-flash',
  cwd: '/absolute/path/to/workspace',
})
try {
  console.log((await harness.run('Summarize this repository.')).finalResponse)
} finally {
  await harness.close()
}
```

Python (`deepseek-harness-sdk`):

```python
from deepseek_harness import DeepSeekHarness

with DeepSeekHarness(
    provider="deepseek-official",
    model="deepseek-flash",
    cwd="/absolute/path/to/workspace",
    dsh_bin="/absolute/path/to/@deepseek-harness-pi/dsh-pi/bin/dsh-pi",
    dsh_home="/tmp/dsh-pi-sdk-home",
    profile="sdk",
) as harness:
    result = harness.run("Summarize this repository.")
    print(result.final_response)
```

The official clients pass their selected provider/model in `initialize`; choose values present in the dsh-pi saved provider catalog (`dsh-pi data models`). The Python SDK still requires `dsh_home` or non-empty `DSH_HOME`; dsh-pi launches its own private data directory regardless of that value. On POSIX, `bin/dsh-pi` must be executable and Bun must be on `PATH`.

## Protocol and environment details

- The server identity is `deepseek-harness-sdk-runtime`, matching DSH's SDK server.
- `timeZone` accepts UTC or an IANA `Area/Location` name for prompt inputs; omitted values sample the runtime process zone.
- Set `DSH_PI_DSH` to choose another compatible `dsh` executable. Non-interactive surfaces (`headless`, `acp`, `sdk`) validate the DSH version before spawning and fail with an actionable error instead of launching an unsupported host. Set `DSH_PI_AUTO_UPDATE=0` to skip automatic managed DSH installation when no compatible host is available.
- `dsh-pi sdk` is a non-interactive surface and never runs the TUI or interactive self-update.

## dsh-pi ADK

The TypeScript and JavaScript entry point borrows the Agent, Runner and event stream pattern from Google ADK. Each Runner owns a DshPiHarness that starts `dsh-pi sdk`. DSH runs the model and tools. No Google dependency is required.

```ts
import { Agent, Runner } from '@deepseek-harness-pi/dsh-pi/adk'

const agent = new Agent({ name: 'reviewer', instruction: 'Review code and cite file paths.' })
const runner = new Runner({ agent })
try {
  const first = await runner.run({ newMessage: 'Review the current Git diff.' })
  console.log(first.finalResponse)
  for await (const event of runner.runAsync({
    sessionId: first.sessionId,
    newMessage: 'Which changes need tests?',
  })) {
    if (event.type === 'notification') console.error(event.notification.method)
    else console.log(event.result.finishReason, event.result.finalResponse)
  }
} finally {
  await runner.close()
}
```

- Agent accepts provider, model, reasoningEffort and maxTokens with SDK defaults. The instruction enters history as a user text block on each turn and has no system privileges. Instructions cannot start with a slash because DSH could interpret them as commands. Inputs whose first text starts with a slash pass through unchanged, including absolute paths.
- Pass text or SDK content blocks as newMessage. Omit sessionId for a fresh session. Across processes, call `await runner.resumeSession(savedId)` before reusing the ID. This requires a compatible DSH with persistence enabled.
- runAsync yields ordered session-tree notifications followed by one final result. Check finishReason for the outcome. Protocol failures throw. Leaving the iterator early stops consumption while execution continues.
- Pass SDK launch options, patches and onUserQuestion through runtime. Register approvals on runner.harness.client as described above. The SDK defaults to danger-full-access. Configure isolation before accepting untrusted inputs.

After building, try `bun examples/adk-call.mjs "Review the current diff"`.

### Agent Build mode

Run `dsh-pi agent build "Fix empty parser inputs and add regression tests"` in the target workspace. LangGraph runs plan, implement and verify in order. Each node builds an OpenAI Agents SDK agent with `Agent.create()`. Its custom model delegates one turn to the ADK runner. All turns use one DSH session, including the saved model route, tools and permissions. OpenAI SDK tracing is disabled. Only the configured DSH provider needs credentials.

Use `await runner.build({ task, onStep, onNotification })` with an ADK Runner. Supply `steps: [{ name, instruction }, ...]` to replace the default sequence. Each step returns its name, sessionId and finalResponse. Resume persisted sessions before passing their ID. Build mode loads the package's optional dependencies on demand and works independently of the shared langgraph-adk skill.

The CLI prints progress and session ID to stderr and the last response to stdout. Exceptions, non-completed turns, empty responses and replies starting with `[BLOCKED]` stop execution with a nonzero exit code. Changes made so far remain on disk. Completion relies on the agent's report. Run independent CI checks for acceptance. SDK permissions default to danger-full-access, and the planning step's read-only instruction is prompt guidance.
