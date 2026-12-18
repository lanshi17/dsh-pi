# 03 研究依据与适用边界

[蜂群目录](../README.md) · 上一章：[宿主架构](architecture.md) · 下一章：[调度与背压](../runtime/scheduling.md)

这些资料帮助选择实验方向。论文中的智能体数量、加速比和错误率不能直接作为本项目的容量或性能承诺。

## 论文与研究报告

| 来源 | 借鉴的机制 | 本项目需要单独验证的部分 |
|---|---|---|
| [Very Large-Scale Multi-Agent Simulation in AgentScope](https://arxiv.org/abs/2407.17789) | Actor 状态和消息分离，跨设备调度与集中观测 | 模拟任务不同于有文件写入、编译和权限交互的编码任务。先验证单机有界消息和状态释放 |
| [AIOS: LLM Agent Operating System](https://arxiv.org/abs/2403.16971) | 将模型调用、上下文和工具资源管理与任务意图解耦 | 用宿主扩展而非新内核。检查能否在不打断工具事件配对的前提下休眠 |
| [Towards a Science of Scaling Agent Systems](https://arxiv.org/abs/2512.08296) · [研究团队解读](https://research.google/blog/towards-a-science-of-scaling-agent-systems-when-and-why-agent-systems-work/) | 对比独立、集中、分散等结构；任务依赖和工具密度影响收益 | 以直接执行为基线，分别测独立审查和串行重构，不能只统计启动数量 |
| [Efficient LLM Serving for Agentic Workflows: A Data Systems Perspective](https://arxiv.org/abs/2603.16104) | Helium 将相互依赖的模型调用当成查询计划，利用重叠输入 | 客户端可复用授权文件快照；第三方模型的 KV 缓存不由本地宿主管理。分别测本地内存与计费 Token |

## 工程参考

- [Microsoft Orleans：Grain placement](https://learn.microsoft.com/en-us/dotnet/orleans/grains/grain-placement)：借鉴逻辑身份与物理激活分离；不假设 DSH 已经支持任意指令处的进程快照。
- [Ray：限制待处理任务](https://docs.ray.io/en/latest/ray-core/patterns/limit-pending-tasks.html)：提交速度超过处理速度时给生产方施加背压。等待队列容量和并行执行容量分别限制。
- [Node.js：process.memoryUsage](https://nodejs.org/api/process.html#processmemoryusage)：区分 JavaScript 堆、外部内存和进程 RSS。不能仅靠主进程堆推断整个工具树的成本。
- [Linux cgroup v2](https://docs.kernel.org/admin-guide/cgroup-v2.html) 和 [systemd.resource-control](https://man7.org/linux/man-pages/man5/systemd.resource-control.5.html)：内存节流和硬上限用途不同；命中硬上限时进程可能被杀，必须单独验证恢复。

## 可证伪的假设

1. 固定活跃数，只增加等待任务数时，内存增长主要来自小型任务描述，不来自每个任务一份运行上下文。若出现后者，先查队列是否捕获了 Agent 对象。
2. 文件快照能减少重复读取，但未必降低第三方模型的计费输入。若只节省磁盘读取，不宣称节省 Token。
3. 在独立任务组中，受控并行能缩短完成时间；若同样验收质量下时间和成本均上升，保留直接执行路径。实验方法见[基准与验收](../operations/validation.md)。
