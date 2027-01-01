import LIMITS from '../../shared/account.json'
import type { I18n } from '../engine/i18n'
import { validateSignup, type AccountError, type AccountField, type AccountState, type SignupForm } from '../net/account'

export type AccountActions = {
  signup(form: SignupForm): Promise<AccountError | null>
  login(username: string, password: string): Promise<AccountError | null>
  logout(): void
}
export type AccountMode = 'login' | 'signup'

const field = (name: AccountField, type: string, autocomplete: string, max: number, signupOnly = false, hint = false) => `
      <label class="account-field${signupOnly ? ' signup-only' : ''}" data-field="${name}">
        <span data-i18n="account.${name}"></span>
        <input data-nav name="${name}" type="${type}" maxlength="${max}" autocomplete="${autocomplete}" autocapitalize="off" spellcheck="false" aria-describedby="account-${name}-note">
        <small id="account-${name}-note" data-hint="${hint ? `account.${name}.hint` : ''}"></small>
      </label>`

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
  private available = true
  private readonly form: HTMLFormElement

  constructor(private readonly root: HTMLElement, private readonly i18n: I18n, private readonly actions: AccountActions, private readonly done: () => void) {
    this.form = root.querySelector<HTMLFormElement>('.account-modal')!
    this.form.addEventListener('submit', e => {
      e.preventDefault()
      void this.submit()
    })
    this.form.addEventListener('input', () => this.showError(null))
  }

  open(mode: AccountMode): void {
    this.mode = mode
    this.form.reset()
    this.render()
  }

  toggle(): void {
    if (this.busy) return
    const username = this.input('username').value
    this.open(this.mode === 'login' ? 'signup' : 'login')
    this.input('username').value = username
    this.input('username').focus()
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
    for (const note of this.form.querySelectorAll<HTMLElement>('[data-hint]')) note.textContent = signup && note.dataset.hint ? t(note.dataset.hint) : ''
    this.showError(this.available ? null : { code: 'unavailable' })
  }

  private async submit(): Promise<void> {
    if (this.busy) return
    const value = (name: AccountField) => this.input(name).value
    const form: SignupForm = { username: value('username'), nickname: value('nickname'), password: value('password'), confirm: value('confirm') }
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
    this.done()
  }

  private setBusy(busy: boolean): void {
    this.busy = busy
    const button = this.form.querySelector<HTMLButtonElement>('.account-submit')!
    button.setAttribute('aria-disabled', String(busy))
    button.querySelector('span')!.textContent = this.i18n.t(busy ? 'account.busy' : this.mode === 'signup' ? 'account.signup' : 'account.login')
  }

  private showError(error: AccountError | null): void {
    this.form.querySelector('.account-error')!.textContent = error ? this.i18n.t(`account.error.${error.code}`) : ''
    for (const label of this.form.querySelectorAll<HTMLElement>('.account-field')) {
      const wrong = label.dataset.field === error?.field
      label.classList.toggle('is-invalid', wrong)
      label.querySelector('input')!.setAttribute('aria-invalid', String(wrong))
    }
    if (error?.field) this.input(error.field).focus()
  }

  private input(name: AccountField): HTMLInputElement {
    return this.root.querySelector<HTMLInputElement>(`.account-modal [name="${name}"]`)!
  }
}
