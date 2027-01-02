# 브레이크라인 (Brakeline)

혼자 최고 랩 기록에 도전하는 오프라인 타임어택 또는 방 코드로 친구와 3랩을 겨루는 3D 아케이드 레이싱.
두 대의 차가 하나의 해안 서킷을 달리고, 결승선을 먼저 통과한 쪽이 이깁니다. 온라인 서버는 방·좌석·단계·타이머·체크포인트 순서·완주 순위만 판정하고, 각 브라우저는 자기 차를 직접 시뮬레이션합니다.

```bash
pnpm install
pnpm --dir server install   # 서버는 자체 lockfile을 씁니다
pnpm dev:server             # 심판 서버 ws://127.0.0.1:8787/ws (PORT로 변경)
pnpm dev                    # 클라이언트 (GAME_MULTIPLAYER_SIGNALING_URL 필요)
pnpm build                  # 타입 검사 + 프로덕션 빌드 + 용량 예산
pnpm test                   # 클라이언트 단위 테스트 (트랙·차량·프로토콜·저장·i18n·튜닝)
pnpm test:server            # 서버 프로토콜 테스트 (임의 포트에서 격리 실행)
pnpm test:e2e               # 이미 켜 둔 서버에 봇 2대를 붙여 실제 3랩 완주·순위 확인
pnpm smoke                  # 빌드 후: 헤드리스 브라우저 2대로 같은 방에서 실제 주행
pnpm smoke:time-attack      # 빌드 후: 서버 없이 브라우저 1대로 타임어택 주행
```

## 바탕화면 아이콘으로 실행 (Windows)

`pnpm shortcut`을 한 번 실행하면 바탕화면에 **브레이크라인** 아이콘이 생깁니다. 아이콘을 누르면 게임 화면, 회원 API,
온라인 서버가 한꺼번에 켜지고 기본 브라우저의 앱 창으로 게임이 열립니다. 터미널과 주소 입력은 필요 없습니다.

- 주소는 `pnpm dev`와 같은 `http://127.0.0.1:3000/`이라 저장된 기록과 고스트가 이어집니다. 이미 켜져 있으면 창만 엽니다.
- 코드가 바뀐 뒤 처음 누를 때만 설치와 빌드를 다시 하며, 그동안 준비 화면이 보입니다.
- 게임 창을 모두 닫으면 약 20초 뒤 서버도 꺼집니다.
- 회원 기능은 MySQL이 켜져 있어야 합니다. 서버 출력(`MAIL_TO_CONSOLE=1`의 메일 코드 포함)은 `.desktop/launcher.log`에 남습니다.
- 프로젝트 폴더나 Node.js 위치를 옮겼으면 `pnpm shortcut`을 다시 실행하세요.

## 로컬에서 2인 플레이

1. Vite 페이지 오리진을 허용해 서버를 켭니다.
   `ALLOWED_ORIGINS=http://127.0.0.1:3000,http://localhost:3000 pnpm dev:server`
   서버는 바인딩한 포트를 JSON 한 줄로 출력합니다.
2. `.env.local`(커밋 금지)에 `GAME_MULTIPLAYER_SIGNALING_URL=ws://127.0.0.1:8787/ws`를 넣고
   `pnpm dev`를 켭니다. Vite가 이 값을 `/multiplayer/bootstrap.json`으로 서빙하며, 빌드 산출물에는
   절대 포함되지 않습니다.
3. 게임을 열고 **경주 시작**을 누른 뒤 **초대 링크 복사**로 나온 주소를 다른 창에서 엽니다.
   두 창을 나란히 두세요. 가려진 탭은 브라우저가 렌더링을 늦추므로 주행이 뚝뚝 끊깁니다.
4. 두 번째 접속이 들어오면 3초 카운트다운 뒤 경주가 시작됩니다. 세 번째부터는 관전자가 되고,
   좌석이 비면 다음 경주부터 탑승합니다. 경주가 끝나면 9초 뒤 새 경주가 시작됩니다.

