'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {ethers} = require('../../../tapeflow-site-source/dev/miner-coop/scripts/runtime.cjs');
const instruments = require('../protocol/build/contracts.json').artifacts;
const selections = {
  NativeRigMarket: 'voucher mining shares listings listingView list buy cancel withdrawCredit credit',
  FabMinerShares: 'bem mining market campaign factory seriesInfo balanceOf expected debt lockMiner redeem claim isApprovedForAll setApprovalForAll safeTransferFrom',
  FabShareExchange: 'shares orders list quoteOrder saleQuote fill cancel bidFunding createBid acceptBid cancelBid bids allowedAsset tradeable',
  MinerCampaignsV2: 'market shares factory platform executor campaigns quote paidIn feeBps create contribute fulfill withdrawContribution terminate refund',
  FabHashrateSource: 'COLLECTION REWARD inspect',
  FabHashratePool: 'bem source shareBridge lossEpoch balanceOf activeCount miner fundedClaim deposit depositShares redeem redeemShares claim transfer',
  LegacyShareBridge: 'pool legacy source positionTerms',
  FabHSpotMarket: 'h quoteToken findHint quoteReserve reservedH orders place cancel withdrawCredit credits',
  FabPolicyP2PLending: 'h bem usdt validPair riskValues admissionOracle riskOracle PRICE_MAX_AGE INITIAL_BPS request loan fund cancelRequest repay withdrawCollateral collateralNow maximumBemPrincipal activeBemPrincipal collateralImplementation proceeds withdrawProceeds createLendOffer offer takeOffer cancelOffer',
};
const table = {};
for(const [name,list] of Object.entries(selections)){
  const iface=new ethers.Interface(instruments[name].abi);
  table[name]=list.split(' ').map(x=>iface.getFunction(x).format('full'));
}
// FAB-specific wallet bids are independently gated by the release manifest and by this on-chain getter.
for(const name of ['FabShareExchange','FabHSpotMarket'])
  table[name].push('function fmmWalletBids() view returns (bool)','function fmmReserved(address) view returns (uint256)');
fs.writeFileSync(path.join(__dirname,'abi.js'), '/* Generated from the reviewed X Layer interfaces. */\n'+
  'globalThis.MineWeaveBusinessAbi = '+JSON.stringify(table,null,2)+';\n');
