import './offline.mjs'
import { cases } from './sdk-cases.mjs'

// Only public market reads are available to the smoke runner.
const publicRead =
  /^(getSpotCurrencyPair|getSpotOrderBook|getFuturesContract|getFuturesOrderBook|getSymbol|getTicker|getPublicProduct|getPublicProductBook|getInstrument|getOrderBook|getAssetPairs|getInstruments|getOrderbook|getMarketSymbolsSettings|getMarketDepth|getLinearSwapContractInfo|getLinearSwapMarketDepth|getSpotMetadata|getPerpMetadata)$/
for (const [, , , , Client, responses] of cases) {
  for (const [name, value] of Object.entries(responses)) {
    if (publicRead.test(name)) Client.prototype[name] = async () => value
  }
}
