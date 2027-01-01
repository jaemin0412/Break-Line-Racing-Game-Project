import LIMITS from '../../shared/account.json'
import { DEFAULT_DRIVER_ID, isDriverId, type DriverId } from '../game/drivers'
import { parseGhost, type Ghost } from '../game/ghost'
import { parsePaints, type VehiclePaints } from '../game/paint'
import type { Wallet } from '../game/shop'
import { isVehicleId, type VehicleId } from '../game/vehicles'

export type AccountUser = { username: string; nickname: string; selectedVehicle: VehicleId; selectedDriver: DriverId; coins: number; vehicles: VehicleId[]; paints: VehiclePaints; email: string | null; /** 코드를 보냈지만 아직 인증하지 않은 주소. */ pendingEmail: string | null }
/** 서버 설정. `mail`이 false면 이메일 등록과 비밀번호 찾기를 쓸 수 없다. 나머지는 개인정보 안내에 보여 준다. */
export type ServiceInfo = { mail: boolean; mailProvider: string; operator: string; contact: string }
/** `available`이 false면 회원 서버나 DB가 꺼져 있다. 비회원으로는 계속 할 수 있다. */
export type AccountState = { available: boolean; user: AccountUser | null; service: ServiceInfo }
export type AccountField = 'username' | 'nickname' | 'password' | 'confirm' | 'email' | 'code' | 'consent'
export type AccountError = { code: string; field?: AccountField }
export type SignupForm = { username: string; nickname: string; password: string; confirm: string; email: string; consent: boolean }
/** 비밀번호 재설정 입력. */
export type ResetForm = { email: string; code: string; password: string; confirm: string }

/** 순위표 한 줄. `own`은 로그인한 내 기록. */
export type RankRow = { rank: number; nickname: string; vehicle: string; totalMs: number; own: boolean }
export type Leaderboard = { top: RankRow[]; mine: RankRow | null }
export type AccountRecord = { totalMs: number; splits: number[] }

const TIMEOUT_MS = 10_000
/** 메일을 다 보낼 때까지 기다리는 요청. */
const MAIL_TIMEOUT_MS = 30_000
export const PRIVACY_VERSION = LIMITS.privacyVersion
export const NO_SERVICE: ServiceInfo = { mail: false, mailProvider: '', operator: '', contact: '' }
/** 화면 문구(`account.error.*`)가 있는 서버 오류. 나머지는 일반 오류로 보여 준다. */
const KNOWN_ERRORS = new Set(['invalid_username', 'invalid_nickname', 'invalid_password', 'weak_password', 'username_taken', 'nickname_taken', 'bad_credentials', 'too_many_attempts', 'login_required', 'vehicle_not_owned', 'not_next_vehicle', 'not_enough_coins', 'invalid_email', 'email_taken', 'invalid_code', 'consent_required', 'wrong_password', 'mail_failed', 'mail_off'])
const FIELDS: readonly unknown[] = ['username', 'nickname', 'password', 'email', 'code', 'consent'] satisfies AccountField[]

const within = (text: string, { min, max }: { min: number; max: number }) => {
  const length = [...text].length
  return length >= min && length <= max
}

/** 서버로 보내기 전 가입 입력 검사. 같은 규칙을 서버가 다시 확인한다. */
export function validateSignup(form: SignupForm): AccountError | null {
  for (const field of ['username', 'nickname', 'password', 'confirm', 'email', 'consent'] as const) {
    const code = checkSignupField(form, field)
    if (code) return { code, field }
  }
  return null
}

/** 가입 입력 한 칸의 오류 코드. 문제가 없으면 null. */
export function checkSignupField(form: SignupForm, field: AccountField): string | null {
  const username = form.username.trim().toLowerCase()
  if (field === 'username') return within(username, LIMITS.username) && /^[a-z0-9_]+$/.test(username) ? null : 'invalid_username'
  if (field === 'nickname') {
    const nickname = form.nickname.normalize('NFC').trim()
    return within(nickname, LIMITS.nickname) && /^[\p{L}\p{N}_]+$/u.test(nickname) ? null : 'invalid_nickname'
  }
  if (field === 'email') return !form.email.trim() || isEmail(form.email) ? null : 'invalid_email'
  if (field === 'consent') return form.consent ? null : 'consent_required'
  if (field === 'confirm') return form.password === form.confirm ? null : 'password_mismatch'
  if (!within(form.password, LIMITS.password)) return 'invalid_password'
  const password = form.password.toLowerCase()
  return password === username || LIMITS.commonPasswords.includes(password) || /^(.)\1+$/u.test(password) ? 'weak_password' : null
}

export function isEmail(value: string): boolean {
  const email = value.trim()
  return email.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(email)
}

