# 차량 GLB

`manifest.json`의 `vehicles`에 차종(`shared/rules.json`의 `vehicles`와 같은 ID)별 파일 이름을 적는다. 이름이 없거나 불러오지 못하면 코드로 만든 기본 차가 나온다. `drivers`에는 드라이버(`shared/drivers.json`과 같은 ID)별 파일을 적는다. 지붕이 있는 차를 빼고 모든 차가 함께 쓴다.

모델의 길이, 도장, 핸들, 드라이버 자세, 배기구, 램프 위치는 `src/game/vehicleModels.ts`에 있다. 모델은 앞이 +Z를 향해야 하고, 바퀴 노드 이름에는 `wheel`이 들어가야 한다. 빨간 도장은 플레이어 색으로 바뀐다.

## 새 모델로 바꾸기

1. 원본을 `frontend/public/models`에 넣거나, 다른 폴더에 두고 `MODEL_SOURCES`로 넘긴다. 게임은 원본을 직접 읽지 않는다.
2. `scripts/build-vehicle-models.mjs`에서 바퀴와 조향부의 위치를 모델에 맞추고 실행한다. 결과가 이 폴더에 저장된다.
3. `manifest.json`과 `vehicleModels.ts`를 맞춘다.

드라이버는 T자 자세에 앞이 +Z, 뼈대가 없는 모델이면 된다. 관절 위치는 가공 스크립트의 `JOINTS`와 `src/game/rider.ts`의 `MODEL`을 같은 값으로 맞춘다.

## Blender 스크립트로 만들기

포뮬러 카트 세 대와 네온, 클래식, 로봇 드라이버는 `scripts/blender`의 Python 코드로 만든다. 모양을 바꾸려면 숫자를 고치고 다시 실행한다.

```powershell
pip install bpy pillow
$env:MODEL_TOOLS = "C:\경로\node_modules"   # build-vehicle-models.mjs 에 적힌 패키지를 설치한 폴더
cd scripts/blender
python kart_aero.py out out/preview.png
node pack.mjs out/kart-aero.glb ../../public/models/kart-aero.glb '{\"body\":30000,\"wheel_front\":4500,\"wheel_rear\":4500,\"steering_wheel\":2500}'
python driver_robot.py out-robot out-robot/preview.png
node dress-driver.mjs out-robot ../../public/models/driver-robot.glb
```

새 차종은 `shared/rules.json`, `src/game/vehicles.ts`, `src/game/vehicleModels.ts`, `src/engine/audio.ts`, `manifest.json`, `ko.json`에, 새 드라이버는 `shared/drivers.json`, `manifest.json`, `ko.json`에 더한다.
