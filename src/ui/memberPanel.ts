import LIMITS from '../../shared/account.json'
import type { I18n } from '../engine/i18n'
import { isEmail, type AccountError, type AccountState } from '../net/account'

export type MemberActions = {
  /** 빈 주소면 등록된 이메일을 지운다. */
  changeEmail(email: string, password: string): Promise<AccountError | null>
  confirmEmail(code: string): Promise<AccountError | null>
  deleteAccount(password: string): Promise<AccountError | null>
}

const input = (id: string, label: string, attributes: string) => `
      <div class="account-field"><label for="member-${id}" data-i18n="${label}"></label><input data-nav id="member-${id}" name="${id}" autocapitalize="off" spellcheck="false" ${attributes}></div>`
const password = (id: string) => input(id, 'account.password', `type="password" maxlength="${LIMITS.password.max}" autocomplete="current-password"`)

export const MEMBER_TEMPLATE = /* html */ `
<section class="screen screen-member screen-modal" data-screen="member">
  <div class="modal account-modal member-modal">
    <h2 class="modal-title account-title" data-i18n="member.title"></h2>
    <p class="account-lead member-name"></p>
    <section class="member-section">
      <h3 data-i18n="member.email"></h3>
      <p class="member-email-state"></p>
      <form class="member-code" novalidate>
        ${input('code', 'account.code', 'type="text" inputmode="numeric" maxlength="12" autocomplete="one-time-code"')}
        <p class="account-error" role="alert"></p>
        <button data-nav class="btn btn-primary" type="submit"><span data-i18n="member.code.submit"></span></button>
        <button data-nav class="account-switch" type="button" data-member="resend" data-i18n="member.code.resend"></button>
      </form>
      <form class="member-email" novalidate>
        ${input('email', 'member.email.new', 'type="email" maxlength="254" autocomplete="email"')}
        ${password('email-password')}
        <p class="account-error" role="alert"></p>
        <button data-nav class="btn btn-primary" type="submit"><span data-i18n="member.email.submit"></span></button>
        <button data-nav class="account-switch member-email-remove" type="button" data-member="remove-email" data-i18n="member.email.remove"></button>
      </form>
    </section>
    <section class="member-section">
      <h3 data-i18n="member.delete"></h3>
      <button data-nav class="btn member-delete-open" type="button" data-member="delete"><span data-i18n="member.delete"></span></button>
      <form class="member-delete is-hidden" novalidate>
        <p data-i18n="member.delete.lead"></p>
        ${password('delete-password')}
        <p class="account-error" role="alert"></p>
        <button data-nav class="btn btn-danger" type="submit"><span data-i18n="member.delete.submit"></span></button>
        <button data-nav class="account-switch" type="button" data-member="cancel-delete" data-i18n="member.delete.cancel"></button>
      </form>
    </section>
    <nav class="menu">
      <button data-nav class="btn" type="button" data-action="back"><span data-i18n="menu.back"></span></button>
    </nav>
    <button data-nav class="account-switch" type="button" data-action="privacy" data-i18n="privacy.open"></button>
  </div>
  <footer class="bottom-bar"><div class="prompts"></div></footer>
</section>`

/** 내 계정: 이메일 등록과 인증, 회원 탈퇴. */
export class MemberPanel {
  private state: AccountState | null = null
  private busy = false
  /** 인증을 기다리는 중에도 다른 주소를 적을 수 있게 한다. */
  private editing = false
  private readonly screen: HTMLElement

  constructor(root: HTMLElement, private readonly i18n: I18n, private readonly actions: MemberActions, private readonly toast: (key: string) => void, private readonly close: () => void) {
    this.screen = root.querySelector<HTMLElement>('.screen-member')!
    this.onSubmit('.member-code', async () => {
      const code = this.value('code').replace(/\s/g, '')
      if (!/^\d{6}$/.test(code)) return { code: 'invalid_code', field: 'code' }
      const error = await this.actions.confirmEmail(code)
      if (!error) this.toast('member.email.done')
      return error
    })
    this.onSubmit('.member-email', () => {
      const email = this.value('email')
      if (!isEmail(email)) return { code: 'invalid_email', field: 'email' }
      return this.changeEmail(email)
    })
    this.onSubmit('.member-delete', async () => {
      const secret = this.value('delete-password')
      if (!secret) return { code: 'password_required', field: 'password' }
      const error = await this.actions.deleteAccount(secret)
      if (!error) this.close()
      return error
    })
    this.screen.addEventListener('input', e => this.setError((e.target as HTMLElement).closest('form'), null))
    this.screen.addEventListener('click', e => {
      const action = (e.target as HTMLElement).closest<HTMLElement>('[data-member]')?.dataset.member
      if (!action || this.busy) return
      if (action === 'remove-email') void this.run(this.form('.member-email'), () => this.changeEmail(''))
      if (action === 'resend') {
        this.editing = true
        this.render()
        this.field('email').value = this.state?.user?.pendingEmail ?? ''
        this.field('email-password').focus()
      }
      if (action === 'delete' || action === 'cancel-delete') this.showDelete(action === 'delete')
    })
  }

