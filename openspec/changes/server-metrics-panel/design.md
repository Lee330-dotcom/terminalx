# 设计：服务器监控面板（A5）

## 1. 总体结构

```
渲染层                                   主进程
┌──────────────────────────┐   metrics:start/stop   ┌───────────────────────────┐
│ MetricsPanel.vue          │ ─────────────────────► │ MetricsService            │
│  stores/metrics.ts        │                        │  每连接 setInterval(5s)     │
│   samples[]（近 60 点）    │ ◄───────────────────── │  busy 防重入                │
│  MetricsChart.vue（SVG）   │      ev:metrics        │        │ exec(固定命令)     │
└──────────────────────────┘                        └────────┼───────────────────┘
                                                             ▼
                                               ConnectionManager.exec ── SSH ──► /proc、df
```

## 2. 关键决策

### 2.1 采集走单次 exec + 固定只读命令

一条命令一次取齐四类数据，避免四次往返：

```
LC_ALL=C sh -c 'head -n1 /proc/stat; echo @@MEM; grep -E "^(MemTotal|MemAvailable|MemFree|Buffers|Cached):" /proc/meminfo; echo @@NET; cat /proc/net/dev; echo @@DISK; df -kP / 2>/dev/null || df -k /'
```

- 命令是常量，不接受任何外部输入，因此不经 `commandPolicy`（同 SFTP 列目录级别）；不会写远端任何状态。
- 输出通常 < 2KB，仍按全局约束经 `truncateExecOutput` 过预算后再解析。
- `df -kP / 2>/dev/null || df -k /` 兼容 BusyBox（部分发行版 `-P` 不支持）。
- 单次超时 8s；若上一次采样未返回（网络抖动/命令卡住），本次 tick 直接跳过，不并发开新通道。

### 2.2 指标解析与速率计算

| 指标 | 来源 | 计算 |
| --- | --- | --- |
| CPU | `/proc/stat` 首行 `cpu` | `(1 − Δ(idle+iowait) / Δsum(user..steal)) × 100`；首帧用开机以来平均值 |
| 内存 | `/proc/meminfo` | `MemTotal − MemAvailable`；无 `MemAvailable`（老内核）回退 `MemFree + Buffers + Cached` |
| 磁盘 | `df -kP /` | `Used / 1024-blocks × 100`（KB ×1024 转字节） |
| 网络 | `/proc/net/dev` | 汇总除 `lo` 外所有接口 rx/tx 字节，速率 = Δ字节 / Δt |

`RawCounters`（cpuTotal、cpuIdle、netRxBytes、netTxBytes、timestamp）按连接缓存；首个采样网络速率为 0（无前帧）。切换刷新间隔不重置计数器，避免速率图出现假 0 点。

### 2.3 失败静默降级

- 轮询失败（连接断开、命令超时、非 Linux 主机解析失败）→ 停止该连接轮询，发 `state: error` + 可读原因；渲染层面板显示错误与「重试」按钮，**不弹全局消息、不影响终端**。
- 解析函数对缺失段落返回 `null`，由服务层统一转为「当前主机不支持监控」。
- 终端会话关闭后轮询自然失败退出；`stopAll()` 在应用退出时清理定时器。

### 2.4 面板与连接绑定

- 面板跟随 `workspaceStore.activeConnectionId`（焦点窗格的连接）；焦点切换窗格时面板自动停旧连接、启新连接。
- 入口放在标签工具栏 AI 摘要旁（`focusedPane.status === 'connected' && sessionType !== 'local'` 时可见）；本地终端不显示（无远端 `/proc`）。
- 面板宽度可拖拽（280–520px），与 TunnelPanel 同一交互模式。

### 2.5 轻量 SVG 图表，不引入 ECharts

`MetricsChart.vue`：`viewBox="0 0 100 h"` + `preserveAspectRatio="none"` + `vector-effect="non-scaling-stroke"` 的 polyline，支持多条序列（网络 rx/tx）与固定/自适应 Y 轴；仅一条淡网格线。符合扁平极简偏好，也避免为 4 张小图引入数百 KB 依赖。

## 3. 接口定义

```ts
interface MetricsSample {
  connectionId: string
  timestamp: number
  cpuPercent: number        // 0-100
  memUsedBytes: number
  memTotalBytes: number
  diskUsedBytes: number
  diskTotalBytes: number
  netRxBps: number          // bytes/s
  netTxBps: number
}

type MetricsEvent =
  | { type: 'sample'; sample: MetricsSample }
  | { type: 'state'; connectionId: string; status: 'running' | 'stopped' | 'error'; error?: string }
```

IPC：`metrics:start`（connectionId, intervalMs?）、`metrics:stop`（connectionId）、事件 `ev:metrics`。

## 4. 测试策略

- 解析器纯函数：真实 `/proc` 片段 fixture → 四类指标；`lo` 排除；`MemAvailable` 回退；缺段返回 null。
- 速率计算：首帧 CPU 均值、网络 0；第二帧按时间差计算 CPU% 与 rx/tx Bps。
- 服务状态机（`vi.useFakeTimers`）：start 立即首采 + running；tick 追加采样；exec 抛错 → error 并停止后续 tick；stop 清理定时器。
