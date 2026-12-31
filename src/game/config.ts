/**
 * Client presentation values in one place. Gameplay rules (car acceleration, grip, top speed,
 * track, laps, countdown) are owned by the server and arrive in `welcome.rules`; change them in
 * `server/authoritative_server.mjs`, and every client runs the new numbers.
 */
export const DEFAULT_CONFIG = {
  camera: {
    fov: 62,
    /** Extra field of view at top speed. */
    fovKick: 15,
    /** 부스터를 쓰는 동안 더 넓어지는 화각. */
    boostFov: 7,
    height: 3.8,
    distance: 8.2,
    lookAhead: 6.6,
    lookHeight: 1.15,
    /** Exponential follow rate, per second. */
    follow: 6.2,
    /** 차가 움직인 거리 중 지연 없이 바로 따라가는 비율. 0이면 빠를수록 차가 멀어진다. */
    lead: 0.72,
    /** Camera leans away from the direction of a slide, in metres per m/s of lateral speed. */
    driftLean: 0.055,
    /** Title-screen orbit radius and height around the start line. */
    orbitRadius: 30,
    orbitHeight: 13,
  },
  net: {
    /** Other cars are projected forward by their pose age, at most this many seconds. */
    maxLead: 0.2,
    /** Time constant over which a position correction from a new pose fades out. */
    smoothTime: 0.06,
    /** Time constant for turning another car's body toward its reported heading. */
    yawSmoothTime: 0.07,
    /** A correction longer than this, in metres (about one car length), snaps instead of fading. */
    snapDistance: 3.2,
  },
  look: {
    /** Camera shake from a wall hit, per m/s of outward speed. */
    wallShake: 0.055,
    maxShake: 1,
  },
} as const

// Presentation always reads active values here. Source defaults remain immutable for
// Tweak Reset and Save with Manus; Apply never writes source or local storage.
type MutableConfig<T> = { -readonly [K in keyof T]: T[K] extends number ? number : T[K] extends object ? MutableConfig<T[K]> : T[K] }
export const CONFIG: MutableConfig<typeof DEFAULT_CONFIG> = structuredClone(DEFAULT_CONFIG)
