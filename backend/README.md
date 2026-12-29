# Backend

게임 방, 경기 규칙, 사용자 요청, 실시간 멀티플레이 상태를 처리하는 서버 코드를 둡니다.

## 권장 배치

- `src/api/`: HTTP API 엔드포인트
- `src/config/`: 포트, CORS, 데이터베이스 연결 설정
- `src/game/`: 레이스 진행, 체크포인트, 경기 종료 판정
- `src/realtime/`: Socket.IO 이벤트와 방 관리
- `src/services/`: 사용자 및 경기 결과 처리

제안 스택은 Node.js, TypeScript, Express, Socket.IO입니다. 실제 스택을 정한 뒤 실행 명령과 API 문서를 이 파일에 추가하세요. 환경 변수 예시는 `.env.example`에 있습니다. 실제 접속 정보는 `.env`에 보관하고 GitHub에는 올리지 마세요.
