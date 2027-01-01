import LIMITS from '../../shared/account.json'
import { isVehicleId, type VehicleId } from '../game/vehicles'

export type AccountUser = { username: string; nickname: string; selectedVehicle: VehicleId; vehicles: VehicleId[] }
/** `available`이 false면 회원 서버나 DB가 꺼져 있다. 비회원으로는 계속 할 수 있다. */
export type AccountState = { available: boolean; user: AccountUser | null }
export type AccountField = 'username' | 'nickname' | 'password' | 'confirm'
export type AccountError = { code: string; field?: AccountField }
export type SignupForm = { username: string; nickname: string; password: string; confirm: string }

const TIMEOUT_MS = 10_000
/** 화면 문구(`account.error.*`)가 있는 서버 오류. 나머지는 일반 오류로 보여 준다. */
const KNOWN_ERRORS = new Set(['invalid_username', 'invalid_nickname', 'invalid_password', 'username_taken', 'nickname_taken', 'bad_credentials', 'too_many_attempts', 'login_required', 'vehicle_not_owned'])

const within = (text: string, { min, max }: { min: number; max: number }) => {
  const length = [...text].length
  return length >= min && length <= max
}

/** 서버로 보내기 전 가입 입력 검사. 같은 규칙을 서버가 다시 확인한다. */
export function validateSignup(form: SignupForm): AccountError | null {
  const username = form.username.trim().toLowerCase()
  const nickname = form.nickname.normalize('NFC').trim()
  if (!within(username, LIMITS.username) || !/^[a-z0-9_]+$/.test(username)) return { code: 'invalid_username', field: 'username' }
  if (!within(nickname, LIMITS.nickname) || !/^[\p{L}\p{N}_]+$/u.test(nickname)) return { code: 'invalid_nickname', field: 'nickname' }
  if (!within(form.password, LIMITS.password)) return { code: 'invalid_password', field: 'password' }
  if (form.password !== form.confirm) return { code: 'password_mismatch', field: 'confirm' }
  return null
}

export function parseUser(value: unknown): AccountUser | null {
  if (typeof value !== 'object' || value === null) return null
  const { username, nickname, selectedVehicle, vehicles } = value as Record<string, unknown>
  if (typeof username !== 'string' || typeof nickname !== 'string' || !Array.isArray(vehicles)) return null
  // 서버에만 있는 새 차종은 이 버전이 그릴 수 없으므로 뺀다.
  const owned = vehicles.filter(isVehicleId)
  const selected = isVehicleId(selectedVehicle) && owned.includes(selectedVehicle) ? selectedVehicle : owned[0]
  return selected ? { username, nickname, selectedVehicle: selected, vehicles: owned } : null
}

/** 회원 API 호출. 로그인 상태는 브라우저의 HttpOnly 쿠키에만 있고 스크립트는 읽지 못한다. */
export class AccountClient {
  state: AccountState = { available: false, user: null }

  constructor(private readonly request: typeof fetch = (...args) => fetch(...args)) {}

  async refresh(): Promise<AccountState> {
    await this.call('GET', '/api/me')
    return this.state
  }

  signup(form: SignupForm, vehicle: VehicleId): Promise<AccountError | null> {
    const { username, nickname, password } = form
    return this.call('POST', '/api/signup', { username, nickname, password, vehicle })
  }

  login(username: string, password: string): Promise<AccountError | null> {
    return this.call('POST', '/api/login', { username, password })
  }

  logout(): Promise<AccountError | null> {
    return this.call('POST', '/api/logout', {})
  }

  selectVehicle(vehicle: VehicleId): Promise<AccountError | null> {
    return this.call('PUT', '/api/garage/vehicle', { vehicle })
  }

  private async call(method: string, path: string, body?: unknown): Promise<AccountError | null> {
    let response: Response
    let payload: Record<string, unknown> | null = null
    try {
      response = await this.request(path, {
        method, credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS),
        ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      })
      // 회원 서버 없이 정적 파일만 올린 곳은 JSON이 아닌 화면을 돌려준다.
      const parsed: unknown = await response.json()
      if (typeof parsed === 'object' && parsed !== null) payload = parsed as Record<string, unknown>
    } catch {
      return { code: 'unavailable' }
    }
    if (response.ok && typeof payload?.available === 'boolean') {
      this.state = { available: payload.available, user: parseUser(payload.user) }
      return null
    }
    const code = typeof payload?.error === 'string' && KNOWN_ERRORS.has(payload.error) ? payload.error : 'unavailable'
    if (code === 'login_required') this.state = { available: true, user: null }
    const field = payload?.field
    return field === 'username' || field === 'nickname' || field === 'password' ? { code, field } : { code }
  }
}
