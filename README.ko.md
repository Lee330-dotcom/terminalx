<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <strong>한국어</strong>
</p>

<p align="center">
  <img src="resources/icon.png" alt="terminalX 앱 아이콘" width="88" />
</p>

# terminalX

> SSH 연결, 터미널, 파일 전송, AI 작업을 한곳에서 처리하는 데스크톱 워크스페이스입니다.

<p align="center">
  <a href="https://github.com/Lee330-dotcom/terminalx/releases/latest">최신 버전 다운로드</a>
  · <a href="CHANGELOG.md">변경 로그</a>
</p>

## 주요 기능

| 기능                    | 할 수 있는 작업                                                                                                                    |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **연결 관리**           | 그룹과 즐겨찾기로 SSH 호스트를 정리하고, 지연 시간을 확인하며 비밀번호·키 로그인과 Qizhi 배스천 설정 원클릭 가져오기를 지원합니다. |
| **터미널**              | 여러 탭과 분할 화면, 세션·탭 간 입력 브로드캐스트, 명령 패널·출력 검색·세션 녹화를 활용합니다.                                     |
| **SFTP 파일 작업 공간** | 원격 파일 탐색, 드래그 앤 드롭 전송, 전송 재개, 파일 편집을 지원합니다.                                                            |
| **AI와 MCP**            | 세션 분석, 연결 진단, 일괄 작업, Runbook 생성, 외부 MCP 연동과 로컬 Agent 도구 원클릭 추가를 지원합니다.                           |
| **보안과 테마**         | 자격 증명을 로컬에서 암호화하고 호스트 지문을 확인합니다. 명령 승인 정책과 테마도 설정할 수 있습니다.                              |

## 다운로드 및 설치

[GitHub Releases](https://github.com/Lee330-dotcom/terminalx/releases/latest)에서 운영 체제에 맞는 설치 파일을 받으세요.

- **macOS:** `.dmg`를 열고 terminalX를 응용 프로그램 폴더로 드래그하세요. 처음 실행이 차단되면 시스템 설정의 **개인정보 보호 및 보안**에서 허용하세요.
- **Windows:** `.exe` 설치 프로그램을 실행하고 안내에 따라 설치하세요.

## 로컬 개발

**Node.js 20 이상**과 npm이 필요합니다.

```bash
git clone https://github.com/Lee330-dotcom/terminalx.git
cd terminalx
npm install
npm run dev
```

## 빌드

```bash
npm run build:mac    # macOS .dmg
npm run build:win    # Windows 설치 프로그램
npm run build:linux  # Linux 패키지
```

주요 확인 명령: `npm run typecheck`, `npm run lint`, `npm test`

## 기술 스택

Electron · Vue 3 · TypeScript · xterm.js · ssh2 · Element Plus

## 라이선스

MIT
