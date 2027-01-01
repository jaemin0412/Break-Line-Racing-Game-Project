import type { I18n } from '../engine/i18n'
import { PRIVACY_VERSION, type ServiceInfo } from '../net/account'

/** 본문은 `privacy.<항목>`과 `privacy.<항목>.body`에 있다. 내용을 바꾸면 shared/account.json의 privacyVersion도 바꾼다. */
const SECTIONS = ['items', 'purpose', 'period', 'processor', 'cookie', 'rights', 'children', 'contact'] as const

export const PRIVACY_TEMPLATE = /* html */ `
<section class="screen screen-privacy screen-modal" data-screen="privacy">
  <div class="modal account-modal privacy-modal">
    <h2 class="modal-title account-title" data-i18n="privacy.title"></h2>
    <div class="privacy-body" tabindex="0" role="region" data-i18n-label="privacy.title">
      <p class="privacy-version"></p>
      ${SECTIONS.map(id => `<h3 data-i18n="privacy.${id}"></h3><p data-privacy="${id}"></p>`).join('')}
    </div>
    <nav class="menu"><button data-nav class="btn btn-primary" type="button" data-action="back"><span data-i18n="privacy.close"></span></button></nav>
  </div>
  <footer class="bottom-bar"><div class="prompts"></div></footer>
</section>`

export function renderPrivacy(root: HTMLElement, i18n: I18n, service: ServiceInfo): void {
  root.querySelector('.privacy-version')!.textContent = i18n.t('privacy.version', { date: PRIVACY_VERSION })
  for (const id of SECTIONS) {
    let text = i18n.t(`privacy.${id}.body`)
    if (id === 'processor') text = service.mail ? i18n.t('privacy.processor.body', { provider: service.mailProvider || i18n.t('privacy.unset') }) : i18n.t('privacy.processor.none')
    if (id === 'contact') text = i18n.t('privacy.contact.body', { operator: service.operator || i18n.t('privacy.unset'), contact: service.contact || i18n.t('privacy.unset') })
    root.querySelector(`[data-privacy="${id}"]`)!.textContent = text
  }
}
