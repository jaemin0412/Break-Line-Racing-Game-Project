# Frontend

게임 화면과 플레이어 입력, 차량 및 트랙 렌더링, 백엔드 연결 코드를 둡니다.

## 권장 배치

- `src/game/`: 게임 장면, 차량 이동, 트랙, 체크포인트
- `src/components/`: 로비, 버튼, HUD, 결과 화면
- `src/network/`: HTTP API 및 Socket.IO 클라이언트
- `src/assets/`: 이미지, 폰트, 오디오
- `public/`: 빌드 과정에서 변환하지 않는 정적 파일

제안 스택은 TypeScript, Phaser 3, Vite입니다. 실제 스택을 정한 뒤 루트 `README.md`와 실행 안내를 함께 수정하세요. 환경 변수 예시는 `.env.example`에 있습니다. 비밀 값이 들어간 `.env` 파일은 커밋하지 마세요.
