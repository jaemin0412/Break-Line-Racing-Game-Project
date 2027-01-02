import type { DriverId } from './drivers'
import type { RiderAnchors } from './rider'
import type { VehicleId } from './vehicles'

type Point = readonly [number, number, number]

/** 달릴 때 차와 드라이버를 그리는 크기의 배율. 작을수록 길이 넓고 빠르게 느껴진다. 충돌 크기는 shared/rules.json의 carRadius다. */
export const CAR_SCALE = 0.62

/** 원본 텍스처에서 차체 색으로 바꿀 부분을 고르는 기준. */
export type PaintKey = {
  /** 붉은 기가 이 범위를 지나면서 차체 색으로 바뀐다. (R - B) / R 기준. */
  from: number
  to: number
  /** 1이면 밝게 바랜 부분을 흰색으로 남기고, 0이면 통째로 칠한다. */
  keepWhite: number
}

/**
 * 차종별 모델 배치. 좌표는 모두 게임 단위(m)이고 차 중심이 원점, 바닥이 y=0, 앞이 +Z다.
 * 파일 이름은 `public/models/manifest.json`에 있고, 파일이 없으면 코드로 만든 차가 그대로 나온다.
 */
export type VehicleModelSpec = {
  /** 모델을 이 길이에 맞춘다. */
  length: number
  width: number
  paint: PaintKey | null
  /** 원본 차체가 흰색이라, 고른 색을 포인트가 아닌 차체 전체에 칠하는 차. */
  paintShell?: boolean
  /** 핸들. `node`는 함께 돌릴 GLB 노드이고, 손도 `pivot`과 `axis`를 중심으로 따라 돈다. */
  steering: { node?: string; pivot: Point; axis: Point; ratio: number }
  /** 앞바퀴가 조향 노드에 달려 함께 도는지. */
  steersWheel?: boolean
  /** 코너 안쪽으로 차체 전체를 눕히는 최대 각도. 0이면 눕지 않는다. */
  lean: number
  rider: RiderAnchors | null
  exhausts: readonly Point[]
  headlights: readonly Point[]
  taillights: readonly Point[]
  lampSize: readonly [number, number]
  /** 차체 곡면을 따라 램프를 뒤로 젖히는 각도 [앞, 뒤]. */
  lampSweep?: readonly [number, number]
  /** 스키드 마크와 먼지가 나오는 뒷바퀴. */
  rear: { track: number; z: number; tyre: number }
}

