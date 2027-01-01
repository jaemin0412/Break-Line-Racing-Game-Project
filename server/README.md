# 브레이크라인 심판 서버

이 디렉터리는 `brakeline-v4` 방·진행·순위 심판을 맡는 Node.js 서비스다. 클라이언트 정적 파일과 별도로 실행되며, 이 저장소를 설치한다고 컴퓨터나 외부 인프라가 생기거나 서버가 자동으로 배포되지는 않는다.

각 플레이어는 자기 차량의 물리를 즉시 로컬에서 계산하고 pose를 보고한다. 서버는 물리 시뮬레이터가 아니라 방·좌석·준비 상태·라운드, 체크포인트와 랩 검증, 완주 순위, 제한된 차량 접촉 심판을 소유한다. 수신 pose를 즉시 중계하지 않고 매 50ms(20Hz) 방 전체에 검증된 `snapshot`을 보낸다.

## 실행

Node 22 이상에서 서버 의존성을 설치하고 실행한다.

```bash
pnpm --dir server install --frozen-lockfile
HOST=127.0.0.1 PORT=8787 pnpm --dir server start
```

`PORT=0`은 빈 포트를 사용하며 실제 포트는 첫 stdout JSON에 기록된다. `GET /healthz`는 프로세스 생존과 `brakeline-v4` 빌드를 확인한다. WebSocket 경로는 `/ws?room=ABCD`이며 방 코드는 대문자 영숫자 4~8자다.

## 같은 Wi-Fi/LAN에서 같이 달리기

프로젝트 루트에서 `pnpm dev:lan`을 실행하면 게임을 빌드하고, 선택된 LAN IPv4 주소가 들어간 bootstrap을 `dist/`에만 생성한 다음 정적 게임과 심판 서버를 함께 실행한다. `public/multiplayer/bootstrap.json` 원본은 수정하지 않는다. 터미널에 표시된 `http://<LAN-IP>:8787/` 주소를 호스트와 참가자 모두 같은 Wi-Fi/LAN에서 연다. 호스트는 차종을 고른 뒤 **방 만들기**를 누르고 HUD의 방 코드 또는 초대 링크를 공유한다. 다른 사용자는 그 주소를 열어 같은 코드를 입력하고 **방 참가**를 누른다. 코드를 비우고 방 만들기를 누르면 임의 코드가 생성된다. 주소창의 초대 링크를 열면 같은 코드가 자동 입력된다.

필요하면 `LAN_HOST_IP=<이 컴퓨터의 사설 IPv4> PORT=8787 pnpm dev:lan`으로 여러 네트워크 인터페이스 중 주소를 고를 수 있다. 운영체제 방화벽이 묻는 경우 같은 사설 네트워크에서의 접근만 허용한다. 이 모드는 암호화되지 않은 HTTP/WS 로컬 테스트용이며, 신뢰할 수 있는 같은 네트워크에서만 사용한다. 공유기 포트 포워딩이나 인터넷 공개에 사용하지 않는다. 서버를 종료하면 메모리의 방도 종료된다.

| 환경변수 | 기본값 | 설명 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 바인딩 주소 |
| `PORT` | `8787` | HTTP/WebSocket 포트 |
| `ALLOWED_ORIGINS` | 없음 | 동일 오리진 외에 허용할 브라우저 오리진 목록(쉼표 구분) |
| `STATIC_ROOT` | `../dist` | 선택적 정적 파일 디렉터리 |
| `COUNTDOWN_MS` | `shared/rules.json` 값 | 로컬 테스트용 카운트다운 조정 |
| `MIN_LAP_MS` | `6000` | 테스트용 최소 랩타임 조정 |
| `FINISHED_MS` | `9000` | 테스트용 종료 후 대기 조정 |
| `RACE_TIMEOUT_MS` | `shared/rules.json` 값 | 첫 완주 후 남은 경주 제한시간 조정 |
| `RACE_LIMIT_MS` | `600000` | 완주자가 없어도 경주를 끝내는 전체 제한시간 |

## 회원 API

`server/.env`(예시는 `.env.example`)에 `DB_USER`가 있으면 켜진다. 환경 변수가 `.env`보다 우선한다. DB가 꺼져 있으면 게임은 비회원으로 계속 동작하고, DB가 살아나면 다음 요청부터 다시 연결한다.

