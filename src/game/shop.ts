import SHOP from '../../shared/shop.json'
import { isVehicleId, type VehicleId } from './vehicles'

/** 구입 순서와 가격. 앞 차량을 사야 다음 차량을 살 수 있다. 서버도 같은 파일을 쓴다. */
export const SHOP_VEHICLES = SHOP.vehicles as readonly { id: VehicleId; price: number }[]
export const STARTER_VEHICLE = SHOP.starter as VehicleId
export const COINS_PER_SECOND = SHOP.coinsPerSecond
/** 회원은 이만큼(초) 달릴 때마다 서버에 알린다. */
export const REPORT_SECONDS = SHOP.reportSeconds
/** 서버가 한 번에 인정하는 시간(초). */
export const MAX_REPORT_SECONDS = SHOP.maxReportSeconds

export type Wallet = { coins: number; vehicles: readonly VehicleId[] }

export const WALLET_SAVE_KEY = 'brakeline.wallet'

/** 다음에 살 수 있는 차량. 모두 샀으면 undefined. */
export function nextVehicle(owned: readonly VehicleId[]): { id: VehicleId; price: number } | undefined {
  return SHOP_VEHICLES.find(({ id }) => !owned.includes(id))
}

/** 구입한 뒤의 지갑. 순서가 아니거나 코인이 모자라면 null. */
export function buyVehicle(wallet: Wallet, id: VehicleId): Wallet | null {
  const next = nextVehicle(wallet.vehicles)
  return next?.id === id && wallet.coins >= next.price ? { coins: wallet.coins - next.price, vehicles: [...wallet.vehicles, id] } : null
}

export function emptyWallet(): Wallet {
  return { coins: 0, vehicles: [STARTER_VEHICLE] }
}

/** 비회원의 지갑. 회원의 코인과 차량은 서버가 관리한다. */
export function readWallet(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): Wallet {
  try {
    const { coins, vehicles } = JSON.parse(storage?.getItem(WALLET_SAVE_KEY) ?? '{}') as Record<string, unknown>
    const bought = Array.isArray(vehicles) ? vehicles.filter(isVehicleId).filter(id => id !== STARTER_VEHICLE) : []
    return { coins: Number.isSafeInteger(coins) && (coins as number) > 0 ? coins as number : 0, vehicles: [STARTER_VEHICLE, ...new Set(bought)] }
  } catch {
    return emptyWallet()
  }
}

export function writeWallet(wallet: Wallet, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): void {
  try { storage?.setItem(WALLET_SAVE_KEY, JSON.stringify(wallet)) } catch {}
}
