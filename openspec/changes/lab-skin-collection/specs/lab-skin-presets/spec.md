# lab-skin-presets Specification

## Purpose

新增四套界面风格：磷光绿·复古终端（`phosphor`）、静蓝工业·Linear（`linear`）、苔纸·素简（`moss`）、黑金·夜航（`noir`），与经典 / 纸墨 / 深空 / 信号实验室并列，共 8 个可选风格；每套风格拥有浅色与深色两个主题预设，可在设置中切换并持久化。

## ADDED Requirements

### Requirement: 四套新风格可选并持久化

系统 SHALL 在设置 → 主题界面 → 界面风格中提供「磷光绿·复古终端」「静蓝工业·Linear」「苔纸·素简」「黑金·夜航」四个选项；选择后 MUST 持久化对应的 `uiSkin` 值（`phosphor` / `linear` / `moss` / `noir`），重启后保持；未知的 `uiSkin` 值 MUST 回落为经典风格。

#### Scenario: 设置面板切换新风格

- **WHEN** 用户在界面风格中选择「磷光绿·复古终端」「静蓝工业·Linear」「苔纸·素简」或「黑金·夜航」
- **THEN** 设置保存对应 `uiSkin`，根元素 `data-skin` 为对应标识，界面立即切换为该风格样式

#### Scenario: 按当前明暗自动套用预设

- **WHEN** 当前为深色底时选择任一新风格
- **THEN** 同时写入对应夜间预设：
  - `phosphor-night`（#39ff88 / #070b08 / #0d140f）
  - `linear-night`（#5aa9ff / #0b0f17 / #131a26）
  - `moss-night`（#9db68c / #141815 / #1a1f1b）
  - `noir-night`（#e8c37a / #0d0d0f / #141416）
- **WHEN** 当前为浅色底时选择任一新风格
- **THEN** 同时写入对应日间预设：
  - `phosphor-day`（#127a3a / #eef5ee / #f6faf6）
  - `linear-day`（#2f6fed / #f5f7fb / #ffffff）
  - `moss-day`（#5e7a52 / #f0f1e9 / #f7f8f1）
  - `noir-day`（#8a651a / #f7f3ea / #fbf8f1）

#### Scenario: 持久化与非法值回落

- **WHEN** 设置中保存 `uiSkin` 为四个新风格之一后重新加载设置
- **THEN** 读取结果保持原值
- **WHEN** 配置中的 `uiSkin` 为未知字符串
- **THEN** 归一化为 `default`，不产生运行时错误

### Requirement: 四套新风格的视觉系统

新风格启用时 MUST 呈现各自独立且扁平极简的视觉语言；MUST NOT 使用渐变或毛玻璃模糊作为主背景；标题 MUST 使用系统无衬线字体（中文不回退宋体）；强调色上的文字 MUST 保持可读对比（浅色强调色配白字对比度 ≥ 4.5）。

#### Scenario: 磷光绿·复古终端

- **WHEN** 启用 `phosphor` 风格
- **THEN** 全界面直角、等宽字体贯穿、深色底 `#070b08` + 磷光绿 `#39ff88`（浅色底 `#eef5ee` + `#127a3a`），呈现 CRT 字符眉标、方块光标与直角分段控件的复古终端质感

#### Scenario: 静蓝工业·Linear

- **WHEN** 启用 `linear` 风格
- **THEN** 深色底 `#0b0f17` + 冰蓝 `#5aa9ff`（浅色底 `#f5f7fb` + `#2f6fed`），50px 紧凑标题栏、6–10px 圆角、淡蓝激活底与底边 2px 激活线，呈现高密度现代 SaaS 工具感

#### Scenario: 苔纸·素简

- **WHEN** 启用 `moss` 风格
- **THEN** 浅色底 `#f0f1e9` + 苔绿 `#5e7a52`（深色底 `#141815` + `#9db68c`），发丝细线、柔圆角、绿点眉标与低饱和留白，呈现日式手册式素简质感

#### Scenario: 黑金·夜航

- **WHEN** 启用 `noir` 风格
- **THEN** 深色底 `#0d0d0f` + 古金 `#e8c37a`（浅色底 `#f7f3ea` + 青铜金 `#8a651a`），直角细线、金色栏线 / 顶边线与 `ATELIER · NOIR` / `NOIR EDITION` 等宽眉标，呈现克制的夜航仪表质感

#### Scenario: 既有皮肤不受影响

- **WHEN** 用户选择经典 / 纸墨 Winc / 深空 Termius / 信号实验室皮肤
- **THEN** 原有视觉与交互保持不变，四个新风格样式不生效
