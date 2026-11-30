# 设计：端口转发 / 隧道管理 + 跳板链

## 1. 总体结构

```
渲染层                         主进程
┌────────────────────┐        ┌──────────────────────────────┐
│ TunnelPanel.vue     │  IPC   │ TunnelService                │
│ stores/tunnels.ts   │ ─────► │  ├ local  : net.Server        │
│ ConnectionForm      │        │  ├ remote : client.forwardIn  │
│  (跳板链选择)        │        │  └ dynamic: SOCKS5 + forwardOut│
└────────────────────┘        │        │                     │
                               │        │ acquire(connectionId)│
                               │        ▼                     │
                               │ ConnectionManager (连接池)    │
                               │        │                     │
                               │        ├ 跳板链 → jumpChain.ts │
                               │        └ 直连                │
                               └──────────────────────────────┘
```

关键点：**隧道不新建 SSH 连接**，而是 `acquire()` 连接池里的既有连接（引用计数保活）。因此同一台主机开终端、开 SFTP、开隧道，底层只有一条 SSH 连接；跳板链也因此自动对隧道生效。

## 2. 跳板链

### 2.1 数据模型

`ConnectionMeta.jumpChain: string[]` —— 目标连接声明的跳板连接 ID 列表，**按顺序**（第一项是最靠近目标的一跳？还是最外层？）

约定：**第一项是最外层入口**（用户视角「先连 A 再连 B 再到目标」），最后一项最靠近目标。UI 里下拉多选的顺序即链路顺序。

### 2.2 链解析（`resolveJumpChain`）

```
resolveJumpChain(targetId):
  visited = {}
  chain = []
  cur = targetId
  loop:
    if visited[cur] -> throw "跳板链存在环: ..."
    visited[cur] = true
    meta = lookup(cur)
    chain.unshift(meta)          // 目标排在最后
    hops = meta.jumpChain ?? []
    if hops.length == 0: break
    cur = hops[0]                // 只取第一跳作为父级
  return chain                    // [最外层, ..., 目标]
```

只沿「第一跳」递归（线性链），跳板自己声明的 `jumpChain` 也按同样规则展开——最终得到一条线性链路。环检测用 visited 集合，任何重复都会立即报错而不是死循环。

### 2.3 建链（`connectThroughChain`）

ssh2 的 `ConnectConfig.sock` 允许把一个 Duplex 流当作底层传输。跳板的 `forwardOut` 返回的正是这样一个通道流。

```
hops = [A, B, target]
clientA = connect(A)                       // 正常握手
chanAB  = clientA.forwardOut(127.0.0.1, 0, B.host, B.port)
clientB = connect(B, sock = chanAB)        // 借 A 的通道握手
chanBT  = clientB.forwardOut(127.0.0.1, 0, target.host, target.port)
clientT = connect(target, sock = chanBT)   // 借 B 的通道握手
```

要点：

1. **每跳独立指纹校验**：`hostVerifier` 按 hop 的 `host:port` 逐跳注入 `HostKeyGate.verify`，跳板机的指纹同样需要用户确认。
2. **中间连接回收**：最终 client `close` 时 `end()` 掉所有中间 client；最终握手失败时也要回收已经建好的中间 client（否则跳板机会残留半开连接）。
3. **错误不吞**：任一跳失败，错误向上抛出，并在错误信息里带上「第 N 跳 host:port」的位置。
4. **ssh2 对 `sock` 的要求**：Duplex 流需具备 `write/end/destroy/pause/resume/on('data')`；ssh2 的 `forwardOut` 返回的 Channel 满足。ssh2 内部对自定义 socket 不会再调用 `connect()`，直接进入握手。

### 2.4 与连接池的结合

`ConnectionManager.acquire(connectionId)` 目前通过 `buildConfig(connectionId)` 拿到配置。跳板链的接入方式：

- `buildConfig` 内部先 `resolveJumpChain`，若只有一跳 → 走原来的 `buildConnectConfig`；
- 多跳 → `connectThroughChain` 先把前 N-1 跳连好，返回**最后一跳的** `SshConnectConfig`（带 `sock`）以及一个 `cleanup` 钩子；
- `SshConnectConfig` 增加可选字段 `cleanup?: () => void`（ssh2 会忽略未知字段），`ConnectionManager.connect` 在 client `close`/`error` 时调用它。

这样终端会话、SFTP、隧道三条路径共用同一套建链逻辑，无需各自实现。

## 3. 隧道

### 3.1 数据模型

```ts
type TunnelType = 'local' | 'remote' | 'dynamic'

interface TunnelConfig {
  id: string
  name: string
  connectionId: string
  type: TunnelType
  /** 监听地址：local/dynamic 是本机，remote 是远端 */
  listenHost: string
  /** 监听端口：0 表示由系统分配（实际端口回写到状态里） */
  listenPort: number
  /** 转发目标：local 是远端目标，remote 是本机目标，dynamic 忽略 */
  targetHost: string
  targetPort: number
  /** 连接断开后自动重建 */
  autoReconnect: boolean
  /** 应用启动时自动拉起 */
  autoStart: boolean
  createdAt: number
}

interface TunnelState {
  config: TunnelConfig
  status: 'stopped' | 'starting' | 'running' | 'error'
  errorMessage?: string
  /** 实际监听端口（listenPort=0 时为系统分配值） */
  boundPort?: number
  bytesUp: number      // 本地 -> 远端
  bytesDown: number    // 远端 -> 本地
  activeConnections: number
  startedAt?: number
}
```

