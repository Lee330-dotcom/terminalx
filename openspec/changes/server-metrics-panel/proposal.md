## Why

`docs/feature-requirements.md` 的 A5（P1，M2 里程碑收尾项）要求连接会话侧栏展示实时资源图表（CPU、内存、磁盘、网络 IO），默认 5s 刷新可调，对标 FinalShell / WindTerm / Termalin live stats——这是运维粘性最高的功能之一。

现状缺口：应用只提供终端、SFTP、隧道与 AI/MCP，用户登录服务器后仍要另开窗口敲 `top` / `df` / `iftop` 观察资源，切走窗口就丢失上下文。目标机不要求安装 agent，采集必须走已有 SSH 连接 + Linux `/proc`。

## What Changes

- **主进程采集服务**：新增 `src/main/ssh/metricsService.ts`。沿现有 SSH 连接按需 `exec` 一条固定只读命令（`/proc/stat`、`/proc/meminfo`、`/proc/net/dev`、`df -kP /`），解析为 CPU 使用率、内存用量、根分区用量、网卡收发速率；默认 5s 轮询、可调（面板内 2s/5s/10s/30s 四档）。输出经 `truncateExecOutput` 截断预算解析，单次超时 8s，遇到执行中采样自动跳过（不叠加通道）。
- **事件推送**：采样结果与采集状态（running / stopped / error）经新 IPC 事件 `ev:metrics` 广播到渲染层；每个连接独立轮询，切换连接时旧连接停止。
- **监控面板**：右侧可调宽面板 `MetricsPanel.vue`，跟随当前焦点窗格的 SSH 连接；4 项指标各一张轻量 SVG 折线图（近 60 个采样点）+ 当前值/总量文本；采集失败静默降级为面板内错误提示与重试按钮，不影响终端会话。
- **入口**：标签工具栏在已连接 SSH 窗格旁新增「监控」入口（与 AI 摘要同区），本地终端不显示。
- **范围界定**：本变更**不**引入 ECharts 等大依赖（自绘 SVG sparkline）；**不**做历史数据持久化（仅内存近 60 点）；**不**采集非根分区与非 Linux 主机（macOS/Windows 主机面板提示不支持）；**不**经 `commandPolicy` 审批（固定只读命令，不接受任何外部输入，与 SFTP 列表操作同层级）。

## Capabilities

### New Capabilities
- `server-metrics-panel`: 已连接 SSH 会话的资源监控面板——CPU/内存/磁盘/网络四类指标近实时折线图，刷新频率可调，采集失败静默降级。

### Modified Capabilities
（无：不改动既有终端 / SFTP / AI / MCP 行为。）

## Impact

- **主进程**
  - 新增 `src/main/ssh/metricsService.ts`：轮询调度、命令输出解析、增量速率计算、事件发射
  - 修改 `src/main/appContext.ts`：装配 `MetricsService`
  - 修改 `src/main/ipc.ts`：新增 `metricsStart` / `metricsStop` 通道
- **共享类型**
  - `src/shared/types.ts`：`MetricsSample`、`MetricsEvent`、新 IPC 通道与 `RendererApi` 方法
- **渲染层**
  - 新增 `src/renderer/src/stores/metrics.ts`：面板状态、采样历史、事件订阅
  - 新增 `src/renderer/src/components/MetricsPanel.vue`、`src/renderer/src/components/MetricsChart.vue`
  - 修改 `src/renderer/src/App.vue`：面板 + 拖拽调宽 + 标签工具栏入口
  - 修改 `src/renderer/src/i18n.ts`：中英文案
- **测试**
  - 新增 `src/main/ssh/__tests__/metricsService.test.ts`：解析、速率计算、轮询状态机（Vitest 假时钟）
