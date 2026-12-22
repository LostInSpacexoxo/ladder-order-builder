import { createHash } from 'node:crypto'
import {
  D,
  check,
  decimal,
  id,
  LadderError,
  type LadderOptions,
  type Target,
  type Venue,
} from './model.js'
import { clientId, fixture, planLadder, validateOptions } from './planner.js'
import { readLedger, withLedger, type Entry } from './ledger.js'
import { connect, credentials } from './venues/index.js'

export interface ExecutionOptions extends LadderOptions {
  live?: boolean
  fixture?: boolean
  ledger?: string
  maxRungNotionalUsd?: string
  maxTotalNotionalUsd?: string
  maxOpenOrders?: number
  signal?: AbortSignal
}
export interface CancelOptions {
  ledger?: string
  live?: boolean
  signal?: AbortSignal
}

function account(t: Target) {
  const keys = credentials(t)
  return createHash('sha256')
    .update(keys.accountAddress?.toLowerCase() ?? keys.apiKey!)
    .digest('hex')
}
async function request<T>(message: string, action: () => Promise<T>) {
  try {
    return await action()
  } catch (e) {
    throw e instanceof LadderError ? e : new LadderError(message)
  }
}
export class ExecutionError extends LadderError {
  constructor(
    message: string,
    public readonly tracked: Entry[],
  ) {
    super(message)
  }
}

export async function runLadder(input: ExecutionOptions) {
  // Capture primitive options before the first await so callers cannot change a validated request.
  const o = { ...input }
  validateOptions(o)
  check(o.live === undefined || typeof o.live === 'boolean', 'Expected boolean live option')
  check(
    o.fixture === undefined || typeof o.fixture === 'boolean',
    'Expected boolean fixture option',
  )
  if (o.fixture)
    check(
      !o.live && o.exchange === 'gate' && o.market === 'spot' && o.symbol === 'BTC/USDT',
      'Fixture requires dry-run Gate spot BTC/USDT',
    )
  const rungCap = decimal(o.maxRungNotionalUsd ?? '100', 'max rung notional')
  const totalCap = decimal(o.maxTotalNotionalUsd ?? '500', 'max total notional')
  const openCap = o.maxOpenOrders ?? 5
  check(Number.isSafeInteger(openCap) && openCap >= 0, 'Invalid max open orders')
  const owner = o.live === true ? account(o) : ''
  const rules = o.fixture
    ? fixture
    : await request('Market data unavailable', async () => (await connect(o, false)).snapshot())
  const plan = planLadder(o, rules)
  const tracked: Entry[] = []
  if (o.live !== true)
    return { mode: 'dry-run' as const, plan, tracked, interrupted: !!o.signal?.aborted }
  check(
    plan.rungs.every((r) => new D(r.notionalUsd).lte(rungCap)),
    'Max rung notional exceeded',
  )
  check(new D(plan.totalNotionalUsd).lte(totalCap), 'Max total notional exceeded')
  check(o.rungs <= openCap, 'Max open orders exceeded')
  for (const r of plan.rungs) r.clientId = clientId(o)
  await withLedger(o.ledger ?? './ladder-ledger.json', true, async (orders, save) => {
    check(
      !orders.some(
        (e) =>
          e.exchange === o.exchange &&
          e.account === owner &&
          ['submitting', 'unknown'].includes(e.status),
      ),
      'Ledger contains an unresolved attempt. Reconcile it before submission.',
    )
    check(account(o) === owner, 'Trading credentials changed during planning')
    if (o.signal?.aborted) return
    const venue = await request('Unable to initialize live client', () => connect(o, true))
    for (const [i, r] of plan.rungs.entries()) {
      if (o.signal?.aborted) break
      try {
        const open = await request('Open-order preflight failed', () => venue.openCount())
        check(
          Number.isSafeInteger(open) && open >= 0 && open <= openCap - (o.rungs - i),
          'Max open orders exceeded',
        )
        if (o.signal?.aborted) break
        const entry: Entry = {
          exchange: o.exchange,
          market: o.market,
          symbol: o.symbol,
          account: owner,
          native: rules.native,
          assetId: rules.assetId,
          side: o.side,
          tif: plan.tif,
          price: r.price,
          qty: r.qty,
          clientId: r.clientId,
          createdAt: new Date().toISOString(),
          status: 'submitting',
        }
        orders.push(entry)
        tracked.push(entry)
        await save()
        if (o.signal?.aborted) {
          entry.status = 'skipped'
          await save()
          break
        }
        try {
          const result = await venue.submit(o, rules, r)
          entry.orderId = id(result.id)
          entry.status = result.filled ? 'filled' : 'accepted'
        } catch {
          entry.status = 'unknown'
          await save()
          throw new LadderError('Submission unconfirmed. Reconcile the client ID at the exchange.')
        }
        await save()
      } catch (e) {
        throw new ExecutionError(e instanceof LadderError ? e.message : 'Execution failed', tracked)
      }
    }
  })
  return { mode: 'live' as const, plan, tracked, interrupted: !!o.signal?.aborted }
}

export async function cancelLedger({
  ledger = './ladder-ledger.json',
  live = false,
  signal,
}: CancelOptions = {}) {
  check(typeof live === 'boolean', 'Expected boolean live option')
  if (!live)
    return {
      mode: 'dry-run' as const,
      tracked: await readLedger(ledger),
      interrupted: !!signal?.aborted,
    }
  const tracked = await withLedger(ledger, false, async (orders, save) => {
    const clients = new Map<string, Venue>()
    let unconfirmed = 0
    for (const e of orders) {
      if (signal?.aborted) break
      if (!e.orderId || !['accepted', 'cancelling'].includes(e.status)) continue
      try {
        check(account(e) === e.account, 'Credentials do not match the recorded account')
        const key = [e.exchange, e.market, e.symbol, e.account].join('|')
        let client = clients.get(key)
        if (!client) {
          client = await request('Unable to initialize cancellation client', () => connect(e, true))
          clients.set(key, client)
        }
        if (signal?.aborted) break
        e.status = 'cancelling'
        await save()
        if (signal?.aborted) break
        try {
          await client.cancel(e.native, e.orderId, e.assetId)
        } catch {
          unconfirmed++
          continue
        }
        e.status = 'cancel-requested'
        await save()
      } catch (err) {
        throw new ExecutionError(
          err instanceof LadderError ? err.message : 'Cancellation failed',
          orders,
        )
      }
    }
    if (unconfirmed)
      throw new ExecutionError(
        'Cancellation unconfirmed for ' +
          unconfirmed +
          ' tracked order(s). Reconcile their exchange IDs.',
        orders,
      )
    return orders
  })
  return { mode: 'live' as const, tracked, interrupted: !!signal?.aborted }
}
