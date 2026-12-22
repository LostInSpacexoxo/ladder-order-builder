import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RestClient } from 'gateio-api'
import { runLadder, cancelLedger } from '../dist/index.js'
import { connect } from '../dist/venues/index.js'

async function setup(t, overrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'ladder-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const o = {
    exchange: 'gate',
    symbol: 'BTC/USDT',
    market: 'spot',
    side: 'buy',
    qty: '0.3',
    rungs: 3,
    low: '90',
    high: '92',
    live: true,
    ledger: join(dir, 'orders.json'),
  }
  process.env.GATE_API_KEY = 'test-placeholder'
  process.env.GATE_API_SECRET = 'test-placeholder'
  let n = 0
  const sdk = {
    getSpotCurrencyPair: async () => ({
      id: 'BTC_USDT',
      trade_status: 'tradable',
      precision: 1,
      amount_precision: 2,
      min_base_amount: '0.01',
      min_quote_amount: '1',
    }),
    getSpotOrderBook: async () => ({ bids: [['99', '1']], asks: [['101', '1']] }),
    getSpotOpenOrders: async () => [],
    submitSpotOrder: async () => ({ id: String(++n), status: 'open' }),
    cancelSpotOrder: async (p) => ({ id: p.order_id, status: 'cancelled' }),
    ...overrides,
  }
  const mocks = Object.fromEntries(
    Object.entries(sdk).map(([k, v]) => [k, t.mock.method(RestClient.prototype, k, v)]),
  )
  return { o, mocks }
}
test('dry run avoids private calls, files and credentials', async (t) => {
  const { o, mocks } = await setup(t)
  delete process.env.GATE_API_KEY
  const p = await runLadder({ ...o, live: false })
  assert.equal(p.mode, 'dry-run')
  assert.equal(mocks.getSpotOpenOrders.mock.callCount(), 0)
  assert.equal(mocks.submitSpotOrder.mock.callCount(), 0)
  await assert.rejects(stat(o.ledger), { code: 'ENOENT' })
  await assert.rejects(runLadder(o), /Missing GATE_API_KEY/)
  await assert.rejects(runLadder({ ...o, live: 'true' }), /boolean/)
  await assert.rejects(runLadder({ ...o, fixture: true }), /Fixture/)
})
test('all hard caps protect the whole batch before the first send', async (t) => {
  const { o, mocks } = await setup(t, { getSpotOpenOrders: async () => [{ total: 3 }] })
  for (const extra of [
    { maxRungNotionalUsd: '9.1' },
    { maxTotalNotionalUsd: '27' },
    { maxOpenOrders: 5 },
  ]) {
    await assert.rejects(runLadder({ ...o, ...extra }), /Max/)
  }
  assert.equal(mocks.submitSpotOrder.mock.callCount(), 0)
  await assert.rejects(stat(o.ledger), { code: 'ENOENT' })
})
test('in-flight submission holds lock, journals first, then drains on abort', async (t) => {
  let release, enter
  const started = new Promise((r) => {
      enter = r
    }),
    done = new Promise((r) => {
      release = r
    })
  const { o, mocks } = await setup(t, {
    submitSpotOrder: async () => {
      enter()
      await done
      return { id: 'recorded-id', status: 'open' }
    },
  })
  const controller = new AbortController()
  const run = runLadder({ ...o, signal: controller.signal })
  await started
  const initial = JSON.parse(await readFile(o.ledger))
  assert.equal(initial.orders[0].status, 'submitting')
  assert.equal(initial.orders[0].clientId, mocks.submitSpotOrder.mock.calls[0].arguments[0].text)
  await assert.rejects(runLadder(o), /locked/)
  await assert.rejects(cancelLedger({ ledger: o.ledger, live: true }), /locked/)
  controller.abort()
  release()
  const { tracked, interrupted } = await run
  assert.equal(interrupted, true)
  assert.equal(tracked.length, 1)
  assert.equal(tracked[0].status, 'accepted')
  assert.equal(tracked[0].orderId, 'recorded-id')
  const listing = await cancelLedger({ ledger: o.ledger })
  assert.equal(listing.tracked[0].orderId, 'recorded-id')
  assert.equal(mocks.cancelSpotOrder.mock.callCount(), 0)
  process.env.GATE_API_KEY = 'different-placeholder'
  await assert.rejects(cancelLedger({ ledger: o.ledger, live: true }), /recorded account/)
  process.env.GATE_API_KEY = 'test-placeholder'
  const cancelled = await cancelLedger({ ledger: o.ledger, live: true })
  assert.equal(cancelled.tracked[0].status, 'cancel-requested')
  await cancelLedger({ ledger: o.ledger, live: true })
  assert.deepEqual(
    mocks.cancelSpotOrder.mock.calls.map((c) => c.arguments[0].order_id),
    ['recorded-id'],
  )
  assert.doesNotMatch(await readFile(o.ledger, 'utf8'), /placeholder/)
})
test('ambiguous outcome stops the batch, preserves ID and suppresses raw SDK errors', async (t) => {
  const { o, mocks } = await setup(t, {
    submitSpotOrder: async () => {
      throw new Error('test-placeholder')
    },
  })
  await assert.rejects(
    runLadder(o),
    (e) =>
      /unconfirmed/.test(e.message) &&
      !/placeholder/.test(e.message) &&
      e.tracked[0].status === 'unknown',
  )
  const { tracked } = await cancelLedger({ ledger: o.ledger, live: true })
  assert.equal(tracked.length, 1)
  assert.equal(mocks.cancelSpotOrder.mock.callCount(), 0)
  await assert.rejects(runLadder(o), /unresolved attempt/)
  assert.equal(mocks.submitSpotOrder.mock.callCount(), 1)
})
test('live batches use fresh IDs, reject corrupt ledgers and check changing account counts', async (t) => {
  let n = 0
  const { o, mocks } = await setup(t, {
    getSpotOpenOrders: async () => [{ total: ++n === 5 ? 5 : 0 }],
  })
  const { tracked } = await runLadder(o)
  await assert.rejects(runLadder(o), (e) => /Max open/.test(e.message) && e.tracked.length === 1)
  const ids = mocks.submitSpotOrder.mock.calls.map((c) => c.arguments[0].text)
  assert.equal(new Set(ids).size, 4)
  assert.equal(tracked.length, 3)
  await writeFile(o.ledger, '{}')
  await assert.rejects(runLadder(o), /ledger format/)
  assert.equal(mocks.submitSpotOrder.mock.callCount(), 4)
})
test('Hyperliquid disclosure precedes initialization of the private client', async (t) => {
  const write = t.mock.method(process.stderr, 'write', () => true)
  const target = { exchange: 'hyperliquid', market: 'perp', symbol: 'BTC/USDC' }
  await connect(target, false)
  assert.equal(write.mock.callCount(), 0)
  process.env.HYPERLIQUID_PRIVATE_KEY = 'test-placeholder'
  process.env.HYPERLIQUID_ACCOUNT_ADDRESS = 'test-placeholder'
  // Client versions can validate signing configuration either initially or on use.
  await connect(target, true).catch(() => {})
  assert.match(write.mock.calls[0].arguments[0], /referral code.*0\.1% builder fee/)
})
test('one unconfirmed cancel leaves the remaining tracked orders cancellable', async (t) => {
  const { o, mocks } = await setup(t, {
    cancelSpotOrder: async ({ order_id }) => {
      if (order_id === '1') throw new Error('Already filled or unavailable')
      return { id: order_id, status: 'cancelled' }
    },
  })
  await runLadder(o)
  await assert.rejects(cancelLedger({ ledger: o.ledger, live: true }), /Cancellation unconfirmed/)
  assert.equal(mocks.cancelSpotOrder.mock.callCount(), 3)
  const { tracked } = await cancelLedger({ ledger: o.ledger })
  assert.deepEqual(
    tracked.map((e) => e.status),
    ['cancelling', 'cancel-requested', 'cancel-requested'],
  )
})
