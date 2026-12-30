# SDK 接入

[English](SDK.md) | 中文

dsh-pi 基于 DSH 的 SDK 协议同时提供接入的客户端与服务端：

- **服务端**：`dsh-pi sdk` 启动 DSH 自带的 `sdk` stdio JSON-RPC profile，并通过 `bin/sdk.patch.yml` 挂载 dsh-pi 宿主行、SQLite 会话、加密凭据、已保存的供应商目录和共享技能目录。
- **客户端**：包导出 `@deepseek-harness-pi/dsh-pi/sdk` 提供 `DshPiHarness`、`DshPiSession` 与 `DshPiClient`。它负责拉起 `dsh-pi sdk` 子进程、使用 DSH SDK 线协议并回收子进程。

SDK 运行时与交互终端、headless、ACP 共用同一套 DSH 智能体循环。stdout 只承载换行分隔的 JSON-RPC 帧，构建和 profile 诊断写入 stderr。

## 服务端

```sh
dsh-pi sdk                          # 通过 stdio 提供 SDK JSON-RPC
dsh-pi sdk --help                   # 查看 DSH SDK 应用帮助
dsh-pi --profile sdk                # 供 DSH SDK 客户端以 dshBin 方式启动
```

`dsh-pi sdk` 委托给 `dsh --profile sdk`，并在最前面挂载 `bin/sdk.patch.yml`、dsh-pi 已保存的供应商目录，以及调用方传入的 patch。它使用 `dsh-pi data` 显示的同一私有数据目录，因此终端中的会话、加密凭据和默认路由在 SDK 中同样可用。调用方传入的 `DSH_HOME` 不会改变该目录：dsh-pi 启动器自行隔离数据目录。需要完全隔离时，请使用另一份独立的 dsh-pi 安装。

SDK profile 包含 dsh-pi 的 persona、规则与内置技能。可选内置插件按启动器级开关状态在下一次启动时生效；打包的 SDK profile 禁用了 HMR，profile 变更需重启运行时。

## 在 TypeScript / JavaScript 代码中调用 dsh-pi

应用代码无需额外安装 DSH SDK 包，直接导入 dsh-pi 自带的客户端：

```ts
import { DshPiHarness } from '@deepseek-harness-pi/dsh-pi/sdk'

const harness = new DshPiHarness()
try {
  const result = await harness.run('用一句话总结这个仓库。')
  console.log(result.finalResponse)
} finally {
  await harness.close()
}
```

客户端会从自身包定位 dsh-pi 启动器。省略 `provider` 与 `model` 时，它会读取 `dsh-pi data models` 中保存的默认路由，找不到时回退到 `deepseek-official` / `deepseek-flash`。也可以显式指定路由与工作区：

```ts
const harness = new DshPiHarness({
  provider: 'deepseek-official',
  model: 'deepseek-flash',
  cwd: '/absolute/path/to/workspace',
  reasoningEffort: 'high',
  maxTokens: 16_384,
})
```

### 会话、命令、图片与流式通知

```ts
const session = harness.session('review-1')
const first = await session.run('检查失败的测试。', {
  timeZone: 'Asia/Shanghai',
  onNotification: (notification) => {
    if (notification.method === 'session.event') {
      const event = notification.params['event']
      // 在这里转发工具更新或助手增量。
      void event
    }
  },
})
const second = await session.run('/compact')
const cwd = await session.getWorkingDirectory()
await session.wait()
```

`session.run()` 会把文本交给原生命令处理（`/compact`、`/plan`、`/goal`、`/permission <preset>`），把图片块写入运行时附件库，并收集通知直到本次输入结束。`harness.run()` 是在新建或指定会话上执行同一路径：

```ts
const result = await harness.run([
  { type: 'text', text: '描述这张截图。' },
  { type: 'image', data: imageBase64, mimeType: 'image/png' },
], { sessionId: 'review-1' })
```

`session.wait()` 等待已存在的会话及其托管子会话完成，不会发送新输入；底层客户端的对应协议方法是 `client.waitForSession(sessionId)`。

使用 `await harness.resumeSession(sessionId)` 恢复 dsh-pi 已持久化的会话；第二个参数可传 `{ permissionMode: 'workspace-write' }` 在执行前持久化指定的权限预设。新 SDK 会话默认沿用打包的 `danger-full-access` 权限模式，除非运行时环境或 profile 覆盖该默认值。结束时必须关闭或释放 harness，以回收运行时子进程：