| 요청 | 본문 | 결과 |
| --- | --- | --- |
| `GET /api/me` | 없음 | 로그인한 회원 또는 `user: null`. DB가 없으면 `available: false` |
| `POST /api/signup` | `username, nickname, password, email, privacy, vehicle, paints, coins, vehicles` | 가입하고 로그인한다. `email`은 선택이며 인증 코드를 보낸다. `privacy`는 확인한 개인정보 안내의 시행일(`shared/account.json`의 `privacyVersion`). 기본 차량 네 대를 지급한다 |
| `POST /api/login` | `username, password` | 로그인 |
| `POST /api/logout` | `{}` | 로그아웃 |
| `POST /api/password/forgot` | `email` | 등록된 주소면 아이디와 재설정 코드를 보낸다. 등록 여부와 관계없이 응답이 같다 |
| `POST /api/password/reset` | `email, code, password` | 비밀번호를 바꾸고 다른 로그인을 모두 끊은 뒤 로그인한다 |
| `POST /api/account/email` | `email, password` | 새 주소로 인증 코드를 보낸다. `email`이 빈 문자열이면 등록된 주소를 지운다 |
| `POST /api/account/email/confirm` | `code` | 코드를 확인하고 이메일을 등록한다 |
| `POST /api/account/delete` | `password` | 회원 탈퇴. 계정 정보를 바로 지운다 |
| `POST /api/race-name` | `{}` | 경주 방에서 닉네임을 쓰는 일회용 표 `ticket` |
| `GET /api/records?course=ID` | 없음 | 코스 순위표 `top`(10명)과 내 순위 `mine`. 비회원도 볼 수 있다. `course`가 없으면 내 코스별 기록 `records` |
| `GET /api/records/ghost?course=ID` | 없음 | 내 최고 기록의 고스트 |
| `POST /api/records/start` | `course` | 타임어택 출발. 기록을 낼 때 쓰는 일회용 표 `ticket` |
| `POST /api/records` | `ticket, vehicle, paint, totalMs, splits, path` | 완주 기록. 자취를 검사해 통과하면 내 최고 기록일 때만 저장한다. 통과하지 못하면 `422 record_rejected` |
| `POST /api/play` | `seconds` | 달린 시간(초)을 코인으로 바꾸고 `coins`를 준다. 마지막으로 바꾼 뒤 흐른 시간까지만, 한 번에 최대 120초를 인정한다 |
| `POST /api/garage/buy` | `vehicle` | 차량 구입. 정해진 순서의 다음 차량만 된다. 아니면 `409 not_next_vehicle`, 코인이 모자라면 `409 not_enough_coins` |
| `PUT /api/garage/vehicle` | `vehicle` | 타는 차 변경. 보유한 차만 된다 |
| `PUT /api/garage/paint` | `vehicle`, `paint` | 차체 색 변경. `#rrggbb` 소문자, `null`이면 기본색 |

- 성공은 `{available, user, service}`(`service`는 메일 사용 여부와 개인정보 안내에 보여 줄 운영자 정보), 실패는 `{error, field?}`다. 입력 길이 규칙은 `shared/account.json`을 클라이언트와 함께 쓴다.
- 비밀번호는 scrypt 해시로, 세션 토큰은 SHA-256 해시로만 저장한다. 브라우저에는 30일짜리 `HttpOnly; SameSite=Lax` 쿠키를 준다.
- 쓰기 요청은 `Origin`과 JSON 형식을 확인한다. 로그인과 가입은 10분 단위로 횟수를 제한한다.
- 메일은 `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`로 보낸다. 비우면 이메일 등록과 비밀번호 찾기만 꺼진다. 보내는 주소가 `SMTP_USER`와 다르면 `MAIL_FROM`을 쓴다. 내 PC에서 시험할 때는 `MAIL_TO_CONSOLE=1`로 메일 대신 서버 창에 코드를 출력한다.
- 메일 코드는 6자리, 10분, 5회까지다. 한 주소로 10분에 3통, 하루 10통, 서버 전체로 하루 290통까지 보낸다.
- 공개하기 전에 `OPERATOR_NAME`과 `OPERATOR_CONTACT`를 채운다. 게임의 개인정보 안내에 그대로 나온다.
- 쿠키 때문에 게임 화면과 API는 같은 주소여야 한다. 인터넷에 배포할 때는 HTTPS를 쓰고 `TRUST_PROXY=1`, `COOKIE_SECURE=1`을 켠다. `TRUST_PROXY`는 프록시가 `X-Forwarded-For`를 덧붙일 때만 켠다.

## 프로토콜 `brakeline-v4`

