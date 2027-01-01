import LIMITS from '../../shared/account.json'
import type { I18n } from '../engine/i18n'
import { checkSignupField, validateSignup, type AccountError, type AccountField, type AccountState, type SignupForm } from '../net/account'

export type AccountActions = {
  signup(form: SignupForm): Promise<AccountError | null>
  login(username: string, password: string): Promise<AccountError | null>
  logout(): void
}
export type AccountMode = 'login' | 'signup'

const field = (name: AccountField, type: string, autocomplete: string, max: number, signupOnly = false, hint = false) => `
      <div class="account-field${signupOnly ? ' signup-only' : ''}" data-field="${name}">
        <label for="account-${name}" data-i18n="account.${name}"></label>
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
      ${field('username', 'text', 'username', LIMITS.username.max, false, true)}
      ${field('nickname', 'text', 'nickname', LIMITS.nickname.max, true, true)}
      ${field('password', 'password', 'current-password', LIMITS.password.max, false, true)}
      ${field('confirm', 'password', 'new-password', LIMITS.password.max, true)}
    </div>
    <p class="account-error" role="alert"></p>
    <nav class="menu">
      <button data-nav class="btn btn-primary account-submit" type="submit"><span></span></button>
      <button data-nav class="btn" type="button" data-action="back"><span data-i18n="account.guest"></span></button>
    </nav>
    <button data-nav class="account-switch" type="button" data-action="account-switch"></button>
  </form>
  <footer class="bottom-bar"><div class="prompts"></div></footer>
</section>`

/** 회원가입과 로그인 화면. 한 폼을 두 모드로 쓴다. */
export class AccountPanel {
  private mode: AccountMode = 'login'
  private busy = false
  private revealed = false
  private available = true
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
      if (this.mode !== 'signup' || this.busy || !input.matches('.account-field input') || !input.value) return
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
    this.open(this.mode === 'login' ? 'signup' : 'login')
    this.input('username').value = username
    this.input('username').focus()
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
  }

  render(): void {
    const signup = this.mode === 'signup'
    const t = (key: string) => this.i18n.t(key)
    this.form.dataset.mode = this.mode
    this.form.querySelector('.account-title')!.textContent = t(signup ? 'account.signup' : 'account.login')
    this.form.querySelector('.account-lead')!.textContent = t(signup ? 'account.signup.lead' : 'account.login.lead')
    this.form.querySelector('.account-submit span')!.textContent = t(signup ? 'account.signup' : 'account.login')
    this.form.querySelector('.account-switch')!.textContent = t(signup ? 'account.toLogin' : 'account.toSignup')
    // 비밀번호 관리자가 새 비밀번호와 저장된 비밀번호를 구분하게 한다.
    this.input('password').autocomplete = signup ? 'new-password' : 'current-password'
    this.setRevealed(this.revealed)
    this.showError(this.available ? null : { code: 'unavailable' })
  }

  private async submit(): Promise<void> {
    if (this.busy) return
    const form = this.values()
    const signup = this.mode === 'signup'
    const invalid = signup ? validateSignup(form) : !form.username.trim() ? { code: 'username_required', field: 'username' as const } : !form.password ? { code: 'password_required', field: 'password' as const } : null
    if (invalid) {
      this.showError(invalid)
      return
    }
    this.setBusy(true)
    const error = await (signup ? this.actions.signup(form) : this.actions.login(form.username, form.password))
    this.setBusy(false)
    this.showError(error)
    if (error) return
    this.form.reset()
    this.setRevealed(false)
    this.done()
  }

  private setBusy(busy: boolean): void {
    this.busy = busy
    const button = this.form.querySelector<HTMLButtonElement>('.account-submit')!
    button.setAttribute('aria-disabled', String(busy))
    button.querySelector('span')!.textContent = this.i18n.t(busy ? 'account.busy' : this.mode === 'signup' ? 'account.signup' : 'account.login')
  }

  private showError(error: AccountError | null): void {
    for (const name of ['username', 'nickname', 'password', 'confirm'] as const) this.setNote(name, error?.field === name ? error.code : null)
    this.setMessage(error && !error.field ? `account.error.${error.code}` : null)
    if (error?.field) this.input(error.field).focus()
    else if (error?.code === 'bad_credentials') {
      this.input('password').focus()
      this.input('password').select()
    }
  }

  /** 칸 아래의 한 줄. 오류가 없으면 가입할 때만 입력 규칙을 보여 준다. */
  private setNote(name: AccountField, code: string | null): void {
    const field = this.form.querySelector<HTMLElement>(`[data-field="${name}"]`)
    if (!field) return
    const note = field.querySelector('small')!
    const hint = this.mode === 'signup' ? note.dataset.hint : ''
    note.textContent = code ? this.i18n.t(`account.error.${code}`) : hint ? this.i18n.t(hint) : ''
    if (code) note.setAttribute('role', 'alert')
    else note.removeAttribute('role')
    field.classList.toggle('is-invalid', code !== null)
    this.input(name).setAttribute('aria-invalid', String(code !== null))
  }

  private setMessage(key: string | null): void {
    this.form.querySelector('.account-error')!.textContent = key ? this.i18n.t(key) : ''
  }

  private values(): SignupForm {
    const value = (name: AccountField) => this.input(name).value
    return { username: value('username'), nickname: value('nickname'), password: value('password'), confirm: value('confirm') }
  }

  private input(name: AccountField): HTMLInputElement {
    return this.root.querySelector<HTMLInputElement>(`.account-modal [name="${name}"]`)!
  }
}
