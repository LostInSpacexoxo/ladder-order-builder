import { createHash, randomUUID } from 'node:crypto'
import {
  D,
  check,
  decimal,
  validateTarget,
  type Target,
  type LadderOptions,
  type Snapshot,
} from './model.js'

export function clientId(t: Target, seed?: string) {
  const uuid =
    seed === undefined ? randomUUID() : createHash('sha256').update(seed).digest('hex').slice(0, 32)
  const hex = uuid.replaceAll('-', '')
  if (t.exchange === 'gate') return 't-' + hex.slice(0, 24)
  if (t.exchange === 'coinbase') return 'cbnode' + hex
  if (t.exchange === 'htx' && t.market === 'spot') return 'AA8568bd0c' + hex
  if (t.exchange === 'hyperliquid') return '0x' + hex
  if (t.exchange === 'htx' && t.market === 'perp') return String(parseInt(hex.slice(0, 13), 16) + 1)
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-')
}
export function validateOptions(o: LadderOptions) {
  validateTarget(o)
  check(o.side === 'buy' || o.side === 'sell', 'Expected side buy or sell')
  check(Number.isInteger(o.rungs) && o.rungs >= 2 && o.rungs <= 100, 'Expected 2 to 100 rungs')
  check(
    ['flat', 'linear-up', 'linear-down', 'geometric'].includes(o.distribution ?? 'flat'),
    'Invalid distribution',
  )
  check(['linear', 'geometric'].includes(o.priceScale ?? 'linear'), 'Invalid price scale')
  check(['GTC', 'POST_ONLY'].includes(o.tif ?? 'GTC'), 'Invalid time in force')
  decimal(o.qty, 'quantity')
  if (o.weightRatio !== undefined) {
    check(o.distribution === 'geometric', 'Weight ratio requires geometric distribution')
    decimal(o.weightRatio, 'weight ratio')
  }
  if (o.low !== undefined || o.high !== undefined) {
    check(
      o.startOffsetBps === undefined && o.endOffsetBps === undefined,
      'Choose explicit prices or offsets',
    )
    check(decimal(o.low, 'low').lt(decimal(o.high, 'high')), 'Expected low below high')
  } else {
    const start = decimal(o.startOffsetBps, 'start offset', 'signed')
    const end = decimal(o.endOffsetBps, 'end offset', 'signed')
    check(!start.eq(end), 'Offsets must differ')
  }
}
export function planLadder(o: LadderOptions, s: Snapshot) {
  validateOptions(o)
  const bid = decimal(s.bid, 'best bid'),
    ask = decimal(s.ask, 'best ask')
  check(bid.lt(ask), 'Invalid book spread')
  const buy = o.side === 'buy'
  const offset = (bps: string) =>
    (buy ? bid : ask).mul(new D(1).plus(new D(bps).mul(buy ? -1 : 1).div(10000)))
  const ends =
    o.low === undefined
      ? [offset(o.startOffsetBps!), offset(o.endOffsetBps!)]
      : [new D(o.low), new D(o.high!)]
  const low = D.min(...ends),
    high = D.max(...ends)
  check(low.gt(0), 'Offset produces non-positive price')
  const lot = decimal(s.lot, 'lot'),
    baseTick = decimal(s.tick, 'tick')
  const minimum = decimal(s.minSize, 'minimum size', 'nonnegative'),
    minValue = decimal(s.minNotional, 'minimum notional', 'nonnegative')
  const qty = new D(o.qty),
    ratio = new D(o.weightRatio ?? '1.5')
  const weights = Array.from({ length: o.rungs }, (_, i) => {
    switch (o.distribution) {
      case 'linear-up':
        return new D(i + 1)
      case 'linear-down':
        return new D(o.rungs - i)
      case 'geometric':
        return ratio.pow(i)
      default:
        return new D(1)
    }
  })
  const weightSum = D.sum(...weights)
  let allocated = new D(0),
    total = new D(0)
  const rungs = weights.map((w, i) => {
    const fraction = new D(i).div(o.rungs - 1)
    const raw =
      i === o.rungs - 1
        ? high
        : o.priceScale === 'geometric'
          ? low.mul(high.div(low).pow(fraction))
          : low.plus(
              high
                .minus(low)
                .mul(i)
                .div(o.rungs - 1),
            )
    let tick = baseTick
    if (s.significantPriceDigits)
      tick = D.max(tick, D.min(1, new D(10).pow(raw.e - s.significantPriceDigits + 1)))
    for (const step of s.tickSteps ?? [])
      if (raw.gte(step.above)) tick = decimal(step.tick, 'price step')
    const ticks = raw.div(tick)
    const price = (buy ? ticks.floor() : ticks.ceil()).mul(tick)
    const size = qty.mul(w).div(weightSum.mul(lot)).floor().mul(lot)
    const notional = price.mul(size)
    check(
      price.gt(0) && size.gt(0) && size.gte(minimum) && notional.gte(minValue),
      'Rung ' + (i + 1) + ' below venue minimum',
    )
    check(
      o.tif !== 'POST_ONLY' || (buy ? price.lt(ask) : price.gt(bid)),
      'POST_ONLY rung ' + (i + 1) + ' crosses the book',
    )
    allocated = allocated.plus(size)
    total = total.plus(notional)
    const seed = [
      o.exchange,
      o.market,
      o.symbol,
      o.side,
      o.tif ?? 'GTC',
      i,
      price.toFixed(),
      size.toFixed(),
    ].join('|')
    return {
      price: price.toFixed(),
      qty: size.toFixed(),
      notionalUsd: notional.toFixed(),
      clientId: clientId(o, seed),
    }
  })
  check(allocated.lte(qty), 'Allocation exceeds quantity')
  return {
    exchange: o.exchange,
    market: o.market,
    symbol: o.symbol,
    native: s.native,
    side: o.side,
    tif: o.tif ?? 'GTC',
    rungs,
    dust: qty.minus(allocated).toFixed(),
    vwap: total.div(allocated).toSignificantDigits(36).toFixed(),
    totalNotionalUsd: total.toFixed(),
  }
}
export const fixture: Readonly<Snapshot> = Object.freeze({
  native: 'BTC_USDT',
  bid: '60000',
  ask: '60001',
  tick: '0.1',
  lot: '0.000001',
  minSize: '0.00001',
  minNotional: '1',
})
