# local-terminal Specification

## Purpose

让用户能在 terminalX 里直接打开本机 shell：与 SSH 会话同标签、同分屏、同渲染体验地使用，同时保证本地 shell 不会被 AI Agent 或 MCP 外部工具驱动的攻击面悄悄扩大。

## ADDED Requirements

### Requirement: 本地终端会话类型

系统 SHALL 支持 `local` 会话类型，用户可在应用内创建本机 shell 会话，并与其 SSH 会话在同一标签页内并存或分屏并列使用。

#### Scenario: 新建本地终端

- **WHEN** 用户从命令面板、空窗格连接选择器或连接中心按钮触发「新建本地终端」
- **THEN** 系统创建一个本地会话并在新标签页中打开，用户可以直接输入命令

#### Scenario: 本地会话与 SSH 会话同分屏共存

- **WHEN** 用户把一个本地终端窗格与一个 SSH 会话窗格放在同一标签页分屏中
- **THEN** 两个窗格各自独立交互，调整其中一个窗格尺寸 MUST NOT 影响另一个

#### Scenario: 本地会话有明确标识

- **WHEN** 本地会话处于活动状态
- **THEN** 界面 MUST 以「Local」徽标标识该会话，避免用户把本机命令误认为远程执行

#### Scenario: 本地会话不进入连接配置

- **WHEN** 用户查看连接列表与连接表单
- **THEN** 本地终端不作为连接项出现，也不可被编辑或删除

### Requirement: 本地 Shell 可配置且按平台探测

系统 SHALL 提供本地 shell 的启动配置（可执行文件路径、启动参数、启动目录、附加环境变量），并按当前平台探测可用 shell 供用户选择。

#### Scenario: 探测可用 shell

- **WHEN** 用户打开本地终端配置
- **THEN** 系统按当前平台列出可用 shell：macOS/Linux 包含 `$SHELL` 与 `/etc/shells` 中的条目，Windows 包含 cmd.exe、PowerShell 与 Git Bash（若已安装）

#### Scenario: 使用配置的 shell 启动

- **WHEN** 用户选择了某个 shell 并保存配置后新建本地终端
- **THEN** 系统以该可执行文件、配置的启动参数、启动目录与环境变量启动 shell

#### Scenario: 配置未设置时使用平台默认

- **WHEN** 用户从未修改过本地终端配置
- **THEN** 系统使用平台默认 shell 启动，且启动目录为用户 Home 目录

#### Scenario: shell 路径非法时给出可读错误

- **WHEN** 配置的 shell 路径无法启动
- **THEN** 会话展示明确的失败原因，MUST NOT 显示空白终端或无提示的空白窗格

### Requirement: PTY 生命周期在主进程管理

系统 SHALL 在主进程管理本地 shell 的 PTY，渲染进程 MUST NOT 持有 PTY 句柄；shell 退出后不得自动重启，且界面 MUST 给出明确的会话结束状态与后续动作。

#### Scenario: shell 退出后展示会话已结束

- **WHEN** 用户在本地终端中执行 `exit` 导致 shell 退出
- **THEN** 窗格展示「会话已结束」覆盖层，提供「重新打开」与「关闭窗格」两个动作
- **AND** 系统 MUST NOT 自动重启该 shell

#### Scenario: 关闭窗格后回收 shell

- **WHEN** 用户关闭本地终端所在窗格或标签页
- **THEN** 对应的 shell 进程被终止，MUST NOT 残留后台进程

#### Scenario: 应用退出时回收全部本地 shell

- **WHEN** 用户退出应用
- **THEN** 所有由应用启动的本地 shell 进程被终止，MUST NOT 残留后台进程

#### Scenario: 调整窗格尺寸同步到 shell

- **WHEN** 用户拖动分屏分隔条改变本地终端窗格尺寸
- **THEN** shell 的终端尺寸同步变化，全屏 TUI 程序（如 vim、htop）渲染不串行

#### Scenario: PTY 组件不可用时不影响 SSH

- **WHEN** 本地终端所需的原生组件在本机加载失败
- **THEN** 用户在新建本地终端时看到明确的失败原因与处理指引
- **AND** SSH 会话功能 MUST NOT 因此不可用

### Requirement: 本地终端不暴露给 AI 与 MCP

系统 SHALL 把本地终端排除在 AI 分析与 MCP Server 的工具范围之外，且该排除必须在主进程强制执行，不得仅依赖界面隐藏入口。

#### Scenario: MCP 会话列表不含本地终端

- **WHEN** 外部 MCP 客户端调用 `list_sessions`
- **THEN** 返回的会话列表中 MUST NOT 包含本地终端会话

#### Scenario: 本地终端不参与 AI 分析

- **WHEN** 针对本地终端会话发起 AI 分析请求
- **THEN** 系统拒绝该请求并返回明确原因，本地终端的输出内容 MUST NOT 被发送给 AI 服务

#### Scenario: 本地会话不展示 AI 入口

- **WHEN** 用户聚焦在一个本地终端窗格
- **THEN** 界面不提供会话总结、选区解释与故障诊断等 AI 入口
