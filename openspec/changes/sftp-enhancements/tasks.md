# 实施任务（tasks.md）

## 1. 设置与本地文件服务

- [x] 1.1 `src/shared/types.ts`：`Settings.transferConcurrency`（1–4，默认 2）；本地列举 / 队列控制 / 编辑器 / 目录大小 相关类型与 IPC 通道、RendererApi 方法
- [x] 1.2 `settingsStore.ts`：`normalizeTransferConcurrency` + 默认值 + get/update/replace 归一化；单测
- [x] 1.3 新增 `src/main/local/localFsService.ts`：`list(dir?)`（默认 home、上级目录、条目元数据）；单测
- [x] 1.4 `ipc.ts` / `preload`：`localFsList` 通道接通

## 2. 传输引擎（队列 / 续传 / 控制）

- [x] 2.1 新增 `src/main/ssh/transferQueue.ts`：任务状态机、并发调度（读设置 provider）、暂停/继续/取消/重试、`.part` 续传（下载 `dest.part`、上传 `remote.part`）、完成后原子改名
- [x] 2.2 `sftpService.ts`：上传/下载改为入队执行并复用进度事件；新增 `sftpQueueList` / `sftpTaskPause|Resume|Cancel|Retry` IPC 与事件 `evTransferUpdate`
- [x] 2.3 单测：并发上限、暂停保留 `.part`、继续偏移续传、取消清理、失败重试、下载/上传完成改名

## 3. 双栏视图与拖拽

- [x] 3.1 `SftpPanel.vue`：单栏 / 双栏切换（localStorage 记忆，双栏自动加宽）；左本地栏组件（面包屑/上级/刷新/列表/双击进目录）
- [x] 3.2 双向拖拽：本地文件拖入远程窗格上传、远程文件拖入本地窗格下载（自定义 MIME）
- [x] 3.3 传输条：每个任务显示状态与暂停/继续/取消/重试按钮；并发数设置入口（设置 → 文件传输）

## 4. 内置编辑器

- [x] 4.1 依赖安装：`codemirror`、`@codemirror/legacy-modes`、`@codemirror/lang-json`、`@codemirror/theme-one-dark`
- [x] 4.2 主进程：`sftpEditRead`（5MB 上限）/ `sftpEditSave`（备份 + 临时文件 + POSIX rename 优先）；单测
- [x] 4.3 `SftpEditorDialog.vue`：CodeMirror 编辑、脏关闭确认、保存反馈；SftpPanel 预览弹窗升级为编辑器入口
- [x] 4.4 目录大小统计：主进程 `sftpDirSize`（条目上限 20000、不跟随链接）+ 右键菜单入口与结果提示 + 单测

## 5. 文案与验证

- [x] 5.1 i18n 中英键（双栏、队列、编辑器、目录大小、并发设置）对齐
- [x] 5.2 `npm run typecheck` + `npx vitest run` 全绿；prettier 触碰文件
- [x] 5.3 `npx openspec validate sftp-enhancements --strict`
- [x] 5.4 `npm run dev` 用户预览（双栏拖拽、暂停续传、编辑保存备份、目录大小、搜索回归）
- [x] 5.5 提交并更新 `execution-log.md`
