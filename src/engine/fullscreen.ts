type KeyboardLock = { lock?: (codes: string[]) => Promise<void>; unlock?: () => void }

/** 페이지가 막을 수 없는 브라우저 단축키(Ctrl+W, Ctrl+N, Ctrl+T)에 쓰이는 키. */
const RESERVED_KEYS = ['KeyW', 'KeyN', 'KeyT']
const keyboard = (): KeyboardLock | undefined => (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard

/** 전체 화면에서 Ctrl+W까지 게임이 받을 수 있는 브라우저인지. Chrome, Edge만 지원한다. */
export const canLockKeys = (): boolean => typeof keyboard()?.lock === 'function'

/** 전체 화면을 켜고 끈다. 지원하는 브라우저에서는 주행 중 Ctrl+W가 탭을 닫지 않게 키도 함께 잠근다. */
export async function toggleFullscreen(): Promise<void> {
  try {
    if (document.fullscreenElement) {
      keyboard()?.unlock?.()
      await document.exitFullscreen()
      return
    }
    await document.documentElement.requestFullscreen()
    await keyboard()?.lock?.(RESERVED_KEYS)
    // 휴대폰에서는 가로 화면으로 고정한다. iOS Safari는 지원하지 않아 안내 화면이 대신한다.
    if (matchMedia('(pointer: coarse)').matches) await (screen.orientation as ScreenOrientation & { lock?: (kind: string) => Promise<void> }).lock?.('landscape')
  } catch {
    // 전체 화면을 거절하는 브라우저에서도 게임은 그대로 이어진다.
  }
}
