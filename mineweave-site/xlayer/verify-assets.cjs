'use strict';

// Run with Node 20+ from any directory. All network calls are reads over fixed public RPCs.
const assert = require('node:assert/strict');
const ethers = require('../source-v134/miners/ethers.js');
const registry = require('./assets.json');
const {assets, contracts, sourceChain} = registry;

const allowed = new Set(['eth_chainId', 'eth_blockNumber', 'eth_getBlockByNumber', 'eth_getCode',
  'eth_getStorageAt', 'eth_call', 'eth_getTransactionReceipt']);
const implementationSlot = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const transfer = new ethers.Interface(['event Transfer(address indexed from,address indexed to,uint256 value)']);
const fabRecord = 'getMiner(bytes32) view returns(tuple(address circuits,uint64 circuitId,uint32 taskId,uint32 gateCount,uint32 stateCount,uint32 depth,uint64 area,uint32 mult,uint64 since,uint8 status,address registrant,uint32 nandBurn,uint32 latchBurn,uint64 bstar,uint64 bonus,bool optimal,uint64 commitBlock,uint64 firstUnusedId,uint64 stopBlock,uint128 verifWeight,uint128 unverWeight,uint256 debt,uint32 boostBps))';
const fills = [
  {side:'buy', block:76581009, hash:'0xb5ed1d507dad5dbed9de297cd861981622e8f020a5e921d576399c17ce2649de',
    trader:'0x65aa7191e43c11e1448983b621765b9227953618', gross:'318620483075362322857805'},
  {side:'sell', block:76581148, hash:'0x8746c083d8a3d1cd46fbd7d4343d636887185c099a23c96a9dc7762b57fcab52',
    trader:'0x23050b6f26e1ea9c2531c9774a14937cb308ab3f', gross:'1000000000000000000000000'}
];
function same(actual, expected, label) {
  assert.equal(ethers.getAddress(actual), ethers.getAddress(expected), label);
}
function rpcFor(url, request = fetch) {
  let sequence = 0;
  return async function rpc(method, params) {
    assert(allowed.has(method), 'Only chain reads are permitted');
    const id = ++sequence;
    const res = await request(url, {method:'POST', headers:{'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0', id, method, params}), signal:AbortSignal.timeout(12000), redirect:'error'});
    if (!res.ok) throw Error(url + ' HTTP ' + res.status);
    const body = await res.json();
    assert.equal(body.id, id, 'Unexpected RPC response id');
    assert.equal(body.jsonrpc, '2.0', 'Invalid JSON-RPC response');
    if (body.error || body.result == null) throw Error(method + ': ' + (body.error?.message || 'empty result'));
    return body.result;
  };
}
const call = async (rpc, tag, address, declaration, args = []) => {
  const abi = new ethers.Interface(['function ' + declaration]);
  const fn = abi.fragments[0];
  const raw = await rpc('eth_call', [{to:address, data:abi.encodeFunctionData(fn, args)}, tag]);
  return abi.decodeFunctionResult(fn, raw);
};
const value = async (...args) => (await call(...args))[0];
async function anchor(rpc, chain, fixedBlock) {
  assert.equal(BigInt(await rpc('eth_chainId', [])), BigInt(chain), 'Wrong chain');
  const n = fixedBlock === undefined ? BigInt(await rpc('eth_blockNumber', [])) - 12n : BigInt(fixedBlock);
  const tag = ethers.toQuantity(n);
  const block = await rpc('eth_getBlockByNumber', [tag, false]);
  assert.equal(BigInt(block.number), n, 'Wrong block');
  assert(ethers.isHexString(block.hash, 32), 'Invalid block hash');
  return {tag, number:Number(n), hash:block.hash, timestamp:Number(BigInt(block.timestamp))};
}
async function withChain(config, fn, fixedBlock) {
  const failures = [];
  let target;
  for (const url of config.rpcUrls) {
    try {
      const rpc = rpcFor(url), block = await anchor(rpc, config.chainId, target?.number ?? fixedBlock);
      if (target) assert.equal(block.hash, target.hash, 'Failover uses a different fork');
      target = block;
      const result = await fn(rpc, block);
      assert.equal((await rpc('eth_getBlockByNumber', [block.tag, false])).hash, block.hash, 'Block changed');
      return {chainId:config.chainId, url, block:block.number, hash:block.hash, timestamp:block.timestamp, result};
    } catch (error) { failures.push(url + ': ' + error.message); }
  }
  throw Error(failures.join('\n'));
}
async function identities(rpc, block) {
  return Object.fromEntries(await Promise.all(Object.entries(assets).map(async ([key, asset]) => {
    const read = (decl, args) => value(rpc, block.tag, asset.address, decl, args);
    const [code, symbol, name] = await Promise.all([rpc('eth_getCode', [asset.address, block.tag]),
      read('symbol() view returns(string)'), read('name() view returns(string)')]);
    assert.notEqual(code, '0x', key + ' missing code');
    assert.equal(symbol, asset.symbol, key + ' symbol');
    if (asset.name) assert.equal(name, asset.name, key + ' name');
    const codeHash = ethers.keccak256(code);
    if (asset.runtimeHash) assert.equal(codeHash, asset.runtimeHash, key + ' runtime');
    const facts = {name, symbol, codeHash};
    if (asset.standard === 'ERC20') {
      facts.decimals = Number(await read('decimals() view returns(uint8)'));
      assert.equal(facts.decimals, asset.decimals, key + ' decimals');
    } else {
      const supports = id => read('supportsInterface(bytes4) view returns(bool)', [id]);
      const [erc721, enumerable] = await Promise.all([supports('0x80ac58cd'), supports('0x780e9d63')]);
      assert(erc721, key + ' is not ERC-721');
      assert.equal(enumerable, asset.enumerable);
      Object.assign(facts, {erc721, enumerable});
    }
    return [key, facts];
  })));
}
async function verifyFabMiner(rpc, block, id = 1n) {
  const nft = assets.fabMiner.address;
  const v = (addr, decl, args) => value(rpc, block.tag, addr, decl, args);
  const [rewardToken, mining, owner, key] = await Promise.all([
    v(contracts.podMining, 'token() view returns(address)'), v(contracts.podLens, 'mining() view returns(address)'),
    v(nft, 'ownerOf(uint256) view returns(address)', [id]),
    v(contracts.podMining, 'minerKey(address,uint256) view returns(bytes32)', [nft, id])]);
  same(rewardToken, assets.fab.address, 'FAB mining reward');
  same(mining, contracts.podMining, 'FAB lens binding');
  assert.equal(key, ethers.solidityPackedKeccak256(['address','uint256'], [nft,id]));
  const [miner, pending, referencesEligible] = await Promise.all([v(mining, fabRecord, [key]),
    v(contracts.podLens, 'pendingLive(bytes32) view returns(uint256)', [key]),
    v(contracts.podLens, 'refsEligible(address,uint256) view returns(bool)', [nft,id])]);
  same(miner.circuits, nft, 'FAB sample collection');
  assert.equal(miner.circuitId, id, 'FAB sample id');
  return {id, owner, mining, rewardToken, key, status:miner.status, taskId:miner.taskId,
    verifiedWeight:miner.verifWeight, referencesEligible, pendingFabUnits:pending};
}
async function voucher(rpc, block, id = 1n) {
  const asset = assets.rigVoucher;
  const proxySlot = await rpc('eth_getStorageAt', [asset.address, implementationSlot, block.tag]);
  assert(ethers.isHexString(proxySlot, 32), 'Invalid implementation slot');
  const implementation = ethers.getAddress('0x' + proxySlot.slice(-40));
  same(implementation, asset.implementation, 'Unknown voucher implementation');
  assert.equal(ethers.keccak256(await rpc('eth_getCode', [implementation, block.tag])), asset.implementationHash);
  const v = (decl, args) => value(rpc, block.tag, asset.address, decl, args);
  const [rig, owner, payee, quoteRedeemWei] = await Promise.all([
    call(rpc, block.tag, asset.address,'rigs(uint256) view returns(address circuits,uint64 syncedAt,uint256 circuitId,uint256 power)',[id]),
    v('ownerOf(uint256) view returns(address)', [id]), v('payeeAt(uint256,uint256) view returns(address)', [id,block.timestamp]),
    v('quoteRedeem() view returns(uint256)')]);
  assert([sourceChain.tapeOut,sourceChain.behemoth].some(a => ethers.getAddress(a) === rig.circuits), 'Unknown source collection');
  assert(rig.syncedAt > 0n && rig.power > 0n, 'Missing source mapping');
  return {id, implementation, owner, payee, sourceCollection:rig.circuits, sourceTokenId:rig.circuitId,
    syncedAt:rig.syncedAt, power:rig.power, quoteRedeemWei};
}
function expectedCell(impl, key) {
  const initCode = ethers.concat(['0x3d602d80600a3d3981f3363d3d373d3d3d363d73', impl, '0x5af43d82803e903d91602b57fd5bf3']);
  return ethers.getCreate2Address(sourceChain.rigVault, key, ethers.keccak256(initCode));
}
async function custody(rpc, block, row) {
  const {sourceCollection, sourceTokenId} = row;
  const v = (addr, decl, args) => value(rpc, block.tag, addr, decl, args);
  const [implementation, key, owner] = await Promise.all([v(sourceChain.rigVault, 'cellImpl() view returns(address)'),
    v(sourceChain.mining, 'minerKey(address,uint256) view returns(bytes32)', [sourceCollection,sourceTokenId]),
    v(sourceCollection, 'ownerOf(uint256) view returns(address)', [sourceTokenId])]);
  const cell = expectedCell(implementation, key);
  same(owner, cell, 'Source NFT custody differs from voucher custody cell');
  const code = await rpc('eth_getCode', [cell,block.tag]);
  assert.equal(code.toLowerCase(),'0x363d3d373d3d3d363d73' + implementation.slice(2).toLowerCase() +
    '5af43d82803e903d91602b57fd5bf3','Unexpected custody cell runtime');
  return {sourceCollection, sourceTokenId, sourceOwner:owner, custodyCell:cell, cellImplementation:implementation};
}
async function fmmFarm(rpc, block) {
  const v = (address, decl, args) => value(rpc,block.tag,address,decl,args);
  const {ignixManager, fmmTaxVault, fmmFabPair, fmmMiningFarm, fmmMiningRewards} = contracts;
  const fmm = assets.fmm.address;
  const [creator, managerVault, managerPair, taxSink, pair, tracker, unlocked, buy, sell, token0, token1, farm, rewards,
    rewardsFarm, farmRewards, totalFunded, shares, totalShares, creatorBps, platformFeeBps, notified, claimed] = await Promise.all([
    v(ignixManager,'tokens(address) view returns(address)',[fmm]), v(ignixManager,'vaultOf(address) view returns(address)',[fmm]),
    v(ignixManager,'pairOf(address) view returns(address)',[fmm]), v(fmm,'taxSink() view returns(address)'), v(fmm,'pair() view returns(address)'),
    v(fmm,'tracker() view returns(address)'), v(fmm,'unlocked() view returns(bool)'), v(fmm,'taxBuyBps() view returns(uint256)'),
    v(fmm,'taxSellBps() view returns(uint256)'), v(fmmFabPair,'token0() view returns(address)'), v(fmmFabPair,'token1() view returns(address)'),
    v(fmmTaxVault,'FARM() view returns(address)'), v(fmmTaxVault,'REWARDS() view returns(address)'),
    v(fmmMiningRewards,'FARM() view returns(address)'), v(fmmMiningFarm,'rewardsOf(address) view returns(address)',[fmmTaxVault]),
    v(fmmTaxVault,'totalFunded() view returns(uint256)'), v(fmmMiningFarm,'shares(address) view returns(uint256)',[fmmTaxVault]),
    v(fmmMiningFarm,'totalShares() view returns(uint256)'), v(fmmTaxVault,'CREATOR_BPS() view returns(uint16)'),
    v(fmmTaxVault,'platformFeeBps() view returns(uint256)'), v(fmmMiningRewards,'totalNotified() view returns(uint256)'),
    v(fmmMiningRewards,'totalClaimed() view returns(uint256)')]);
  assert.notEqual(creator, ethers.ZeroAddress);
  for (const actual of [managerVault, taxSink]) same(actual, fmmTaxVault, 'Unknown FMM vault');
  for (const actual of [managerPair, pair]) same(actual, fmmFabPair, 'Unknown FMM pair');
  for (const actual of [tracker, rewards, farmRewards]) same(actual, fmmMiningRewards, 'Unknown FMM rewards');
  for (const actual of [farm, rewardsFarm]) same(actual, fmmMiningFarm, 'Unknown FMM farm');
  assert.deepEqual([token0,token1].sort(), [ethers.getAddress(fmm),ethers.getAddress(assets.fab.address)].sort(), 'Unexpected quote asset');
  assert(unlocked && claimed <= notified && shares <= totalShares);
  assert.equal(buy, BigInt(assets.fmm.tax.taxBuyBps), 'Current buy tax differs from registry');
  assert.equal(sell, BigInt(assets.fmm.tax.taxSellBps), 'Current sell tax differs from registry');
  return {creator, managerVault, managerPair, token0, token1, tracker, farm, rewards, buyBps:buy, sellBps:sell,
    creatorBps, platformFeeBps, totalFundedOkbWei:totalFunded, vaultShares:shares, totalFarmShares:totalShares,
    notifiedFabUnits:notified, claimedFabUnits:claimed};
}
function unpackFill(fill, receipt, hash, recipientDelta) {
  assert.equal(receipt.status,'0x1','Trade receipt reverted');
  assert.equal(receipt.transactionHash,fill.hash);
  assert.equal(receipt.blockHash,hash);
  assert.equal(BigInt(receipt.blockNumber),BigInt(fill.block));
  const pair = ethers.getAddress(contracts.fmmFabPair), vault = ethers.getAddress(contracts.fmmTaxVault);
  const payer = fill.side === 'buy' ? pair : ethers.getAddress(fill.trader);
  const recipient = fill.side === 'buy' ? ethers.getAddress(fill.trader) : pair;
  const logs = receipt.logs.filter(l => l.address.toLowerCase() === assets.fmm.address.toLowerCase() &&
    l.topics[0] === transfer.getEvent('Transfer').topicHash).map(l => transfer.parseLog(l).args);
  const amountTo = dest => logs.filter(l => l.from === payer && l.to === dest).reduce((n,l) => n+l.value,0n);
  const fee = amountTo(vault), net = amountTo(recipient), gross = BigInt(fill.gross);
  assert.equal(logs.length,2,'Unexpected FMM transfers in sample trade');
  assert.equal(net+fee,gross,'Transfers do not reconcile');
  assert.equal(fee,gross*100n/10000n,'Unexpected historical FMM tax');
  assert.equal(recipientDelta,net,'Receipt transfers differ from independently observed recipient balance delta');
  return {side:fill.side, hash:fill.hash, block:fill.block, blockHash:hash, gross, fee, received:net, recipientBalanceDelta:recipientDelta};
}
async function verifyFill(rpc, fill) {
  const recipient = fill.side === 'buy' ? fill.trader : contracts.fmmFabPair;
  const balance = n => value(rpc,ethers.toQuantity(n), assets.fmm.address, 'balanceOf(address) view returns(uint256)',[recipient]);
  const [receipt, block, before, after] = await Promise.all([rpc('eth_getTransactionReceipt',[fill.hash]),
    rpc('eth_getBlockByNumber',[ethers.toQuantity(fill.block),false]), balance(fill.block - 1),balance(fill.block)]);
  return unpackFill(fill,receipt,block.hash,after-before);
}
async function verifyMiningPayout(rpc) {
  const hash = '0xfa7c35b80fa868177993240418474f8ae9172ad491a99d27a567d03e505f1f41', number = 76579043;
  const rewards = contracts.fmmMiningRewards;
  const event = new ethers.Interface(['event Claimed(address indexed who,uint256 amount)']);
  const [receipt, block] = await Promise.all([rpc('eth_getTransactionReceipt',[hash]),
    rpc('eth_getBlockByNumber',[ethers.toQuantity(number),false])]);
  assert.equal(receipt.transactionHash, hash);
  assert.equal(receipt.blockHash, block.hash);
  assert.equal(BigInt(receipt.blockNumber), BigInt(number));
  assert.equal(receipt.status, '0x1');
  const claims = receipt.logs.filter(l=>l.address.toLowerCase() === rewards.toLowerCase() &&
    l.topics[0] === event.getEvent('Claimed').topicHash);
  assert.equal(claims.length,1,'Missing FMM mining payout');
  const {who, amount} = event.parseLog(claims[0]).args;
  const received = receipt.logs.filter(l=>l.address.toLowerCase() === assets.fab.address.toLowerCase() &&
    l.topics[0] === transfer.getEvent('Transfer').topicHash).map(l=>transfer.parseLog(l).args)
    .filter(l=>l.from === ethers.getAddress(rewards) && l.to === who).reduce((n,l)=>n+l.value,0n);
  const balance = n=>value(rpc,ethers.toQuantity(n),assets.fab.address,'balanceOf(address) view returns(uint256)',[who]);
  const [before, after] = await Promise.all([balance(number-1),balance(number)]);
  assert.equal(amount,8497978n);
  assert.equal(amount,received,'FAB transfer differs from FMM mining claim');
  assert.equal(after-before,received,'FAB wallet balance differs from claim');
  return {hash, block:number, blockHash:block.hash, asset:assets.fab.address, rewardContract:rewards, receivedFabUnits:received};
}
async function verifyAll(xlayerBlock, bscBlock) {
  const xlayer = await withChain(registry, async (rpc, block) => {
    assert(block.number >= Math.max(...fills.map(f=>f.block)), 'Snapshot predates reference transactions');
    const [tokens, fabMiner, rigVoucher, farm, trades, payout] = await Promise.all([identities(rpc,block),
      verifyFabMiner(rpc,block),voucher(rpc,block),fmmFarm(rpc,block),Promise.all(fills.map(fill=>verifyFill(rpc,fill))),
      verifyMiningPayout(rpc)]);
    return {tokens, fabMiner, rigVoucher, fmmFarm:farm, fmmExecutedTrades:trades, fmmMiningPayout:payout};
  }, xlayerBlock);
  const bsc = await withChain(sourceChain,(rpc,block) => custody(rpc,block,xlayer.result.rigVoucher),bscBlock);
  return {schema:'mineweave-xlayer-asset-evidence-v1', observedAt:new Date().toISOString(), xlayer, bsc};
}
if (require.main === module) {
  const args = process.argv.slice(2);
  if (![0,2].includes(args.length) || args.some(arg=>!/^\d+$/.test(arg))) {
    console.error('Usage: node verify-assets.cjs [xlayerBlock bscBlock]'); process.exitCode=2;
  } else verifyAll(...args).then(result=>console.log(JSON.stringify(result,(_,v)=>typeof v==='bigint'?String(v):v,2)))
    .catch(error=>{ console.error(error.message); process.exitCode=1; });
}
module.exports = {rpcFor, anchor, withChain, expectedCell, unpackFill, verifyAll, fills, voucher, custody, value};
