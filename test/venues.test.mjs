import test from 'node:test'
import assert from 'node:assert/strict'
import { connect } from '../dist/venues/index.js'
import { planLadder } from '../dist/index.js'
import { cases } from './sdk-cases.mjs'

for (const [
  exchange,
  market,
  symbol,
  native,
  Client,
  reads,
  place,
  accepted,
  cancel,
  cancelled,
  expected,
] of cases) {
  test(
    exchange + ' ' + market + ' resolves, counts, submits and cancels through the SDK',
    async (t) => {
      for (const [method, value] of Object.entries(reads))
        t.mock.method(Client.prototype, method, async () => value)
      const send = t.mock.method(Client.prototype, place, async () => accepted)
      const revoke = t.mock.method(Client.prototype, cancel, async () => cancelled)
      const opts = {
        exchange,
        market,
        symbol,
        side: 'sell',
        tif: 'POST_ONLY',
        qty: '2',
        low: '60010',
        high: '60020',
        rungs: 2,
      }
      const venue = await connect(opts, false),
        s = await venue.snapshot()
      assert.equal(s.native, native)
      assert.equal(await venue.openCount(), 3)
      const [r] = planLadder(opts, s).rungs
      assert.equal((await venue.submit(opts, s, r)).id, '17')
      for (const [key, value] of Object.entries(expected))
        assert.deepEqual(send.mock.calls[0].arguments[0][key], value)
      await venue.cancel(s.native, '17', s.assetId)
      assert.match(JSON.stringify(revoke.mock.calls[0].arguments), /17/)
    },
  )
}
test('Gate futures requests fractional contract metadata on the wire', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.headers['X-Gate-Size-Decimal'], '1')
    const body = url.includes('/contracts/')
      ? {
          name: 'BTC_USDT',
          type: 'direct',
          order_price_round: '0.1',
          quanto_multiplier: '0.001',
          enable_decimal: true,
          order_size_min: '0.1',
        }
      : { bids: [{ p: '99' }], asks: [{ p: '101' }] }
    return new Response(JSON.stringify(body))
  })
  const client = await connect({ exchange: 'gate', symbol: 'BTC/USDT', market: 'perp' }, false)
  assert.equal((await client.snapshot()).lot, '0.0001')
  assert.equal(mock.mock.callCount(), 2)
})
test('Hyperliquid checks the signer account before private operations', async (t) => {
  const { RestClient } = await import('@siebly/hyperliquid-api')
  const { hyperliquid } = await import('../dist/venues/hyperliquid.js')
  t.mock.method(RestClient.prototype, 'getAccountAddress', async () => 'signer-account-placeholder')
  await assert.rejects(
    hyperliquid(
      { exchange: 'hyperliquid', market: 'perp', symbol: 'BTC/USDC' },
      { accountAddress: 'different-account-placeholder' },
    ),
    /signer does not match/,
  )
})
