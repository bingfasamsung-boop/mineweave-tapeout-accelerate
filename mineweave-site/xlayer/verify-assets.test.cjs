'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const E = require('../source-v134/miners/ethers.js');
const registry = require('./assets.json');
const {rpcFor, anchor, expectedCell, unpackFill, fills} = require('./verify-assets.cjs');

test('The verifier refuses every signing, wallet and broadcast method before transport', async () => {
  let touched = false;
  const rpc = rpcFor('unused',()=>{touched=true;});
  for (const method of ['eth_sendTransaction','eth_sendRawTransaction','eth_estimateGas','eth_sign','personal_sign','wallet_switchEthereumChain']) {
    await assert.rejects(rpc(method,[]), /Only chain reads/);
  }
  assert.equal(touched,false);
});
test('Data from another chain, block, or concurrent RPC cannot satisfy a pinned read', async () => {
  await assert.rejects(anchor(async()=> '0x38',196),/Wrong chain/);
  await assert.rejects(anchor(async m=>m === 'eth_chainId' ? '0xc4' : {number:'0x10'},196,17),/Wrong block/);
  const rpc = rpcFor('unused',async()=>({ok:true,json:async()=>({jsonrpc:'2.0',id:777,result:'0xc4'})}));
  await assert.rejects(rpc('eth_chainId',[]),/response id/);
});
test('The recorded BSC escrow cell depends on its vault, implementation and source NFT', () => {
  const sample = require('./asset-verification.json').bsc.result;
  const key = E.solidityPackedKeccak256(['address','uint256'],[sample.sourceCollection,sample.sourceTokenId]);
  assert.equal(expectedCell(sample.cellImplementation,key),sample.sourceOwner);
  const nextId = E.solidityPackedKeccak256(['address','uint256'],[sample.sourceCollection,BigInt(sample.sourceTokenId)+1n]);
  assert.notEqual(expectedCell(sample.cellImplementation,nextId),sample.sourceOwner);
});
const abi = new E.Interface(['event Transfer(address indexed from,address indexed to,uint256 value)']);
const blockHash = '0x'+'a1'.repeat(32);
for (const fill of fills) {
  test('Historical '+fill.side+' requires the receipt, FMM tax, net transfer and actual credit to agree',()=>{
    const payer = fill.side === 'buy' ? registry.contracts.fmmFabPair : fill.trader;
    const recipient = fill.side === 'buy' ? fill.trader : registry.contracts.fmmFabPair;
    const gross = BigInt(fill.gross), fee = gross / 100n, net = gross-fee;
    const log = (dest, amount) => ({address:registry.assets.fmm.address,...abi.encodeEventLog('Transfer',[payer,dest,amount])});
    const receipt = {transactionHash:fill.hash,blockHash,status:'0x1',blockNumber:E.toQuantity(fill.block),
      logs:[log(registry.contracts.fmmTaxVault,fee),log(recipient,net)]};
    assert.equal(unpackFill(fill,receipt,blockHash,net).received,net);
    assert.throws(()=>unpackFill(fill,receipt,blockHash,gross),/balance delta/);
    assert.throws(()=>unpackFill(fill,{...receipt,status:'0x0'},blockHash,net),/reverted/);
    assert.throws(()=>unpackFill(fill,receipt,'0x'+'bb'.repeat(32),net));
    const fake={...receipt,logs:[{...receipt.logs[0],address:registry.assets.fab.address},receipt.logs[1]]};
    assert.throws(()=>unpackFill(fill,fake,blockHash,net),/Unexpected FMM transfers/);
  });
}
