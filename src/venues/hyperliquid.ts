import { RestClient } from '@siebly/hyperliquid-api'
import { check, id, numeric, unit, type Target, type Venue } from '../model.js'
import { listCount, type Credentials } from './common.js'

export async function hyperliquid(t: Target, keys: Credentials): Promise<Venue> {
  // Passing accountAddress to the SDK overrides signer resolution on private reads.
  // Resolve the signer first so caps and cancellations address the account that trades.
  const client = new RestClient({ privateKey: keys.privateKey })
  if (keys.accountAddress) {
    const owner = await client.getAccountAddress()
    check(
      owner.toLowerCase() === keys.accountAddress.toLowerCase(),
      'Hyperliquid signer does not match the trading account',
    )
  }
  const [base, quote] = t.symbol.split('/')
  return {
    async snapshot() {
      let native: string, assetId: number, precision: number
      const spot = await client.getSpotMetadata()
      if (t.market === 'perp') {
        const meta = await client.getPerpMetadata()
        check(
          spot.tokens.find((x) => x.index === meta.collateralToken)?.name === quote,
          'Unsupported Hyperliquid collateral',
        )
        assetId = meta.universe.findIndex((m) => m.name === base && !m.isDelisted)
        check(assetId >= 0, 'Unavailable Hyperliquid perpetual')
        native = base
        precision = meta.universe[assetId].szDecimals
      } else {
        const name = base === 'BTC' ? 'UBTC' : base === 'ETH' ? 'UETH' : base
        const baseTokens = spot.tokens.filter((x) => x.name === name),
          quoteTokens = spot.tokens.filter((x) => x.name === quote)
        check(
          baseTokens.length === 1 && quoteTokens.length === 1,
          'Unavailable or ambiguous Hyperliquid token',
        )
        const pair = spot.universe.find(
          (p) => p.tokens[0] === baseTokens[0].index && p.tokens[1] === quoteTokens[0].index,
        )
        check(pair, 'Unavailable Hyperliquid pair')
        native = pair.name
        assetId = 10000 + pair.index
        precision = baseTokens[0].szDecimals
      }
      const book = await client.getOrderBook({ coin: native })
      const lot = unit(precision)
      return {
        native,
        assetId,
        bid: book.levels[0][0].px,
        ask: book.levels[1][0].px,
        lot,
        tick: unit((t.market === 'spot' ? 8 : 6) - precision),
        significantPriceDigits: 5,
        minSize: lot,
        minNotional: '10',
      }
    },
    async openCount() {
      let total = listCount(await client.getOpenOrders(), 2000)
      for (const dex of await client.getPerpDexs()) {
        if (dex?.name) total += listCount(await client.getOpenOrders({ dex: dex.name }), 2000)
      }
      return total
    },
    async submit(o, s, r) {
      check(s.assetId !== undefined, 'Missing Hyperliquid asset ID')
      const x = await client.submitLimitOrder({
        symbol: s.assetId,
        clientOrderId: r.clientId,
        side: o.side,
        size: r.qty,
        price: r.price,
        postOnly: o.tif === 'POST_ONLY',
        timeInForce: 'GTC',
      })
      check(x.status === 'ok', 'Hyperliquid submission failed')
      const status = x.response.data.statuses[0]
      if ('filled' in status) return { id: id(status.filled.oid), filled: true }
      check('resting' in status, 'Hyperliquid order rejected')
      return { id: id(status.resting.oid) }
    },
    async cancel(_, orderId, assetId) {
      check(assetId !== undefined, 'Missing Hyperliquid asset ID')
      const x = await client.cancelOrders({ cancels: [{ a: assetId, o: numeric(orderId) }] })
      check(
        x.status === 'ok' && x.response.data.statuses[0] === 'success',
        'Hyperliquid cancellation unconfirmed',
      )
    },
  }
}
