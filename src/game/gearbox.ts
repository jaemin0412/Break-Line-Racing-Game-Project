/** 각 단이 끝나는 속도(최고 속도에 대한 비율). 낮은 단은 짧고 높은 단은 길다. */
const GEAR_TOPS = [0.13, 0.25, 0.39, 0.56, 0.77, 1.05]
const UPSHIFT_AT = 0.97
/** 같은 속도에서 위아래로 계속 변속하지 않도록 한참 느려진 뒤에 내린다. */
const DOWNSHIFT_AT = 0.86
const IDLE_RPM = 0.16
const SHIFT_SECONDS = 0.14

/** 소리와 계기판이 함께 쓰는 가상 변속기. 물리에는 영향을 주지 않는다. */
export class Gearbox {
  gear = 1
  /** 0(정지)~1(레드라인). */
  rpm = IDLE_RPM
  private shiftRemaining = 0

  /** 변속 중에는 동력이 잠깐 끊긴 소리를 낸다. */
  get shifting(): boolean { return this.shiftRemaining > 0 }

  reset(): void {
    this.gear = 1
    this.rpm = IDLE_RPM
    this.shiftRemaining = 0
  }

  /** `ratio`는 최고 속도에 대한 현재 속도(0~1). 이번 갱신에서 윗단으로 올렸으면 true. */
  update(ratio: number, throttle: number, seconds: number): boolean {
    const speed = Math.max(0, Math.min(1, ratio))
    const dt = Math.max(0, seconds)
    const before = this.gear
    while (this.gear < GEAR_TOPS.length && speed > GEAR_TOPS[this.gear - 1] * UPSHIFT_AT) this.gear += 1
    while (this.gear > 1 && speed < GEAR_TOPS[this.gear - 2] * DOWNSHIFT_AT) this.gear -= 1
    if (this.gear > before) this.shiftRemaining = SHIFT_SECONDS
    else this.shiftRemaining = Math.max(0, this.shiftRemaining - dt)
    // 출발할 때는 바퀴보다 엔진이 먼저 돈다.
    const launch = this.gear === 1 ? throttle * 0.3 * (1 - speed / GEAR_TOPS[0]) : 0
    const target = Math.max(IDLE_RPM, Math.min(1, speed / GEAR_TOPS[this.gear - 1] + Math.max(0, launch)))
    this.rpm += (target - this.rpm) * (1 - Math.exp(-dt * 14))
    return this.gear > before
  }
}
