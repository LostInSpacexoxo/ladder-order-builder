import test from 'node:test'
import assert from 'node:assert/strict'
import { planLadder } from '../dist/index.js'

const options = {
  exchange: 'gate',
  market: 'spot',
  symbol: 'BTC/USDT',
  side: 'buy',
  rungs: 3,
  qty: '7.01',
  low: '1.04',
  high: '4.04',
}
const rules = {
  native: 'BTC_USDT',
  bid: '5',
  ask: '6',
  tick: '0.1',
  lot: '0.1',
  minSize: '0.1',
  minNotional: '0',
}
const plan = (o = {}, s = {}) => planLadder({ ...options, ...o }, { ...rules, ...s })
test('distributions increase with price in the declared direction', () => {
  for (const [distribution, expected] of Object.entries({
    flat: ['2.3', '2.3', '2.3'],
    'linear-up': ['1.1', '2.3', '3.5'],
    'linear-down': ['3.5', '2.3', '1.1'],
    geometric: ['1', '2', '4'],
  })) {
    const p = plan({ distribution, ...(distribution === 'geometric' && { weightRatio: '2' }) })
    assert.deepEqual(
      p.rungs.map((r) => r.qty),
      expected,
    )
  }
})
test('rounding, dust, weighted average, deterministic IDs and both scales', () => {
  const p = plan()
  assert.deepEqual(p, plan())
  assert.equal(p.dust, '0.11')
  assert.equal(p.totalNotionalUsd, '17.25')
  assert.equal(p.vwap, '2.5')
  assert.deepEqual(
    p.rungs.map((r) => r.price),
    ['1', '2.5', '4'],
  )
  assert.deepEqual(
    plan({ side: 'sell', priceScale: 'geometric' }).rungs.map((r) => r.price),
    ['1.1', '2.1', '4.1'],
  )
})
test('positive offsets distance bids downward and asks upward', () => {
  const offsets = { low: undefined, high: undefined, startOffsetBps: '0', endOffsetBps: '1000' }
  assert.equal(plan(offsets).rungs[0].price, '4.5')
  assert.equal(plan({ ...offsets, side: 'sell' }).rungs.at(-1).price, '6.6')
})
test('reject invalid inputs, crossed post-only and below-minimum orders', () => {
  for (const o of [
    { qty: 'NaN' },
    { rungs: 101 },
    { low: '0' },
    { distribution: 'other' },
    { startOffsetBps: '1' },
    { tif: 'POST_ONLY', high: '6' },
  ])
    assert.throws(() => plan(o))
  assert.throws(() => plan({}, { minSize: '3' }), /minimum/)
  assert.throws(() => plan({}, { minNotional: '3' }), /minimum/)
})
test('fractional offsets can point toward the spread', () => {
  const p = plan({ low: undefined, high: undefined, startOffsetBps: '-250', endOffsetBps: '0' })
  assert.deepEqual(
    p.rungs.map((r) => r.price),
    ['5', '5', '5.1'],
  )
})
test('Hyperliquid significant digits and integer exception apply per price', () => {
  const s = { significantPriceDigits: 5, tick: '0.00001' }
  assert.equal(plan({ low: '123.456', high: '124' }, s).rungs[0].price, '123.45')
  assert.equal(plan({ side: 'sell', low: '123.456', high: '124' }, s).rungs[0].price, '123.46')
  assert.equal(plan({ low: '123456.78', high: '123459' }, s).rungs[0].price, '123456')
})
