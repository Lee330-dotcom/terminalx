# 实施任务（tasks.md）

## 1. 共享类型

- [x] 1.1 `src/shared/types.ts`：新增 `MetricsSample`、`MetricsStatus`、`MetricsEvent`（sample / state）
- [x] 1.2 `src/shared/types.ts`：`IpcChannels` 新增 `metricsStart`、`metricsStop`、`evMetrics`；`RendererApi` 新增 `metricsStart`、`metricsStop`、`onMetrics`

## 2. 主进程：采集服务

- [x] 2.1 新增 `src/main/ssh/metricsService.ts`：命令常量、`parseMetricsOutput`（四段解析，缺段返回 null）、`buildSample`（增量 CPU 与网络速率）
- [x] 2.2 `MetricsService`：`start(connectionId, intervalMs?)`（钳制 2s–60s、立即首采、busy 防重入）、`stop`、`stopAll`、失败 → error 状态并停轮询；采样经 `truncateExecOutput` 预算
- [x] 2.3 `src/main/appContext.ts`：装配 `MetricsService`（`ssh.exec` 绑定 + 事件广播到所有窗口）
- [x] 2.4 `src/main/ipc.ts`：注册 `metricsStart` / `metricsStop`；应用退出路径调用 `stopAll`
- [x] 2.5 `src/preload/index.ts`：暴露 `metricsStart` / `metricsStop` / `onMetrics`

## 3. 渲染层

- [x] 3.1 新增 `src/renderer/src/stores/metrics.ts`：`begin(connectionId, intervalMs)` / `end()` / `setInterval(ms)` / 事件订阅（近 60 点环形保留，连接切换清历史，error 保留现场）
- [x] 3.2 新增 `src/renderer/src/components/MetricsChart.vue`：SVG polyline 多序列 + 自适应 Y 轴 + 网格线
- [x] 3.3 新增 `src/renderer/src/components/MetricsPanel.vue`：跟随连接、4 张图表 + 当前值、间隔选择、错误/未知主机/等待首采状态、关闭
- [x] 3.4 `src/renderer/src/App.vue`：标签工具栏「监控」入口（SSH 已连接时可见）、面板 + 拖拽调宽
- [x] 3.5 `src/renderer/src/i18n.ts`：中英文案（入口、标题、四类指标、间隔、错误、重试、不支持提示等）

## 4. 测试与验证

- [x] 4.1 新增 `src/main/ssh/__tests__/metricsService.test.ts`：解析（含 lo 排除、MemAvailable 回退、缺段）、首帧/次帧速率、假时钟轮询状态机、失败降级、stop 清理
- [x] 4.2 `npm run typecheck` + `npx vitest run` 全绿；`npx prettier --write` 触碰文件
- [x] 4.3 `npx openspec validate server-metrics-panel --strict` 通过
- [x] 4.4 `npm run dev` 用户预览确认（真实 Linux 主机 4 项图表刷新、断开连接降级、切换窗格跟随）
- [x] 4.5 提交并更新 `execution-log.md`
