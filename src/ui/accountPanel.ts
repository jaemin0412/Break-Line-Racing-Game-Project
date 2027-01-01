import LIMITS from '../../shared/account.json'
import type { I18n } from '../engine/i18n'
import { checkSignupField, isEmail, validateReset, validateSignup, type AccountError, type AccountField, type AccountState, type ResetForm, type SignupForm } from '../net/account'

export type AccountActions = {
  signup(form: SignupForm): Promise<AccountError | null>
  login(username: string, password: string): Promise<AccountError | null>
  logout(): void
  forgotPassword(email: string): Promise<AccountError | null>
  resetPassword(form: ResetForm): Promise<AccountError | null>
}
export type AccountMode = 'login' | 'signup' | 'forgot' | 'reset'

/** 모드마다 보여 줄 입력 칸. 비밀번호 찾기는 이메일 입력(forgot) 다음에 코드 입력(reset)이 온다. */
const MODE_FIELDS: Record<AccountMode, readonly AccountField[]> = {
  login: ['username', 'password'],
  signup: ['username', 'nickname', 'password', 'confirm', 'email', 'consent'],
  forgot: ['email'],
  reset: ['code', 'password', 'confirm'],
}
const FIELDS = ['username', 'nickname', 'code', 'password', 'confirm', 'email', 'consent'] as const
/** 아래쪽 글자 버튼이 여는 모드. */
const SWITCH_TO: Record<AccountMode, AccountMode> = { login: 'signup', signup: 'login', forgot: 'login', reset: 'forgot' }

const field = (name: AccountField, type: string, autocomplete: string, max: number, hint = false) => `
      <div class="account-field" data-field="${name}">
        <label for="account-${name}"></label>
        <input data-nav id="account-${name}" name="${name}" type="${type}" maxlength="${max}" autocomplete="${autocomplete}" autocapitalize="off" spellcheck="false" aria-describedby="account-${name}-note">
        ${name === 'password' ? '<button class="account-reveal" type="button" data-action="account-reveal" aria-pressed="false"></button>' : ''}
        <small id="account-${name}-note" data-hint="${hint ? `account.${name}.hint` : ''}"></small>
      </div>`

export const ACCOUNT_TEMPLATE = /* html */ `
<section class="screen screen-account screen-modal" data-screen="account">
  <form class="modal account-modal" novalidate>
    <h2 class="modal-title account-title"></h2>
    <p class="account-lead"></p>
    <div class="account-fields">
      ${field('username', 'text', 'username', LIMITS.username.max, true)}
      ${field('nickname', 'text', 'nickname', LIMITS.nickname.max, true)}
      ${field('code', 'text', 'one-time-code', 12)}
      ${field('password', 'password', 'current-password', LIMITS.password.max, true)}
      ${field('confirm', 'password', 'new-password', LIMITS.password.max)}
      ${field('email', 'email', 'email', 254, true)}
      <div class="account-field account-consent" data-field="consent">
        <label><input data-nav type="checkbox" name="consent" aria-describedby="account-consent-note"><span data-i18n="account.consent"></span></label>
        <button data-nav class="account-link" type="button" data-action="privacy" data-i18n="privacy.open"></button>
        <small id="account-consent-note" data-hint=""></small>
      </div>
    </div>
    <p class="account-error" role="alert"></p>
    <nav class="menu">
      <button data-nav class="btn btn-primary account-submit" type="submit"><span></span></button>
      <button data-nav class="btn" type="button" data-action="back"><span data-i18n="account.guest"></span></button>
    </nav>
    <div class="account-links">
      <button data-nav class="account-switch" type="button" data-action="account-switch"></button>
      <button data-nav class="account-switch account-forgot" type="button" data-action="account-forgot" data-i18n="account.toForgot"></button>
    </div>
  </form>
  <footer class="bottom-bar"><div class="prompts"></div></footer>
</section>`

