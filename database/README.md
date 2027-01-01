# Database

MySQL 8을 씁니다. 서버가 켜질 때 `migrations/`의 SQL 중 아직 적용하지 않은 파일을 이름순으로 적용하고 `schema_migrations`에 기록합니다. 접속 정보는 `server/.env`에 둡니다.

## 테이블

| 테이블 | 내용 |
| --- | --- |
| `users` | 아이디, 닉네임, 관리자 여부(`is_admin`), 비밀번호 해시, 인증한 이메일(선택), 개인정보 안내를 확인한 기록, 지금 타는 차, 코인(`coins`)과 코인으로 바꾼 마지막 시각(`play_clock_ms`), 가입과 마지막 로그인 시각 |
| `user_vehicles` | 차마다 구입 여부(`owned`)와 고른 차체 색(`paint_color`, 비어 있으면 기본색). 기본 차량은 `owned`와 관계없이 쓸 수 있다 |
| `email_codes` | 이메일 인증과 비밀번호 재설정 코드의 해시, 만료 시각, 틀린 횟수 |
| `user_sessions` | 로그인 세션. 토큰의 SHA-256 해시와 만료 시각 |

- 탈퇴는 `users`의 행을 지웁니다. `user_vehicles`, `user_sessions`, `email_codes`는 함께 지워집니다.
- 차량의 성능과 이름은 `shared/rules.json`과 `src/game/vehicles.ts`가 원본이라 DB에는 ID만 저장합니다.
- 시각은 모두 UTC입니다.

## 구조를 바꿀 때

적용된 SQL 파일은 고치지 말고 `005_....sql`처럼 새 파일을 추가합니다. MySQL은 테이블 변경을 되돌릴 수 없으므로 한 파일에는 한 가지 변경만 넣습니다.

경기 중 계속 바뀌는 위치 정보는 DB에 쓰지 않습니다.
