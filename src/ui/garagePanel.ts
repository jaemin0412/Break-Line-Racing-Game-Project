import rulesJson from '../../shared/rules.json'
import type { I18n } from '../engine/i18n'
import { PAINT_PRESETS, type VehiclePaints } from '../game/paint'
import { SEAT_COLORS } from '../game/carView'
import { VEHICLES, vehicleStats, type VehicleId, type VehicleStat } from '../game/vehicles'

export const VEHICLE_STATS: readonly VehicleStat[] = ['speed', 'accel', 'grip', 'drift']

export const statBars = () => `<div class="vehicle-stats">${VEHICLE_STATS.map(stat => `<div class="vehicle-stat" data-stat="${stat}" role="img"><span data-i18n="vehicle.stat.${stat}"></span><i><u></u></i></div>`).join('')}</div>`

export function renderStats(container: HTMLElement, vehicle: VehicleId, i18n: I18n): void {
  const stats = vehicleStats(rulesJson.vehicles, vehicle)
  for (const stat of VEHICLE_STATS) {
    const row = container.querySelector<HTMLElement>(`.vehicle-stat[data-stat="${stat}"]`)!
    row.querySelector<HTMLElement>('u')!.style.transform = `scaleX(${stats[stat].toFixed(2)})`
    row.setAttribute('aria-label', `${i18n.t(`vehicle.stat.${stat}`)} ${Math.round(stats[stat] * 100)}%`)
  }
}

export const GARAGE_TEMPLATE = /* html */ `
<section class="screen screen-garage" data-screen="garage">
  <header class="garage-head"><h2 data-i18n="garage.title"></h2><p class="garage-owner"></p></header>
  <p class="garage-hint" data-i18n="garage.hint"></p>
  <div class="garage-dock">
    <div class="garage-cards" role="group" data-i18n-label="garage.title">
      ${VEHICLES.map(vehicle => `<button class="garage-card" type="button" data-garage-vehicle="${vehicle.id}" aria-pressed="false"><b data-i18n="${vehicle.label}"></b><small></small></button>`).join('')}
    </div>
    <nav class="garage-actions">
      <button data-nav class="btn btn-primary" data-action="garage-select"><span></span></button>
      <button data-nav class="btn" data-action="back"><span data-i18n="menu.back"></span></button>
    </nav>
  </div>
  <aside class="garage-info">
    <h3 class="garage-name" aria-live="polite"></h3>
    <p class="garage-description"></p>
    ${statBars()}
    <div class="garage-paint">
      <h4 data-i18n="paint.title"></h4>
      <div class="paint-swatches" role="group" data-i18n-label="paint.title">
        <button data-nav class="paint-swatch paint-default" type="button" data-paint="" aria-pressed="true" data-i18n-label="paint.default" style="--paint:${SEAT_COLORS.p1}"></button>
        ${PAINT_PRESETS.map(({ id, color }) => `<button data-nav class="paint-swatch" type="button" data-paint="${color}" aria-pressed="false" data-i18n-label="paint.${id}" style="--paint:${color}"></button>`).join('')}
        <label class="paint-custom" data-i18n-label="paint.custom"><input type="color" value="#ffffff" data-i18n-label="paint.custom"></label>
      </div>
      <p class="paint-note"></p>
    </div>
  </aside>
</section>`

/** 차고. 카드를 누르면 3D 미리보기가 바뀌고, 선택을 눌러야 타는 차가 바뀐다. */
export class GaragePanel {
  preview: VehicleId
  private selected: VehicleId
  private owned: readonly VehicleId[] = VEHICLES.map(vehicle => vehicle.id)
  private nickname: string | null = null

  constructor(private readonly root: HTMLElement, private readonly i18n: I18n, initial: VehicleId, private paints: VehiclePaints) {
    this.selected = this.preview = initial
  }

  get canSelect(): boolean {
    return this.owned.includes(this.preview)
  }

  setSelected(vehicle: VehicleId): void {
    this.selected = this.preview = vehicle
    this.render()
  }

  /** 비회원은 모든 차를 쓸 수 있고, 회원은 서버에 기록된 차만 쓸 수 있다. */
  setOwner(nickname: string | null, owned?: readonly VehicleId[]): void {
    this.nickname = nickname
    this.owned = owned ?? VEHICLES.map(vehicle => vehicle.id)
    this.render()
  }

  setPaints(paints: VehiclePaints): void {
    this.paints = paints
    this.render()
  }

  show(vehicle: VehicleId): void {
    this.preview = vehicle
    this.render()
  }

  cycle(direction: 1 | -1): void {
    const index = VEHICLES.findIndex(vehicle => vehicle.id === this.preview)
    this.show(VEHICLES[(index + direction + VEHICLES.length) % VEHICLES.length].id)
  }

  render(): void {
    const screen = this.root.querySelector<HTMLElement>('.screen-garage')!
    const vehicle = VEHICLES.find(item => item.id === this.preview)!
    const t = (key: string, vars?: Record<string, string>) => this.i18n.t(key, vars)
    screen.querySelector('.garage-owner')!.textContent = this.nickname ? t('garage.owner', { name: this.nickname }) : t('garage.guest')
    screen.querySelector('.garage-name')!.textContent = t(vehicle.label)
    screen.querySelector('.garage-description')!.textContent = t(vehicle.description)
    renderStats(screen, this.preview, this.i18n)
    for (const card of screen.querySelectorAll<HTMLElement>('[data-garage-vehicle]')) {
      const id = card.dataset.garageVehicle as VehicleId
      card.setAttribute('aria-pressed', String(id === this.preview))
      card.querySelector('small')!.textContent = t(id === this.selected ? 'garage.inUse' : this.owned.includes(id) ? 'garage.owned' : 'garage.locked')
      card.classList.toggle('is-selected', id === this.selected)
    }
    const color = this.paints[this.preview] ?? ''
    for (const swatch of screen.querySelectorAll<HTMLElement>('.paint-swatch')) swatch.setAttribute('aria-pressed', String(swatch.dataset.paint === color))
    const preset = PAINT_PRESETS.find(item => item.color === color)
    const custom = screen.querySelector<HTMLElement>('.paint-custom')!
    custom.classList.toggle('is-active', color !== '' && !preset)
    custom.querySelector('input')!.value = color || SEAT_COLORS.p1
    screen.querySelector('.paint-note')!.textContent = color === '' ? t('paint.default.note') : t(this.nickname ? 'paint.saved.account' : 'paint.saved.browser', { name: preset ? t(`paint.${preset.id}`) : color })
    const button = screen.querySelector<HTMLButtonElement>('[data-action="garage-select"]')!
    button.disabled = !this.canSelect
    button.querySelector('span')!.textContent = t(!this.canSelect ? 'garage.locked' : this.preview === this.selected ? 'garage.keep' : 'garage.select')
  }
}
