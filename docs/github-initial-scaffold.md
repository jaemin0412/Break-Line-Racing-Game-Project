# Break-Line 레이싱 게임

> 여러 플레이어가 같은 트랙에서 실시간으로 경쟁하는 멀티플레이 레이싱 게임 프로젝트입니다.

## 프로젝트 소개

Break-Line은 친구들과 레이스 방에 입장해 함께 달리고, 완주 기록과 순위를 비교하는 경쟁형 레이싱 게임을 목표로 합니다. 이 저장소는 프로젝트 파일을 프론트엔드, 백엔드, 데이터베이스로 나누어 관리합니다.

## 프로젝트 목표

- 차량을 조작해 트랙을 달리는 레이싱 플레이를 구현합니다.
- 방 생성과 참가를 통해 여러 플레이어가 같은 경기에 참여하게 합니다.
- 경기 중 차량 위치와 진행 상태를 실시간으로 동기화합니다.
- 완주 기록과 경기 결과를 저장하고 순위를 보여줍니다.

## 주요 기능

- [ ] 차량 조작 및 충돌 처리
- [ ] 트랙, 체크포인트, 랩 수 구현
- [ ] 레이스 방 생성 및 참가
- [ ] 실시간 멀티플레이 동기화
- [ ] 결승 순위 및 기록 표시
- [ ] 경기 결과와 사용자 기록 저장

## 기술 스택 초안

아래 내용은 다인용 실시간 레이싱 게임을 위한 **제안**입니다. 실제로 선택한 기술과 다르면 이 표를 수정하세요.

| 영역 | 제안 기술 | 용도 |
|---|---|---|
| 프론트엔드 | TypeScript, Phaser 3, Vite | 브라우저 게임 화면과 조작 구현. Phaser 3는 2D 게임 기준입니다. |
| 백엔드 | Node.js, TypeScript, Express | API와 게임 서버 구성 |
| 실시간 통신 | Socket.IO | 방 참가와 경기 중 플레이어 상태 전달 |
| 데이터베이스 | PostgreSQL, Prisma | 사용자, 경기 결과, 기록 저장 |
| 버전 관리 | Git, GitHub | 코드 변경 이력과 협업 관리 |

3D 게임을 만들 계획이라면 프론트엔드 엔진 선택을 Three.js 또는 다른 3D 엔진으로 바꾸는 것을 검토하세요.

## 시스템 구성

```text
브라우저 게임 (frontend)
  ├─ HTTP API ───────────────> 게임 서버 (backend)
  └─ Socket.IO 실시간 통신 <──> 게임 서버 (backend)
                                     │
                                     └─ PostgreSQL (database)
```

프론트엔드는 화면 표시와 입력을 담당합니다. 백엔드는 방과 경기 상태를 관리합니다. 데이터베이스에는 사용자 및 경기 결과처럼 저장이 필요한 정보를 기록합니다.

## 폴더 구조

```text
Break-line/
├── README.md
├── .gitignore
├── frontend/              # 게임 화면, 입력, 렌더링, 클라이언트 통신
│   ├── public/            # 정적 파일
│   └── src/
│       ├── assets/        # 이미지, 사운드 등 게임 에셋
│       ├── components/    # 메뉴, HUD 등 UI 컴포넌트
│       ├── game/          # 게임 장면, 차량, 트랙 로직
│       ├── network/       # API 및 실시간 통신 클라이언트
│       └── styles/        # 스타일 파일
├── backend/               # API, 경기 규칙, 실시간 방 서버
│   └── src/
│       ├── api/           # HTTP API 라우트
│       ├── config/        # 환경 설정
│       ├── game/           # 경기 상태 및 규칙
│       ├── realtime/       # Socket.IO 이벤트와 방 관리
│       └── services/      # 사용자·경기 서비스
└── database/              # DB 스키마, 마이그레이션, 시드 데이터
    ├── migrations/
    └── seeds/
```

## 환경 변수 예시

실제 비밀번호나 API 키는 GitHub에 올리지 마세요. 예시 파일을 복사해 `.env`를 만들고, 개인 값은 `.env`에만 입력합니다.

- 프론트엔드: `frontend/.env.example`
- 백엔드: `backend/.env.example`

## 로컬 실행 준비

이 저장소에는 아직 게임 실행 코드와 패키지 설정 파일이 없습니다. 기술 스택을 정한 뒤 각 폴더에 앱 파일과 `package.json` 등을 추가하고, 이 절에 설치 및 실행 명령을 기록하세요.

## GitHub에 첫 푸시

저장소 폴더에서 아래 명령을 실행합니다. 이미 Git 저장소로 초기화했거나 `origin` 원격 저장소를 등록했다면 해당 명령은 다시 실행하지 마세요.

```bash
git init
git branch -M main
git remote add origin https://github.com/jaemin0412/Break-Line-Racing-Game-Project.git
git add .
git commit -m "chore: add project structure"
git push -u origin main
```

기능은 `main`에 바로 넣기보다 브랜치에서 작업한 뒤 Pull Request로 제안하세요. 예를 들어 `feat/racing-controls` 브랜치를 만들어 차량 조작 기능을 구현하고, GitHub에서 해당 브랜치에서 `main`으로 PR을 생성할 수 있습니다.
