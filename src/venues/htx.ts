import { SpotClient, FuturesClient } from '@siebly/htx-api'
import { check, decimal, id, unit, type Target, type Venue } from '../model.js'
import { contracts, listCount, type Credentials } from './common.js'

export function htx(t: Target, keys: Credentials): Venue {
  if (t.market === 'spot') {
    const client = new SpotClient(keys),
      symbol = t.symbol.replace('/', '').toLowerCase()
    let account: string
    return {
      async snapshot() {
        const [{ data }, { tick: b }] = await Promise.all([
          client.getMarketSymbolsSettings({ symbols: symbol }),
          client.getMarketDepth({ symbol, type: 'step0', depth: 5 }),
        ])
        const m = data.find((m) => m.symbol === symbol)
        check(m?.state === 'online', 'Unavailable HTX pair')
        const lot = unit(m.ap)
        return {
          native: symbol,
          bid: String(b.bids[0][0]),
          ask: String(b.asks[0][0]),
          tick: unit(m.pp),
          lot,
          minSize: String(m.lominoa ?? m.minoa ?? lot),
          minNotional: String(m.minov),
        }
      },
      async openCount() {
        const accounts = (await client.getAccounts()).data.filter(
          (a) => a.type === 'spot' && a.state === 'working',
        )
        check(accounts.length === 1, 'Expected one working HTX spot account')
        account = id(accounts[0].id)
        const result = await client.getOpenOrders({ 'account-id': account, size: 500 })
        return listCount(result.data, 500)
      },
      async submit(o, s, r) {
        check(account, 'HTX spot account requires preflight')
        const result = await client.submitOrder({
          'account-id': account,
          symbol: s.native,
          type: o.tif === 'POST_ONLY' ? `${o.side}-limit-maker` : `${o.side}-limit`,
          price: r.price,
          amount: r.qty,
          'client-order-id': r.clientId,
        })
        return { id: id(result.data) }
      },
      async cancel(symbol, orderId) {
        check(
          id((await client.cancelOrderById({ symbol, orderId })).data) === orderId,
          'HTX cancellation unconfirmed',
        )
      },
    }
  }
  const client = new FuturesClient(keys),
    contract_code = t.symbol.replace('/', '-')
  return {
    async snapshot() {
      const [{ data }, { tick: b }] = await Promise.all([
        client.getLinearSwapContractInfo({ contract_code }),
        client.getLinearSwapMarketDepth({ contract_code, type: 'step0' }),
      ])
      const m = data.find(
        (m) =>
          m.contract_code === contract_code &&
          m.contract_status === 1 &&
          m.contract_type === 'swap',
      )
      check(m, 'Unavailable HTX linear swap')
      const lot = decimal(m.contract_size, 'contract size').toFixed()
      return {
        native: contract_code,
        bid: String(b.bids[0][0]),
        ask: String(b.asks[0][0]),
        tick: String(m.price_tick),
        lot,
        contractSize: lot,
        minSize: lot,
        minNotional: '0',
      }
    },
    async openCount() {
      return listCount((await client.getMultiAssetOpenOrders({ limit: 50 })).data, 50)
    },
    async submit(o, s, r) {
      const result = await client.submitMultiAssetOrder({
        contract_code: s.native,
        side: o.side,
        volume: String(contracts(r, s)),
        margin_mode: 'cross',
        position_side: 'both',
        price: r.price,
        client_order_id: r.clientId,
        type: o.tif === 'POST_ONLY' ? 'post_only' : 'limit',
        time_in_force: 'gtc',
      })
      return { id: id(result.data.order_id) }
    },
    async cancel(native, orderId) {
      const { data } = await client.cancelMultiAssetOrder({
        contract_code: native,
        order_id: orderId,
      })
      check(id(data.order_id) === orderId, 'HTX cancellation unconfirmed')
    },
  }
}
