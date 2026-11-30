'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const E=require('../source-v134/miners/ethers.js');
const source=fs.readFileSync(path.join(__dirname,'../xlayer/firsto-core.js'),'utf8');
const context=vm.createContext({module:{exports:{}},require:()=>({...E,keccak256:code=>({
  '0x6001':'0xba136f70efd54699acdcbfbbbbcc6671debaa0bc7f88d67e135b6c585db938d3',
  '0x6002':'0x6c11a52b0418e0c0fa74677ee3339c438accb0dc8df09a00dfb56502104e5336',
  '0x6003':'0x93d9e1e21a2b361499447cc900ced747b69dbcd3da2e1087723642cb238f7f8a'
}[code]||E.keccak256(code))})});
vm.runInContext(source,context);const F=context.module.exports;
const signer=E.Wallet.createRandom(),adapter=E.Wallet.createRandom().address;
const abi=new E.Interface(['function ownerOf(uint256) view returns(address)','function getApproved(uint256) view returns(address)',
  'function isApprovedForAll(address,address) view returns(bool)','function eligible(address,uint256) view returns(bool)',
  'function paused() view returns(bool)','function defaultTakerFeeBps() view returns(uint16)','function feeEpoch() view returns(uint256)',
  'function feeBpsAtEpoch(uint256) view returns(uint16)','function SIGNED_ASK_SCHEMA_VERSION() view returns(uint16)',
  'function isSignedAskNonceInvalidated(address,uint256) view returns(bool)','function isAskLeafInvalidated(address,uint256,uint256) view returns(bool)',
  'function isValidSignature(bytes32,bytes) view returns(bytes4)']);
function fixture(batch,parallel,mutate={}){
  const venue=batch?F.config.batch:F.config.signed,signedHash=E.id('read-only fixture'),reads=[];
  const n={venue,batch:batch?{leafIndex:'0'}:null,signedHash,signature:signer.signingKey.sign(signedHash).serialized,
    ask:{maker:signer.address,collection:F.config.fab,tokenId:'7',nonce:'2',feeBps:100,feeEpoch:'1'}};
  const values={ownerOf:signer.address,getApproved:venue,isApprovedForAll:false,eligible:true,paused:false,
    defaultTakerFeeBps:100,feeEpoch:1,feeBpsAtEpoch:100,SIGNED_ASK_SCHEMA_VERSION:2,isSignedAskNonceInvalidated:false,isAskLeafInvalidated:false,isValidSignature:'0x1626ba7e',...mutate};
  return {n,reads,reader:{parallel,call:async(method,args)=>{
    reads.push([method,...args]);
    if(method==='eth_getCode')return args[0]===venue?(mutate.protocolCode|| (batch?'0x6003':'0x6001')):args[0].toLowerCase()===F.config.implementation.toLowerCase()?'0x6002':mutate.contractSigner?'0x6004':'0x';
    if(method==='eth_getStorageAt')return E.zeroPadValue(mutate.implementation||F.config.implementation,32);
    const call=abi.parseTransaction(args[0]);return abi.encodeFunctionResult(call.name,[values[call.name]]);
  }}};
}
for(const batch of [false,true])test((batch?'batch':'signed')+' asks preserve all checks when parallelized',async()=>{
  const serial=fixture(batch,false),parallel=fixture(batch,true);
  await F.verify(serial.n,serial.reader,adapter);await F.verify(parallel.n,parallel.reader,adapter);
  assert.deepEqual(serial.reads.map(JSON.stringify).sort(),parallel.reads.map(JSON.stringify).sort());
  for(const change of [{ownerOf:E.ZeroAddress},{getApproved:E.ZeroAddress},{eligible:false},{paused:true},
    batch?{defaultTakerFeeBps:99}:{feeBpsAtEpoch:99},batch?{feeEpoch:2}:{SIGNED_ASK_SCHEMA_VERSION:1},
    batch?{isAskLeafInvalidated:true}:{isSignedAskNonceInvalidated:true},{protocolCode:'0x6005'},
    {contractSigner:true,isValidSignature:'0x00000000'}]){
    const f=fixture(batch,true,change);await assert.rejects(F.verify(f.n,f.reader,adapter));
  }
  const badSignature=fixture(batch,true);badSignature.n.signature=E.Wallet.createRandom().signingKey.sign(badSignature.n.signedHash).serialized;
  await assert.rejects(F.verify(badSignature.n,badSignature.reader,adapter),/签名无效/);
  const smart=fixture(batch,true,{contractSigner:true});await F.verify(smart.n,smart.reader,adapter);
  if(!batch){const badProxy=fixture(false,true,{implementation:E.ZeroAddress});await assert.rejects(F.verify(badProxy.n,badProxy.reader,adapter),/交易版本/);}
});