온라인 서버 주소가 비어 있으면 타이틀은 그대로 동작하고 **온라인 대전**에서 **방 만들기**를 누르면 "온라인 서버가
설정되지 않았습니다"라고 알려 줍니다. Manus 클라우드 Preview는 루프백 서버에 닿을 수 없으므로,
배포된 `wss://` 서버가 필요합니다.

## 회원과 차고

회원가입을 하면 차고에서 고른 차와 차량별 색이 MySQL에 저장되어 다른 PC에서도 이어집니다. DB가 없으면 회원 기능만
꺼지고 비회원으로 그대로 플레이할 수 있습니다. 이메일 등록과 비밀번호 찾기는 메일 발송 설정(`server/.env`의 `SMTP_*`)이
있을 때 켜지고, 탈퇴는 화면 오른쪽 위의 닉네임을 누르면 나오는 내 계정에서 합니다.

기본 카트만 처음부터 쓸 수 있고, 나머지 차량은 달린 시간으로 얻은 코인으로 차례대로 구입합니다. 순서, 가격, 적립 속도는
`shared/shop.json`에 있고 서버와 클라이언트가 함께 씁니다. 출발한 뒤 움직이는 동안만 세며 메뉴를 열거나 멈춰 있으면 세지
않습니다. 비회원의 코인과 차량은 브라우저에 저장되고, 회원가입하면 계정으로 한 번 옮겨집니다.

모든 차를 바로 쓰는 관리자 계정은 `pnpm admin`으로 만듭니다. 비밀번호는 `.desktop/admin-account.txt`에만 저장되고, 다시 실행하면
새 비밀번호로 바뀝니다. 이미 있는 회원은 `pnpm admin 아이디 --promote`로 관리자로 바꿉니다.

1. MySQL 8을 켜고 `server/.env.example`을 `server/.env`로 복사해 `DB_USER`, `DB_PASSWORD`를 채웁니다.
2. `pnpm dev:server`를 켭니다. 데이터베이스와 테이블은 처음 켤 때 자동으로 만들어집니다.
   `"status":"accounts-ready"`가 출력되면 연결된 것입니다.
3. `pnpm dev`는 `/api` 요청을 `http://127.0.0.1:8787`로 넘깁니다. 서버 주소가 다르면 `.env.local`에 `GAME_API_URL`을 적습니다.

테이블 구조는 `database/README.md`, API는 `server/README.md`에 있습니다.

## 오프라인 타임어택

타이틀에서 **혼자 타임어택**을 선택하면 서버나 인터넷 연결 없이 같은 트랙에서 주행할 수 있습니다.

- **고스트**: 최고 기록을 세우면 그때의 주행 자취가 브라우저에 저장되고, 다음 도전에서 반투명한 차로 함께 달립니다. 설정에서 끌 수 있습니다.
- **AI 레이스**: AI 세 대와 3랩을 겨룹니다. 난이도는 쉬움, 보통, 어려움이고, 한 바퀴에 지름길 세 개 중 쉬움은 0개, 보통은 1개, 어려움은 2개를 탑니다. 운전 로직은 `src/game/aiDriver.ts`에 있습니다.
- **코스 선택과 소개**: 일곱 테마에 두 개씩, 모두 14개 코스가 있습니다(하버 스프린트는 온라인 전용). 타임어택과 AI 레이스는 코스 지도, 길이, 코너 수를 보고 고릅니다. 출발 전 약 7초 동안 카메라가 코스를 훑고, 아무 키나 누르면 건너뜁니다. 재도전과 움직임 줄이기 설정에서는 나오지 않습니다.
- **결승 장면과 리플레이**: 혼자 하는 경주가 끝나면 결승 장면 뒤에 결과가 나오고, 결과 화면에서 방금 경주를 중계, 추적, 트랙 옆, 공중 카메라로 다시 볼 수 있습니다. 리플레이는 저장되지 않아 다시 달리거나 나가면 사라집니다(`src/game/replay.ts`, `src/game/cinematics.ts`).
- **순위표**: 로그인하고 완주하면 기록과 고스트가 계정에 저장되고 코스별 상위 10명에 오릅니다. 서버는 자취가 도로, 속도, 가속, 체크포인트 순서와 맞는지 검사합니다(`server/verifyRun.mjs`).

