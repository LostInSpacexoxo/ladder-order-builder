// Public market data only. runLadder creates keyless clients when live is false.
import { runLadder } from '../dist/index.js'

const pairs = {
  gate: ['BTC/USDT', 'BTC/USDT'],
  kucoin: ['BTC/USDT', 'BTC/USDT'],
  coinbase: ['BTC/USD', 'BTC/USDC'],
  kraken: ['BTC/USD', 'BTC/USD'],
  htx: ['BTC/USDT', 'BTC/USDT'],
  hyperliquid: ['BTC/USDC', 'BTC/USDC'],
}
for (const [exchange, symbols] of Object.entries(pairs)) {
  for (const [i, symbol] of symbols.entries()) {
    const market = i === 0 ? 'spot' : 'perp'
    try {
      const result = await runLadder({
        exchange,
        market,
        symbol,
        live: false,
        qty: '0.02',
        rungs: 2,
        side: 'buy',
        startOffsetBps: '10',
        endOffsetBps: '20',
        tif: 'POST_ONLY',
      })
      console.log(JSON.stringify(result))
    } catch (e) {
      console.error(JSON.stringify({ exchange, market, symbol, error: e.message }))
      process.exitCode = 1
    }
  }
}
