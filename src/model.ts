import { Decimal } from 'decimal.js'

export const D = Decimal.clone({ precision: 96 })
export const exchanges = ['gate', 'kucoin', 'coinbase', 'kraken', 'htx', 'hyperliquid'] as const
export type Exchange = (typeof exchanges)[number]
export type Market = 'spot' | 'perp'
export interface Target {
  exchange: Exchange
  market: Market
  symbol: string
}
export interface LadderOptions extends Target {
  side: 'buy' | 'sell'
  rungs: number
  qty: string
  low?: string
  high?: string
  startOffsetBps?: string
  endOffsetBps?: string
  distribution?: 'flat' | 'linear-up' | 'linear-down' | 'geometric'
  weightRatio?: string
  priceScale?: 'linear' | 'geometric'
  tif?: 'GTC' | 'POST_ONLY'
}
export interface Snapshot {
  native: string
  bid: string
  ask: string
  tick: string
  lot: string
  minSize: string
  minNotional: string
  contractSize?: string
  significantPriceDigits?: number
  tickSteps?: { above: string; tick: string }[]
  assetId?: number
}
export interface Rung {
  price: string
  qty: string
  notionalUsd: string
  clientId: string
}
export interface Venue {
  snapshot(): Promise<Snapshot>
  openCount(): Promise<number>
  submit(
    options: LadderOptions,
    rules: Snapshot,
    rung: Rung,
  ): Promise<{ id: string; filled?: boolean }>
  cancel(native: string, id: string, assetId?: number): Promise<void>
}
// Only messages from this class may cross the SDK boundary.
export class LadderError extends Error {}
export function check(value: unknown, message: string): asserts value {
  if (!value) throw new LadderError(message)
}
export function decimal(
  value: unknown,
  name: string,
  range: 'positive' | 'nonnegative' | 'signed' = 'positive',
) {
  check(
    (typeof value === 'string' || typeof value === 'number') &&
      String(value).length <= 100 &&
      /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(String(value)),
    'Invalid ' + name,
  )
  const n = new D(value)
  check(
    n.isFinite() &&
      Math.abs(n.e) <= 36 &&
      n.sd() <= 36 &&
      (range === 'signed' || (range === 'nonnegative' ? n.gte(0) : n.gt(0))),
    'Invalid ' + name,
  )
  return n
}
export function unit(places: unknown) {
  check(
    typeof places === 'number' && Number.isInteger(places) && places >= 0 && places <= 36,
    'Invalid venue precision',
  )
  return new D(10).pow(-places).toFixed()
}
export function numeric(value: string) {
  const n = Number(value)
  check(
    Number.isFinite(n) && (!Number.isInteger(n) || Number.isSafeInteger(n)) && new D(n).eq(value),
    'SDK numeric precision exceeded',
  )
  return n
}
export function id(value: unknown) {
  check(
    (typeof value === 'string' && /^[a-zA-Z0-9._:-]{1,160}$/.test(value)) ||
      (typeof value === 'number' && Number.isSafeInteger(value) && value > 0),
    'Missing or unsafe exchange order ID',
  )
  return String(value)
}
export function validateTarget(t: Target) {
  check(exchanges.includes(t.exchange), 'Unsupported exchange')
  check(t.market === 'spot' || t.market === 'perp', 'Unsupported market')
  check(
    typeof t.symbol === 'string' && /^[A-Z0-9]{1,20}\/(USD|USDC|USDT)$/.test(t.symbol),
    'Expected BASE/USD, BASE/USDT or BASE/USDC',
  )
}
