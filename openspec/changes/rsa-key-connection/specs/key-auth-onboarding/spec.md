# key-auth-onboarding Specification

## Purpose

把"用私钥连接只接受密钥认证的服务器"变成一条有引导的路径：默认私钥认证，能生成/选择密钥，能提示把公钥登记到堡垒机，并能当场测试连接是否成功。

## ADDED Requirements

### Requirement: 默认私钥认证

系统 SHALL 在新建连接时默认使用私钥作为验证方式；编辑已有连接时 MUST 沿用其原有验证方式，不被默认值覆盖。

#### Scenario: 新建连接默认私钥

- **WHEN** 用户打开新建连接对话框
- **THEN** 验证方式 MUST 默认选中「私钥」

#### Scenario: 编辑连接保留原验证方式

- **WHEN** 用户编辑一条原本使用密码认证的连接
- **THEN** 验证方式 MUST 保持为「密码」，MUST NOT 被默认值改写

### Requirement: 生成密钥后的公钥登记引导

系统 SHALL 在生成密钥后向用户展示公钥，并提供将其登记到堡垒机的引导。

#### Scenario: 展示并可复制公钥

- **WHEN** 密钥生成成功
- **THEN** 界面 MUST 展示公钥全文，并提供「复制公钥」按钮，复制内容 MUST 为完整的 OpenSSH 公钥单行文本

#### Scenario: 提供堡垒机入口

- **WHEN** 用户查看密钥引导区
- **THEN** 界面 MUST 提供打开堡垒机密钥管理页 `https://pum.haier.net/shterm/#/loginuser/sshkey` 的入口

#### Scenario: 展示登记步骤

- **WHEN** 密钥生成成功
- **THEN** 界面 MUST 展示三步引导：复制公钥 → 在堡垒机「账号设置 → 密钥管理 → 新建」粘贴保存 → 返回测试连接

#### Scenario: 私钥自动回填

- **WHEN** 密钥生成成功
- **THEN** 私钥文件路径 MUST 自动回填到表单，用户无需手动选择或粘贴私钥

### Requirement: 选择本机已有密钥并回填

系统 SHALL 允许用户从扫描结果中选择一把 RSA 私钥，并自动回填其路径。

#### Scenario: 选中后回填路径

- **WHEN** 用户在扫描列表中选中一把 RSA 私钥
- **THEN** 该私钥的文件路径 MUST 被自动填入表单的私钥文件字段

#### Scenario: 口令私钥需提示补填

- **WHEN** 用户选中的私钥带有口令
- **THEN** 界面 MUST 提示用户填写私钥口令（passphrase）

### Requirement: 复制连接时继承认证凭据

系统 SHALL 在用户复制（克隆）一条连接时，把源连接的认证凭据一并复制给新连接，且凭据复制 MUST 在主进程内完成、MUST NOT 经 IPC 返回渲染层。

#### Scenario: 复制私钥连接继承凭据
- **WHEN** 用户对一条已配置 RSA 私钥（含口令）的连接点「更多 → 复制」，凭据字段保持为空并保存
- **THEN** 新连接 MUST 继承源连接的私钥文件路径、私钥内容与口令，凭据由主进程从 `vault.get(源id)` 克隆到 `vault.set(新id, ...)`
- **AND** 源连接的凭据 MUST NOT 被修改或删除

#### Scenario: 复制密码连接继承凭据
- **WHEN** 用户对一条密码认证的连接点「复制」并保存
- **THEN** 新连接 MUST 继承源连接的密码

#### Scenario: 用户填写的凭据优先
- **WHEN** 用户复制连接时在新连接表单里填写了新的私钥文件或密码
- **THEN** 新连接 MUST 使用用户输入的新凭据，MUST NOT 使用源凭据

#### Scenario: 源凭据缺失时降级
- **WHEN** 源连接在凭据库中没有凭据
- **THEN** 新连接 MUST 照常创建、凭据为空，MUST NOT 报错

#### Scenario: 复制响应不含凭据
- **WHEN** 渲染层调用复制连接接口
- **THEN** 响应 MUST 只包含新连接的元数据，MUST NOT 包含任何凭据明文

### Requirement: 连接测试闭环

系统 SHALL 允许用户在保存前测试私钥连接是否可用。

#### Scenario: 测试成功

- **WHEN** 用户填好密钥与连接信息后点击「测试连接」，且公钥已正确登记、私钥匹配
- **THEN** 系统 MUST 提示连接成功

#### Scenario: 未登记公钥时给出可读提示

- **WHEN** 用户尚未在堡垒机登记公钥就点击「测试连接」
- **THEN** 系统 MUST 给出认证失败的可读提示，并提示"请确认已在堡垒机登记该公钥"
