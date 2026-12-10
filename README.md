# FOCURVE

FoCurve는 집중할 시간을 정하고 Chrome에서 방해되는 사이트나 화면 요소를 제한하는 서비스입니다. 집중이 끝나면 실제 집중 시간과 사이트 접근 기록을 대시보드와 통계에서 확인할 수 있습니다.

경동대학교 캡스톤 디자인 팀 프로젝트입니다. 웹, 서버, Chrome 확장프로그램을 하나의 저장소에서 관리합니다.

**최신 통합 기준은 `develop`의 FoCurve 0.1.83입니다.** 2026년 12월 10일 [PR #117](https://github.com/kdu-sw-capstone/capstone-project/pull/117)로 병합한 [커밋 `8bdf387`](https://github.com/kdu-sw-capstone/capstone-project/commit/8bdf387a45b6de00ab219b001236bb8faa3ab813)을 기준으로 작성했습니다. [develop 최신 소스](https://github.com/kdu-sw-capstone/capstone-project/tree/develop) · [병합 후 CI 결과](https://github.com/kdu-sw-capstone/capstone-project/actions/runs/48496797317)

## 주요 기능

| 기능 | 사용 흐름 |
| --- | --- |
| 집중 세션 | 집중 시간과 목표를 설정하고 시작·일시정지·재개·종료합니다. 확장의 정책 적용·해제 확인을 웹 상태에 반영합니다. |
| 사이트 제한 | 사이트 단위 차단을 설정하고 YouTube·Instagram의 일부 화면 요소, 키워드, 민감 이미지에 대한 제한 옵션을 관리합니다. |
| 예약 관리 | 요일과 시간대를 지정해 집중·사이트 제한 예약을 관리하고, 사용시간 기준 잠금 정책을 설정합니다. |
| 기록과 통계 | 집중 시간, 사이트 접근·차단 기록과 시간대별 이용 패턴을 확인합니다. 대시보드에서 기록 기반 집중 피드백을 확인할 수 있으며, AI 생성은 동의와 생성 조건이 충족될 때 사용합니다. |
| 계정과 연결 | 이메일·Google·카카오로 로그인하고, Chrome 확장을 연결해 회원 설정과 브라우저 실행을 연동합니다. |

팀 베타에서 이 흐름을 확인할 때는 **확장 연결 확인 → 사이트 제한 설정 → 집중 시작 → 실제 차단 확인 → 종료·해제 확인 → 기록 확인** 순서로 진행합니다.

## 저장소 구조

| 경로 | 역할 |
| --- | --- |
| [`frontend/`](frontend/) | React·TypeScript·Vite 기반 웹. 계정, 대시보드, 집중 세션, 사이트·예약 관리, 통계 화면입니다. |
| [`runtime-server/`](runtime-server/) | Java 21·Spring Boot 기반 제품 서버. 계정·설치 연결, 정책·세션 제어, 기록·통계·피드백 API와 MySQL 마이그레이션이 있습니다. |
| [`extension/`](extension/) | Chrome Manifest V3 확장프로그램. 서비스 워커와 콘텐츠 스크립트가 Chrome의 차단 규칙과 페이지 내 제한을 적용·해제합니다. [0.1.83 매니페스트](extension/manifest.json) |
| [`backend/`](backend/) | 초기 개발 서버와 별도 검증을 보존한 모듈입니다. 공통 Maven Wrapper도 여기에 있습니다. |
| [`contracts/`](contracts/) | 웹·서버·확장 사이의 데이터 형식, 스키마와 검증용 데이터입니다. |
| [`distribution/`](distribution/) · [`scripts/`](scripts/) | 설치 계약, 패키징과 개발·검증 도구입니다. |
| [`docs/`](docs/) | 설계 명세, 검수 기준과 이전 개발 기록입니다. |

웹은 설정과 제어 요청을 서버에 보내고 결과를 표시합니다. 서버는 계정과 설치를 확인하고 정책·기록을 MySQL에 저장합니다. 실제 차단과 해제는 설치된 Chrome 확장이 수행하고, 서버는 확장이 보고한 결과를 저장합니다. [API·연동 설계](docs/design/02_시스템_테크설계/04_API_연동.md)

## 개발 환경과 실행

`develop`을 기준으로 작업합니다. 저장소의 Node 버전은 `24.19.0`([.nvmrc](.nvmrc)), 서버 빌드는 JDK 21을 사용합니다. 로컬 MySQL은 [`compose.yaml`](compose.yaml)의 8.4 설정을 따릅니다.

```bash
git clone --branch develop https://github.com/kdu-sw-capstone/capstone-project.git
cd capstone-project
```

### 웹 실행

저장소 루트에서 실행합니다. Vite는 `http://127.0.0.1:5173`에서 열리며, 개발 중 API 요청은 `127.0.0.1:8080`의 로컬 서버로 전달됩니다. 회원 기능을 확인하려면 로컬 제품 서버와 DB를 함께 준비합니다.

```bash
npm --prefix frontend ci
npm --prefix frontend run dev
```

### 제품 서버 빌드

```bash
bash backend/mvnw -f runtime-server/pom.xml -B -ntp verify
```

Windows PowerShell에서는 `.\backend\mvnw.cmd -f runtime-server/pom.xml -B -ntp verify`를 실행합니다. JAR는 `runtime-server/target/focurve-server-0.0.1-SNAPSHOT.jar`에 생성됩니다. 로컬 기동에는 전용 MySQL과 DB 접속 환경변수가 필요합니다. 이메일·소셜 로그인은 사용하는 제공자의 개발 환경 설정을 별도로 준비합니다. [.env 설정 예시](.env.example) · [런타임 서버 빌드 안내](runtime-server/README.md)

### Chrome 확장 로드

1. 시험용 Chrome 프로필에서 `chrome://extensions`를 열고 **개발자 모드**를 켭니다.
2. **압축해제된 확장 프로그램을 로드합니다**를 눌러 `manifest.json`이 있는 저장소의 `extension/` 폴더를 선택합니다.
3. **FoCurve Team Beta 0.1.83**을 확인합니다. 회원 기능을 시험할 때는 연결된 팀 베타 웹에서 로그인한 뒤 **설정 → 연결 관리**에서 이 Chrome의 연결 상태를 확인합니다. [팀 베타 연결 설정 소스](extension/integration/deployment-binding.js)

## 자동 검증

저장소 루트에서 웹·확장의 자동 검사를 실행할 수 있습니다. PowerShell에서 `npm.ps1` 실행이 제한된 경우 명령의 `npm`을 `npm.cmd`로 바꿉니다.

```bash
npm --prefix frontend ci
npm --prefix frontend test
npm --prefix frontend run build
npm --prefix extension ci
npm --prefix extension run check
npm --prefix extension test
```

| GitHub 검사 | 0.1.83 통합 기준 결과 |
| --- | --- |
| 웹 | 테스트 **1,353건 통과**, 프로덕션 빌드 성공 |
| Chrome 확장 | 테스트 **782건 통과**, JavaScript 문법 검사와 검증용 패키지 빌드 성공 |
| 제품 서버 | 테스트 **514건 통과**, 제품 DB 없이 실행한 CI에서 **205건 건너뜀**, JAR 빌드 성공 |
| 기존 백엔드 | 테스트 및 패키지 검사 성공 |
| 설치 계약 | 합성 설치 환경 검사 성공 |

위 집계는 병합된 `develop` 커밋에서 실행한 GitHub CI 결과입니다. 실제 Chrome 프로필, 운영 MySQL, 외부 로그인·메일·AI 연동은 환경별 수동 QA로 확인합니다. [CI 실행 로그](https://github.com/kdu-sw-capstone/capstone-project/actions/runs/48496797317) · [검수 시나리오](docs/design/04_검수_예시데이터/07_검증기준.md)

## 문서와 협업

- [설계 문서 안내](docs/design/00_문서안내.md) · [기능·화면·데이터 통합 명세](docs/design/FOCURVE_설계_통합본.md) · [설계도 목록](docs/design/07_설계도/페이지목록.md)
- [기여 규칙](CONTRIBUTING.md) · [Git 작업 순서](docs/GIT_GUIDE.md) · [팀 협업 기준](docs/TEAM_GUIDE.md)
- 저장소 기본 브랜치는 `main`이며 최신 통합본은 `develop`에 있습니다. 작업은 최신 `develop`에서 시작하고 검토와 병합은 PR로 진행합니다.