코스를 바꿨으면 `node scripts/build-tracks.mjs; node scripts/build-shortcut-paths.mjs`를 차례로 실행하고 `shared/records.json`의 `version`을 올리세요. 그래야 예전 코스의 기록과 섞이지 않습니다.
3초 카운트다운 뒤 출발하며, 체크포인트를 순서대로 통과해 랩을 완주하면 개인 최고 랩이 브라우저의
로컬 저장소에 보관됩니다. **R**로 차량을 트랙에 복귀시킬 수 있고, **Esc** 메뉴의 나가기로 타이틀로 돌아옵니다.

## 배포 (후속)

`server/`(소스, `package.json`, `pnpm-lock.yaml`), `shared/`(트랙·룰 JSON), `database/`(마이그레이션)를 함께 Node 22+ 서비스로
올리고, `public/multiplayer/bootstrap.json`의 `signalingUrl`에 `wss://<host>/ws`를 적습니다. 클라이언트와
서버 오리진이 다르면 서버의 `ALLOWED_ORIGINS`에 그 오리진을 추가합니다. `build`(bootstrap),
`BUILD`(`src/net/protocol.ts`), `MARKER`(서버)는 모두 `brakeline-v2`이며 함께 바꿉니다.

## 구조

| 경로 | 역할 |
| --- | --- |
| `server/authoritative_server.mjs` | 방·좌석·단계·타이머, pose 중계, 차량 접촉 검증·충격량 계산, 체크포인트/랩 판정, 완주 순위 |
| `server/accounts.mjs`, `db.mjs`, `mail.mjs` | 회원 API, MySQL 연결과 마이그레이션, 메일 발송 |
| `server/track.mjs` | 클라이언트와 같은 Catmull-Rom 샘플링 (심판용) |
| `shared/track.json` | 트랙 제어점·폭·랩·체크포인트 수 (클라이언트 번들 + 서버 읽기) |
| `scripts/build-tracks.mjs` | 코스 설계(코너 위치와 반지름, 높이, 지름길). 고친 뒤 `node scripts/build-tracks.mjs`를 실행하면 위 트랙 JSON과 `shared/bonus-tracks.json`이 다시 만들어진다 |
| `shared/rules.json` | 차량·충돌 수치·카운트다운·경주 제한 시간 |
| `src/net/protocol.ts` | `brakeline-v2` 메시지 타입과 엄격한 디코더 |
| `src/net/connection.ts` | bootstrap 조회, 소켓 수명, 재시도 |
| `src/net/session.ts` | 방 코드, `?room=` 초대 링크, 탭별 재접속 토큰 |
| `src/game/track.ts` | 아크길이 샘플링, 체크포인트, 최근접/거리 질의 |
| `src/game/localCar.ts` | 자기 차량 아케이드 물리, 벽 충돌, 리셋 |
| `src/game/remoteCar.ts` | 상대 차량 지연 투영·오프셋 페이드·요 스무딩 |
| `src/game/carView.ts`, `world.ts` | 절차적 차량, 도로·가드레일·출발 게이트·환경 |
| `src/game/camera.ts` | 추적 카메라, 연출 구도, 충돌 흔들림 |
| `src/game/cover.ts` | 시작 화면 배경: 내 차와 상대 세 대의 주행 장면과 카메라 |
| `shared/shop.json`, `src/game/shop.ts` | 차량 구입 순서와 가격, 비회원 지갑 |
| `src/game/garage.ts`, `src/ui/garagePanel.ts` | 차고의 3D 전시대와 차량 선택 화면 |
| `src/net/account.ts`, `src/ui/accountPanel.ts` | 회원 API 호출, 회원가입·로그인·비밀번호 찾기 화면 |
| `src/ui/memberPanel.ts`, `src/ui/privacyPanel.ts` | 내 계정(이메일, 탈퇴)과 개인정보 안내 화면 |
| `src/game/game.ts` | 단계·진행·순위·이벤트, HUD 게터 |
| `src/main.ts` | 부트, 입력 매핑, 30Hz pose 발행, 1Hz ping |
| `src/engine/*` | 루프, 렌더러, 입력, 오디오, 저장, i18n |
| `src/ui/ui.ts`, `src/styles/main.css` | 타이틀·HUD·메뉴·설정 (HTML/CSS) |
| `src/i18n/ko.json` | 모든 한국어 문자열 |

