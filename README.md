<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a>
</p>

<p align="center">
  <img src="resources/icon.png" alt="terminalX app icon" width="88" />
</p>

# terminalX

> A focused SSH workspace for connections, terminals, file transfers, and AI-assisted operations.

<p align="center">
  <a href="https://github.com/Lee330-dotcom/terminalx/releases/latest">Download the latest release</a>
  · <a href="CHANGELOG.md">Changelog</a>
</p>

## At a glance

| Area                    | What you can do                                                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Connections**         | Organize SSH hosts with groups and favorites, check latency, sign in with passwords or keys, and import a Qizhi bastion host in one click.                          |
| **Terminal**            | Work across tabs and split panes, broadcast input across sessions and tabs, use the command palette, search output, and record sessions.                            |
| **SFTP**                | Browse remote files, drag and drop transfers, resume queued tasks, and edit files in place.                                                                         |
| **AI & MCP**            | Analyze sessions, diagnose connections, run batch operations, generate runbooks, connect external MCP servers, and add terminalX to local agent tools in one click. |
| **Safety & appearance** | Keep credentials encrypted locally, verify host fingerprints, configure command approvals, and choose a theme.                                                      |

## Download

Get the installer for your platform from [GitHub Releases](https://github.com/Lee330-dotcom/terminalx/releases/latest).

- **macOS:** Open the `.dmg` and drag terminalX to Applications. If macOS blocks the first launch, allow it under **System Settings → Privacy & Security**.
- **Windows:** Run the `.exe` installer and follow the setup steps.

## Develop

Requires **Node.js 20+** and npm.

```bash
git clone https://github.com/Lee330-dotcom/terminalx.git
cd terminalx
npm install
npm run dev
```

## Build

```bash
npm run build:mac    # macOS .dmg
npm run build:win    # Windows installer
npm run build:linux  # Linux package
```

Useful checks: `npm run typecheck`, `npm run lint`, and `npm test`.

## Built with

Electron · Vue 3 · TypeScript · xterm.js · ssh2 · Element Plus

## License

MIT
