# 设计：本地终端（local terminal）

## 1. 总体思路

本地终端**不是一个新终端**，而是**一种新会话**。A1 的分屏体系已经把「窗格 → 会话」抽象好了，`TerminalView.vue` 只认 `sessionId`：它通过 `window.api.sendInput(sessionId, ...)` 写输入，通过 `window.api.onSessionData` 收数据，通过 `window.api.resizeSession` 同步尺寸。这三件事对 SSH 和本地 shell 完全同构。

因此核心决策是：**主进程复用同一条数据/状态事件通道，本地 shell 与 SSH shell 只是生产者不同**。

```
                 ┌──────────────── 渲染层 ────────────────┐
                 │ TerminalView(sessionId)                │
                 │   ├─ sendInput/resizeSession           │
                 │   └─ onSessionData / onSessionStatus   │
                 └───────────────┬────────────────────────┘
                                 │ 同一条 IPC 通道
        ┌────────────────────────┴─────────────────────────┐
        │ 主进程                                          │
        │  session:input / session:resize / session:close │
        │        │                                        │
        │        ├── 路由：属于哪个管理器？                │
        │        │     ├── SSH  → SessionManager           │
        │        │     └── 本地 → LocalShellService        │
        │                                                  │
        │  ev:session:data / ev:session:status             │
        │        ▲                    ▲                   │
        │        │                    │                   │
        │  SessionManager        LocalShellService        │
        │  （ssh2 shell）        （node-pty）              │
        └──────────────────────────────────────────────────┘
```

渲染层因此几乎不需要为「两种会话」写两套逻辑：终端渲染、搜索、字体、主题、复制粘贴全部复用。

## 2. 主进程：LocalShellService

### 2.1 接口形状对齐 SSH 会话

`src/main/local/localShellService.ts` 与 `SessionManager` 保持同形状，差别只在数据来源：

| 能力 | SessionManager（SSH） | LocalShellService（本地） |
| --- | --- | --- |
| 创建 | `open(connectionId)` | `open(config, size?)` |
| 输入 | `input(sessionId, data)` | `input(sessionId, data)` |
| 尺寸 | `resize(sessionId, cols, rows)` | `resize(sessionId, cols, rows)` |
| 关闭 | `close(sessionId)` | `close(sessionId)` |
| 退出通知 | 远端通道 close → `disconnected` | shell 退出 → `disconnected` |
| 重连 | `reconnect(sessionId)` | 无重连语义；渲染层「重新打开」= 关闭旧会话 + 新开一条 |

### 2.2 PTY 依赖注入（可测性）

`node-pty` 是原生模块，单测里不能真 spawn。服务构造时接收一个 **pty 工厂**（默认是真实 `node-pty`），工厂签名：

```ts
interface LocalPty {
  pid: number
  write(data: string): void
  resize(cols: number, rows: number): void
  kill(signal?: string): void
  onData(cb: (data: string) => void): void
  onExit(cb: (event: { exitCode: number; signal?: number }) => void): void
}
type PtyFactory = (opts: { file: string; args: string[]; env: Record<string, string>; cwd: string; cols: number; rows: number; name: string }) => LocalPty
```

单测注入假工厂，覆盖「写输入 / 改尺寸 / shell 退出 / 关闭回收」四条链路；真实 spawn 由 e2e 覆盖。

### 2.3 原生模块加载失败要能降级

`node-pty` 加载失败（ABI 不匹配、asar 没解包、平台没有预编译二进制）不能让整个应用起不来。`src/main/local/ptyLoader.ts` 负责懒加载并把底层异常翻译成人话：

- 加载失败 → 抛 `Error('本地终端组件加载失败：<原因>')`
- 该错误在 IPC 层被捕获并回给渲染层 → 窗格显示「本地终端不可用」+ 错误原因
- **SSH 主链路完全不受影响**（服务是懒的，只有用户点「新建本地终端」时才加载）

### 2.4 进程回收：不允许留下僵尸 PTY

- 关闭窗格 / 关闭标签 → `close(sessionId)`：先 `pty.kill()`（SIGHUP），再按进程组兜底杀。
- macOS/Linux：`node-pty` 的 `forkpty` 会为子进程新建会话，`pty.pid` 即进程组号，因此用 `process.kill(-pid, 'SIGHUP')` 杀掉整组（shell 拉起的子进程一起回收），失败再退回单进程 kill。
- Windows：ConPTY 下 `pty.kill()` 终止控制台进程。
- 应用退出（`before-quit`）→ `disposeAll()` 遍历回收全部本地会话。

### 2.5 状态语义

| 状态 | 含义 |
| --- | --- |
| `connecting` | 已受理、正在 spawn（本地几乎瞬时） |
| `connected` | shell 已启动，可交互 |
| `disconnected` | **shell 已退出**（本地语义）→ 渲染层展示「会话已结束」覆盖层 |
| `error` | shell 无法启动（路径非法、权限不足、组件加载失败）→ 展示错误原因与「修改配置」入口 |

`disconnected` 不自动重启 shell（FR4 明确禁止）。

