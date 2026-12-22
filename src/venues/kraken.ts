import { SpotClient, DerivativesClient } from '@siebly/kraken-api'
import { check, D, decimal, id, numeric, unit, type Target, type Venue } from '../model.js'
import { contracts, listCount, type Credentials } from './common.js'

export function kraken(t: Target, keys: Credentials): Venue {
  const pair = t.symbol.replace(/^BTC\//, 'XBT/').replace('/', '')
  if (t.market === 'spot') {
    const client = new SpotClient(keys)
    return {
      async snapshot() {
        const [pairs, book] = await Promise.all([
          client.getAssetPairs({ pair }),
          client.getOrderBook({ pair, count: 1 }),
        ])
        const match = Object.entries(pairs.result).find(([, m]) => m.altname === pair)
        check(match && match[1].status === 'online', 'Unavailable Kraken pair')
        const [name, m] = match,
          b = book.result[name]
        return {
          native: m.altname,
          bid: b.bids[0][0],
          ask: b.asks[0][0],
          tick: m.tick_size ?? unit(m.pair_decimals),
          lot: unit(m.lot_decimals),
          minSize: m.ordermin,
          minNotional: m.costmin ?? '0',
        }
      },
      async openCount() {
        const { result } = await client.getOpenOrders({ with_cursor: true })
        check(!result.cursor?.next, 'Open-order response reached venue limit')
        return Object.keys(result.open).length
      },
      async submit(o, s, r) {
        const { result } = await client.submitOrder({
          pair: s.native,
          type: o.side,
          ordertype: 'limit',
          volume: r.qty,
          price: r.price,
          cl_ord_id: r.clientId,
          timeinforce: 'GTC',
          ...(o.tif === 'POST_ONLY' && { oflags: 'post' }),
        })
        return { id: id(result.txid[0]) }
      },
      async cancel(_, orderId) {
        const { result } = await client.cancelOrder({ txid: orderId })
        check(result.count === 1, 'Kraken cancellation unconfirmed')
      },
    }
  }
  const client = new DerivativesClient(keys)
  const names = new Set(['PF_' + pair, 'PF_' + t.symbol.replace('/', '')])
  return {
    async snapshot() {
      const { instruments } = await client.getInstruments()
      const m = instruments.find((m) => names.has(m.symbol.toUpperCase()) && m.tradeable)
      check(m?.tradeable && m.type === 'flexible_futures', 'Unavailable Kraken linear perpetual')
      const { orderBook: b } = await client.getOrderbook({ symbol: m.symbol })
      check(b.bids.length > 0 && b.asks.length > 0, 'Empty Kraken perpetual order book')
      let bestBid = decimal(b.bids[0][0], 'best bid')
      for (const [price] of b.bids) {
        const p = new D(price)
        if (p.gt(bestBid)) bestBid = p
      }
      let bestAsk = decimal(b.asks[0][0], 'best ask')
      for (const [price] of b.asks) {
        const p = new D(price)
        if (p.lt(bestAsk)) bestAsk = p
      }
      const contract = decimal(m.contractSize, 'contract size')
      const lot = contract.mul(unit(m.contractValueTradePrecision)).toFixed()
      return {
        native: m.symbol,
        bid: bestBid.toFixed(),
        ask: bestAsk.toFixed(),
        tick: String(m.tickSize),
        lot,
        minSize: lot,
        minNotional: '0',
        contractSize: contract.toFixed(),
      }
    },
    async openCount() {
      return listCount((await client.getOpenOrders()).openOrders)
    },
    async submit(o, s, r) {
      const { sendStatus: x } = await client.submitOrder({
        symbol: s.native,
        side: o.side,
        size: contracts(r, s),
        limitPrice: numeric(r.price),
        cliOrdId: r.clientId,
        orderType: o.tif === 'POST_ONLY' ? 'post' : 'lmt',
      })
      check(['placed', 'filled', 'partiallyFilled'].includes(x.status), 'Kraken order rejected')
      return { id: id(x.order_id), filled: x.status === 'filled' }
    },
    async cancel(_, orderId) {
      const { cancelStatus: x } = await client.cancelOrder({ order_id: orderId })
      check(x.status === 'cancelled' && x.order_id === orderId, 'Kraken cancellation unconfirmed')
    },
  }
}
