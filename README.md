# ladder-order-builder

```sh
npm install ladder-order-builder
npx ladder-order-builder --help

# Install the CLI globally
npm install -g ladder-order-builder
```

Preview or place a scaled limit order ladder on Gate, KuCoin, Coinbase, Kraken, HTX, or Hyperliquid. Node.js 20 or later. The ESM library includes TypeScript declarations. Preview is the default.

Build from GitHub with Node.js and npm.

```sh
git clone https://github.com/LostInSpacexoxo/ladder-order-builder.git
cd ladder-order-builder
npm ci
npm run build
node dist/cli.js --help
```

## Try a ladder offline

This fixture uses a fixed Gate spot BTC/USDT book with a best bid of 60000, a best ask of 60001, a 0.1 price tick and a 0.000001 BTC lot. It requires no network or credentials.

```sh
npx ladder-order-builder --fixture --side buy --rungs 3 --qty 0.003001 --low 59400 --high 60000 --tif POST_ONLY
```

```text
dry-run  gate spot  BTC/USDT  buy  POST_ONLY
Rung  Price  Base qty  Est. USD  Client ID
   1  59400     0.001      59.4  t-a3f93e2d68132397d37ff87d
   2  59700     0.001      59.7  t-81687115b46b6c21c5f2932b
   3  60000     0.001        60  t-7941f799c7f2233a512f9b4f
Dust (base) 0.000001  |  VWAP 59700  |  Estimated total USD 179.1
```

## Preview a live book without keys

```sh
npx ladder-order-builder --exchange kraken --market spot --symbol ETH/USD \
  --side buy --qty 0.03 --rungs 3 --start-offset-bps 10 --end-offset-bps 50 \
  --distribution linear-down --price-scale geometric --tif POST_ONLY --format json
```

The two endpoints are inclusive. Provide either a low and high price or two distinct offsets. Each basis point is 0.01%. Positive buy offsets move below the best bid, and positive sell offsets move above the best ask. Negative offsets move toward the opposite side of the book. Use the equals form for negative CLI values, such as `--start-offset-bps=-2`.

| Option | Meaning |
| --- | --- |
| `--market`, `--side` | `spot` (default) or linear `perp`; `buy` or `sell` |
| `--rungs`, `--qty` | 2–100 rungs and the total size in base units, including for contract venues |
| `--price-scale` | `linear` uses equal price differences. `geometric` uses equal price ratios. |
| `--distribution` | From low to high, `flat` uses equal weights, `linear-up` uses 1 through N, and `linear-down` uses N through 1. `geometric` multiplies each weight by `--weight-ratio` (default 1.5). |
| `--tif` | `GTC` (default) or `POST_ONLY`. The latter rejects a crossing rung before placement and requests native maker-only execution. |
| `--format` | `table` (default) or `json`. JSON represents prices, quantities and notionals as decimal strings. |

The planner uses decimal.js, rounds buy prices down, sell prices up and base quantities down. It checks every rounded rung against the venue minimums before live execution. Prices can coincide when the price tick is wide. Dust is the unallocated base quantity. VWAP is the sum of rounded price × rounded size divided by allocated size. Estimated USD values assume USD, USDC and USDT parity and exclude fees, funding and slippage.

## SDKs and instruments

The adapters use the Siebly TypeScript SDKs because they handle venue request signing, provide typed request and response models, and handle WebSocket reconnects. This library uses REST snapshots for previews and preflight checks.