## 프로토콜 `brakeline-v2`

| 메시지 | 방향 | 필드 |
| --- | --- | --- |
| `welcome` | 서버 → 클라이언트 | `marker`, `room`, `role`(`p1`/`p2`/`spectator`), `resume_token`, `rules`, `grid`, `progress` |
| `room` | 서버 → 클라이언트, 상태 변화 시 | `seq`, `round`, `phase`, `phase_ends_in_ms`, `race_elapsed_ms`, `seats`, `winner`, `event` |
| `pose` | 클라이언트 → 서버, 30Hz | `seq`, `round`, `x`, `z`, `vx`, `vz`, `yaw`, `lap`, `cp`, `lat` |
| `pose` | 서버 → 다른 클라이언트 | 같은 필드 + `seat`, 서버가 검증한 `lap`/`cp` |
| `contact` | 클라이언트 → 서버 | `round`; 서버는 최근 두 pose의 거리·속도·경주 상태를 검증 |
| `impact` | 서버 → 참가자·관전자 | 동일한 `id`/`round`와 양쪽 차량의 `dx`/`dz`/`dvx`/`dvz` 보정량 |
| `ping`/`pong` | 클라이언트 ↔ 서버, 1Hz | `t` (왕복으로 지연 측정) |
| `error` | 서버 → 클라이언트 | `code: "invalid_message"` |

`phase`는 `waiting` → `countdown`(3초) → `live` → `finished`(9초) 순이며, 이후 새 경주가 시작됩니다.
`lap`은 출발 전 0, 결승선을 처음 통과하면 1, 4가 되면 완주입니다. `cp`는 마지막으로 통과한
체크포인트(0 = 결승선)입니다. 좌석 재접속은 60초 유예되며, 같은 좌석을 다른 탭에서 이어받으면
이전 소켓을 `4001`로 닫습니다. 관전자가 8명을 넘으면 `1013`으로 거절합니다.

## 판정과 신뢰 모델

- **차량은 각자 시뮬레이션.** 입력은 즉시 반영되고 30Hz로 `pose`를 보냅니다. 서버는 물리를 돌리지
  않고, 보고된 위치가 트랙 폭 + 10m 안인지, 속도·각도·랩·체크포인트가 범위 안인지, `seq`가
  증가하는지만 확인합니다.
- **랩은 서버가 센다.** 체크포인트는 반드시 순서대로, 중심 14m 이내에서 통과해야 인정됩니다.
  결승선 통과는 최소 랩타임 6초를 지켜야 하며, 3랩을 마치면 서버가 완주 순위와 기록을 확정합니다.
  첫 완주 후 45초가 지나면 남은 차를 진행 순서대로 뒤에 배치하고 경주를 끝냅니다.
- **차량 간 밀어내기 충돌.** 클라이언트는 접촉 후보와 경주 라운드를 서버에 알립니다. 서버는 양쪽의 최근 pose, 접근 속도, 거리, 라운드와 쿨다운을 확인한 뒤 보정량과 속도 충격량을 한 번 계산해 양쪽에 같은 `impact` 이벤트를 보냅니다. 클라이언트는 그 결과를 자기 차량 물리와 상대 차량 표시에 적용합니다. 임의 충격량은 클라이언트가 지정하지 않으며, 상한과 쿨다운이 있습니다.
- **조작된 클라이언트의 한계.** 트랙 위 임의 지점으로 순간이동하거나 체크포인트를 건너뛰는 것은
  막지만, 정상 범위 안에서 서행하거나 벽에 붙어 있는 것은 막지 않습니다. 캐주얼 플레이 기준입니다.

