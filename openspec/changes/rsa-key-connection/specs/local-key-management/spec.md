# local-key-management Specification

## Purpose

让用户在本机安全地获得一把 RSA 密钥对，或复用 `~/.ssh/` 下已有的私钥，用于登录只接受私钥认证的远程服务器；整个过程私钥明文不离开主进程。

## ADDED Requirements

### Requirement: 生成本机 RSA 密钥对

系统 SHALL 支持在新建连接流程中一键生成一对 RSA 密钥，并把私钥落盘到用户 `~/.ssh/` 目录、回填其路径。

#### Scenario: 生成 RSA 4096 密钥对

- **WHEN** 用户点击「生成密钥对（RSA 4096）」
- **THEN** 系统生成一对 RSA 密钥，私钥写入 `~/.ssh/id_rsa_pum_<主机>_<时间戳>`，并返回公钥单行文本、私钥路径、类型、位数与指纹

#### Scenario: 私钥文件权限受限

- **WHEN** 密钥对在类 Unix 系统上生成成功
- **THEN** 私钥文件权限 MUST 为 `600`，`~/.ssh` 目录权限 MUST 为 `700`（Windows 不做 chmod）

#### Scenario: 不覆盖已有密钥

- **WHEN** 目标文件名已存在
- **THEN** 系统 MUST 生成新的文件名（追加序号或时间戳），MUST NOT 覆盖已有文件

#### Scenario: 生成的密钥类型为 RSA

- **WHEN** 用户触发生成
- **THEN** 生成结果 MUST 为 RSA 类型（默认 4096 位），MUST NOT 生成 ed25519 等其他类型

### Requirement: 扫描本机已有私钥

系统 SHALL 能扫描用户 `~/.ssh/` 目录，列出所有可作为认证凭据的私钥，并标注其类型、指纹与是否加密。

#### Scenario: 列出本机私钥

- **WHEN** 用户在「选择本机已有密钥」中点击扫描
- **THEN** 系统返回 `~/.ssh/` 下每个私钥文件的路径、文件名、类型、位数、指纹、是否加密，并按最近修改时间倒序排列

#### Scenario: 排除非私钥文件

- **WHEN** 扫描 `~/.ssh/` 目录
- **THEN** 系统 MUST 排除 `.pub` 公钥、`known_hosts`、`known_hosts.old`、`config`、`authorized_keys` 等非私钥文件及子目录

#### Scenario: 标记不兼容的密钥类型

- **WHEN** 扫描到非 RSA 类型的私钥（如 ed25519）
- **THEN** 系统 MUST 将该项标记为不兼容，界面 MUST 灰显且不可选中

#### Scenario: 带口令的私钥

- **WHEN** 扫描到受口令保护的私钥
- **THEN** 系统 MUST 正常返回该条目并标记为已加密，MUST NOT 因无法解密而报错或跳过

#### Scenario: 单个文件解析失败

- **WHEN** 某个候选文件无法解析为私钥
- **THEN** 系统 MUST 跳过该文件，不影响其余条目的返回

### Requirement: 私钥明文不出主进程

系统 SHALL 保证任何密钥相关的 IPC 响应都不包含私钥明文。

#### Scenario: 生成响应不含私钥

- **WHEN** 渲染进程调用生成接口
- **THEN** 返回结果 MUST 只包含公钥文本、私钥路径、类型、位数、指纹，MUST NOT 包含私钥内容

#### Scenario: 扫描响应不含私钥

- **WHEN** 渲染进程调用扫描接口
- **THEN** 返回结果 MUST 只包含路径与元数据，MUST NOT 包含任何私钥内容