모든 클라이언트 메시지는 `marker: "brakeline-v4"`와 연결된 `room`을 포함해야 한다. 메시지 최대 크기는 4KB다. 좌석은 `p1`–`p4` 네 개이며 관전자는 방당 최대 8명이다. 방 초대 코드는 계정 인증 수단이 아니다.

### 방 연결 및 좌석

`/ws?room=ABCD&action=room:create`는 새 방을 만들고, `action=room:join`은 이미 존재하는 방에만 입장한다. 중복 생성은 `room_exists`(유효한 `resume` 토큰이 있으면 자기 좌석으로 복귀), 알 수 없는 참가 방은 `room_not_found` 오류를 돌려준다. `action`을 생략하면 테스트 편의를 위해 자동 생성 또는 참가하는 호환 경로를 사용한다.

새 좌석은 `waiting` 단계에서만 배정된다. `countdown`, `live`, `finished` 도중의 신규 연결은 관전자다. 대기실에 빈 좌석이 생기면 먼저 온 관전자부터 새 `welcome`을 받고 좌석으로 옮겨진다. 연결 인사 `welcome`에는 `host`, `max_players: 4`, 현재 `round`와 `phase`, `resumed`, 검증된 `progress`, 재접속 차량 상태 `resume_pose`(없으면 `null`), 네 좌석의 `grid`가 들어간다. 호스트는 연결된 첫 좌석이며 연결 종료나 `room:leave` 시 다른 연결 좌석으로 선출된다.

### 준비와 라운드 잠금

대기실에서 좌석 클라이언트가 `{type:"room:ready", marker, room, ready, vehicle, paint}`를 보낸다. 차량은 `kart`, `bike`, `atv` 중 하나이며 준비할 때 고른 차종과 차체 색(`paint`, 생략 가능)은 준비부터 해당 라운드 종료까지 고정된다. `room:start`는 호스트만 요청할 수 있고, 대기 단계에서 두 명 이상의 연결된 좌석이 모두 준비됐을 때만 카운트다운을 시작한다. 자동 시작은 없다. 준비·시작 명령은 올바른 `marker`와 `room`이 필요하다.

방장은 대기 단계에서 `{type:"room:course", marker, room, course}`로 코스를 바꾼다. 기본은 `harbor-sprint`(`shared/track.json`)이고 나머지는 `shared/bonus-tracks.json`의 `id`다. 바꾸면 모두의 준비가 풀리고, 방 전체에 새 `rules`와 `grid`를 담은 `course` 메시지를 보낸다. 지름길(`shared/shortcut-paths.json`)은 입구부터 이어서 달렸을 때만 건너뛴 체크포인트를 인정한다. 첫 완주 후 제한시간은 코스 길이에 비례해 늘어난다.

회원은 `POST /api/race-name`으로 30초짜리 일회용 표를 받아 `{type:"room:name", marker, room, ticket}`로 보내면 좌석에 닉네임이 표시된다. 클라이언트가 적은 이름은 받지 않는다.

연결 좌석을 즉시 비우려면 `{type:"room:leave", marker, room}`을 보낸다. 라운드 중 자리를 비운 차량은 이후 스냅샷에서 빠진다. 카운트다운 참가자가 두 명 미만으로 줄면 카운트다운이 취소된다. 경기가 끝난 뒤에는 대기실로 돌아오며, 다시 준비하고 호스트가 시작해야 다음 라운드가 열린다. 경주 중 참가자가 모두 퇴장하거나 재접속 유예가 끝나면 결과 없이 바로 대기실로 돌아온다.

`room` 상태 메시지는 변경 시 전송되며 `seq`, `round`, `phase`, phase 제한시간, 호스트, 고른 코스(`course`), 최대 좌석 수, `seats`와 심판 이벤트가 포함된다. 각 좌석 상태에는 `connected`, `ready`, `playing`, `lap`, `cp`, `finished`, 서버 순위 `place`, `time_ms`, 가장 빠른 랩 `best_lap_ms`, 회원 닉네임 `name`(비회원은 `null`), `vehicle`, `paint`(`#rrggbb` 또는 `null`)가 있다.

### Pose, snapshot, 진행 심판