| Exchange | Spot example | Linear perpetual example | SDK |
| --- | --- | --- | --- |
| Gate | BTC/USDT → BTC_USDT | BTC/USDT → BTC_USDT on USDT futures | [npm](https://www.npmjs.com/package/gateio-api) · [GitHub](https://github.com/sieblyio/gateio-api) |
| KuCoin | BTC/USDT → BTC-USDT | BTC/USDT → XBTUSDTM | [npm](https://www.npmjs.com/package/kucoin-api) · [GitHub](https://github.com/sieblyio/kucoin-api) |
| Coinbase | BTC/USD → BTC-USD | BTC/USDC → BTC_USDC-PERPETUAL on Global Derivatives | [npm](https://www.npmjs.com/package/coinbase-api) · [GitHub](https://github.com/sieblyio/coinbase-api) |
| Kraken | BTC/USD → XBTUSD | BTC/USD → the listed PF_XBTUSD or PF_BTCUSD contract | [npm](https://www.npmjs.com/package/@siebly/kraken-api) · [GitHub](https://github.com/sieblyio/kraken-api) |
| HTX | BTC/USDT → btcusdt | BTC/USDT → BTC-USDT | [npm](https://www.npmjs.com/package/@siebly/htx-api) · [GitHub](https://github.com/sieblyio/htx-api) |
| Hyperliquid | BTC/USDC → UBTC/USDC spot pair from metadata | BTC/USDC → BTC on the default perp DEX | [npm](https://www.npmjs.com/package/@siebly/hyperliquid-api) · [GitHub](https://github.com/sieblyio/hyperliquid-api) |

Use uppercase `BASE/QUOTE`. Availability depends on the venue listing, account and region. Each adapter loads the book and instrument rules for its market. KuCoin futures requests specify 1× leverage. HTX uses the working spot account or V5 linear cross-margin orders in one-way position mode. Hyperliquid spot maps ETH to UETH and BTC to UBTC, then resolves the pair and asset index from metadata.

## Place and cancel

Live placement requires **both** `--live` and the selected venue's environment variables. Supply credentials through the process environment. Keep SDK HTTP tracing disabled.

| Venue | Required environment variables |
| --- | --- |
| Gate | `GATE_API_KEY`, `GATE_API_SECRET` |
| KuCoin | `KUCOIN_API_KEY`, `KUCOIN_API_SECRET`, `KUCOIN_API_PASSPHRASE` |
| Coinbase | `COINBASE_API_KEY` (CDP key name), `COINBASE_API_SECRET` (private key) |
| Kraken spot | `KRAKEN_API_KEY`, `KRAKEN_API_SECRET` |
| Kraken perp | `KRAKEN_FUTURES_API_KEY`, `KRAKEN_FUTURES_API_SECRET` |
| HTX | `HTX_API_KEY`, `HTX_API_SECRET` |
| Hyperliquid | `HYPERLIQUID_PRIVATE_KEY` (signer), `HYPERLIQUID_ACCOUNT_ADDRESS` (trading account) |

**Hyperliquid fee disclosure.** The CLI and library write a disclosure to stderr before initializing a live Hyperliquid client. `@siebly/hyperliquid-api` may set a referral code and can approve a **0.1% builder fee**.

| Live cap | Default | Check |
| --- | ---: | --- |
| `--max-rung-notional-usd` | 100 | Every rounded rung in the plan |
| `--max-total-notional-usd` | 500 | Sum of all rounded rung notionals |
| `--max-open-orders` | 5 | Existing open orders in the venue account for the selected market plus remaining rungs |

Add `--live --ledger ./ladder-ledger.json` to a public preview command to place it against newly fetched rules and prices. Live mode assigns fresh client IDs. The first open-order check covers the entire ladder. The check repeats before each subsequent rung. A truncated or invalid open-order count stops execution. Use one ledger and coordinate all writers to the trading account. An external order can arrive between an exchange read and submission.

```sh
# List local records, including client and exchange IDs
npx ladder-order-builder cancel --ledger ./ladder-ledger.json

# Request cancellation for eligible exchange IDs recorded in that ledger
npx ladder-order-builder cancel --ledger ./ladder-ledger.json --live
```

The default ledger is `./ladder-ledger.json`. Use a private local directory that supports exclusive file creation, same-directory atomic rename and fsync. The writer holds a sibling `.lock` file from account preflight through the final journal update. Each submission is recorded as `submitting` before the SDK call. An acknowledgement adds the exchange order ID and updates the status. Cancellation uses the same credential identity recorded at submission and journals the cancellation request. A `cancel-requested` entry means the exchange acknowledged the request. Fills can race cancellations.

On SIGINT or SIGTERM, the CLI stops sending, waits for the in-flight call, writes its outcome and reports tracked IDs. Accepted orders stay at the venue until filled or cancelled. A failed or interrupted ladder can be partially placed. An ambiguous response is recorded as `unknown`; the library never retries the submission automatically. If a process dies, verify the recorded PID has stopped before removing a stale lock. Reconcile `submitting` and `unknown` entries using their client IDs at the venue before another placement. Preserve a ledger backup when recording a verified outcome. A rotated API key requires manual reconciliation.

CLI exit codes are 0 for success, 1 for an execution or ledger error, 2 for invalid usage, 130 for SIGINT and 143 for SIGTERM.

## Library

```js
import { runLadder, cancelLedger } from 'ladder-order-builder'

const result = await runLadder({
  exchange: 'gate', market: 'spot', symbol: 'BTC/USDT',
  side: 'buy', rungs: 3, qty: '0.003001', low: '59400', high: '60000',
  tif: 'POST_ONLY', fixture: true
})
console.log(result.plan.vwap, result.plan.dust)

// After a live run has created the ledger:
// const { tracked } = await cancelLedger({ ledger: './ladder-ledger.json' })
```

`runLadder(options)` returns `{ mode, plan, tracked, interrupted }`. Use decimal strings for prices, quantity, ratios, offsets and notional caps. The library uses camelCase for CLI names, including `startOffsetBps`, `priceScale`, `maxRungNotionalUsd` and `maxOpenOrders`. Omit `fixture` for current market data. Set `live: true` explicitly to submit. Pass an `AbortSignal` via `signal` to stop between calls. An `ExecutionError` carries tracked records when a submission or cancellation fails.

`planLadder(options, snapshot)` computes a preview synchronously from supplied book and instrument rules. The exported `fixture` can be used as a snapshot. `cancelLedger({ ledger, live, signal })` lists the journal by default and submits recorded cancellations with `live: true`.

## Verify from source

```sh
npm ci
npm run typecheck
npm test
npm pack
```

The test suite builds the project and blocks socket and fetch access. It exercises all twelve venue/market adapters, the CLI, ledger locking, cancellation and signal handling. To exercise current **public exchange APIs**, run `npm run test:live`. It prints one JSON preview per market and exits nonzero if any venue fails. The smoke runner uses keyless clients throughout.

MIT licensed. See [LICENSE](./LICENSE).
