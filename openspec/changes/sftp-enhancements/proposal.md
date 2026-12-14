# Proposal: A6 SFTP 增强

## Why

当前文件工作区只有远程单栏，传输是主进程串行队列：不能并行、不能暂停恢复、失败后只能整文件重来，大文件断网代价高；远程小文件改动必须下载→本地编辑→再上传，且没有原子写保护。这些都低于同类终端工具的标配体验（Termius / FinalShell / Termalin），是 P1 体验缺口。

## What Changes

1. **本地 ↔ 远程双栏视图**：文件工作区增加「双栏」切换（默认单栏，偏好记忆），双栏左侧浏览本地目录，支持双向拖拽传输。
2. **传输队列**：主进程队列管理多任务并行（并发数可在设置中配 1–4，默认 2），支持暂停 / 继续 / 取消 / 失败重试。
3. **断点续传**：上传与下载均写 `.part` 临时文件，中断后重试按已传字节偏移续传，完成后原子改名。
4. **远程文件内置编辑器**：CodeMirror 6 打开 → 编辑 → 保存；保存前自动备份原文件，临时文件 + rename 原子回写。
5. **目录大小统计**：右键递归统计远程目录总大小与文件数（有上限保护）；文件搜索沿用现有 `sftpSearch`。

## Capabilities

### New Capabilities

- `sftp-enhancements`：双栏浏览与拖拽、传输队列控制、断点续传、远程编辑器、目录大小统计。

## Impact

- **主进程**：`src/main/ssh/sftpService.ts` 传输部分重构为队列引擎（新增 `transferQueue.ts`）；新增 `src/main/local/localFsService.ts`（本地目录列举）；新增编辑器读写与目录统计 IPC。
- **共享类型 / IPC / preload**：新增本地列举、任务控制、编辑器、目录大小通道与类型；`Settings.transferConcurrency`。
- **渲染层**：`SftpPanel.vue` 拆分本地栏与编辑器对话框等子组件；传输条增加暂停/继续/重试按钮；i18n 中英对齐。
- **依赖**：新增 CodeMirror 6（`codemirror`、`@codemirror/legacy-modes`、`@codemirror/lang-json`、`@codemirror/theme-one-dark`）。
- **行为兼容**：既有上传/下载入口与进度事件保持可用；上传改为经 `.part` 落盘后改名，完成态与记录一致。