  open(): void {
    this.editing = false
    this.reset()
    this.showDelete(false, false)
    this.render()
  }

  setState(state: AccountState): void {
    this.state = state
    this.render()
  }

  render(): void {
    const user = this.state?.user
    if (!user) return
    const mail = this.state!.service.mail
    const pending = mail && !this.editing && user.pendingEmail !== null
    const t = (key: string, vars?: Record<string, string>) => this.i18n.t(key, vars)
    this.screen.querySelector('.member-name')!.textContent = t('member.name', { nickname: user.nickname, username: user.username })
    this.screen.querySelector('.member-email-state')!.textContent = pending
      ? t('member.email.pending', { email: user.pendingEmail! })
      : user.email ? t('member.email.current', { email: user.email }) : t(mail ? 'member.email.none' : 'member.email.off')
    this.form('.member-code').classList.toggle('is-hidden', !pending)
    this.form('.member-email').classList.toggle('is-hidden', pending || (!mail && !user.email))
    // 메일 설정이 꺼진 서버에서도 이미 등록한 이메일은 지울 수 있어야 한다.
    this.field('email').closest('.account-field')!.classList.toggle('is-hidden', !mail)
    this.form('.member-email').querySelector('[type="submit"]')!.classList.toggle('is-hidden', !mail)
    this.screen.querySelector('.member-email-remove')!.classList.toggle('is-hidden', !user.email)
  }

  private async changeEmail(email: string): Promise<AccountError | null> {
    const secret = this.value('email-password')
    if (!secret) return { code: 'password_required', field: 'password' }
    const error = await this.actions.changeEmail(email, secret)
    if (!error) {
      this.editing = false
      this.toast(email ? 'member.email.sent' : 'member.email.removed')
    }
    return error
  }

  private showDelete(open: boolean, focus = true): void {
    this.form('.member-delete').classList.toggle('is-hidden', !open)
    this.screen.querySelector('.member-delete-open')!.classList.toggle('is-hidden', open)
    this.field('delete-password').value = ''
    this.setError(this.form('.member-delete'), null)
    if (focus) (open ? this.field('delete-password') : this.screen.querySelector<HTMLElement>('.member-delete-open')!).focus()
  }

  private onSubmit(selector: string, work: () => AccountError | null | Promise<AccountError | null>): void {
    const form = this.form(selector)
    form.addEventListener('submit', e => {
      e.preventDefault()
      void this.run(form, work)
    })
  }

  private async run(form: HTMLFormElement, work: () => AccountError | null | Promise<AccountError | null>): Promise<void> {
    if (this.busy) return
    this.busy = true
    form.setAttribute('aria-busy', 'true')
    const error = await work()
    this.busy = false
    form.removeAttribute('aria-busy')
    if (error?.code === 'login_required') {
      this.toast('account.expired')
      this.close()
      return
    }
    this.setError(form, error)
    if (error) {
      const name = error.field === 'password' ? 'password' : error.field
      form.querySelector<HTMLInputElement>(`[name$="${name ?? ''}"]`)?.focus()
      return
    }
    this.reset()
    this.render()
    // 누른 버튼이 사라졌으면 키보드로 이어서 쓸 수 있게 다음 칸으로 옮긴다.
    if (!form.offsetParent) this.screen.querySelector<HTMLInputElement>('.member-section form:not(.is-hidden) input')?.focus()
  }

  private reset(): void {
    for (const form of this.screen.querySelectorAll('form')) {
      form.reset()
      this.setError(form, null)
    }
  }

  private setError(form: HTMLFormElement | null, error: AccountError | null): void {
    if (form) form.querySelector('.account-error')!.textContent = error ? this.i18n.t(`account.error.${error.code}`) : ''
  }

  private form(selector: string): HTMLFormElement { return this.screen.querySelector<HTMLFormElement>(selector)! }
  private field(name: string): HTMLInputElement { return this.screen.querySelector<HTMLInputElement>(`[name="${name}"]`)! }
  private value(name: string): string { return this.field(name).value.trim() }
}
