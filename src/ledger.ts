import { constants } from 'node:fs'
import { open, rename, unlink } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { check, id, LadderError, validateTarget, type Target } from './model.js'

export interface Entry extends Target {
  account: string
  native: string
  assetId?: number
  side: 'buy' | 'sell'
  tif: 'GTC' | 'POST_ONLY'
  price: string
  qty: string
  clientId: string
  createdAt: string
  orderId?: string
  status:
    'submitting' | 'unknown' | 'accepted' | 'filled' | 'skipped' | 'cancelling' | 'cancel-requested'
}

function validateEntry(e: Entry) {
  check(e && typeof e === 'object', 'Invalid ledger entry')
  validateTarget(e)
  id(e.clientId)
  check(
    typeof e.native === 'string' && /^[A-Za-z0-9_@./:-]{1,80}$/.test(e.native),
    'Invalid native instrument',
  )
  check(
    typeof e.account === 'string' && /^[0-9a-f]{64}$/.test(e.account),
    'Invalid account binding',
  )
  check(e.side === 'buy' || e.side === 'sell', 'Invalid ledger side')
  check(e.tif === 'GTC' || e.tif === 'POST_ONLY', 'Invalid ledger time in force')
  check(
    typeof e.createdAt === 'string' && Number.isFinite(Date.parse(e.createdAt)),
    'Invalid ledger timestamp',
  )
  for (const n of [e.price, e.qty])
    check(
      typeof n === 'string' && n.length <= 160 && /^\d+(?:\.\d+)?$/.test(n) && /[1-9]/.test(n),
      'Invalid ledger price or quantity',
    )
  if (e.exchange === 'hyperliquid')
    check(Number.isSafeInteger(e.assetId) && e.assetId! >= 0, 'Invalid ledger asset ID')
  check(
    [
      'submitting',
      'unknown',
      'accepted',
      'filled',
      'skipped',
      'cancelling',
      'cancel-requested',
    ].includes(e.status),
    'Invalid ledger status',
  )
  if (['accepted', 'filled', 'cancelling', 'cancel-requested'].includes(e.status))
    check(typeof e.orderId === 'string', 'Missing tracked order ID')
  if (e.orderId !== undefined) id(e.orderId)
}
function hasCode(e: unknown, code: string) {
  return e !== null && typeof e === 'object' && 'code' in e && e.code === code
}
export async function readLedger(path: string, allowNew = false): Promise<Entry[]> {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch((e) => {
    if (allowNew && hasCode(e, 'ENOENT')) return undefined
    throw new LadderError('Cannot open ledger')
  })
  if (!file) return []
  try {
    check((await file.stat()).isFile(), 'Expected a regular ledger file')
    const doc = JSON.parse(await file.readFile('utf8'))
    check(doc?.version === 1 && Array.isArray(doc.orders), 'Unsupported ledger format')
    doc.orders.forEach(validateEntry)
    return doc.orders
  } catch (e) {
    throw e instanceof LadderError ? e : new LadderError('Invalid ledger JSON')
  } finally {
    await file.close()
  }
}
async function save(path: string, orders: Entry[]) {
  const tmp = path + '.' + randomUUID() + '.tmp'
  const f = await open(tmp, 'wx', 0o600)
  try {
    try {
      await f.writeFile(JSON.stringify({ version: 1, orders }, null, 2) + '\n')
      await f.sync()
    } finally {
      await f.close()
    }
    await rename(tmp, path)
    const directory = await open(dirname(path), 'r')
    try {
      await directory.sync()
    } finally {
      await directory.close()
    }
  } finally {
    await unlink(tmp).catch((e) => {
      if (!hasCode(e, 'ENOENT')) throw e
    })
  }
}
export async function withLedger<T>(
  name: string,
  allowNew: boolean,
  work: (orders: Entry[], save: () => Promise<void>) => Promise<T>,
) {
  const path = resolve(name),
    lockPath = path + '.lock'
  const lock = await open(lockPath, 'wx', 0o600).catch((e) => {
    throw new LadderError(hasCode(e, 'EEXIST') ? 'Ledger is locked' : 'Cannot lock ledger')
  })
  try {
    await lock.writeFile(String(process.pid) + '\n')
    const orders = await readLedger(path, allowNew)
    return await work(orders, async () => {
      try {
        await save(path, orders)
      } catch {
        throw new LadderError('Ledger write failed. Reconcile tracked client IDs before retrying.')
      }
    })
  } finally {
    try {
      await lock.close()
    } finally {
      await unlink(lockPath)
    }
  }
}
