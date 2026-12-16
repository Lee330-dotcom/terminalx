<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a>
</p>

<p align="center">
  <img src="resources/icon.png" alt="terminalX 应用图标" width="88" />
</p>

# terminalX

> 集中管理 SSH 连接、终端、文件传输与 AI 协作的桌面工作区。

<p align="center">
  <a href="https://github.com/Lee330-dotcom/terminalx/releases/latest">下载最新版本</a>
  · <a href="CHANGELOG.md">查看更新日志</a>
</p>

## 功能一览

| 功能                | 你可以做什么                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------- |
| **连接管理**        | 用分组和收藏整理 SSH 主机，查看延迟、使用密码或密钥登录，并一键导入齐治堡垒机配置。         |
| **终端会话**        | 使用多标签和分屏，跨会话与跨标签广播输入，打开命令面板、搜索终端输出并录制会话。            |
| **SFTP 文件工作区** | 浏览远程文件、拖拽传输、续传队列任务，并直接编辑文件。                                      |
| **AI 与 MCP**       | 分析会话、诊断连接、批量运维、生成 Runbook，双向接入外部 MCP，并一键添加到本机 Agent 工具。 |
| **安全与外观**      | 凭据在本机加密保存；校验主机指纹、配置命令审批并选择界面主题。                              |

## 下载与安装

前往 [GitHub Releases](https://github.com/Lee330-dotcom/terminalx/releases/latest)，选择适用于你系统的安装包。

- **macOS：**打开 `.dmg`，将 terminalX 拖入「应用程序」。如果首次启动被系统拦截，请在「系统设置 → 隐私与安全性」中允许。
- **Windows：**运行 `.exe` 安装程序并按提示完成安装。

## 本地开发

需要 **Node.js 20 或更新版本**及 npm。

```bash
git clone https://github.com/Lee330-dotcom/terminalx.git
cd terminalx
npm install
npm run dev
```

## 构建

```bash
npm run build:mac    # macOS .dmg
npm run build:win    # Windows 安装程序
npm run build:linux  # Linux 安装包
```

常用检查：`npm run typecheck`、`npm run lint`、`npm test`。

## 技术栈

Electron · Vue 3 · TypeScript · xterm.js · ssh2 · Element Plus

## License

MIT