## 3. 主进程：Shell 探测与配置

### 3.1 探测（`src/main/local/shellDiscovery.ts`）

探测函数不直接摸 `process`，而是接受注入的 `platform / env / readFile`，这样单测能覆盖三平台：

- **macOS / Linux**：`$SHELL` → `/etc/shells` 中的条目 → `/bin/zsh`、`/bin/bash`
- **Windows**：`cmd.exe` → `powershell.exe` / `pwsh.exe` → Git Bash（`<git>/bin/bash.exe`，常见安装路径探测）
- 探测结果去重并标注来源（`env` / `shells-file` / `system` / `windows`）

### 3.2 配置（单默认 profile）

本轮只做**一个默认配置**（用户已确认），但数据结构按数组预留：

```ts
interface LocalShellConfig {
  shell: string      // 可执行文件路径
  args: string[]     // 启动参数
  cwd: string        // 启动目录，空表示用户 Home
  env: Record<string, string>  // 附加环境变量
}
```

持久化在 `Settings.localShell`，由 `settingsStore` 归一化（shell 为空时回落 `$SHELL` → `/bin/zsh` → `/bin/bash`；args 按空白切分；env 过滤非法键名）。

## 4. 渲染层改动

### 4.1 数据模型

`PaneState` 增加 `sessionType: 'ssh' | 'local'`；本地会话的 `connectionId` 为 `null`。`workspace` store 增加：

- `openLocalSessionInPane(paneId)`：在指定窗格开本地会话
- `openLocalSession()`：新建标签并开本地会话（命令面板 / 连接中心按钮用）
- `reopenLocalSession(paneId)`：本地会话结束后重新开一条新的

### 4.2 界面反馈

- **徽标**：本地会话的窗格标题前显示 `Local` 小徽标（防止把本机命令当远程执行）
- **会话已结束覆盖层**：`status === 'disconnected'` 且 `sessionType === 'local'` 时，展示「本地终端已结束」+「重新打开」「关闭窗格」两个动作；SSH 的 `disconnected` 仍走原来的「重新连接」
- **错误态**：本地会话 `status === 'error'` 时展示原因（shell 路径非法 / 组件加载失败），并给出「打开设置」入口

### 4.3 入口

- **命令面板（⌘K）**：新增「新建本地终端」动作项（不是可下发的文本命令，单独的动作类型）
- **空窗格连接选择器（PanePicker）**：列表顶部固定一条「新建本地终端」
- **连接中心顶部**：新增「本地终端」按钮

## 5. 安全边界（FR6）

| 通道 | 本地终端 |
| --- | --- |
| MCP `list_sessions` | 不计入（仍只统计 SSH 会话） |
| MCP `exec_command` / `read_terminal` | 不适用（只接受 SSH connectionId） |
| AI 分析（会话总结 / 选区解释 / 故障诊断） | 渲染层隐藏入口 + **主进程硬拦截**：`aiAnalyze` 收到本地会话 id 时直接报错「本地终端不参与 AI 分析」 |
| SFTP 文件工作区 | 本地会话没有 connectionId，侧栏不展示 |

主进程硬拦截是必须的：渲染层入口可以漏，但安全边界不能只靠界面。

## 6. 依赖与打包

- `node-pty` 1.1.0 使用 node-addon-api（N-API），预编译二进制与 Node/Electron ABI 无关，**不需要**为 Electron 重编。
- 但 npm 解包后 `prebuilds/<platform>-<arch>/spawn-helper` **没有执行权限**，直接 spawn 会报 `posix_spawnp failed`。因此 postinstall 追加一个修复脚本把该文件 `chmod 755`（Windows 无此文件，脚本跳过）。
- 原生模块不能打进 asar：`electron-builder.yml` 的 `asarUnpack` 增加 `node_modules/node-pty/**`。

## 7. 测试策略

| 层次 | 用例 |
| --- | --- |
| 单测（Vitest） | shell 探测（三平台、注入 env/fs）；`LocalShellService` 生命周期（写输入 / resize / 退出转 disconnected / close 回收 / disposeAll）；配置归一化 |
| e2e（Puppeteer + 真实 Electron） | 打开本地终端 → 输入 `echo hello` → 断言 xterm 出现输出 → `exit` → 断言「会话已结束」覆盖层 → 重新打开 |
| 手动验证 | `src/e2e/verify-local-shell.manual.ts` 覆盖 macOS/Windows/Linux 打包产物的 TUI（vim/htop）渲染与进程回收（`ps` 查残留） |

## 8. 风险与取舍

| 风险 | 处理 |
| --- | --- |
| `node-pty` 在目标平台装不上 / 加载失败 | 懒加载 + 明确报错，SSH 主链路不受影响；备选 `@lydell/node-pty`（预编译） |
| asar 未解包导致运行期加载失败 | `asarUnpack` 放行 + 打包后冒烟验证 |
| 本地 shell 扩大安全面 | 明确排除 AI/MCP，主进程硬拦截；不纳入连接树持久化 |
| macOS 关闭应用后残留 shell | 进程组 kill + `before-quit` 全量回收 |
