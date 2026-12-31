import type { RiderAnchors } from './rider'
import type { VehicleId } from './vehicles'

type Point = readonly [number, number, number]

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
  /** 스키드 마크와 먼지가 나오는 뒷바퀴. */
  rear: { track: number; z: number; tyre: number }
}

export const VEHICLE_MODELS: Record<VehicleId, VehicleModelSpec> = {
  kart: {
    length: 2.816, width: 2.12,
    paint: { from: 0.1, to: 0.2, keepWhite: 0 },
    steering: { node: 'go-kart_steering_wheel', pivot: [0, 0.636, 0.182], axis: [0, 0.872, -0.489], ratio: 1.15 },
    lean: 0,
    rider: { scale: 1.32, hip: [0, 0.55, -0.5], crouch: 0.02, hand: [0.235, 0.66, 0.19], foot: [0.2, 0.3, 0.66], elbow: [0.9, -0.55, -0.35], knee: [0.35, 1, 0.1] },
    exhausts: [[-0.52, 0.4, -1.22]],
    headlights: [[0.5, 0.24, 1.38], [-0.5, 0.24, 1.38]],
    taillights: [[0.62, 0.24, -1.39], [-0.62, 0.24, -1.39]],
    lampSize: [0.3, 0.05],
    rear: { track: 0.91, z: -0.86, tyre: 0.27 },
  },
  bike: {
    length: 3, width: 1.1,
    paint: { from: 0.3, to: 0.55, keepWhite: 1 },
    steering: { node: 'fork', pivot: [0, 1.39, 0.435], axis: [0, 0.848, -0.53], ratio: 0.2 },
    steersWheel: true,
    lean: 0.72,
    rider: { scale: 1.4, hip: [0, 1.3, -0.42], crouch: 0.52, hand: [0.5, 1.62, 0.22], foot: [0.3, 0.52, -0.25], elbow: [1, 0.1, -0.35], knee: [0.45, 0.35, 1] },
    exhausts: [[-0.17, 1.12, -1.22]],
    headlights: [[0, 1.42, 0.66]],
    taillights: [[0, 1.27, -1.27]],
    lampSize: [0.2, 0.09],
    rear: { track: 0, z: -0.9, tyre: 0.22 },
  },
  atv: {
    length: 2.9, width: 2.1,
    paint: { from: 0.3, to: 0.55, keepWhite: 1 },
    steering: { pivot: [0, 1.18, 0.82], axis: [0, 1, 0], ratio: 0.3 },
    lean: 0,
    rider: { scale: 1.36, hip: [0, 1.2, -0.45], crouch: 0.3, hand: [0.48, 1.24, 0.8], foot: [0.62, 0.6, 0.12], elbow: [1, 0.1, -0.3], knee: [0.7, 0.6, 0.7] },
    exhausts: [[0.36, 0.48, -1.0], [-0.36, 0.48, -1.0]],
    headlights: [[0, 0.83, 0.92]],
    taillights: [[0, 0.81, -0.92]],
    lampSize: [0.42, 0.12],
    rear: { track: 0.88, z: -0.82, tyre: 0.34 },
  },
  car: {
    length: 4.1, width: 2.23,
    paint: { from: 0.3, to: 0.55, keepWhite: 1 },
    steering: { pivot: [0, 0.8, 0.4], axis: [0, 0.9, -0.4], ratio: 1 },
    lean: 0,
    rider: null,
    exhausts: [[0.4, 0.4, -2.0], [-0.4, 0.4, -2.0]],
    headlights: [[0.72, 0.6, 1.7], [-0.72, 0.6, 1.7]],
    taillights: [[0.6, 0.9, -1.77], [-0.6, 0.9, -1.77]],
    lampSize: [0.32, 0.05],
    rear: { track: 0.91, z: -1.25, tyre: 0.36 },
  },
}

/** `manifest.json`에서 차종별 파일 이름을 읽는다. 예전 형식인 `playerVehicle`은 카트로 본다. */
export function modelFiles(manifest: unknown): Partial<Record<VehicleId, string>> {
  const files: Partial<Record<VehicleId, string>> = {}
  if (typeof manifest !== 'object' || manifest === null) return files
  const { vehicles, playerVehicle } = manifest as { vehicles?: Record<string, unknown>; playerVehicle?: unknown }
  for (const id of Object.keys(VEHICLE_MODELS) as VehicleId[]) {
    const name = vehicles?.[id] ?? (id === 'kart' ? playerVehicle : undefined)
    if (typeof name === 'string' && /^[a-z0-9][a-z0-9._-]*\.glb$/i.test(name)) files[id] = name
  }
  return files
}