```ts
const restored = await harness.resumeSession(savedSessionId)
console.log((await restored.run('基于上次决定继续。')).finalResponse)
await harness.close()
```

### 选择题与审批

`ask_user_question` 通过 `onUserQuestion` 回答。启用 `approvalRequests` 时，可在 harness 选项中直接传入 `onRequest`，或在 `client.start()` 之后、`harness.start()` 之前安装服务端审批请求处理器，并逐次返回 `allowed-once`、`rejected` 或 `cancelled`：

```ts
const harness = new DshPiHarness({
  approvalRequests: true,
  onRequest: async (method, params) => {
    if (method !== 'approval/request') throw new Error(`不支持的请求: ${method}`)
    return { outcome: 'allowed-once' }
  },
  onUserQuestion: async (request, { signal }) => ({
    answers: request.questions.map(question => ({
      id: question.id,
      selected: [question.options?.[0]?.label ?? '继续'],
    })),
  }),
})
await harness.start()
```

没有审批处理器时，需要审批的工具会按 fail-closed 规则返回不可用。请监听 `onUserQuestion` 的 `AbortSignal`，在运行时取消问题或连接关闭时释放宿主工作。

### 底层协议客户端

需要自行管理订阅和会话生命周期时，可直接使用 `DshPiClient`：

```ts
import { DshPiClient } from '@deepseek-harness-pi/dsh-pi/sdk'

const client = new DshPiClient({ requestTimeoutMs: 60_000 })
const subscription = client.subscribeSessionTree('review-1')
try {
  await client.initialize({ cwd: process.cwd(), provider: 'deepseek-official', model: 'deepseek-flash' })
  const messageId = await client.prompt('review-1', [{ type: 'text', text: '检查这个 diff。' }])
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

客户端导出结构化错误：`JsonRpcResponseError`、`RequestTimeoutError`、`SdkProtocolError` 与 `TransportClosedError`。`close()` 可重复调用且关闭后不可复用：它发送协议 `shutdown`、关闭 stdin，并按需升级到 SIGTERM/SIGKILL，直到子进程退出。

仓库内可运行示例为 [`examples/sdk-call.mjs`](../examples/sdk-call.mjs)：

```sh
bun run build
node examples/sdk-call.mjs "总结这个仓库"
```

## 使用 DSH 官方 SDK 客户端

`dsh-pi --profile sdk` 接受 DSH SDK 客户端使用的参数语法，因此也可以把 dsh-pi 作为官方 SDK 客户端的运行时可执行入口。

TypeScript（`@deepseek-ai/dsh-sdk-client`）：

```ts
import { DeepSeekHarness } from '@deepseek-ai/dsh-sdk-client'

const harness = new DeepSeekHarness({
  dshBin: '/absolute/path/to/@deepseek-harness-pi/dsh-pi/bin/dsh-pi',
  provider: 'deepseek-official',
  model: 'deepseek-flash',
  cwd: '/absolute/path/to/workspace',
})
try {
  console.log((await harness.run('总结这个仓库。')).finalResponse)
} finally {
  await harness.close()
}
```

Python（`deepseek-harness-sdk`）：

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
    result = harness.run("总结这个仓库。")
    print(result.final_response)
```

官方客户端在 `initialize` 中选择 provider/model，请传入 dsh-pi 已保存的供应商目录中存在的组合（用 `dsh-pi data models` 查看）。Python SDK 仍要求提供 `dsh_home` 或非空 `DSH_HOME`；dsh-pi 启动后仍使用自己的私有数据目录。POSIX 下需保证 `bin/dsh-pi` 可执行且 `PATH` 中有 Bun。

## 协议与环境细节

- 服务端身份为 `deepseek-harness-sdk-runtime`，与 DSH 自带 SDK 服务端一致。
- 提示输入可传 `timeZone`：`UTC` 或 IANA `Area/Location` 名称；省略时按运行时进程时区采样。
- 可用 `DSH_PI_DSH` 指定另一个兼容的 `dsh` 可执行文件。非交互入口（`headless`、`acp`、`sdk`）会在启动前校验 DSH 版本，不可兼容时直接给出可操作的错误而不是拉起不支持的主机。设置 `DSH_PI_AUTO_UPDATE=0` 可跳过无兼容宿主时的自动 DSH 安装。
- `dsh-pi sdk` 属于非交互入口，不会启动 TUI，也不会执行交互式自更新。

