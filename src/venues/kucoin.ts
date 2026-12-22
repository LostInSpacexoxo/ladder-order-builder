import { SpotClient, FuturesClient } from 'kucoin-api'
import { D, check, decimal, id, type Target, type Venue } from '../model.js'
import { contracts, count, type Credentials } from './common.js'

export function kucoin(t: Target, keys: Credentials): Venue {
  const [base, quote] = t.symbol.split('/')
  if (t.market === 'spot') {
    const client = new SpotClient(keys),
      symbol = base + '-' + quote
    return {
      async snapshot() {
        const [{ data: m }, { data: b }] = await Promise.all([
          client.getSymbol({ symbol }),
          client.getTicker({ symbol }),
        ])
        check(m.symbol === symbol && m.enableTrading, 'Unavailable KuCoin pair')
        return {
          native: symbol,
          bid: b.bestBid,
          ask: b.bestAsk,
          tick: m.priceIncrement,
          lot: m.baseIncrement,
          minSize: m.baseMinSize,
          minNotional: D.max(
            decimal(m.minFunds, 'minimum funds', 'nonnegative'),
            decimal(m.quoteMinSize, 'minimum quote size', 'nonnegative'),
          ).toFixed(),
        }
      },
      async openCount() {
        const { data } = await client.getHFActiveSymbols()
        let total = 0
        for (const symbol of data.symbols)
          total += count(
            (await client.getHFActiveOrdersPaginated({ symbol, pageSize: 1 })).data.totalNum,
          )
        return total
      },
      async submit(o, s, r) {
        const result = await client.submitHFOrder({
          symbol: s.native,
          type: 'limit',
          side: o.side,
          size: r.qty,
          price: r.price,
          clientOid: r.clientId,
          timeInForce: 'GTC',
          postOnly: o.tif === 'POST_ONLY',
        })
        return { id: id(result.data.orderId) }
      },
      async cancel(symbol, orderId) {
        check(
          (await client.cancelHFOrder({ symbol, orderId })).data.orderId === orderId,
          'KuCoin cancellation unconfirmed',
        )
      },
    }
  }
  const client = new FuturesClient(keys),
    symbol = (base === 'BTC' ? 'XBT' : base) + quote + 'M'
  return {
    async snapshot() {
      const [{ data: m }, { data: b }] = await Promise.all([
        client.getSymbol({ symbol }),
        client.getTicker({ symbol }),
      ])
      check(
        m.symbol === symbol &&
          m.isInverse === false &&
          m.expireDate === null &&
          m.settleCurrency === quote &&
          m.status === 'Open',
        'Unavailable KuCoin linear perpetual',
      )
      const lot = decimal(m.multiplier, 'contract multiplier')
        .mul(decimal(m.lotSize, 'contract lot'))
        .toFixed()
      return {
        native: symbol,
        bid: b.bestBidPrice,
        ask: b.bestAskPrice,
        tick: String(m.tickSize),
        lot,
        contractSize: String(m.multiplier),
        minSize: lot,
        minNotional: '0',
      }
    },
    async openCount() {
      // The SDK's getOrders declaration requires side and type. Omit both filters to count the entire account.
      const result = await client.getPrivate('api/v1/orders', { status: 'active', pageSize: 1 })
      return count(result.data.totalNum)
    },
    async submit(o, s, r) {
      const result = await client.submitOrder({
        symbol: s.native,
        type: 'limit',
        side: o.side,
        size: contracts(r, s),
        price: r.price,
        leverage: 1,
        clientOid: r.clientId,
        timeInForce: 'GTC',
        postOnly: o.tif === 'POST_ONLY',
      })
      return { id: id(result.data.orderId) }
    },
    async cancel(_, orderId) {
      check(
        (await client.cancelOrderById({ orderId })).data.cancelledOrderIds.includes(orderId),
        'KuCoin cancellation unconfirmed',
      )
    },
  }
}
