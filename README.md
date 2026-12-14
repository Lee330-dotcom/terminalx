# terminalX

基于 Electron + Vue 3 的 SSH 桌面客户端：多标签分屏终端、SFTP 文件工作区、AI 助手与内置 MCP Server。

![terminalX 特性展示](docs/images/showcase.png)

## 下载

安装包随 GitHub Release 发布，直接下载即可：

| 平台                  | 文件                                                                                                                       | 说明                   |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| macOS (Apple Silicon) | [terminalx-1.5.0.dmg](https://github.com/Lee330-dotcom/terminalx/releases/download/v1.5.0/terminalx-1.5.0.dmg)             | 拖入「应用程序」即可   |
| Windows (x64)         | [terminalX.Setup.1.5.0.exe](https://github.com/Lee330-dotcom/terminalx/releases/download/v1.5.0/terminalX.Setup.1.5.0.exe) | 向导式安装，可自选目录 |

全部历史版本见 [Releases 页面](https://github.com/Lee330-dotcom/terminalx/releases)。macOS 包未做开发者签名，首次打开需在「系统设置 → 隐私与安全性」中放行。安装过旧版本的可以直接在「设置 → 软件更新」里检查更新，也可以按下面的[打包](#打包构建)步骤自行构建。

## 功能特性

### SSH 终端

- 基于 [ssh2](https://github.com/mscdex/ssh2) + [xterm.js](https://xtermjs.org/) 的交互式终端，支持终端内搜索（`@xterm/addon-search`）与自适应布局（`@xterm/addon-fit`）
- **多标签 + 分屏**：一个工作区里开多个终端标签，单个标签可再分屏成多个窗格
- 连接管理：分组、收藏、延迟探测、批量导入（堡垒机 / 模板两种格式）
- 凭据安全存储：主密钥由 Electron safeStorage（macOS 上为 Keychain）托管，各凭据使用 AES-256-GCM 加密落盘（`src/main/store/credentialVault.ts`）
- **密钥认证**：支持密码与私钥两种验证方式，可扫描 `~/.ssh` 已有密钥、在应用内生成 RSA 4096 / ed25519 密钥对，或直接粘贴私钥内容
- **主机指纹校验**：按 OpenSSH known_hosts 语义记录并校验主机公钥，指纹变化时弹窗确认，支持导入已有 known_hosts
- **rz/sz 文件传输**：在终端里直接与远端收发文件（ZMODEM 协议），发送/接收均有进度浮层，接收文件自动安全落盘
- **会话录制与回放**：加密录制终端输出流（AES-256-GCM，主密钥由 safeStorage 托管），支持时间轴回放、纯文本日志与 asciinema v2 导出
- **服务器监控**：右侧面板实时展示 CPU、内存、磁盘与网络速率

### SFTP 文件工作区

- 远程目录浏览、上传、下载，连接后文件工作区直接出现在终端右侧
- **双栏拖拽**：本地与远程文件直接拖拽传输；传输队列支持暂停 / 继续 / 重试与断点续传
- **内置编辑器**：直接编辑远程文本文件（CodeMirror），保存前自动备份
- 目录大小统计、按文件名在远程目录树中递归搜索
- **传输记录**：下载/上传留痕落盘，可按方向筛选、重新定位本地文件、单条删除或整体清空
- **AI 文件助理**：自然语言下达文件任务（如「把 7 天前的 .log 下载到本地」），AI 先给出执行计划，确认后才执行；删除与覆盖操作有独立确认关卡

### 快捷命令（Snippet）

- 把常用命令整理成分组库，命令面板 / 右键菜单一键下发
- 命令支持 `{name}` 占位符，填写参数后写入终端输入区
- 是否自动回车由每条命令单独决定，默认只写入不执行

### AI 能力

- **只读分析**：选段解释、会话摘要、连接诊断、命令建议，全过程不向终端写入任何内容
- **全自动助手**：内置 Agent 支持工具调用（Tool Calling），可读取终端会话、在远程主机执行命令；写操作必须人工审批后才执行
- **会话 AI 摘要**：对任意一段本地录制一键生成 Markdown 摘要（概览 / 关键命令 / 配置文件变更 / 风险点），支持导出归档
- 命令策略管控（`src/main/ai/commandPolicy.ts`）：只读白名单可自动执行，其余一律走审批
- 输出截断保护：单次命令输出 50KB 预算，stdout/stderr 保留头尾、中间省略
- **对话历史**：每轮对话自动留痕，可回看、删除或整体清空

### 内置 MCP Server

应用内启动一个 MCP（Model Context Protocol）HTTP 服务（Streamable HTTP Transport），供外部 AI 工具接入，暴露以下工具：

| 工具               | 说明                  |
| ------------------ | --------------------- |
| `list_connections` | 列出已配置的 SSH 连接 |
| `list_sessions`    | 列出当前活跃会话      |
| `exec_command`     | 在远程主机执行命令    |
| `read_terminal`    | 读取终端当前输出      |
| `sftp_list`        | 列出远程目录          |
| `sftp_upload`      | 上传文件到远程主机    |
| `sftp_download`    | 从远程主机下载文件    |

服务端口与令牌在「设置 → MCP」中配置，可一键启停、导出/导入设置。外部客户端调用 `exec_command` 执行写操作时会弹出全局确认框，人工批准后才执行；确认超时时间同样在「设置 → MCP」中调整。凭据全程由主进程托管，MCP 客户端无法获取密钥；可为每条连接单独开关 MCP 访问权限，所有调用实时展示在「MCP 活动」面板并写入审计记录。

### 界面

- 浅色 / 深色 / 跟随系统三种外观模式，终端配色与界面同步切换
- 设置面板采用分组卡片布局，常用开关为分段控件；标题栏与侧栏带毛玻璃质感
- **界面皮肤**：经典、纸墨 Winc、深空 Termius 三套皮肤，一键切换整套视觉风格（配套 4 组主题预设）
- 主题色、背景色、导航栏颜色、界面字体、窗口透明度、界面缩放均可配置
- 界面语言支持简体中文与英文

### 软件更新

- 「设置 → 软件更新」一键检查新版本，确认后自动下载、校验并安装
- 检查与下载按 GitHub API → releases.atom → 公共加速通道逐级回退，GitHub 直连受限时仍可更新
- macOS 自动替换应用并重启，Windows 拉起安装向导；全部通道不可用时支持打开下载页或选择本地安装包离线安装

## 技术栈

- **框架**：Electron + electron-vite + Vue 3 + TypeScript
- **UI**：Element Plus + Pinia
- **核心依赖**：ssh2、@xterm/xterm、@modelcontextprotocol/sdk
- **测试**：Vitest（单元测试 + E2E）

## 快速开始

### 环境要求

- Node.js ≥ 20
- npm

### 安装

```bash
$ npm install
```

### 开发

```bash
$ npm run dev
```

### 测试

```bash
# 单元测试
$ npm test

# 监听模式
$ npm run test:watch

# E2E 测试（先构建再跑）
$ npm run test:e2e
```

### 代码检查与类型检查

```bash
$ npm run lint
$ npm run typecheck
```

### 打包构建

```bash
# Windows
$ npm run build:win

# macOS（产出 dmg）
$ npm run build:mac

# Linux
$ npm run build:linux

# 仅构建、不打包安装包（用于本地验证）
$ npm run build:unpack
```

在 macOS 上打包需要设置镜像源：`export ELECTRON_MIRROR=npmmirror`。

打包产物手动验证脚本见 `src/e2e/verify-*.manual.ts`（覆盖 dmg、MCP、设置、UI、传输记录）。

## 项目结构

```
src/
├── main/        # Electron 主进程
│   ├── ai/      # AI Agent 服务、命令策略、提示词
│   ├── mcp/     # 内置 MCP Server
│   ├── ssh/     # SSH 连接管理、会话管理、SFTP、延迟探测
│   └── store/   # 连接配置、凭据库、设置、传输记录、对话历史
├── preload/     # 预加载脚本
├── renderer/    # 渲染进程（Vue 3 + Element Plus）
├── e2e/         # E2E 测试与打包产物手动验证脚本
└── shared/      # 主/渲染进程共享类型
```

## 需求与变更管理

项目采用 [OpenSpec](https://github.com/Fission-AI/OpenSpec) 管理需求与实现：每个需求一个 `openspec/changes/<name>/` 变更目录，包含 `proposal.md`、`design.md`、`specs/` 与 `tasks.md`，实现完成后归档到 `openspec/changes/archive/`。

## License

MIT
