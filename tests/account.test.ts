import { describe, expect, it, vi } from 'vitest'
import ko from '../src/i18n/ko.json'
import { AccountClient, parseUser, validateSignup } from '../src/net/account'

const form = { username: 'Racer_1', nickname: '번개', password: 'race-day-7', confirm: 'race-day-7' }
const user = { username: 'racer_1', nickname: '번개', selectedVehicle: 'car', vehicles: ['kart', 'car'], paints: { car: '#2376ff' } }
const reply = (status: number, body: unknown) => vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) as unknown as typeof fetch

describe('signup form', () => {
  it('accepts a valid form and points at the first wrong field', () => {
    expect(validateSignup(form)).toBeNull()
    expect(validateSignup({ ...form, username: '한글' })?.field).toBe('username')
    expect(validateSignup({ ...form, nickname: 'a b' })?.field).toBe('nickname')
    expect(validateSignup({ ...form, password: 'short', confirm: 'short' })?.field).toBe('password')
    expect(validateSignup({ ...form, password: 'Password1', confirm: 'Password1' })?.code).toBe('weak_password')
    expect(validateSignup({ ...form, username: 'race-day-7'.replaceAll('-', '_'), password: 'race_day_7', confirm: 'race_day_7' })?.code).toBe('weak_password')
    expect(validateSignup({ ...form, confirm: 'password2' })?.field).toBe('confirm')
  })
})

describe('account client', () => {
  it('keeps the member after login', async () => {
    const client = new AccountClient(reply(200, { available: true, user }))
    expect(await client.login('racer_1', 'race-day-7')).toBeNull()
    expect(client.state.user).toEqual(user)
  })

  it('treats a static host without the member server as unavailable', async () => {
    const client = new AccountClient(reply(200, '<!doctype html>'))
    expect(await client.refresh()).toEqual({ available: false, user: null })
    expect(await client.login('racer_1', 'race-day-7')).toEqual({ code: 'unavailable' })
  })

  it('reports server errors with their field and drops an expired login', async () => {
    expect(await new AccountClient(reply(409, { error: 'nickname_taken', field: 'nickname' })).signup(form, 'kart')).toEqual({ code: 'nickname_taken', field: 'nickname' })
    const client = new AccountClient(reply(401, { error: 'login_required' }))
    client.state = { available: true, user: parseUser(user) }
    expect(await client.selectVehicle('kart')).toEqual({ code: 'login_required' })
    expect(client.state.user).toBeNull()
  })

  it('ignores vehicles this build cannot draw', () => {
    expect(parseUser({ ...user, selectedVehicle: 'tank', vehicles: ['tank', 'bike'] })).toMatchObject({ selectedVehicle: 'bike', vehicles: ['bike'] })
    expect(parseUser({ ...user, vehicles: 'car' })).toBeNull()
  })

  it('has Korean text for every error the server can send', () => {
    for (const code of ['invalid_username', 'invalid_nickname', 'invalid_password', 'weak_password', 'password_mismatch', 'username_taken', 'nickname_taken', 'bad_credentials', 'too_many_attempts', 'login_required', 'vehicle_not_owned', 'unavailable', 'username_required', 'password_required']) {
      expect(ko).toHaveProperty([`account.error.${code}`])
    }
  })
})
