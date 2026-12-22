import { CBAdvancedTradeClient, CBAdvancedTradeGlobalClient } from 'coinbase-api'
import { check, id, numeric, type Target, type Venue } from '../model.js'
import { listCount, type Credentials } from './common.js'

export function coinbase(t: Target, keys: Credentials): Venue {
  if (t.market === 'spot') {
    const client = new CBAdvancedTradeClient(keys),
      product_id = t.symbol.replace('/', '-')
    return {
      async snapshot() {
        const [m, { pricebook: b }] = await Promise.all([
          client.getPublicProduct({ product_id }),
          client.getPublicProductBook({ product_id, limit: 1 }),
        ])
        check(
          m.product_id === product_id &&
            m.product_type === 'SPOT' &&
            !m.trading_disabled &&
            !m.cancel_only &&
            !m.is_disabled,
          'Unavailable Coinbase pair',
        )
        return {
          native: product_id,
          bid: b.bids[0].price,
          ask: b.asks[0].price,
          tick: m.price_increment,
          lot: m.base_increment,
          minSize: m.base_min_size,
          minNotional: m.quote_min_size,
        }
      },
      async openCount() {
        let cursor: string | undefined,
          total = 0
        const seen = new Set<string>()
        for (;;) {
          const page = await client.getOrders({
            order_status: ['OPEN', 'PENDING', 'QUEUED', 'CANCEL_QUEUED'],
            limit: 100,
            ...(cursor && { cursor }),
          })
          total += listCount(page.orders)
          if (page.has_next === false) return total
          check(page.cursor && !seen.has(page.cursor), 'Invalid Coinbase pagination')
          seen.add(page.cursor)
          cursor = page.cursor
        }
      },
      async submit(o, s, r) {
        const result = await client.submitOrder({
          product_id: s.native,
          side: o.side === 'buy' ? 'BUY' : 'SELL',
          client_order_id: r.clientId,
          order_configuration: {
            limit_limit_gtc: {
              base_size: r.qty,
              limit_price: r.price,
              post_only: o.tif === 'POST_ONLY',
            },
          },
        })
        check(result.success, 'Coinbase order rejected')
        return { id: id(result.success_response?.order_id) }
      },
      async cancel(_, orderId) {
        const { results } = await client.cancelOrders({ order_ids: [orderId] })
        check(
          results.length === 1 && results[0].success && results[0].order_id === orderId,
          'Coinbase cancellation unconfirmed',
        )
      },
    }
  }
  const client = new CBAdvancedTradeGlobalClient(keys),
    instrument_name = t.symbol.replace('/', '_') + '-PERPETUAL'
  return {
    async snapshot() {
      const [m, b] = await Promise.all([
        client.getInstrument({ instrument_name }),
        client.getOrderBook({ instrument_name, depth: 1 }),
      ])
      check(
        m.instrument_name === instrument_name &&
          m.is_active &&
          m.future_type === 'linear' &&
          m.settlement_period === 'perpetual',
        'Unavailable Coinbase linear perpetual',
      )
      const steps = m.tick_size_steps ? [m.tick_size_steps].flat() : []
      return {
        native: instrument_name,
        bid: String(b.best_bid_price),
        ask: String(b.best_ask_price),
        tick: String(m.tick_size),
        tickSteps: steps.map((s) => ({ above: String(s.above_price), tick: String(s.tick_size) })),
        lot: String(m.qty_tick_size ?? m.contract_size),
        minSize: String(m.min_trade_amount),
        minNotional: '0',
      }
    },
    async openCount() {
      return listCount(await client.getOpenOrders({ include_isolated: true }))
    },
    async submit(o, s, r) {
      const params = {
        instrument_name: s.native,
        amount: numeric(r.qty),
        price: numeric(r.price),
        label: r.clientId,
        type: 'limit',
        time_in_force: 'good_til_cancelled',
        post_only: o.tif === 'POST_ONLY',
        reject_post_only: o.tif === 'POST_ONLY',
      } as const
      const { order } =
        o.side === 'buy' ? await client.submitBuy(params) : await client.submitSell(params)
      check(['open', 'filled'].includes(order.order_state), 'Coinbase order did not open or fill')
      return { id: id(order.order_id), filled: order.order_state === 'filled' }
    },
    async cancel(_, orderId) {
      const order = await client.cancelOrder({ order_id: orderId })
      check(
        order.order_id === orderId && order.order_state === 'cancelled',
        'Coinbase cancellation unconfirmed',
      )
    },
  }
}
