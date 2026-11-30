(function(root,factory){
  'use strict';
  if(typeof module==='object'&&module.exports)module.exports=factory(require('../source-v134/miners/ethers.js'));
  else root.MineWeaveFirstoCore=Object.freeze(factory(root.ethers));
})(globalThis,function(E){
  'use strict';
  const config=Object.freeze({chainId:196,api:'/xlayer/firsto-api',
    signed:'0x55E48ac091223D65f1e02E5BFec5E5D7b33401C2',batch:'0xA6F35d13b6E899770C94F11A0Ab8AFb0dD69188f',previousBatch:'0x2811e23c93197f7fc8e8b8df5b43e91579abbde2',
    fab:'0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6',rig:'0x9cfc959cd42B2e1d39a0d850c528210E818AE520',
    proxyHash:'0xba136f70efd54699acdcbfbbbbcc6671debaa0bc7f88d67e135b6c585db938d3',
    implementation:'0xa00b430cd233001cd96be2943bc81977b5d7d675',implementationHash:'0x6c11a52b0418e0c0fa74677ee3339c438accb0dc8df09a00dfb56502104e5336',
    batchHash:'0x93d9e1e21a2b361499447cc900ced747b69dbcd3da2e1087723642cb238f7f8a',previousBatchHash:'0xb7cb1977300402cad1d4cc3c4d1745e84fcfd699ae892dd680186016c13c7b66'});
  const same=(a,b)=>String(a).toLowerCase()===String(b).toLowerCase();
  const ensure=(ok,message)=>{if(!ok)throw Error(message);};
  const hash=x=>typeof x==='string'&&/^0x[\da-f]{64}$/i.test(x);
  function uint(value,bits){ensure(typeof value==='string'&&/^(0|[1-9][0-9]*)$/.test(value)&&BigInt(value)<(1n<<BigInt(bits)),'Firsto 订单数量或金额无效。');return value;}
  function address(value){ensure(E.isAddress(value)&&!same(value,E.ZeroAddress),'Firsto 订单地址无效。');return E.getAddress(value);}
  const fields=[['maker','address'],['collection','address'],['tokenId','uint256'],['nonce','uint256'],['price','uint128'],['expiry','uint64'],['payoutRecipient','address'],['feeBps','uint16'],['feeEpoch','uint256'],['schemaVersion','uint16']];
  const batchFields=[['maker','address'],['merkleRoot','bytes32'],['batchNonce','uint256'],['expiry','uint64'],['payoutRecipient','address'],['feeBps','uint16'],['feeEpoch','uint256'],['schemaVersion','uint16']];
  const leafType='AskLeaf(address maker,address collection,uint256 tokenId,uint128 price,address payoutRecipient,uint16 feeBps,uint256 feeEpoch,uint256 batchNonce,uint256 leafIndex,uint16 schemaVersion)';
  function leafHash(a,index){return E.keccak256(E.keccak256(E.AbiCoder.defaultAbiCoder().encode(
    ['bytes32','address','address','uint256','uint128','address','uint16','uint256','uint256','uint256','uint16'],
    [E.id(leafType),a.maker,a.collection,a.tokenId,a.price,a.payoutRecipient,a.feeBps,a.feeEpoch,a.nonce,index,a.schemaVersion])));}
  function typed(a,b,venue){
    const batch=!!b;
    return {domain:{name:batch?'Firsto Circuit Batch Ask':'Firsto Circuit Signed Ask',version:batch?'1':'2',chainId:196,verifyingContract:venue},
      types:{[batch?'BatchAsk':'SignedAsk']:(batch?batchFields:fields).map(([name,type])=>({name,type}))},
      value:batch?{maker:a.maker,merkleRoot:b.merkleRoot,batchNonce:a.nonce,expiry:a.expiry,payoutRecipient:a.payoutRecipient,feeBps:a.feeBps,feeEpoch:a.feeEpoch,schemaVersion:a.schemaVersion}:a};
  }
  function normalize(x,family,now){
    ensure(['fab','rig'].includes(family)&&x?.chainId===196,'请选择 X Layer 的矿机订单。');
    const batch=x.kind==='circuit_batch_ask';ensure(batch||x.kind==='signed_ask','该 Firsto 订单暂不支持拼单。');
    const venue=address(x.exchange),version=batch?1:2;
    ensure(batch?[config.batch,config.previousBatch].some(a=>same(a,venue)):same(venue,config.signed),'Firsto 交易来源尚未核验。');
    ensure(String(x.schemaVersion)===String(version)&&(!x.paymentToken||same(x.paymentToken,E.ZeroAddress)),'Firsto 订单版本或付款币种不符。');
    const ask={maker:address(x.maker),collection:address(x.collection),tokenId:uint(x.tokenId,256),nonce:uint(batch?x.batchNonce:x.nonce,256),
      price:uint(x.priceWei,128),expiry:uint(x.expiry,64),payoutRecipient:address(x.payoutRecipient),feeBps:x.feeBps,feeEpoch:uint(x.feeEpoch,256),schemaVersion:version};
    ensure(same(ask.collection,config[family])&&BigInt(ask.price)>0n&&BigInt(ask.expiry)>BigInt(now)&&BigInt(ask.feeEpoch)>0n&&Number.isInteger(ask.feeBps)&&ask.feeBps>=0&&ask.feeBps<=200,'Firsto 矿机、有效期或费用已变化。');
    ensure(typeof x.signature==='string'&&/^0x(?:[\da-f]{2}){1,4096}$/i.test(x.signature),'Firsto 卖单签名不完整。');
    let proof=null,key;
    if(batch){
      ensure(hash(x.merkleRoot)&&Array.isArray(x.merkleProof)&&x.merkleProof.length<=64&&x.merkleProof.every(hash),'Firsto 订单证明不完整。');
      proof={merkleRoot:x.merkleRoot,leafIndex:uint(x.leafIndex,256),proof:[...x.merkleProof]};
      key=leafHash(ask,proof.leafIndex);let top=key;
      for(const sibling of proof.proof)top=E.keccak256(E.concat(BigInt(top)<BigInt(sibling)?[top,sibling]:[sibling,top]));
      ensure(same(top,proof.merkleRoot)&&same(key,x.leafHash),'Firsto 矿机与卖单证明不匹配。');
    }
    const t=typed(ask,proof,venue),signedHash=E.TypedDataEncoder.hash(t.domain,t.types,t.value);
    ensure(hash(batch?x.batchHash:x.askHash)&&same(signedHash,batch?x.batchHash:x.askHash),'Firsto 卖单签名内容不匹配。');
    const principal=BigInt(ask.price),firstoFee=principal*BigInt(ask.feeBps)/10000n,platformFee=principal/100n;
    const buyerCost=principal+firstoFee,target=buyerCost+platformFee;
    ensure(buyerCost<(1n<<96n),'Firsto 订单金额超出范围。');
    return {ask,batch:proof,venue,signature:x.signature,key:key||signedHash,signedHash,principal,firstoFee,platformFee,buyerCost,target};
  }
  const askArgs=a=>fields.map(([name])=>a[name]);
  const batchArgs=b=>[b.merkleRoot,b.leafIndex,[...b.proof]];
  const venueAbi=['function paused() view returns(bool)','function defaultTakerFeeBps() view returns(uint16)','function feeEpoch() view returns(uint256)',
    'function feeBpsAtEpoch(uint256) view returns(uint16)','function SIGNED_ASK_SCHEMA_VERSION() view returns(uint16)',
    'function isSignedAskNonceInvalidated(address,uint256) view returns(bool)','function isAskLeafInvalidated(address,uint256,uint256) view returns(bool)'];
  async function verify(n,reader,adapter){
    const call=async(to,abi,fn,args=[])=>{
      const i=new E.Interface(abi),result=i.decodeFunctionResult(fn,await reader.call('eth_call',[{to,data:i.encodeFunctionData(fn,args)}]));
      return result.length===1?result[0]:result;
    };
    const a=n.ask,v=n.venue;
    const expected=n.batch?(same(v,config.batch)?config.batchHash:config.previousBatchHash):config.proxyHash;
    async function protocol(){
      const code=await reader.call('eth_getCode',[v]);
      ensure(same(E.keccak256(code),expected),'Firsto 交易版本已更新，请稍后再试。');
      if(!n.batch){
      const slot='0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
      const impl='0x'+(await reader.call('eth_getStorageAt',[v,slot])).slice(-40);
      ensure(same(impl,config.implementation)&&same(E.keccak256(await reader.call('eth_getCode',[impl])),config.implementationHash),'Firsto 交易版本需要重新核验。');
      }
    }
    async function ownership(){
    const nft=['function ownerOf(uint256) view returns(address)','function getApproved(uint256) view returns(address)','function isApprovedForAll(address,address) view returns(bool)'];
    const [owner,approved,all,paused,valid]=await Promise.all([call(a.collection,nft,'ownerOf',[a.tokenId]),call(a.collection,nft,'getApproved',[a.tokenId]),
      call(a.collection,nft,'isApprovedForAll',[a.maker,v]),call(v,venueAbi,'paused'),call(adapter,['function eligible(address,uint256) view returns(bool)'],'eligible',[a.collection,a.tokenId])]);
    ensure(same(owner,a.maker)&&!paused&&valid&&(all||same(approved,v)),'矿机已售出、撤回或暂不符合拼单条件。');
    }
    async function fees(){
    if(n.batch){
      const [fee,epoch,invalid]=await Promise.all([call(v,venueAbi,'defaultTakerFeeBps'),call(v,venueAbi,'feeEpoch'),call(v,venueAbi,'isAskLeafInvalidated',[a.maker,a.nonce,n.batch.leafIndex])]);
      ensure(fee===BigInt(a.feeBps)&&epoch===BigInt(a.feeEpoch)&&!invalid,'Firsto 卖单已撤回或费用已更新。');
    }else{
      const [version,fee,invalid]=await Promise.all([call(v,venueAbi,'SIGNED_ASK_SCHEMA_VERSION'),call(v,venueAbi,'feeBpsAtEpoch',[a.feeEpoch]),call(v,venueAbi,'isSignedAskNonceInvalidated',[a.maker,a.nonce])]);
      ensure(version===2n&&fee===BigInt(a.feeBps)&&!invalid,'Firsto 卖单已撤回或费用已更新。');
    }
    }
    async function signature(){
    const signerCode=await reader.call('eth_getCode',[a.maker]);
    if(signerCode==='0x')ensure(same(E.recoverAddress(n.signedHash,n.signature),a.maker),'Firsto 卖单签名无效。');
    else ensure(same(await call(a.maker,['function isValidSignature(bytes32,bytes) view returns(bytes4)'],'isValidSignature',[n.signedHash,n.signature]),'0x1626ba7e'),'Firsto 卖单签名无效。');
    }
    if(reader.parallel)await Promise.all([protocol(),ownership(),fees(),signature()]);
    else{await protocol();await ownership();await fees();await signature();}
    return n;
  }
  return {config,same,ensure,normalize,typed,leafHash,askArgs,batchArgs,verify};
});
