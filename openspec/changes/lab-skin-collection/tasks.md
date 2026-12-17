# 实施任务（tasks.md）

## 1. 风格标识、预设与持久化

- [x] 1.1 `src/shared/types.ts`：`UiSkin` 新增 `'phosphor' | 'linear' | 'moss' | 'noir'`
- [x] 1.2 `src/main/store/settingsStore.ts`：`UI_SKINS` 白名单接受四个新风格
- [x] 1.3 `src/renderer/src/theme/index.ts`：新增 8 个 `*-day` / `*-night` 预设，`render` 写入对应 `data-skin`
- [x] 1.4 `src/renderer/src/components/SettingsPanel.vue`：界面风格新增四个选项，`applySkin` 改为预设映射表并按明暗套用，选项区自动换行
- [x] 1.5 `src/renderer/src/i18n.ts`：新增中英文皮肤名与 8 个预设名

## 2. 界面样式

- [x] 2.1 新建 `src/renderer/src/assets/skin-phosphor.css`
- [x] 2.2 新建 `src/renderer/src/assets/skin-linear.css`
- [x] 2.3 新建 `src/renderer/src/assets/skin-moss.css`
- [x] 2.4 新建 `src/renderer/src/assets/skin-noir.css`
- [x] 2.5 `src/renderer/src/assets/main.css`：引入上述四个皮肤文件

## 3. 测试与验证

- [x] 3.1 `src/main/store/__tests__/settingsStore.test.ts`：参数化验证新风格持久化与非法值回落
- [x] 3.2 `src/renderer/src/components/__tests__/SettingsPanel.test.ts`：四个新风格选项展示与深浅预设切换
- [x] 3.3 prettier 触碰文件；`npm run typecheck` 通过
- [x] 3.4 `npx vitest run` 全绿
- [x] 3.5 `npx openspec validate lab-skin-collection --strict` 通过
- [x] 3.6 `npm run dev` 用户预览确认
- [x] 3.7 勾选任务、记录 `execution-log.md`，提交并推送
