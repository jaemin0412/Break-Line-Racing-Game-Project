/** 달릴 때 고를 수 있는 시점. `hood`는 차체 앞에서 보므로 내 차가 보이지 않는다. */
export const CAMERA_VIEWS = ['chase', 'close', 'hood'] as const
export type CameraViewId = (typeof CAMERA_VIEWS)[number]
export const isCameraView = (value: unknown): value is CameraViewId => CAMERA_VIEWS.includes(value as CameraViewId)
