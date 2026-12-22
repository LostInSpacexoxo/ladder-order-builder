import { RestClient } from 'gateio-api'
import { check, decimal, id, unit, type Target, type Venue } from '../model.js'
import { contracts, count, listCount, type Credentials } from './common.js'

export function gate(t: Target, keys: Credentials): Venue {
  const client = new RestClient({
    ...keys,
    customFetchFn: (url, init) =>
      fetch(url, {
        ...init,
        redirect: 'error',
        headers: { ...init.headers, 'X-Gate-Size-Decimal': '1' },
      }),
  })
  const native = t.symbol.replace('/', '_')
  if (t.market === 'spot')
    return {
      async snapshot() {
        const params = { currency_pair: native }
        const [m, b] = await Promise.all([
          client.getSpotCurrencyPair(params),
          client.getSpotOrderBook({ ...params, limit: 1 }),
        ])
        check(m.id === native && m.trade_status === 'tradable', 'Unavailable Gate pair')
        return {
          native,
          bid: b.bids[0][0],
          ask: b.asks[0][0],
          tick: unit(m.precision),
          lot: unit(m.amount_precision),
          minSize: String(m.min_base_amount),
          minNotional: String(m.min_quote_amount),
        }
      },
      async openCount() {
        const groups = await client.getSpotOpenOrders({ account: 'spot', limit: 100 })
        return groups.reduce((sum, g) => sum + count(g.total), 0)
      },
      async submit(o, s, r) {
        const result = await client.submitSpotOrder({
          currency_pair: s.native,
          account: 'spot',
          type: 'limit',
          side: o.side,
          price: r.price,
          amount: r.qty,
          text: r.clientId,
          time_in_force: o.tif === 'POST_ONLY' ? 'poc' : 'gtc',
        })
        check(
          result.status === 'open' || result.status === 'closed',
          'Gate order did not open or fill',
        )
        return { id: id(result.id), filled: result.status === 'closed' }
      },
      async cancel(native, orderId) {
        const result = await client.cancelSpotOrder({
          currency_pair: native,
          order_id: orderId,
          account: 'spot',
        })
        check(
          id(result.id) === orderId && result.status === 'cancelled',
          'Gate cancellation unconfirmed',
        )
      },
    }
  check(t.symbol.endsWith('/USDT'), 'Gate linear contracts require USDT')
  const settle = 'usdt'
  return {
    async snapshot() {
      const params = { settle, contract: native } as const
      const [m, b] = await Promise.all([
        client.getFuturesContract(params),
        client.getFuturesOrderBook({ ...params, limit: 1 }),
      ])
      check(
        m.name === native && m.type === 'direct' && !m.in_delisting,
        'Unavailable Gate linear contract',
      )
      const contract = decimal(m.quanto_multiplier, 'contract size')
      const min = contract.mul(decimal(m.order_size_min, 'minimum contracts')).toFixed()
      return {
        native,
        bid: b.bids[0].p,
        ask: b.asks[0].p,
        tick: String(m.order_price_round),
        lot: m.enable_decimal ? min : contract.toFixed(),
        contractSize: contract.toFixed(),
        minSize: min,
        minNotional: '0',
      }
    },
    async openCount() {
      return listCount(await client.getFuturesOrders({ settle, status: 'open', limit: 100 }), 100)
    },
    async submit(o, s, r) {
      const result = await client.submitFuturesOrder({
        settle,
        contract: s.native,
        size: contracts(r, s) * (o.side === 'buy' ? 1 : -1),
        price: r.price,
        text: r.clientId,
        tif: o.tif === 'POST_ONLY' ? 'poc' : 'gtc',
      })
      check(
        result.status === 'open' || result.finish_as === 'filled',
        'Gate order did not open or fill',
      )
      return { id: id(result.id), filled: result.finish_as === 'filled' }
    },
    async cancel(_, orderId) {
      const result = await client.cancelFuturesOrder({ settle, order_id: orderId })
      check(
        id(result.id) === orderId && result.finish_as === 'cancelled',
        'Gate cancellation unconfirmed',
      )
    },
  }
}
