# 执行日志（execution-log.md）

## 2026-12-14

- 创建 change `sftp-enhancements`（proposal / design / tasks / specs），`openspec validate --strict` 通过。
- 实现：
  - 共享类型：`Settings.transferConcurrency`（1–4 默认 2）、本地列举 / 队列控制 / 编辑器 / 目录大小类型与 IPC 通道。
  - 设置：`settingsStore.normalizeTransferConcurrency` + 默认值与读写归一化；设置面板「文件传输」并发数入口。
  - 本地文件服务：新增 `src/main/local/localFsService.ts`（默认 home、上级目录、条目元数据）并接通 `localFsList` 通道。
  - 传输引擎：新增 `src/main/ssh/transferQueue.ts`——任务状态机、并发调度、暂停/继续/取消/重试、`.part` 续传（下载 `dest.part` / 上传 `remote.part`）、完成原子改名；`sftpService` 上传/下载改为入队并复用进度事件；新增 `sftpQueueList`、`sftpTaskPause|Resume|Cancel|Retry` IPC 与 `evTransferUpdate` 事件。
  - 双栏视图：`LocalFilePane.vue`（面包屑/上级/刷新/列表/双击进目录）；`SftpPanel` 单栏/双栏切换（localStorage 记忆、双栏自动加宽）；`sftpDrag.ts` 自定义 MIME 实现双向拖拽上传/下载。
  - 内置编辑器：`sftpEditRead`（5MB 上限）/ `sftpEditSave`（备份 + 临时文件 + POSIX rename 优先）；`SftpEditorDialog.vue`（CodeMirror、脏关闭确认、保存反馈），预览弹窗升级为编辑器入口。
  - 目录大小：`sftpDirSize`（条目上限 20000、不跟随链接）+ 右键菜单入口与结果提示。
  - 传输条：每个任务状态与暂停/继续/取消/重试按钮。
- 预览轮反馈修复（同日）：
  - 文件工作区第二个视图按钮原为占位 → 实现真实列表视图（平铺当前目录、目录优先、名称/大小/权限/修改时间列、复用拖拽/右键/双击），模式持久化 `terminalx.sftpViewMode`。
  - 中文回退宋体 → `applyUiFont` 字体栈 CJK 家族前置（`--tx-font` / `--el-font-family` / body）。
  - macOS 原生 title 气泡不可靠 → 新增全局自绘悬停气泡引擎 `utils/tooltip.ts`（400ms 延迟、深色气泡、位置 clamp、运行期 `[title]`→`data-tip`，全应用生效），各面板补齐按钮 `title` 文案。
  - 传输记录抽屉视觉重做：自定义分段筛选（全部/下载/上传）、方向图标块、状态软底胶囊、图标操作按钮、空态与路径/错误弱化展示，全部走 `--tx-*` 令牌。
- 验证：
  - `npm run typecheck` 通过（node + web）。
  - `npx vitest run`：51 文件 / 514 用例全部通过（新增 transferQueue、localFsService、tooltip、settingsStore 归一化等用例）。
  - CDP 运行时截图确认：列表视图 24 行真实数据、冷启动字体栈 `"Helvetica Neue", "PingFang SC", ...`、悬停气泡显示「连接」、传输记录抽屉 7 条记录/3 个筛选项渲染正常。
  - i18n 双语键对齐。
- 用户预览确认通过（2026-12-14）。
