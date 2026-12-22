import test from 'node:test'
import assert from 'node:assert/strict'
import { connect } from '../dist/venues/index.js'
import { planLadder } from '../dist/index.js'
import * as gate from 'gateio-api'
import * as kucoin from 'kucoin-api'
import * as coinbase from 'coinbase-api'
import * as kraken from '@siebly/kraken-api'
import * as htx from '@siebly/htx-api'
import * as hyper from '@siebly/hyperliquid-api'

const book = {bids:[['99','1']], asks:[['101','1']]}
const contractBook = {bids:[{p:'99'}],asks:[{p:'101'}]}
const priceBook = {bids:[{price:'99'}],asks:[{price:'101'}]}
const data = data => ({data})
const result = result => ({result})
const cases = [
  ['gate','spot','BTC/USDT','BTC_USDT',gate.RestClient,{
    getSpotCurrencyPair:{id:'BTC_USDT',trade_status:'tradable',precision:1,amount_precision:3,min_base_amount:'0.001',min_quote_amount:'1'},
    getSpotOrderBook:book,getSpotOpenOrders:[{total:2},{total:1}]
  },'submitSpotOrder',{id:'17',status:'open'},'cancelSpotOrder',{id:'17',status:'cancelled'}, {time_in_force:'poc',amount:'1',side:'sell'}],
  ['gate','perp','BTC/USDT','BTC_USDT',gate.RestClient,{
    getFuturesContract:{name:'BTC_USDT',type:'direct',order_price_round:'0.1',quanto_multiplier:'0.001',order_size_min:1},
    getFuturesOrderBook:contractBook,getFuturesOrders:[{},{},{}]
  },'submitFuturesOrder',{id:17,status:'open'},'cancelFuturesOrder',{id:17,finish_as:'cancelled'}, {tif:'poc',size:-1000}],
  ['kucoin','spot','BTC/USDT','BTC-USDT',kucoin.SpotClient,{
    getSymbol:data({symbol:'BTC-USDT',enableTrading:true,baseMinSize:'0.001',minFunds:'1',priceIncrement:'0.1',baseIncrement:'0.001'}),
    getTicker:data({bestBid:'99',bestAsk:'101'}),getHFActiveSymbols:data({symbols:['BTC-USDT']}),getHFActiveOrdersPaginated:data({totalNum:3})
  },'submitHFOrder',data({orderId:'17'}),'cancelHFOrder',data({orderId:'17'}),{postOnly:true,side:'sell',size:'1'}],
  ['kucoin','perp','BTC/USDT','XBTUSDTM',kucoin.FuturesClient,{
    getSymbol:data({symbol:'XBTUSDTM',expireDate:null,settleCurrency:'USDT',status:'Open',isInverse:false,multiplier:0.001,lotSize:1,tickSize:0.1}),
    getTicker:data({bestBidPrice:'99',bestAskPrice:'101'}),getPrivate:data({totalNum:3})
  },'submitOrder',data({orderId:'17'}),'cancelOrderById',data({cancelledOrderIds:['17']}),{postOnly:true,size:1000,side:'sell'}],
  ['coinbase','spot','BTC/USD','BTC-USD',coinbase.CBAdvancedTradeClient,{
    getPublicProduct:{product_id:'BTC-USD',product_type:'SPOT',price_increment:'0.1',base_increment:'0.001',base_min_size:'0.001',quote_min_size:'1'},
    getPublicProductBook:{pricebook:priceBook},getOrders:{orders:[{},{},{}],has_next:false}
  },'submitOrder',{success:true,success_response:{order_id:'17'}},'cancelOrders',{results:[{success:true,order_id:'17'}]},
    {side:'SELL',order_configuration:{limit_limit_gtc:{base_size:'1',limit_price:'110',post_only:true}}}],
  ['coinbase','perp','BTC/USDC','BTC_USDC-PERPETUAL',coinbase.CBAdvancedTradeGlobalClient,{
    getInstrument:{instrument_name:'BTC_USDC-PERPETUAL',is_active:true,future_type:'linear',settlement_period:'perpetual',tick_size:0.1,contract_size:0.001,min_trade_amount:0.001},
    getOrderBook:{best_bid_price:99,best_ask_price:101},getOpenOrders:[{},{},{}]
  },'submitSell',{order:{order_id:'17',order_state:'open'}},'cancelOrder',{order_id:'17',order_state:'cancelled'},{amount:1,post_only:true,reject_post_only:true}],
  ['kraken','spot','BTC/USD','XBTUSD',kraken.SpotClient,{
    getAssetPairs:result({XXBTZUSD:{altname:'XBTUSD',status:'online',lot_decimals:3,tick_size:'0.1',ordermin:'0.001',costmin:'1'}}),
    getOrderBook:result({XXBTZUSD:book}),getOpenOrders:result({open:{a:{},b:{},c:{}}})
  },'submitOrder',result({txid:['17']}),'cancelOrder',result({count:1}),{volume:'1',oflags:'post',type:'sell'}],
  ['kraken','perp','BTC/USD','PF_XBTUSD',kraken.DerivativesClient,{
    getInstruments:{instruments:[{symbol:'PF_XBTUSD',tradeable:true,type:'flexible_futures',tickSize:0.1,contractSize:1,contractValueTradePrecision:3}]},
    getOrderbook:{orderBook:book},getOpenOrders:{openOrders:[{},{},{}]}
  },'submitOrder',{sendStatus:{order_id:'17',status:'placed'}},'cancelOrder',{cancelStatus:{order_id:'17',status:'cancelled'}},{side:'sell',size:1,orderType:'post'}],
  ['htx','spot','BTC/USDT','btcusdt',htx.SpotClient,{
    getMarketSymbolsSettings:data([{symbol:'btcusdt',state:'online',pp:1,ap:3,minov:'1'}]),getMarketDepth:{tick:book},
    getAccounts:data([{id:1,type:'spot',state:'working'}]),getOpenOrders:data([{},{},{}])
  },'submitOrder',data('17'),'cancelOrderById',data('17'),{type:'sell-limit-maker',amount:'1','account-id':'1'}],
  ['htx','perp','BTC/USDT','BTC-USDT',htx.FuturesClient,{
    getLinearSwapContractInfo:data([{contract_code:'BTC-USDT',contract_status:1,contract_type:'swap',contract_size:0.001,price_tick:0.1}]),
    getLinearSwapMarketDepth:{tick:book},getMultiAssetOpenOrders:data([{},{},{}])
  },'submitMultiAssetOrder',data({order_id:'17'}),'cancelMultiAssetOrder',data({order_id:'17'}),{side:'sell',volume:'1000',type:'post_only'}],
]
for (const market of ['spot','perp']) {
  cases.push(['hyperliquid',market,'BTC/USDC',market === 'spot' ? '@3':'BTC',hyper.RestClient,{
    getSpotMetadata:{tokens:[{index:5,name:'USDC',szDecimals:2},{index:1,name:'UBTC',szDecimals:3}],universe:[{index:3,name:'@3',tokens:[1,5]}]},
    getPerpMetadata:{collateralToken:5,universe:[{name:'BTC',szDecimals:3}]},
    getOrderBook:{levels:[[{px:'99'}],[{px:'101'}]]},getPerpDexs:[null],getOpenOrders:[{},{},{}]
  },'submitLimitOrder',{status:'ok',response:{data:{statuses:[{resting:{oid:17}}]}}},
  'cancelOrders',{status:'ok',response:{data:{statuses:['success']}}},{side:'sell',size:'1',symbol:market === 'spot' ? 10003:0,postOnly:true}])
}

for (const [exchange,market,symbol,native,Client,reads,place,accepted,cancel,cancelled,expected] of cases) {
  test(exchange+' '+market+' resolves, counts, submits and cancels through the SDK', async t => {
    for (const [method,value] of Object.entries(reads)) t.mock.method(Client.prototype,method,async () => value)
    const send = t.mock.method(Client.prototype,place,async () => accepted)
    const revoke = t.mock.method(Client.prototype,cancel,async () => cancelled)
    const opts = {exchange,market,symbol,side:'sell',tif:'POST_ONLY',qty:'2',low:'110',high:'120',rungs:2}
    const venue = await connect(opts,false), s = await venue.snapshot()
    assert.equal(s.native,native)
    assert.equal(await venue.openCount(),3)
    const [r] = planLadder(opts,s).rungs
    assert.equal((await venue.submit(opts,s,r)).id,'17')
    for (const [key,value] of Object.entries(expected)) assert.deepEqual(send.mock.calls[0].arguments[0][key],value)
    await venue.cancel(s.native,'17',s.assetId)
    assert.match(JSON.stringify(revoke.mock.calls[0].arguments),/17/)
  })
}
