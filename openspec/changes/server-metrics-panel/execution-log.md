# 执行日志（execution-log.md）

## 2026-12-14

- 创建 change `server-metrics-panel`（proposal / design / tasks / specs），`openspec validate --strict` 通过。
- 实现：
  - 共享类型：`MetricsSample`、`MetricsStatus`、`MetricsEvent`；新增 IPC `metricsStart` / `metricsStop` / `evMetrics` 与 `RendererApi` 方法。
  - 主进程：新增 `src/main/ssh/metricsService.ts`——固定只读采集命令（`/proc/stat`、`/proc/meminfo`、`/proc/net/dev`、`df -kP /`）、四段解析（缺段返回 null）、CPU/网络增量速率、每连接轮询（默认 5s，钳制 2s–60s，busy 防重入，8s 超时）、失败即停并广播 error；输出经 `truncateExecOutput` 预算。
  - 装配：`appContext` 注册 `MetricsService` 并广播事件；`ipc.ts` 新增 2 个通道；`preload` 暴露 3 个方法；退出时 `stopAll()`。
  - 渲染层：`stores/metrics.ts`（近 60 点、连接切换清历史、同连接调间隔保留）、`MetricsChart.vue`（SVG polyline，无第三方图表库）、`MetricsPanel.vue`（4 项指标卡 + 间隔选择 + 错误重试 + 空/等待态）；`App.vue` 标签工具栏「监控」入口 + 可拖拽右侧面板；i18n 中英各 +18 键。
- 验证：
  - `npm run typecheck` 通过（node + web）。
  - `npx vitest run`：48 文件 / 484 用例全部通过（新增 metricsService 12 例：解析/回退/缺段/首帧次帧速率/钳制/轮询状态机/失败降级/stop/间隔切换保留计数器）。
  - i18n 双语键数 791/791 对齐。
- 待办：`npm run dev` 用户预览（真实 Linux 主机四图刷新、断开降级、切换窗格跟随）。
- 用户预览确认通过（2026-12-14），提交 `9e41bb6 feat(monitor): 服务器资源监控面板（A5）`。
