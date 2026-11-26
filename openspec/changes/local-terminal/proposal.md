## Why

`docs/feature-requirements.md` 的 A9 拆出了「本地终端」子项（`docs/feature-local-terminal.md`）：terminalX 目前只能连远程 SSH 主机，运维同学在排查问题时经常需要在本机直接开个 shell 看本地日志、跑本地脚本，A1 分屏体系里预留的 `sessionType: 'local'` 至今没有任何实现。

现状有三个具体缺口：

1. **没有本地会话类型**。`src/shared/types.ts` 里根本没有 `sessionType` 概念，`SessionManager` 只管理 SSH shell；渲染层 `workspace` store 的窗格只有 `connectionId`，SSH 语义被写死在数据模型里。
2. **主进程没有 PTY 能力**。引入 `node-pty` 后，PTY 必须活在主进程（渲染进程不持有句柄），并且要处理「shell 退出后不自动重启」「关窗格后不得留下后台 PTY」「应用退出时回收进程组」这些生命周期问题。
3. **没有安全的边界**。本地 shell 一旦可开，就等于在用户机器上开了任意命令执行面。如果不明确切断它与 AI Agent / MCP Server 的联系，外部 Agent 的工具面会被无声地扩大到本机。

## What Changes

- **新增本地会话类型**：会话类型扩展为 `'ssh' | 'local'`，本地终端与 SSH 会话共用同一个标签/分屏体系、同一套 xterm 渲染、同一套数据/状态事件通道，界面上以「Local」徽标区分，避免把本机命令误当远程执行。
- **主进程新增本地 Shell 服务**：新增 `src/main/local/`，用 `node-pty` 在主进程 spawn shell，对外暴露与 SSH 会话同形状的 `write / resize / close`，退出事件回推「会话已结束」状态，关闭时按进程组回收，杜绝僵尸 PTY。
- **Shell 配置可配可探测**：设置面板新增「本地终端」分区，支持默认 shell 路径、启动参数、启动目录、附加环境变量；主进程按平台探测可用 shell（macOS/Linux 读 `$SHELL` 与 `/etc/shells`，Windows 探测 cmd/PowerShell/Git Bash）。
- **入口三处**：命令面板（⌘K）、分屏空窗格的连接选择器、连接中心顶部按钮，都能一键新建本地终端。
- **安全边界**：本地终端会话明确排除在 AI 分析与 MCP 工具之外，主进程侧硬拦截（即使渲染层漏了入口也拿不到本地终端上下文）。
- **范围界定**：本变更**不**做 Serial / Telnet（另立需求）、**不**做本地终端的布局持久化与重启恢复、**不**做多 profile（数据结构预留 profiles 数组，本轮只落一个默认配置）。

## Capabilities

### New Capabilities
- `local-terminal`: 本机 shell 必须能作为一等会话接入终端X——可创建、可配置、可回收，且与 SSH 会话同标签/分屏无差别使用，同时不扩大 AI/MCP 的攻击面。

### Modified Capabilities
（无：`openspec/specs/` 下现有能力均不涉及会话类型，本变更只新增能力。）

## Impact

- **依赖与打包**
  - 新增依赖 `node-pty`（N-API 预编译二进制，Electron 无需重编）
  - 修改 `package.json`：`allowScripts` 放行 `node-pty`，`postinstall` 追加修复 `spawn-helper` 执行权限
  - 修改 `electron-builder.yml`：`asarUnpack` 放行 `node_modules/node-pty/**`（原生模块不能打进 asar）
- **主进程**
  - 新增 `src/main/local/localShellService.ts`：PTY 生命周期管理
  - 新增 `src/main/local/shellDiscovery.ts`：按平台探测可用 shell
  - 新增 `src/main/local/ptyLoader.ts`：原生模块安全加载（失败时给可读错误而非崩溃）
  - 修改 `src/main/appContext.ts`、`src/main/ipc.ts`、`src/main/index.ts`：装配服务、路由会话输入/尺寸/关闭、退出时回收 PTY
- **共享类型**
  - 修改 `src/shared/types.ts`：新增 `SessionType`、`LocalShellConfig`、`LocalShellCandidate`，`Settings` 新增 `localShell` 配置
- **渲染层**
  - 修改 `src/renderer/src/stores/workspace.ts`：窗格新增 `sessionType`，新增本地会话打开/重开动作
  - 修改 `src/renderer/src/components/workspace/TerminalPane.vue`：本地徽标、「会话已结束」覆盖层、隐藏本地会话的 AI 入口
  - 修改 `src/renderer/src/components/workspace/PanePicker.vue`、`CommandPalette.vue`、`App.vue`：三处入口
  - 修改 `src/renderer/src/components/SettingsPanel.vue`：本地终端配置分区
  - 修改 `src/renderer/src/i18n.ts`：新增文案（中英）
- **测试**
  - 新增 `src/main/local/__tests__/shellDiscovery.test.ts`：探测逻辑单测
  - 新增 `src/main/local/__tests__/localShellService.test.ts`：PTY 生命周期状态机单测（mock pty）
  - 新增 `src/e2e/localTerminal.spec.ts`：真实 Electron 中打开本地终端并回显
