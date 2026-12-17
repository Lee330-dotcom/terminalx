# 执行日志（execution-log.md）

## 2026-12-17

- 实现：
  - 共享类型与持久化：`src/shared/types.ts` 的 `UiSkin` 新增 `phosphor | linear | moss | noir`；`src/main/store/settingsStore.ts` 的 `UI_SKINS` / `normalizeUiSkin` 接受四者，非法值回落 `default`。
  - 主题：`src/renderer/src/theme/index.ts` 新增 8 个预设：`phosphor-day`（#127a3a / #eef5ee / #f6faf6）、`phosphor-night`（#39ff88 / #070b08 / #0d140f）、`linear-day`（#2f6fed / #f5f7fb / #ffffff）、`linear-night`（#5aa9ff / #0b0f17 / #131a26）、`moss-day`（#5e7a52 / #f0f1e9 / #f7f8f1）、`moss-night`（#9db68c / #141815 / #1a1f1b）、`noir-day`（#8a651a / #f7f3ea / #fbf8f1）、`noir-night`（#e8c37a / #0d0d0f / #141416）；`SKIN_VALUES` 与 `render()` 写入对应 `data-skin`。
  - 设置面板：`SettingsPanel.vue` 界面风格新增四个选项，`applySkin` 改为 `SKIN_PRESET_IDS` 映射表，按当前明暗套用 `*-night` / `*-day` 预设并一次保存；选项区 `.skin-row` 自动换行；`i18n.ts` 中英新增四个皮肤名与 8 个预设名。
  - 样式：新建 `skin-phosphor.css`（全直角、等宽字体贯穿、CRT 字符眉标与方块光标、`TTY.INDEX` 编号）、`skin-linear.css`（50px 紧凑标题栏、6–10px 圆角、淡蓝激活底与 2px 激活线）、`skin-moss.css`（发丝细线、柔圆角、绿点眉标、日式手册留白）、`skin-noir.css`（直角细线、金线与等宽眉标、`ATELIER · NOIR` / `NOIR EDITION`），并在 `assets/main.css` 依次引入。
- 预览期修复：
  - 苔纸皮肤侧栏眉标 `CONNECTIONS` 与连接标题重叠 → `.sidebar-eyebrow, .workspace-eyebrow` 改为 `display: flex; width: fit-content;`，绿点伪元素对齐正常。
- 测试：
  - `src/main/store/__tests__/settingsStore.test.ts`：参数化验证 7 个非经典风格（winc / termius / signal / phosphor / linear / moss / noir）持久化与重载恢复，非法值回落 `default`。
  - `src/renderer/src/components/__tests__/SettingsPanel.test.ts`：参数化验证四个新风格在深色底写入 `*-night`、浅色底写入 `*-day` 预设，并设置 `data-skin`。
- 验证：
  - prettier 检查通过；`npm run typecheck` 通过；`npx openspec validate lab-skin-collection --strict` 通过。
  - `npx vitest run` 全量 792/793 通过，唯一失败为 `zmodem.interop.test.ts` 的已知全量并行假超时，单跑 2/2 通过。
  - CDP 逐套验证四风格深 / 浅色、设置面板、表格 / 卡片视图与本地终端截图，计算样式与预设令牌一致；`npm run dev` 用户预览确认后提交推送。
