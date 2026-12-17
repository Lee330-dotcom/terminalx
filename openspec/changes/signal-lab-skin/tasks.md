# 实施任务（tasks.md）

## 1. 风格标识、预设与持久化

- [x] 1.1 `src/shared/types.ts`：`UiSkin` 新增 `'signal'`
- [x] 1.2 `src/main/store/settingsStore.ts`：`normalizeUiSkin` 接受 `signal`
- [x] 1.3 `src/renderer/src/theme/index.ts`：新增 `signal-paper` / `signal-night` 预设，`render` 写入 `data-skin="signal"`
- [x] 1.4 `src/renderer/src/components/SettingsPanel.vue`：界面风格新增选项，`applySkin` 按明暗套用信号预设
- [x] 1.5 `src/renderer/src/i18n.ts`：新增中英文皮肤名与预设名

## 2. 界面样式

- [x] 2.1 新建 `src/renderer/src/assets/skin-signal.css`：令牌、标题栏、侧栏、连接中心 / 连接表 / 卡片、标签与终端窗格、右侧面板、设置窗口、Element Plus 控件
- [x] 2.2 `src/renderer/src/assets/main.css`：引入 `skin-signal.css`

## 3. 测试与验证

- [x] 3.1 `src/main/store/__tests__/settingsStore.test.ts`：信号风格持久化与非法值回落
- [x] 3.2 `src/renderer/src/components/__tests__/SettingsPanel.test.ts`：选项展示与深浅预设切换
- [x] 3.3 prettier 触碰文件；`npm run typecheck` 通过
- [x] 3.4 `npx vitest run` 全绿
- [x] 3.5 `npx openspec validate signal-lab-skin --strict` 通过
- [x] 3.6 `npm run dev` 用户预览确认
- [x] 3.7 勾选任务、记录 `execution-log.md`，提交并推送