export function validateReset(form: ResetForm): AccountError | null {
  if (!/^\d{6}$/.test(form.code.replace(/\s/g, ''))) return { code: 'invalid_code', field: 'code' }
  for (const field of ['password', 'confirm'] as const) {
    const code = checkSignupField({ ...form, username: '', nickname: '', consent: true }, field)
    if (code) return { code, field }
  }
  return null
}

function parseService(value: unknown): ServiceInfo {
  if (typeof value !== 'object' || value === null) return NO_SERVICE
  const raw = value as Record<string, unknown>
  const text = (item: unknown) => typeof item === 'string' ? item : ''
  return { mail: raw.mail === true, mailProvider: text(raw.mailProvider), operator: text(raw.operator), contact: text(raw.contact) }
}

function parseRank(value: unknown): RankRow | null {
  if (typeof value !== 'object' || value === null) return null
  const { rank, nickname, vehicle, totalMs, own } = value as Record<string, unknown>
  return typeof rank === 'number' && typeof nickname === 'string' && typeof vehicle === 'string' && typeof totalMs === 'number' ? { rank, nickname, vehicle, totalMs, own: own === true } : null
}

export function parseLeaderboard(value: unknown): Leaderboard | null {
  const { top, mine } = (value ?? {}) as Record<string, unknown>
  return Array.isArray(top) ? { top: top.map(parseRank).filter(row => row !== null), mine: parseRank(mine) } : null
}

export function parseUser(value: unknown): AccountUser | null {
  if (typeof value !== 'object' || value === null) return null
  const { username, nickname, selectedVehicle, selectedDriver, coins, vehicles, paints, email, pendingEmail } = value as Record<string, unknown>
  if (typeof username !== 'string' || typeof nickname !== 'string' || !Array.isArray(vehicles)) return null
  // 서버에만 있는 새 차종은 이 버전이 그릴 수 없으므로 뺀다.
  const owned = vehicles.filter(isVehicleId)
  const selected = isVehicleId(selectedVehicle) && owned.includes(selectedVehicle) ? selectedVehicle : owned[0]
  return selected ? { username, nickname, selectedVehicle: selected, selectedDriver: isDriverId(selectedDriver) ? selectedDriver : DEFAULT_DRIVER_ID, coins: typeof coins === 'number' ? coins : 0, vehicles: owned, paints: parsePaints(paints), email: typeof email === 'string' ? email : null, pendingEmail: typeof pendingEmail === 'string' ? pendingEmail : null } : null
}

/** 회원 API 호출. 로그인 상태는 브라우저의 HttpOnly 쿠키에만 있고 스크립트는 읽지 못한다. */
export class AccountClient {
  state: AccountState = { available: false, user: null, service: NO_SERVICE }

  constructor(private readonly request: typeof fetch = (...args) => fetch(...args)) {}

  async refresh(): Promise<AccountState> {
    await this.call('GET', '/api/me')
    return this.state
  }

  /** `wallet`은 비회원으로 모은 코인과 차량. 가입하면 계정으로 옮겨진다. */
  signup(form: SignupForm, vehicle: VehicleId, paints: VehiclePaints = {}, driver: DriverId = DEFAULT_DRIVER_ID, wallet?: Wallet): Promise<AccountError | null> {
    const { username, nickname, password, email } = form
    return this.call('POST', '/api/signup', { username, nickname, password, email: email.trim(), privacy: PRIVACY_VERSION, vehicle, paints, driver, ...wallet })
  }

  login(username: string, password: string): Promise<AccountError | null> {
    return this.call('POST', '/api/login', { username, password })
  }

  logout(): Promise<AccountError | null> {
    return this.call('POST', '/api/logout', {})
  }

  forgotPassword(email: string): Promise<AccountError | null> {
    return this.call('POST', '/api/password/forgot', { email })
  }

  resetPassword({ email, code, password }: ResetForm): Promise<AccountError | null> {
    return this.call('POST', '/api/password/reset', { email, code, password })
  }

  /** 새 주소로 인증 코드를 보낸다. 빈 문자열이면 등록된 이메일을 지운다. */
  changeEmail(email: string, password: string): Promise<AccountError | null> {
    return this.call('POST', '/api/account/email', { email: email.trim(), password }, MAIL_TIMEOUT_MS)
  }

  confirmEmail(code: string): Promise<AccountError | null> {
    return this.call('POST', '/api/account/email/confirm', { code })
  }

  deleteAccount(password: string): Promise<AccountError | null> {
    return this.call('POST', '/api/account/delete', { password })
  }

  selectVehicle(vehicle: VehicleId): Promise<AccountError | null> {
    return this.call('PUT', '/api/garage/vehicle', { vehicle })
  }

  buyVehicle(vehicle: VehicleId): Promise<AccountError | null> {
    return this.call('POST', '/api/garage/buy', { vehicle })
  }

