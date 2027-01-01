# Database

MySQL 8을 씁니다. 서버가 켜질 때 `migrations/`의 SQL 중 아직 적용하지 않은 파일을 이름순으로 적용하고 `schema_migrations`에 기록합니다. 접속 정보는 `server/.env`에 둡니다.

## 테이블

| 테이블 | 내용 |
| --- | --- |
| `users` | 아이디, 닉네임, 비밀번호 해시, 지금 타는 차, 가입과 마지막 로그인 시각 |
| `user_vehicles` | 회원이 보유한 차량과 차마다 고른 차체 색(`paint_color`, 비어 있으면 기본색). 차량 잠금이나 해금을 넣을 때 이 표를 쓴다 |
| `user_sessions` | 로그인 세션. 토큰의 SHA-256 해시와 만료 시각 |

- `user_vehicles`와 `user_sessions`는 회원을 지우면 함께 지워집니다.
- 차량의 성능과 이름은 `shared/rules.json`과 `src/game/vehicles.ts`가 원본이라 DB에는 ID만 저장합니다.
- 시각은 모두 UTC입니다.

## 구조를 바꿀 때

적용된 SQL 파일은 고치지 말고 `003_....sql`처럼 새 파일을 추가합니다. MySQL은 테이블 변경을 되돌릴 수 없으므로 한 파일에는 한 가지 변경만 넣습니다.

경기 중 계속 바뀌는 위치 정보는 DB에 쓰지 않습니다.
