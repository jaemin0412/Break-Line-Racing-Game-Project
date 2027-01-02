/** 키보드 조향이 끝까지 가는 데 걸리는 시간은 약 0.07초, 놓을 때는 더 빠르다. */
const ATTACK_PER_SECOND = 14
const RELEASE_PER_SECOND = 18

/** 0과 1로 튀는 키보드 조향을 짧은 램프로 바꾼다. 아날로그 스틱은 이미 연속이므로 그대로 통과시킨다. */
export class SteeringRamp {
  value = 0

  reset(): void {
    this.value = 0
  }

  advance(target: number, digital: boolean, seconds: number): number {
    if (!digital) {
      this.value = target
      return target
    }
    // 반대로 꺾을 때는 풀리는 속도로 중앙까지 온 뒤 다시 조향한다.
    const releasing = Math.abs(target) < Math.abs(this.value) || target * this.value < 0
    const step = (releasing ? RELEASE_PER_SECOND : ATTACK_PER_SECOND) * Math.max(0, seconds)
    const delta = target - this.value
    this.value += Math.max(-step, Math.min(step, delta))
    return this.value
  }
}