  /** 달린 시간(초)을 알리고 코인을 받는다. 페이지를 닫는 중에도 보내지도록 keepalive를 쓴다. */
  async addPlay(seconds: number): Promise<'ok' | 'login_required' | 'failed'> {
    const { status, payload } = await this.fetchJson('POST', '/api/play', { seconds }, true)
    if (status === 401) this.state = { ...this.state, user: null }
    if (typeof payload?.coins !== 'number') return status === 401 ? 'login_required' : 'failed'
    if (this.state.user) this.state = { ...this.state, user: { ...this.state.user, coins: payload.coins } }
    return 'ok'
  }

  selectDriver(driver: DriverId): Promise<AccountError | null> {
    return this.call('PUT', '/api/garage/driver', { driver })
  }

  /** `paint`가 null이면 기본색으로 되돌린다. */
  paintVehicle(vehicle: VehicleId, paint: string | null): Promise<AccountError | null> {
    return this.call('PUT', '/api/garage/paint', { vehicle, paint })
  }

  /** 경주 방에서 내 닉네임을 쓰게 해 주는 일회용 표. 비회원이거나 실패하면 null. */
  async raceTicket(): Promise<string | null> {
    if (!this.state.user) return null
    const { payload } = await this.fetchJson('POST', '/api/race-name', {})
    return typeof payload?.ticket === 'string' ? payload.ticket : null
  }

  async leaderboard(course: string): Promise<Leaderboard | null> {
    const { payload } = await this.fetchJson('GET', `/api/records?course=${encodeURIComponent(course)}`)
    return parseLeaderboard(payload)
  }

  /** 계정에 저장된 코스별 최고 기록. */
  async records(): Promise<Map<string, AccountRecord>> {
    const records = new Map<string, AccountRecord>()
    if (!this.state.user) return records
    const { payload } = await this.fetchJson('GET', '/api/records')
    for (const item of Array.isArray(payload?.records) ? payload.records as Record<string, unknown>[] : []) {
      const { course, totalMs, splits } = item ?? {}
      if (typeof course === 'string' && typeof totalMs === 'number' && Array.isArray(splits) && splits.every(value => typeof value === 'number')) records.set(course, { totalMs, splits })
    }
    return records
  }

  async recordGhost(course: string): Promise<Ghost | null> {
    const { payload } = await this.fetchJson('GET', `/api/records/ghost?course=${encodeURIComponent(course)}`)
    return parseGhost(payload?.ghost)
  }

  /** 출발을 알린다. 받은 표는 이 주행의 기록을 낼 때 한 번 쓴다. */
  async startRun(course: string): Promise<string | null> {
    if (!this.state.user) return null
    const { payload } = await this.fetchJson('POST', '/api/records/start', { course })
    return typeof payload?.ticket === 'string' ? payload.ticket : null
  }

  /** 완주 기록을 낸다. `rejected`는 서버가 기록을 인정하지 않은 것이다. */
  async submitRun(ticket: string, ghost: Ghost, splits: readonly number[]): Promise<Leaderboard | 'rejected' | null> {
    const { status, payload } = await this.fetchJson('POST', '/api/records', { ticket, ...ghost, splits })
    return status === 422 ? 'rejected' : parseLeaderboard(payload)
  }

  /** 로그인 상태를 바꾸지 않는 요청. 실패하면 payload가 null이다. */
  private async fetchJson(method: string, path: string, body?: unknown, keepalive = false): Promise<{ status: number; payload: Record<string, unknown> | null }> {
    try {
      const response = await this.request(path, {
        method, credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS), keepalive,
        ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      })
      const parsed: unknown = await response.json()
      return { status: response.status, payload: response.ok && typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : null }
    } catch {
      return { status: 0, payload: null }
    }
  }

  private async call(method: string, path: string, body?: unknown, timeoutMs = TIMEOUT_MS): Promise<AccountError | null> {
    let response: Response
    let payload: Record<string, unknown> | null = null
    try {
      response = await this.request(path, {
        method, credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs),
        ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      })
      // 회원 서버 없이 정적 파일만 올린 곳은 JSON이 아닌 화면을 돌려준다.
      const parsed: unknown = await response.json()
      if (typeof parsed === 'object' && parsed !== null) payload = parsed as Record<string, unknown>
    } catch {
      return { code: 'unavailable' }
    }
    if (response.ok && typeof payload?.available === 'boolean') {
      this.state = { available: payload.available, user: parseUser(payload.user), service: parseService(payload.service) }
      return null
    }
    const code = typeof payload?.error === 'string' && KNOWN_ERRORS.has(payload.error) ? payload.error : 'unavailable'
    if (code === 'login_required') this.state = { ...this.state, user: null }
    return FIELDS.includes(payload?.field) ? { code, field: payload!.field as AccountField } : { code }
  }
}
