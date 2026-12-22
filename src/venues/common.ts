import { check, decimal, numeric, type Rung, type Snapshot } from '../model.js'

export interface Credentials {
  apiKey?: string
  apiSecret?: string
  apiPassphrase?: string
  privateKey?: string
  accountAddress?: string
}
export function contracts(r: Rung, s: Snapshot) {
  return numeric(
    decimal(r.qty, 'order size').div(decimal(s.contractSize, 'contract size')).toFixed(),
  )
}
export function count(value: unknown): number {
  check(
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0,
    'Invalid open-order count',
  )
  return value
}
export function listCount(rows: unknown, limit?: number) {
  check(Array.isArray(rows), 'Invalid open-order list')
  check(limit === undefined || rows.length < limit, 'Open-order response reached venue limit')
  return rows.length
}
