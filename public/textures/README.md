# 텍스처 출처

모두 [Poly Haven](https://polyhaven.com)의 CC0 1.0(퍼블릭 도메인) 에셋이며, 출처 표기 없이 상업적으로도 쓸 수 있다.
1K 텍스처를 WebP로 다시 압축했다. `<id>`의 원본 페이지는 `https://polyhaven.com/a/<id>`.

| 파일 | 원본 id |
|---|---|
| `asphalt-*` | `clean_asphalt` |
| `sand-*` | `coast_sand_01` |
| `rock-*` | `rock_face_03` |
| `redground-*` | `cracked_red_ground` |
| `cliff-*` | `cliff_side` |
| `snow-*` | `snow_02` (어두운 얼룩을 밝게 보정) |
| `concrete-*` | `gravel_concrete_03` |
| `grass-color` | `sparse_grass` |
| `drygrass-color` | `withered_grass` |

- `*-surface.webp`: R 가려짐(AO), G 거칠기, B 높이. 원본의 `arm`, `disp` 맵을 한 장으로 합쳤다.
- 하늘과 구름은 이미지 없이 셰이더로 계산한다(`src/game/atmosphere.ts`).
