# Player vehicle model source

- Asset: Grab3D Go-Kart (`go-kart.glb`)
- Source page: https://grab3d.com/models/vehicles/go-kart/
- Direct download: https://grab3d.com/dl/go-kart/go-kart.glb
- License: CC0 1.0 Universal (public-domain dedication); the source page states personal and commercial use is permitted without attribution.
- Original license text: [LICENSE-go-kart.txt](./LICENSE-go-kart.txt)
- GLB SHA-256 at download: `8b0a82b547cd5c92d682cc8bc518e1f3423b9fd6b1407e80b537610f271eb9e7`
- Verified format: glTF Binary 2.0; 1,113,692 bytes.
- Wheel nodes in the GLB: `go-kart_wheel_front_l`, `go-kart_wheel_front_r`, `go-kart_wheel_rear_l`, `go-kart_wheel_rear_r`.

# atv.glb, bike.glb, supercar.glb, driver.glb

- 원본: 프로젝트 소유자가 Tripo 유료 요금제에서 직접 생성한 모델 (2026-12-31)
- 원본 보관: 합쳐서 50MB가 넘어 저장소에는 넣지 않았다. 다시 가공하려면 원본 네 개가 필요하다.
- 가공: `scripts/build-vehicle-models.mjs` (면 수 축소, 텍스처 WebP 변환, 바퀴와 조향부 분리, 드라이버 뼈대와 가중치 추가)
- 이용 조건: https://www.tripo3d.ai/terms (유료 요금제로 직접 생성한 결과물)

# kart-formula.glb, kart-aero.glb, kart-turbo.glb, driver-neon.glb, driver-classic.glb, driver-robot.glb

- 원본: `scripts/blender`의 코드로 이 프로젝트에서 직접 만든 모델 (2027-01-01). 다른 사람의 모델이나 텍스처를 쓰지 않았다.
- 카트의 형태와 도색은 특정 팀이나 차를 본뜨지 않았다.
- 드라이버 세 명의 몸과 뼈대는 위의 `driver.glb`이고, 슈트 텍스처와 머리를 새로 만들었다.