export const VEHICLE_MODELS: Record<VehicleId, VehicleModelSpec> = {
  kart: {
    length: 2.816, width: 2.12,
    paint: { from: 0.1, to: 0.2, keepWhite: 0 },
    steering: { node: 'go-kart_steering_wheel', pivot: [0, 0.636, 0.182], axis: [0, 0.872, -0.489], ratio: 1.15 },
    lean: 0,
    rider: { scale: 1.32, hip: [0, 0.53, -0.38], crouch: 0.24, hand: [0.235, 0.66, 0.19], foot: [0.2, 0.3, 0.66], elbow: [0.9, -0.55, -0.35], knee: [0.35, 1, 0.1] },
    exhausts: [[-0.52, 0.4, -1.22]],
    headlights: [[0.5, 0.24, 1.38], [-0.5, 0.24, 1.38]],
    taillights: [[0.62, 0.24, -1.39], [-0.62, 0.24, -1.39]],
    lampSize: [0.3, 0.05],
    rear: { track: 0.91, z: -0.86, tyre: 0.27 },
  },
  formula: {
    length: 3.65, width: 2.08,
    paint: { from: 0.3, to: 0.55, keepWhite: 1 },
    steering: { node: 'steering_wheel', pivot: [0, 0.79, 0.285], axis: [0, 0.48, -0.878], ratio: 0.9 },
    lean: 0,
    rider: { scale: 1.3, hip: [0, 0.44, -0.3], crouch: -0.12, hand: [0.2, 0.8, 0.27], foot: [0.09, 0.36, 0.6], elbow: [0.9, -0.55, -0.35], knee: [0.15, 1, 0.1] },
    exhausts: [[0.27, 0.5, -1.64], [-0.27, 0.5, -1.64]],
    headlights: [[0.56, 0.2, 1.62], [-0.56, 0.2, 1.62]],
    taillights: [[0, 0.47, -1.62]],
    lampSize: [0.16, 0.035],
    rear: { track: 0.83, z: -1.11, tyre: 0.4 },
  },
  aero: {
    length: 3.6, width: 2.08,
    paint: { from: 0.3, to: 0.55, keepWhite: 1 },
    steering: { node: 'steering_wheel', pivot: [0, 0.8, 0.27], axis: [0, 0.48, -0.878], ratio: 0.9 },
    lean: 0,
    rider: { scale: 1.3, hip: [0, 0.43, -0.3], crouch: -0.12, hand: [0.2, 0.81, 0.255], foot: [0.09, 0.35, 0.6], elbow: [0.9, -0.55, -0.35], knee: [0.15, 1, 0.1] },
    exhausts: [[0, 0.61, -1.74]],
    headlights: [[0.57, 0.42, 0.35], [-0.57, 0.42, 0.35]],
    taillights: [[0, 0.36, -1.65]],
    lampSize: [0.1, 0.03],
    rear: { track: 0.83, z: -1.2, tyre: 0.42 },
  },
  turbo: {
    length: 3.56, width: 2.1,
    paint: { from: 0.3, to: 0.55, keepWhite: 1 },
    steering: { node: 'steering_wheel', pivot: [0, 0.79, 0.33], axis: [0, 0.48, -0.878], ratio: 0.9 },
    lean: 0,
    rider: { scale: 1.3, hip: [0, 0.44, -0.24], crouch: -0.12, hand: [0.2, 0.8, 0.315], foot: [0.09, 0.36, 0.66], elbow: [0.9, -0.55, -0.35], knee: [0.15, 1, 0.1] },
    exhausts: [[0.2, 0.54, -1.56], [-0.2, 0.54, -1.56]],
    headlights: [[0.57, 0.1, 0.69], [-0.57, 0.1, 0.69]],
    taillights: [[0, 0.42, -1.57]],
    lampSize: [0.16, 0.035],
    rear: { track: 0.79, z: -1.02, tyre: 0.52 },
  },
  bike: {
    length: 3, width: 1.1,
    paint: { from: 0.3, to: 0.55, keepWhite: 1 },
    steering: { node: 'fork', pivot: [0, 1.6, 0.62], axis: [0, 0.943, -0.334], ratio: 0.2 },
    steersWheel: true,
    lean: 0.72,
    rider: { scale: 1.36, hip: [0, 1.5, -0.34], crouch: 0.62, hand: [0.57, 1.7, 0.47], foot: [0.36, 0.78, -0.3], elbow: [1, 0.35, -0.35], knee: [0.45, 0.35, 1] },
    exhausts: [[-0.16, 1.2, -1.08]],
    headlights: [[0, 1.5, 0.7]],
    taillights: [[0, 1.42, -1.38]],
    lampSize: [0.1, 0.03],
    rear: { track: 0, z: -1.0, tyre: 0.2 },
  },
  atv: {
    length: 2.65, width: 1.72,
    paint: { from: 0.3, to: 0.55, keepWhite: 1 },
    steering: { node: 'handlebar', pivot: [0, 1.458, 0.663], axis: [0, 0.92, -0.39], ratio: 0.32 },
    lean: 0,
    rider: { scale: 1.36, hip: [0, 1.46, -0.22], crouch: 0.48, hand: [0.51, 1.69, 0.64], foot: [0.4, 0.74, 0.08], elbow: [1, 0.2, -0.35], knee: [0.7, 0.6, 0.7] },
    exhausts: [[-0.27, 0.98, -1.1]],
    headlights: [[0.24, 1.09, 1.06], [-0.24, 1.09, 1.06]],
    taillights: [[0, 1.3, -1.145]],
    lampSize: [0.15, 0.03],
    lampSweep: [0.56, 0],
    rear: { track: 0.65, z: -0.87, tyre: 0.34 },
  },
  car: {
    length: 4.4, width: 2.05,
    paint: { from: 0.3, to: 0.55, keepWhite: 1 },
    paintShell: true,
    steering: { pivot: [0, 0.8, 0.4], axis: [0, 0.9, -0.4], ratio: 1 },
    lean: 0,
    rider: null,
    exhausts: [[0.22, 0.3, -2.05], [-0.22, 0.3, -2.05]],
    headlights: [[0.64, 0.565, 1.9], [-0.64, 0.565, 1.9]],
    taillights: [[0.65, 0.713, -1.9], [-0.65, 0.713, -1.9]],
    lampSize: [0.24, 0.02],
    lampSweep: [0.55, 0.34],
    rear: { track: 0.84, z: -1.19, tyre: 0.33 },
  },
}

const MODEL_NAME = /^[a-z0-9][a-z0-9._-]*\.glb$/i

/** 드라이버 파일 이름. 없으면 코드로 만든 드라이버가 나온다. */
export function driverFile(manifest: unknown, driver: DriverId): string | null {
  const name = typeof manifest === 'object' && manifest !== null ? (manifest as { drivers?: Record<string, unknown> }).drivers?.[driver] : null
  return typeof name === 'string' && MODEL_NAME.test(name) ? name : null
}

/** `manifest.json`에서 차종별 파일 이름을 읽는다. 예전 형식인 `playerVehicle`은 카트로 본다. */
export function modelFiles(manifest: unknown): Partial<Record<VehicleId, string>> {
  const files: Partial<Record<VehicleId, string>> = {}
  if (typeof manifest !== 'object' || manifest === null) return files
  const { vehicles, playerVehicle } = manifest as { vehicles?: Record<string, unknown>; playerVehicle?: unknown }
  for (const id of Object.keys(VEHICLE_MODELS) as VehicleId[]) {
    const name = vehicles?.[id] ?? (id === 'kart' ? playerVehicle : undefined)
    if (typeof name === 'string' && MODEL_NAME.test(name)) files[id] = name
  }
  return files
}