/** 회원가입, 로그인, 비밀번호 찾기 화면. 한 폼을 네 모드로 쓴다. */
export class AccountPanel {
  private mode: AccountMode = 'login'
  private busy = false
  private revealed = false
  private available = true
  private mail = false
  /** 재설정 코드를 보낸 주소. */
  private resetEmail = ''
  private readonly form: HTMLFormElement

  constructor(private readonly root: HTMLElement, private readonly i18n: I18n, private readonly actions: AccountActions, private readonly done: () => void) {
    this.form = root.querySelector<HTMLFormElement>('.account-modal')!
    this.form.addEventListener('submit', e => {
      e.preventDefault()
      void this.submit()
    })
    this.form.addEventListener('input', e => {
      const name = (e.target as HTMLInputElement).name as AccountField
      this.setNote(name, null)
      if (name === 'password') this.setNote('confirm', null)
      this.setMessage(null)
    })
    // 다 적은 칸은 제출하기 전에 바로 알려 준다. 빈칸을 지나칠 때는 재촉하지 않는다.
    this.form.addEventListener('focusout', e => {
      const input = e.target as HTMLInputElement
      if (this.mode !== 'signup' || this.busy || !input.matches('.account-field input:not([type="checkbox"])') || !input.value) return
      const name = input.name as AccountField
      this.setNote(name, checkSignupField(this.values(), name))
      if (name === 'password' && this.input('confirm').value) this.setNote('confirm', checkSignupField(this.values(), 'confirm'))
    })
    this.form.addEventListener('keydown', e => {
      if ((e.target as HTMLElement).matches('[name="password"], [name="confirm"]') && !this.revealed) this.setMessage(e.getModifierState('CapsLock') ? 'account.capsLock' : null)
    })
  }

  open(mode: AccountMode): void {
    this.mode = mode
    this.form.reset()
    this.setRevealed(false)
    this.render()
  }

  toggle(): void {
    if (this.busy) return
    const username = this.input('username').value
    this.open(SWITCH_TO[this.mode])
    this.input('username').value = username
    this.input(MODE_FIELDS[this.mode][0]).focus()
  }

  forgot(): void {
    if (this.busy) return
    this.open('forgot')
    this.input('email').focus()
  }

  /** 비밀번호를 눈으로 확인할 수 있게 한다. */
  reveal(): void {
    this.setRevealed(!this.revealed)
    this.input('password').focus()
  }

  private setRevealed(revealed: boolean): void {
    this.revealed = revealed
    for (const name of ['password', 'confirm'] as const) this.input(name).type = revealed ? 'text' : 'password'
    const button = this.form.querySelector<HTMLButtonElement>('.account-reveal')!
    button.setAttribute('aria-pressed', String(revealed))
    button.textContent = this.i18n.t(revealed ? 'account.hide' : 'account.show')
  }

  setState(state: AccountState): void {
    this.available = state.available
    this.mail = state.service.mail
    this.renderFields()
  }

  render(): void {
    const signup = this.mode === 'signup'
    const t = (key: string, vars?: Record<string, string>) => this.i18n.t(key, vars)
    this.form.dataset.mode = this.mode
    this.form.querySelector('.account-title')!.textContent = t(`account.${this.mode}`)
    this.form.querySelector('.account-lead')!.textContent = t(`account.${this.mode}.lead`, { email: this.resetEmail })
    this.form.querySelector('.account-submit span')!.textContent = t(`account.${this.mode}.submit`)
    this.form.querySelector('.account-switch')!.textContent = t(`account.${this.mode}.switch`)
    for (const name of FIELDS) {
      const label = this.form.querySelector(`label[for="account-${name}"]`)
      if (label) label.textContent = t(name === 'password' && this.mode === 'reset' ? 'account.newPassword' : name === 'email' && signup ? 'account.email.optional' : `account.${name}`)
    }
    this.renderFields()
    // 비밀번호 관리자가 새 비밀번호와 저장된 비밀번호를 구분하게 한다.
    this.input('password').autocomplete = this.mode === 'login' ? 'current-password' : 'new-password'
    this.setRevealed(this.revealed)
    this.showError(this.available ? null : { code: 'unavailable' })
  }

