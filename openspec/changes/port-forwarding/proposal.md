## Why

`docs/feature-requirements.md` 的 A3（P0）要求两件事：**端口转发 / 隧道管理**与**跳板链**。二者是同一类问题的两面——运维同学访问内网主机时，链路往往不是直连的：要么必须经堡垒机中转，要么目标机的数据库/监控端口只在内网可达，需要本地端口映射出来。

现状缺口：

1. **只能直连**。`src/main/ssh/connectionManager.ts` 只会对单台主机建一条 `ssh2` 连接，`ConnectionMeta` 里没有任何「跳板」概念，`buildConnectConfig` 永远只填一个 `host/port`。内网主机现在完全连不上。
2. **没有任何隧道能力**。ssh2 本身提供了 `forwardOut` / `forwardIn` 两种转发原语，`ConnectionManager` 也已经具备引用计数保活的连接池（同一主机的终端、SFTP 共用一条底层连接），但这些能力完全没有被暴露出来：没有本地监听、没有远端监听、没有 SOCKS5 代理。
3. **缺少可视化管理面**。即使手工用 `ssh -L` 也能解决，运维仍然无法在应用内看到「当前有哪些隧道在跑、监听在哪、跑了多少流量」，断线后也不会自动恢复。

## What Changes

- **新增跳板链**：连接可声明一条有序的跳板连接链（`ConnectionMeta.jumpChain`）。主进程按链逐级建连：第一跳正常握手，后续跳板通过前一跳的 `forwardOut` 通道作为 ssh2 的 `sock` 传入。每跳独立做主机指纹校验（复用 A4 的 `HostKeyGate`），中间连接随最终连接一起回收。
- **新增三类隧道**：
  - 本地转发（`-L` 语义）：本地监听端口 → 远端目标端口；
  - 远程转发（`-R` 语义）：远端监听端口 → 本地目标端口；
  - 动态转发（`-D` 语义）：本地 SOCKS5 代理，目标由客户端在握手时指定。
- **隧道可视化与可运维**：新增隧道面板，可视化创建、启停、查看状态（监听地址、实际端口）、查看上下行流量；隧道定义落盘持久化，支持应用启动时按开关自动拉起。
- **断线自动重连**：隧道所在连接断开时，若开启自动重连则按退避策略重建隧道，失败原因在面板中可见。
- **连接池复用**：隧道走现有 `ConnectionManager.acquire`（引用计数保活），与终端会话、SFTP 共用同一条底层 SSH 连接，不会因为开隧道而额外握手。
- **范围界定**：本变更**不**做 SSH Agent 转发、**不**做 UNIX domain socket 转发（ssh2 的 `openssh_forward*StreamLocal`）、**不**做隧道带宽限速、**不**做多跳跳板链的图形化编辑器（只做有序列表选择）。

## Capabilities

### New Capabilities
- `port-forwarding`: 三类端口转发隧道必须能被创建、启停、观察与持久化，且在连接断开后可自动恢复。
- `jump-host-chain`: 目标主机必须能经由一条有序的跳板连接链访问，每跳独立校验主机指纹。

### Modified Capabilities
（无：`openspec/specs/` 下现有能力均不涉及连接拓扑与端口转发。）

## Impact

- **主进程**
  - 新增 `src/main/ssh/jumpChain.ts`：跳板链解析（递归展开 + 环检测）与逐级建链
  - 新增 `src/main/ssh/tunnelService.ts`：隧道运行时（监听、转发、流量计数、自动重连）
  - 新增 `src/main/store/tunnelStore.ts`：隧道定义持久化
  - 修改 `src/main/ssh/connectionManager.ts`：连接配置支持携带 `sock` 与清理钩子
  - 修改 `src/main/ssh/config.ts`：连接配置支持跳板链
  - 修改 `src/main/appContext.ts`、`src/main/ipc.ts`、`src/main/index.ts`：装配隧道服务、注册 IPC、退出时回收隧道
- **共享类型**
  - 修改 `src/shared/types.ts`：`ConnectionMeta.jumpChain`、`TunnelConfig` / `TunnelState` / `TunnelInput`、新增 IPC 通道与 `RendererApi` 方法
- **渲染层**
  - 新增 `src/renderer/src/components/TunnelPanel.vue`、`src/renderer/src/stores/tunnels.ts`
  - 修改 `src/renderer/src/App.vue`：标题栏入口 + 右侧面板
  - 修改 `src/renderer/src/components/ConnectionFormDialog.vue`：跳板链选择
  - 修改 `src/renderer/src/i18n.ts`：新增文案（中英）
- **测试**
  - 新增 `src/main/ssh/__tests__/jumpChain.test.ts`：链解析单测
  - 新增 `src/main/ssh/__tests__/tunnelService.test.ts`：三类隧道与状态机单测
  - 新增 `src/main/store/__tests__/tunnelStore.test.ts`：持久化单测