## 주행 감각

`OwnCar`는 월드 속도를 유지한 채 차체를 돌리고, 타이어가 옆방향 속도를 줄이는 방식입니다. 그래서
코너에서 뒷부분이 미끄러지고, Shift(핸드브레이크)를 누르면 횡그립이 7.5에서 1.8로 떨어져 드리프트가
됩니다. 조향 권한은 정지 상태에서 0, 9m/s 이상에서 최대이며 최고속에서는 34% 줄어 코너마다
브레이크가 필요합니다. 최고 속도는 서버가 보낸 `rules.car.maxSpeed`로 하드 클램프됩니다.

상대 차량은 마지막 pose를 지연만큼 앞으로 투영해 현재 시각에 그립니다(최대 0.2초). 새 pose가
도착하면 추정치는 즉시 갱신하고, 화면의 차는 차이를 오프셋으로 들고 있다가 0.06초에 걸쳐 흡수합니다.
3.2m를 넘는 오차는 즉시 적용해 차가 트랙을 가로질러 미끄러지는 일을 막습니다.

## 조작

키보드: W 가속, S 브레이크/후진, A·D 조향, Shift 핸드브레이크(드리프트, 놓자마자 다시 누르면 투드립), Ctrl 부스터, H 키 가이드, F 전체 화면, R 트랙으로 리셋(모은 부스터 유지), V 시점 바꾸기, C 뒤 보기,
Esc 메뉴. 게임패드: 오른쪽 트리거 가속, 왼쪽 트리거 브레이크/후진, 왼쪽 스틱 조향, A/X/LB 드리프트, RB 부스터, Y 리셋, 십자 위 시점, R3 뒤 보기, Start 메뉴.
트리거를 쓰지 않으면 왼쪽 스틱을 앞뒤로 밀어 가속과 브레이크를 할 수도 있습니다.

터치: 왼쪽 조향판, 오른쪽 드리프트, 부스터, 브레이크 버튼. 가속은 자동이며 설정에서 끄면 가속 버튼이 나옵니다. 휴대폰은 가로 화면으로 들어야 합니다.

## 규칙

- **결과 규칙은 서버에.** 랩·완주·순위는 `Room.progress()`와 `checkRaceEnd()`가 유일한 출처입니다.
- **차량 수치는 `shared/rules.json` 한 곳.** 서버가 읽어 `welcome.rules`로 보내고, 클라이언트와
  테스트는 같은 파일을 씁니다. 값을 바꾸면 서버를 재시작해야 합니다.
- **모든 문구는 i18n 키.** `src/i18n/ko.json`에만 한국어를 두고, 테스트가 UI/게임이 참조하는 키를
  모두 검사합니다.
- **UI는 HTML/CSS.** 메뉴를 열어도 경주는 계속되며, 서버 타이머는 멈추지 않습니다.
- `pnpm build`, `pnpm test`, `pnpm test:server`, `pnpm smoke`를 초록으로 유지합니다.

## 크레딧

폰트 ManusCC0 (CC0 1.0, `public/fonts/ManusCC0-LICENSE.txt`). 라이브러리 three.js(MIT), ws(MIT).
로고(`src/ui/logo.svg`)의 글자는 Black Han Sans(SIL OFL 1.1)의 윤곽을 바탕으로 기울이고 선을 이어 그렸습니다.

## Preview Tweak

`src/game/tuning.ts`는 카메라 프레젠테이션 값만 노출합니다(`LIVE`, `COSMETIC`). 차량·트랙·랩 규칙은
서버 소유이므로 클라이언트 튜닝에 넣지 않습니다. `scripts/manus-tuning/adapter.js`는
`import.meta.env.DEV`에서만 등록되고 프로덕션 번들에는 포함되지 않습니다.