  private renderFields(): void {
    for (const name of FIELDS) {
      const shown = MODE_FIELDS[this.mode].includes(name) && (name !== 'email' || this.mail)
      this.form.querySelector(`[data-field="${name}"]`)!.classList.toggle('is-hidden', !shown)
    }
    this.form.querySelector('.account-forgot')!.classList.toggle('is-hidden', this.mode !== 'login' || !this.mail)
  }

  private check(form: SignupForm & ResetForm): AccountError | null {
    if (this.mode === 'signup') return validateSignup(form)
    if (this.mode === 'reset') return validateReset(form)
    if (this.mode === 'forgot') return isEmail(form.email) ? null : { code: 'invalid_email', field: 'email' }
    if (!form.username.trim()) return { code: 'username_required', field: 'username' }
    return form.password ? null : { code: 'password_required', field: 'password' }
  }

  private send(form: SignupForm & ResetForm): Promise<AccountError | null> {
    if (this.mode === 'signup') return this.actions.signup(form)
    if (this.mode === 'reset') return this.actions.resetPassword(form)
    if (this.mode === 'forgot') return this.actions.forgotPassword(form.email)
    return this.actions.login(form.username, form.password)
  }

  private async submit(): Promise<void> {
    if (this.busy) return
    const form = this.values()
    const invalid = this.check(form)
    if (invalid) {
      this.showError(invalid)
      return
    }
    this.setBusy(true)
    const error = await this.send(form)
    this.setBusy(false)
    this.showError(error)
    if (error) return
    if (this.mode === 'forgot') {
      this.resetEmail = form.email
      this.open('reset')
      this.input('code').focus()
      return
    }
    this.form.reset()
    this.setRevealed(false)
    this.done()
  }

  private setBusy(busy: boolean): void {
    this.busy = busy
    const button = this.form.querySelector<HTMLButtonElement>('.account-submit')!
    button.setAttribute('aria-disabled', String(busy))
    button.querySelector('span')!.textContent = this.i18n.t(busy ? 'account.busy' : `account.${this.mode}.submit`)
  }

  private showError(error: AccountError | null): void {
    for (const name of FIELDS) this.setNote(name, error?.field === name ? error.code : null)
    this.setMessage(error && !error.field ? `account.error.${error.code}` : null)
    if (error?.field) this.input(error.field).focus()
    else if (error?.code === 'bad_credentials') {
      this.input('password').focus()
      this.input('password').select()
    }
  }

  /** 칸 아래의 한 줄. 오류가 없으면 새로 정하는 칸에만 입력 규칙을 보여 준다. */
  private setNote(name: AccountField, code: string | null): void {
    const field = this.form.querySelector<HTMLElement>(`[data-field="${name}"]`)
    if (!field) return
    const note = field.querySelector('small')!
    const hint = this.mode === 'signup' || (this.mode === 'reset' && name === 'password') ? note.dataset.hint : ''
    note.textContent = code ? this.i18n.t(`account.error.${code}`) : hint ? this.i18n.t(hint) : ''
    if (code) note.setAttribute('role', 'alert')
    else note.removeAttribute('role')
    field.classList.toggle('is-invalid', code !== null)
    this.input(name).setAttribute('aria-invalid', String(code !== null))
  }

  private setMessage(key: string | null): void {
    this.form.querySelector('.account-error')!.textContent = key ? this.i18n.t(key) : ''
  }

  private values(): SignupForm & ResetForm {
    const value = (name: AccountField) => this.input(name).value
    return { username: value('username'), nickname: value('nickname'), password: value('password'), confirm: value('confirm'), code: value('code').replace(/\s/g, ''), email: this.mode === 'reset' ? this.resetEmail : this.mail ? value('email').trim() : '', consent: this.input('consent').checked }
  }

  private input(name: AccountField): HTMLInputElement {
    return this.root.querySelector<HTMLInputElement>(`.account-modal [name="${name}"]`)!
  }
}
