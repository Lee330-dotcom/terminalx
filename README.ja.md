<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <strong>日本語</strong> · <a href="README.ko.md">한국어</a>
</p>

<p align="center">
  <img src="resources/icon.png" alt="terminalX アプリアイコン" width="88" />
</p>

# terminalX

> SSH 接続、ターミナル、ファイル転送、AI 支援をひとつにまとめたデスクトップワークスペースです。

<p align="center">
  <a href="https://github.com/Lee330-dotcom/terminalx/releases/latest">最新バージョンをダウンロード</a>
  · <a href="CHANGELOG.md">更新履歴</a>
</p>

## 主な機能

| 機能             | できること                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **接続管理**     | SSH ホストをグループやお気に入りで整理し、遅延を確認。パスワードと鍵認証に対応します。                                               |
| **ターミナル**   | タブや分割ペインを使い、セッションとタブをまたいで入力をブロードキャスト。コマンドパレット、出力検索、セッション録画も利用できます。 |
| **SFTP**         | リモートファイルの閲覧、ドラッグ＆ドロップ転送、転送の再開、ファイル編集に対応します。                                               |
| **AI と MCP**    | セッション分析、接続診断、ファイル作業、複数ホストの一括操作、Runbook 生成、双方向の外部 MCP 連携に対応します。                      |
| **安全性と外観** | 認証情報はローカルで暗号化。ホスト鍵を確認し、コマンド承認やテーマを設定できます。                                                   |

## ダウンロード

[GitHub Releases](https://github.com/Lee330-dotcom/terminalx/releases/latest) からお使いの OS 向けインストーラーをダウンロードしてください。

- **macOS：** `.dmg` を開き、terminalX を「アプリケーション」へドラッグします。初回起動がブロックされた場合は、「システム設定 → プライバシーとセキュリティ」で許可してください。
- **Windows：** `.exe` インストーラーを実行し、画面の案内に従ってください。

## 開発環境

**Node.js 20 以降**と npm が必要です。

```bash
git clone https://github.com/Lee330-dotcom/terminalx.git
cd terminalx
npm install
npm run dev
```

## ビルド

```bash
npm run build:mac    # macOS .dmg
npm run build:win    # Windows インストーラー
npm run build:linux  # Linux パッケージ
```

主なチェック：`npm run typecheck`、`npm run lint`、`npm test`

## 技術スタック

Electron · Vue 3 · TypeScript · xterm.js · ssh2 · Element Plus

## ライセンス

MIT
