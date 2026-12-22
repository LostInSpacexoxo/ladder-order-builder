#!/usr/bin/env node
import { parseArgs, type ParseArgsConfig } from 'node:util'
import { cancelLedger, ExecutionError, runLadder, type ExecutionOptions } from './execution.js'
import { LadderError } from './model.js'
import { validateOptions } from './planner.js'
import type { Entry } from './ledger.js'

const help = `Usage
  ladder-order-builder --exchange NAME --symbol BASE/QUOTE --side buy|sell --rungs N --qty BASE [options]
  ladder-order-builder cancel [--ledger PATH] [--live] [--format table|json]

Preview by default. Choose one price range:
  --low PRICE --high PRICE
  --start-offset-bps BPS --end-offset-bps BPS   Positive distances go away from the best same-side quote.

Options
  --exchange gate|kucoin|coinbase|kraken|htx|hyperliquid
  --market spot|perp                 Default spot
  --distribution flat|linear-up|linear-down|geometric
  --weight-ratio RATIO               Geometric size ratio (default 1.5)
  --price-scale linear|geometric     Default linear
  --tif GTC|POST_ONLY                Default GTC
  --rungs N                          2 to 100 inclusive
  --qty BASE                         Total base quantity across the ladder
  --format table|json                Default table
  --fixture                          Offline Gate spot BTC/USDT preview
  --live                             Submit or cancel with venue credentials
  --max-rung-notional-usd USD        Default 100
  --max-total-notional-usd USD       Default 500
  --max-open-orders N                Default 5, including existing orders
  --ledger PATH                      Default ./ladder-ledger.json
  --help, -h                         Show usage
  --version                          Show version`

class UsageError extends LadderError {}
function options(args: string[], cancel: boolean) {
  const strings = ['format', 'ledger']
  if (!cancel)
    strings.push(
      'exchange',
      'symbol',
      'side',
      'rungs',
      'qty',
      'low',
      'high',
      'market',
      'distribution',
      'weight-ratio',
      'price-scale',
      'tif',
      'start-offset-bps',
      'end-offset-bps',
      'max-rung-notional-usd',
      'max-total-notional-usd',
      'max-open-orders',
    )
  const config: ParseArgsConfig['options'] = {
    help: { type: 'boolean', short: 'h' },
    version: { type: 'boolean' },
    live: { type: 'boolean' },
  }
  for (const name of strings) config[name] = { type: 'string' }
  if (!cancel) config.fixture = { type: 'boolean' }
  try {
    const { values, tokens } = parseArgs({
      args,
      options: config,
      tokens: true,
      strict: true,
      allowPositionals: false,
    })
    const seen = new Set<string>()
    for (const token of tokens) {
      if (token.kind !== 'option' || seen.has(token.name)) throw new Error()
      seen.add(token.name)
    }
    return values
  } catch {
    throw new UsageError('Invalid or repeated option. See --help.')
  }
}
function trackedTable(entries: Entry[]) {
  if (!entries.length) return 'No tracked orders.'
  return [
    'Status  Exchange  Symbol  Client ID  Exchange order ID',
    ...entries.map((e) =>
      [e.status, e.exchange, e.symbol, e.clientId, e.orderId ?? '—'].join('  '),
    ),
  ].join('\n')
}
function planTable({ mode, plan, tracked }: Awaited<ReturnType<typeof runLadder>>) {
  const rows = [
    ['Rung', 'Price', 'Base qty', 'Est. USD', 'Client ID'],
    ...plan.rungs.map((r, i) => [String(i + 1), r.price, r.qty, r.notionalUsd, r.clientId]),
  ]
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)))
  const table = rows
    .map((r) => r.map((v, i) => (i === 4 ? v : v.padStart(widths[i]))).join('  '))
    .join('\n')
  const lines = [
    `${mode}  ${plan.exchange} ${plan.market}  ${plan.symbol}  ${plan.side}  ${plan.tif}`,
    table,
    `Dust (base) ${plan.dust}  |  VWAP ${plan.vwap}  |  Estimated total USD ${plan.totalNotionalUsd}`,
  ]
  if (mode === 'live') lines.push(trackedTable(tracked))
  return lines.join('\n')
}
async function main() {
  const args = process.argv.slice(2)
  const cancel = args[0] === 'cancel'
  const v = options(cancel ? args.slice(1) : args, cancel)
  if (v.help) {
    console.log(help)
    return
  }
  if (v.version) {
    console.log('0.1.0')
    return
  }
  const str = (k: string) => v[k] as string | undefined
  const format = str('format') ?? 'table'
  if (format !== 'table' && format !== 'json') throw new UsageError('Expected format table or json')
  const controller = new AbortController()
  const interrupt = () => {
    controller.abort()
    process.exitCode = 130
  }
  const terminate = () => {
    controller.abort()
    process.exitCode = 143
  }
  process.on('SIGINT', interrupt)
  process.on('SIGTERM', terminate)
  try {
    const common = { ledger: str('ledger'), live: v.live === true, signal: controller.signal }
    if (cancel) {
      const result = await cancelLedger(common)
      console.log(
        format === 'json' ? JSON.stringify(result, null, 2) : trackedTable(result.tracked),
      )
      return
    }
    const o = {
      ...common,
      exchange: str('exchange') ?? (v.fixture ? 'gate' : undefined),
      market: str('market') ?? 'spot',
      symbol: str('symbol') ?? (v.fixture ? 'BTC/USDT' : undefined),
      side: str('side'),
      rungs: Number(v.rungs),
      qty: str('qty'),
      low: str('low'),
      high: str('high'),
      startOffsetBps: str('start-offset-bps'),
      endOffsetBps: str('end-offset-bps'),
      distribution: str('distribution'),
      weightRatio: str('weight-ratio'),
      priceScale: str('price-scale'),
      tif: str('tif'),
      fixture: v.fixture === true,
      maxOpenOrders: v['max-open-orders'] === undefined ? undefined : Number(v['max-open-orders']),
      maxRungNotionalUsd: str('max-rung-notional-usd'),
      maxTotalNotionalUsd: str('max-total-notional-usd'),
    } as ExecutionOptions
    try {
      validateOptions(o)
    } catch (e) {
      throw new UsageError(e instanceof LadderError ? e.message : 'Invalid options')
    }
    const result = await runLadder(o)
    console.log(format === 'json' ? JSON.stringify(result, null, 2) : planTable(result))
  } finally {
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', terminate)
  }
}
main().catch((e) => {
  console.error(e instanceof LadderError ? e.message : 'Operation failed')
  if (e instanceof ExecutionError) console.error(trackedTable(e.tracked))
  process.exitCode ||= e instanceof UsageError ? 2 : 1
})