활성 차량은 현재 라운드의 단조 증가 `seq`와 함께 `x,z,vx,vz,yaw,lap,cp,lat,steer,throttle,brake,drifting,boosting,vehicle`을 보고한다. 서버는 타입·유한수·속도·월드·트랙 범위·제어 입력·차종·라운드를 검증한다. `lap`과 `cp` 주장은 순서대로 다음 체크포인트 14m 이내에 있을 때만 반영되며, 서버가 계산한 값만 외부에 공개된다. 클라이언트는 움직임을 즉시 보여주고 서버는 결정론적 차량 물리를 재실행하지 않는다.

서버는 20Hz로 다음 구조의 `snapshot`을 방 전체에 전송한다: `{type, marker, room, frame, round, server_time_ms, cars}`. `cars`는 항상 `p1`–`p4` 네 키를 가지며, 연결되고 라운드에 참가 중이며 차량 상태가 있는 좌석만 서버 순위와 검증 진행이 포함된 차량 값으로 채운다. 연결이 끊기거나 pose가 1초 넘게 오지 않은 차는 `null`이다. 각 차의 `pose_time_ms`는 그 pose가 유효한 서버 시각(수신 시각에서 송신자의 편도 지연을 뺀 값)이며, 클라이언트는 이 시각으로 보간한다. 입력 pose 패킷을 그대로 즉시 relay하지 않는다.

완주는 트랙의 3랩(결승선 상태 `lap: 4`)으로 판정한다. 첫 결승선 통과는 첫 랩을 시작할 뿐 기록 랩이 아니다. 종료 순위와 기록은 서버가 확정한다.

### 재접속 및 충돌

좌석별 `resume_token`은 60초 동안 유효하다. 같은 토큰으로 돌아오면 좌석, 현재 라운드·phase, 서버 검증 진행과 마지막으로 허용된 물리/시각 상태를 `welcome`의 `resume_pose`로 복원한다. 재접속 차량은 다음 snapshot부터 다시 나타난다. 토큰은 방 초대나 공개 설정에 넣지 않는다. 서버 재시작 시 메모리 내 방과 토큰은 사라진다.

충돌 요청은 `{type:"contact", marker, room, round, target}`로 특정 좌석 쌍을 가리킨다. 서버는 양쪽의 신선한 pose와 거리·접근·쿨다운을 검증하고, 통과하면 방 전체에 `race:collision`을 브로드캐스트한다. 이벤트에는 고유 `collisionId`, `serverTime`, 정규 좌석 순서의 `carAId`/`carBId`, 접촉점, 두 차량의 속도·yaw·roll 임펄스와 분리 보정, 충격도 `severity`가 들어간다. 같은 차량 쌍은 기본 160ms 쿨다운을 공유하고 클라이언트는 collisionId를 중복 제거한다. 충돌 스냅샷 보간은 서버 분리·속도 보정 샘플을 반영해 즉시 되감김을 억제한다. `ping`에는 `t`를 보내며 `pong`은 원래 `t`와 서버 시각 `server_time_ms`를 돌려준다.

### 오류 및 신뢰 한계

구조화 오류 코드는 `invalid_message`, `room_exists`, `room_not_found`, `not_host`, `not_ready`, `room_locked`다. 방은 최대 128개, 프로세스는 최대 256개 연결을 받고 느린 연결은 종료한다. 서버는 자기 차의 이동을 제한 범위 안에서만 검증하므로 조작된 클라이언트가 물리적으로 불가능한 이동을 할 수 있다. 친선 경주용 referee이며 랭크전·상금전 수준의 완전한 물리 권위 서버는 아니다.

## 검사

`accounts.test.mjs`의 DB 검사는 `TEST_DB_USER`, `TEST_DB_PASSWORD`(필요하면 `TEST_DB_HOST`, `TEST_DB_PORT`)가 있을 때만 실행된다. `break_line_test_<pid>` 데이터베이스를 만들고 끝나면 지운다.

`pnpm --dir server test`는 로컬 빈 포트에서 서버를 실행해 create/join 오류, 4좌석·호스트·준비·관전 잠금·용량, snapshot 주기와 입력 검증, 차량 외형 입력, 퇴장·재접속, 쌍별 충돌 event/cooldown, 체크포인트와 3랩 순위를 검사한다.

실제 서버에 붙는 두 봇 E2E는 다음과 같이 실행한다.

```bash
pnpm dev:server
pnpm test:e2e -- ws://127.0.0.1:8787/ws
```

E2E는 첫 봇의 방 생성, 둘째 봇의 참가, 양쪽 준비와 호스트 시작, 20Hz snapshot relay, 3랩 완주와 서버 최종 순위를 확인한다. 이 테스트는 별도 프로세스로 실행 중인 서버가 필요하다.