## dsh-pi ADK

应用可以通过 `@deepseek-harness-pi/dsh-pi/adk` 定义智能体。接口借鉴 Google ADK 的 Agent、Runner 和事件流。Runner 通过内置 DshPiHarness 启动 `dsh-pi sdk`，由 DSH 执行模型请求和工具调用。无需安装 Google ADK。

```ts
import { Agent, Runner } from '@deepseek-harness-pi/dsh-pi/adk'

const agent = new Agent({ name: 'reviewer', instruction: '审查代码并标注文件路径。' })
const runner = new Runner({ agent, runtime: { cwd: process.cwd() } })
try {
  const first = await runner.run({ newMessage: '检查当前 Git diff。' })
  console.log(first.finalResponse)
  for await (const event of runner.runAsync({
    sessionId: first.sessionId,
    newMessage: '哪些改动缺少测试？',
  })) {
    if (event.type === 'notification') console.error(event.notification.method)
    else console.log(event.result.finishReason, event.result.finalResponse)
  }
} finally {
  await runner.close()
}
```

- Agent 可选填 provider、model、reasoningEffort、maxTokens。默认沿用 SDK 路由。instruction 每轮作为用户消息的首个文本块写入历史，没有系统指令权限。为避免误触命令，instruction 不能以斜杠开头。输入的首个文本块以斜杠开头时原样交给 DSH，包含以斜杠开头的路径。
- newMessage 接受文本或 SDK 内容块数组。省略 sessionId 时新建会话。跨进程续接时，先调用 `await runner.resumeSession(savedId)`，再传入该 sessionId。需要兼容的 DSH 和已启用的持久化插件。
- runAsync 依次提供会话树通知和一次 final。检查 finishReason 判断运行结果。协议异常会抛出。提前退出遍历只停止消费，运行仍会继续。
- runtime 支持 SDK 启动配置、补丁和 onUserQuestion。审批处理器通过 runner.harness.client 按上文 SDK 流程注册。默认权限沿用 SDK 的 danger-full-access，处理不可信输入前请显式配置隔离。

从源码构建后运行 `bun examples/adk-call.mjs "检查当前改动"`。

### Agent Build 模式

```sh
dsh-pi agent build "修复解析器的空输入处理，并补充回归测试"
```

在目标工作区运行。LangGraph 依次执行 plan、implement、verify。每个节点通过 OpenAI Agents SDK 的 `Agent.create()` 构建独立 Agent，自定义模型适配器通过 `runner.run()` 在同一个 dsh-pi 会话中执行一步。会话历史传递上下文，模型选择和工具权限沿用 DSH。构建器关闭 OpenAI SDK 追踪，无需另配 OpenAI 密钥。实际使用的 DSH 模型仍需相应凭据。

命令行将步骤进度和会话 ID 写入 stderr，将最后一步的答复写入 stdout。执行异常、非 completed、空答复或以 `[BLOCKED]` 开头的答复会中止流程并返回非零退出码。中止会保留已经写入的文件。步骤完成依赖模型报告，不能替代独立的 CI 检查。默认 SDK 权限为 danger-full-access，规划阶段的只读要求属于提示指令。运行前确认工作区和权限。

ADK 可自定义有序步骤，省略 steps 即使用默认三步。onNotification 可用于实时观察 DSH 事件。多个步骤复用同一会话，已保存的会话先用 resumeSession 恢复。

```ts
import { Agent, Runner } from '@deepseek-harness-pi/dsh-pi/adk'

const runner = new Runner({ agent: new Agent({ name: 'builder' }) })
try {
  const result = await runner.build({
    task: '修复解析器的空输入处理',
    steps: [
      { name: 'fix', instruction: '复现问题并实施最小修复。' },
      { name: 'test', instruction: '补充并运行回归测试，报告结果。' },
    ],
    onStep: step => console.error(step.name, step.sessionId),
  })
  console.log(result.finalResponse)
} finally {
  await runner.close()
}
```

构建模式按需加载包内声明的可选依赖。安装时若跳过 optionalDependencies，需重新安装这些依赖。此模式独立于通用技能库中的 langgraph-adk。