### 3.2 三类隧道的实现

| 类型 | 监听端 | 数据通路 | ssh2 原语 |
| --- | --- | --- | --- |
| `local` | 本机 `listenHost:listenPort` | 本地 socket → 远端 target | `forwardOut` |
| `remote` | 远端 `listenHost:listenPort` | 远端 socket → 本机 target | `forwardIn` + `forwarded-tcpip` |
| `dynamic` | 本机 `listenHost:listenPort`（SOCKS5） | SOCKS 客户端 → 任意目标 | `forwardOut` |

- **local**：`net.createServer()` 监听；每个连接调用 `client.forwardOut(clientIP, clientPort, targetHost, targetPort)`，两个流 `pipe` 双向互传，并按 chunk 累加上下行字节。
- **remote**：`client.forwardIn(listenHost, listenPort)` 让远端监听；ssh2 通过 `client.on('forwarded-tcpip', (info, accept) => ...)` 交回连接，`accept()` 之后用本地 `net.connect(targetHost, targetPort)` 接通并互传。远端监听失败（端口被占 / 服务端不允许）时以 `error` 状态回报。
- **dynamic**：本地实现最小 SOCKS5：读版本/方法（仅支持 `CONNECT` 与 `NO AUTH`），读目标地址与端口，然后 `forwardOut` 到该目标；不支持的请求回 `0x07`（命令不支持）并关闭。

### 3.3 状态机与自动重连

```
stopped --start--> starting --ok--> running
                   \--fail--> error --(用户重试/自动重连)--> starting
running --连接断开--> error（autoReconnect=false）或 starting（autoReconnect=true，退避重试）
```

退避：1s → 2s → 4s → 8s → 16s → 30s（封顶），连续成功一次后重置。自动重连的失败原因保留在 `errorMessage` 里，界面上始终可见。

### 3.4 流量统计

每个隧道累加 `bytesUp` / `bytesDown`。状态推送做 1 秒节流（有流量变化时才推），避免高频 IPC。

### 3.5 持久化

`src/main/store/tunnelStore.ts` 写 `tunnels.json`（`jsonFile.ts` 原子写），只存**定义**不存运行时状态。应用启动时读取定义，对 `autoStart` 为真的隧道尝试拉起（失败只记录状态，不阻塞启动）。

### 3.6 生命周期

- 应用退出（`before-quit`）：停止所有隧道（关监听、销毁转发通道），并释放连接池引用。
- 删除隧道定义：先停止再删除。
- 修改正在运行的隧道：先停后改再按需重启（简化处理：修改后保持停止状态，由用户重新启动——避免半路换目标带来的语义混乱）。

## 4. 渲染层

- **隧道面板**（`TunnelPanel.vue`）：右侧抽屉式面板，标题栏「隧道」按钮切换（与 AI 面板同一位置，不同图标）。
  - 列表项：名称、类型标签、连接名、状态徽标、监听地址、上下行流量、启动/停止/编辑/删除操作。
  - 新建/编辑表单：连接（下拉）、类型（单选）、监听地址与端口、目标地址与端口（dynamic 隐藏）、自动重连与启动时自动拉起开关。
  - 端口占用等失败原因直接显示在列表项的错误提示里。
- **连接表单**（`ConnectionFormDialog.vue`）：新增「跳板链」多选下拉，选项为其它连接（排除自身），顺序即链路顺序，下方以标签形式提示「第 1 跳 / 第 2 跳」。
- **i18n**：所有文案进 `src/renderer/src/i18n.ts`（中英）。

## 5. 测试

- `jumpChain.test.ts`：
  - 单跳 → 链长度为 1；
  - 两跳 → 顺序正确；
  - 跳板自身带链 → 递归展开；
  - 环 → 抛错且信息可读；
  - 不存在的连接 → 抛错。
- `tunnelService.test.ts`（用假 client / 假 handle）：
  - local 隧道：启动后有监听端口，连接后触发 `forwardOut`，字节计数正确；
  - dynamic 隧道：SOCKS5 握手后触发 `forwardOut` 到请求的目标；
  - remote 隧道：调用 `forwardIn`，`forwarded-tcpip` 事件触发本地连接；
  - 状态流转：starting → running → error（连接断开）→ 自动重连；
  - 停止后监听端口释放。
- `tunnelStore.test.ts`：增删改查与原子落盘。

## 6. 安全与约束

- 跳板链的每一跳凭据都从凭据库取（`credentialVault`），不落明文；跳板链定义只存连接 ID。
- 隧道目标地址由用户配置，属于显式的用户意图，不做自动注入。
- 隧道不进入 AI / MCP 工具面（与本地终端同理，AI 与 MCP 均不暴露隧道能力；MCP 工具清单不新增）。
- 端口转发会打开本地监听端口，默认只监听 `127.0.0.1`；用户显式改成 `0.0.0.0` 时在界面上给出提示。
