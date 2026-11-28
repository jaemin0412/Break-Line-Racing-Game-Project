import ko from '../i18n/ko.json'

export type Dictionary = Record<string, string>

/**
 * The game ships in Korean only. Keeping the lookup behind `t()` means a later localization adds a
 * dictionary and a locale switch without touching gameplay or UI code.
 */
export class I18n {
  readonly locale = 'ko'
  private readonly dictionary: Dictionary = ko
  private listeners = new Set<() => void>()

  constructor() {
    document.documentElement.lang = this.locale
  }

  /** Look up `key`, replacing `{name}` placeholders. Missing keys render the key so gaps are visible. */
  t(key: string, vars: Record<string, string | number> = {}): string {
    const text = this.dictionary[key] ?? key
    return text.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? `{${name}}`))
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** Re-render listeners after a dictionary change; the shipped game has one locale. */
  refresh(): void {
    for (const fn of this.listeners) fn()
  }
}

export const DICTIONARY_KEYS = Object.keys(ko)
