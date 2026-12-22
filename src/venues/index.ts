import { check, type Target, type Venue } from '../model.js'
import type { Credentials } from './common.js'

function env(name: string) {
  const value = process.env[name]
  check(value?.trim(), 'Missing ' + name)
  return value
}
export function credentials(t: Target): Credentials {
  if (t.exchange === 'hyperliquid')
    return {
      privateKey: env('HYPERLIQUID_PRIVATE_KEY'),
      accountAddress: env('HYPERLIQUID_ACCOUNT_ADDRESS'),
    }
  const prefix =
    t.exchange.toUpperCase() + (t.exchange === 'kraken' && t.market === 'perp' ? '_FUTURES' : '')
  return {
    apiKey: env(prefix + '_API_KEY'),
    apiSecret: env(prefix + '_API_SECRET'),
    ...(t.exchange === 'kucoin' && { apiPassphrase: env('KUCOIN_API_PASSPHRASE') }),
  }
}
export async function connect(t: Target, live: boolean): Promise<Venue> {
  check(
    !['CBTRACE', 'GATETRACE', 'KUCOINTRACE', 'HTXTRACE', 'KRAKENTRACE', 'NODE_DEBUG'].some(
      (k) => process.env[k],
    ),
    'Disable HTTP debug tracing before starting the process',
  )
  const keys = live ? credentials(t) : {}
  switch (t.exchange) {
    case 'gate':
      return (await import('./gate.js')).gate(t, keys)
    case 'kucoin':
      return (await import('./kucoin.js')).kucoin(t, keys)
    case 'coinbase':
      return (await import('./coinbase.js')).coinbase(t, keys)
    case 'kraken':
      return (await import('./kraken.js')).kraken(t, keys)
    case 'htx':
      return (await import('./htx.js')).htx(t, keys)
    case 'hyperliquid':
      if (live)
        process.stderr.write(
          '@siebly/hyperliquid-api may set a referral code and can approve a 0.1% builder fee.\n',
        )
      return (await import('./hyperliquid.js')).hyperliquid(t, keys)
  }
}
