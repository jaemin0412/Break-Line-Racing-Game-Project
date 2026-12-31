# 차량 GLB

`manifest.json`의 `vehicles`에 차종(`kart`, `bike`, `atv`, `car`)별 파일 이름을 적는다. 이름이 없거나 불러오지 못하면 코드로 만든 기본 차가 나온다.

모델의 길이, 도장, 핸들, 드라이버 자세, 배기구, 램프 위치는 `src/game/vehicleModels.ts`에 있다. 모델은 앞이 +Z를 향해야 하고, 바퀴 노드 이름에는 `wheel`이 들어가야 한다. 빨간 도장은 플레이어 색으로 바뀐다.

## 새 모델로 바꾸기

1. 원본을 `frontend/public/models`에 넣는다. 게임은 이 폴더를 직접 읽지 않는다.
2. `scripts/build-vehicle-models.mjs`에서 바퀴와 조향부의 위치를 모델에 맞추고 실행한다. 결과가 이 폴더에 저장된다.
3. `manifest.json`과 `vehicleModels.ts`를 맞춘다.
