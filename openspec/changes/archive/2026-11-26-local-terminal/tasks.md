# 实施任务（tasks.md）

## 1. 依赖与打包

- [x] 1.1 `package.json`：`dependencies` 加 `node-pty`；`allowScripts` 放行 `node-pty`
- [x] 1.2 新增 `scripts/fix-node-pty-helper.mjs`：postinstall 把 `prebuilds/<platform>-<arch>/spawn-helper` 设为可执行（Windows 跳过）；`postinstall` 串上该脚本
- [x] 1.3 `electron-builder.yml`：`asarUnpack` 增加 `node_modules/node-pty/**`

## 2. 共享类型与设置

- [x] 2.1 `src/shared/types.ts`：新增 `SessionType`、`LocalShellConfig`、`LocalShellCandidate`；`Settings` 新增 `localShell`
- [x] 2.2 `src/main/store/settingsStore.ts`：`localShell` 默认值与归一化（shell 回落、args 切分、env 过滤）

## 3. 主进程：本地 Shell

- [x] 3.1 新增 `src/main/local/shellDiscovery.ts`：按平台探测 shell（注入 platform/env/readFile 便于测试）
- [x] 3.2 新增 `src/main/local/ptyLoader.ts`：懒加载 `node-pty`，失败时抛可读错误
- [x] 3.3 新增 `src/main/local/localShellService.ts`：PTY 生命周期（open/input/resize/close/disposeAll），pty 工厂可注入；退出转 `disconnected`；关闭时按进程组回收
- [x] 3.4 `src/main/appContext.ts`：装配 `LocalShellService`；会话输入/尺寸/关闭按 sessionId 路由
- [x] 3.5 `src/main/ipc.ts`：新增 `local:open`、`local:list-shells`；`aiAnalyze` 拦截本地会话
- [x] 3.6 `src/main/index.ts`：`before-quit` 回收全部本地 shell
- [x] 3.7 `src/preload/index.ts`：暴露 `openLocalSession`、`listLocalShells`

## 4. 渲染层

- [x] 4.1 `src/renderer/src/stores/workspace.ts`：`PaneState` 增加 `sessionType`；新增本地会话打开/重开动作
- [x] 4.2 `src/renderer/src/components/workspace/TerminalPane.vue`：Local 徽标、「会话已结束」覆盖层、本地会话隐藏 AI 入口
- [x] 4.3 `src/renderer/src/components/workspace/PanePicker.vue`：增加「新建本地终端」项
- [x] 4.4 `src/renderer/src/components/CommandPalette.vue`：增加「新建本地终端」动作
- [x] 4.5 `src/renderer/src/App.vue`：连接中心增加「本地终端」按钮；命令面板动作接线；本地会话不触发 AI 总结
- [x] 4.6 `src/renderer/src/components/SettingsPanel.vue`：新增「本地终端」分区（shell/参数/目录/环境变量）
- [x] 4.7 `src/renderer/src/i18n.ts`：新增文案（中英）

## 5. 测试

- [x] 5.1 新增 `src/main/local/__tests__/shellDiscovery.test.ts`：三平台探测单测
- [x] 5.2 新增 `src/main/local/__tests__/localShellService.test.ts`：生命周期单测（mock pty）
- [x] 5.3 新增 `src/e2e/localTerminal.spec.ts`：真实 Electron 打开本地终端 → 回显 → exit → 覆盖层 → 重新打开
- [x] 5.4 新增 `src/e2e/verify-local-shell.manual.ts`：打包产物手动验证脚本

## 6. 验证与收尾

- [x] 6.1 `npm run typecheck` 通过
- [x] 6.2 `npm run test` 通过（含新增单测）
- [x] 6.3 `npm run test:e2e` 通过
- [x] 6.4 `npm run dev` 供用户预览：本地终端可用、AI/MCP 隔离生效
- [x] 6.5 `openspec validate local-terminal --strict` 通过
