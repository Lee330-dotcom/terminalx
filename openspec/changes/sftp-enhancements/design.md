# 设计（design.md）

## 关键决策

### 1. 双栏默认单栏，可切双栏（用户拍板）

- 工具栏切换「单栏 / 双栏」，偏好存 `localStorage['terminalx.sftpDualPane']`。
- 切到双栏时若侧栏宽度 < 560px 自动放大到 600px，用户仍可拖拽调整。
- 双栏为左右 50/50：左本地、右远程；不改变现有「文件工作区」在左栏里的既有定位。
- 拖拽用原生 HTML5 DnD：`dataTransfer` 自定义 MIME 携带 `{ kind: 'local' | 'remote', path }`；拖到对侧窗格即传输到该窗格当前目录。本地与远程都只允许拖文件（目录拖拽给出提示）。

### 2. 传输队列放主进程

- 队列状态机：`queued → running → done | failed | paused | canceled`。
- 并发从 `Settings.transferConcurrency`（1–4，默认 2，归一化钳制）读取；槽位空出即调度下一个 queued 任务。
- 暂停：中断流但保留 `.part`，状态 `paused`；继续/重试：从现有 `.part` 大小做偏移续传。
- 取消：删除 `.part` 与任务；已完成的记录行为不变（沿用 transferStore 落盘）。
- 事件：沿用 `evTransferStart/Progress/Done`，新增 `evTransferUpdate` 广播状态变化（paused/queued 等）；任务表可经 `sftpQueueList` 拉取对账。

### 3. 断点续传约定

- 下载：写本地 `<dest>.part`，`createReadStream(remote, { start: offset })`；完成后 unlink 目标（若存在）再 rename。
- 上传：写远程 `<remote>.part`（远端 stat 得偏移后 `createReadStream(local, { start })` + `createWriteStream(part, { flags: 'r+', start })`）；完成后删除已有目标再 rename。
- `.part` 仅在成功、取消（删除）时消失；失败/暂停保留以便续传。

### 4. 内置编辑器（用户拍板 CodeMirror 6）

- 读取上限 5MB，超限返回 truncated 并由 UI 提示只读预览截断内容。
- 保存流程：读取原文件 → 写远程备份 `<path>.bak.YYYYMMDD-HHmmss` → 写临时 `<dir>/.<name>.tx-tmp` → 优先 `ext_openssh_rename`（POSIX rename）原子覆盖，服务端不支持时退化为 unlink + rename。
- 按扩展名挂语言：.sh/.bash → shell（legacy-modes StreamLanguage）、.json → json、.yaml/.yml → yaml（legacy-modes）、其余纯文本；主题 oneDark。

### 5. 目录大小统计

- 新增 `sftpDirSize(connectionId, path)`：递归 readdir/stat，不跟随符号链接，条目上限 20000；返回 `{ bytes, files, dirs, truncated }`，UI 展示人类可读大小与计数，截断时标注「已达统计上限」。

### 6. 本地文件服务

- 新增 `localFsService.list(dir?)`：默认 `os.homedir()`；返回当前目录、父目录、条目（名称/路径/是否目录/大小/mtime）；只读（不提供本地删除/新建），本地目录切换用面包屑、上级按钮与系统目录选择框。
