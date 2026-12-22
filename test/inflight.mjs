import './offline.mjs'
import { RestClient } from 'gateio-api'
const sdk = RestClient.prototype
sdk.getSpotOrderBook = async () => ({ bids: [['99', '1']], asks: [['101', '1']] })
sdk.getSpotCurrencyPair = async () => ({
  id: 'BTC_USDT',
  trade_status: 'tradable',
  precision: 1,
  amount_precision: 3,
  min_base_amount: '0.001',
  min_quote_amount: '1',
})
sdk.getSpotOpenOrders = async () => []
sdk.submitSpotOrder = () =>
  new Promise((resolve) => {
    process.channel.ref()
    const finish = () => {
      process.channel.unref()
      process.off('SIGINT', finish)
      process.off('SIGTERM', finish)
      resolve({ id: 'in-flight', status: 'open' })
    }
    process.once('SIGINT', finish)
    process.once('SIGTERM', finish)
    process.send('submitting')
  })
