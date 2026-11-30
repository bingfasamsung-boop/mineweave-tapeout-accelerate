'use strict';
// Official BSC whole-miner integration. Pure helpers; no signer or approvals.
(function(root){
  const ADDRESS=/^0x[0-9a-f]{40}$/i,HASH=/^0x[0-9a-f]{64}$/i,UINT=/^(?:0|[1-9][0-9]*)$/;
  const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&ADDRESS.test(a)&&ADDRESS.test(b)&&a.toLowerCase()===b.toLowerCase();
  const atomic=x=>{if(typeof x!=='string'||!UINT.test(x)||BigInt(x)>=(1n<<256n))throw Error('官方矿机数量未核验');return BigInt(x);};
  const minerTuple='tuple(address circuits,uint64 circuitId,uint32 taskId,uint32 gateCount,uint32 stateCount,uint32 depth,uint64 area,uint32 mult,uint64 since,uint8 status,address registrant,uint32 nandBurn,uint32 latchBurn,uint64 bstar,uint64 bonus,bool optimal,uint64 commitBlock,uint64 firstUnusedId,uint64 stopBlock,uint128 verifWeight,uint128 unverWeight,uint256 debt)';
  const abi=Object.freeze(['function minerKey(address,uint256) pure returns(bytes32)','function getMiner(bytes32) view returns('+minerTuple+')','function claim(bytes32 key)','function currentRate() view returns(uint256)','function totalVerifWeight() view returns(uint256)','function totalUnverWeight() view returns(uint256)','function paused() view returns(bool)','event Claimed(bytes32 indexed key,address indexed to,uint256 amount)']);
  const pins=Object.freeze({mining:Object.freeze({codeHash:'0xed6b710a769987f50494d713f278817992e3266e45898a990be878efc2fcbbce',implementation:'0xa3DBe873DA37cD4e4a13c7cEf23a7dB6Ca60f898',implementationCodeHash:'0x63b1124d3448fdeb28b163c52142e15a7a464d7ae7d817e51f6c242b62424479'}),lens:Object.freeze({codeHash:'0x35fce662c1c6d6d20139e36e99791677a9f87936b0823a2fad4fd59f462bf5cc',implementation:'0x0000000000000000000000000000000000000000'})});
  function daily(miner,stats){
    if(!miner||!stats||!Number.isSafeInteger(miner.status)||miner.status<0||typeof stats.paused!=='boolean')throw Error('日产参数未核验');
    const rate=atomic(stats.rate),tv=atomic(stats.tv),tu=atomic(stats.tu),vw=atomic(miner.verifWeight),uw=atomic(miner.unverWeight);
    if(vw>tv||uw>tu)throw Error('矿机与全网权重不一致');
    if(stats.paused||miner.status!==1)return '0';
    // Official client Wm: 1% unverified bucket, scaled per-second estimate.
    const scale=1000000n,unverified=rate*100n/10000n;
    const micro=(vw>0n?(rate-unverified)*vw*scale/tv:0n)+(uw>0n?unverified*uw*scale/tu:0n);
    return String(micro*86400n/scale);
  }
  function validateQuote(q,ctx){
    if(q?.schema!=='whole-miner-claim-v1'||q.chainId!==56||ctx.chain!==56||q.readOnly!==true||q.approvalRequired!==false||!same(q.wallet,ctx.account)||!same(q.owner,ctx.account)||!same(q.collection,ctx.collection)||q.tokenId!==ctx.tokenId||![ctx.protocol.tapeOut,ctx.protocol.behemoth].some(a=>same(q.collection,a))||!same(q.miningAddress,ctx.protocol.mining)||!same(q.bemAddress,ctx.protocol.bem)||q.minerKey!==ctx.key||!HASH.test(q.minerKey)||!Number.isSafeInteger(q.block)||q.block<0||!HASH.test(q.blockHash)||!Number.isSafeInteger(q.confirmations)||q.confirmations<12||q.activeSeries!=='0'||!same(q.transaction?.to,ctx.protocol.mining)||!same(q.transaction?.from,ctx.account)||q.transaction.data!==ctx.claimData||q.transaction.value!=='0'||q.miningImplementation?.toLowerCase()!==pins.mining.implementation.toLowerCase()||q.miningImplementationCodeHash!==pins.mining.implementationCodeHash||q.pendingBem===null||atomic(q.pendingBem)<=0n)throw Error('整机领取预览未通过核验，请刷新重试');
    if(q.dailyBem!==null)atomic(q.dailyBem);return q;
  }
  function claimSummary(result,metadata,context,crypto){
    if(metadata?.kind!=='whole-harvest')return null;
    const unknown={success:false,title:'整机收取结果待核验',message:'到账数量暂未核验，请查看原交易，不要重复收取。',tone:'orange',amount:null,warning:'',action:'#my'};
    if(result?.status===0)return {...unknown,title:'收取未成功',message:'链上交易已回滚，已消耗的 Gas 不会退回。'};
    if(!result?.confirmed||context?.chain!==56||!same(context.miningAddress,'0x7E2E0DC66a3bD9103E69b766afA62d9f7b697b46')||!same(context.bemAddress,'0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a')||!same(result.transactionFrom,context.account)||!same(result.transactionTo,context.miningAddress)||!HASH.test(metadata.minerKey)||!UINT.test(metadata.tokenId)||!same(metadata.collection,metadata.collection)||!['TapeOut','Behemoth'].includes(metadata.minerName)||!Array.isArray(result.officialClaims)||!Array.isArray(result.bemTransfers))return unknown;
    try{if(!crypto||crypto.solidityPackedKeccak256(['address','uint256'],[metadata.collection,metadata.tokenId])!==metadata.minerKey||!same(metadata.collection,metadata.minerName==='TapeOut'?'0xb1024b89886B9a34Aa4ff5F31C411D708b20a14C':'0x1F5Cb4aeaE1807Bf60c3b9C0D8aDBCC14e91f12C'))return unknown;}catch{return unknown;}const claims=result.officialClaims.filter(e=>same(e.emitter,context.miningAddress));
    if(claims.length!==1||claims[0].key!==metadata.minerKey||!same(claims[0].to,context.account))return unknown;
    let amount;try{amount=atomic(claims[0].amount);}catch{return unknown;}
    const transfers=result.bemTransfers.filter(t=>same(t.emitter,context.bemAddress)&&same(t.to,context.account)&&same(t.from,'0x0000000000000000000000000000000000000000'));
    let total;try{total=transfers.reduce((n,t)=>n+atomic(t.amount),0n);}catch{return unknown;}
    if(!transfers.length||total!==amount||amount===0n)return unknown;
    const fraction=(amount%100000000n).toString().padStart(8,'0').replace(/0+$/,''),units=String(amount/100000000n)+(fraction?'.'+fraction:'');
    return {success:true,title:'整机收取成功',message:metadata.minerName+' #'+metadata.tokenId+'：你已收到 '+units+' BEM。',tone:'green',amount:units,warning:'',action:'#my'};
  }
  const api={abi,pins,daily,validateQuote,claimSummary};if(typeof module==='object'&&module.exports)module.exports=api;else root.WholeMiner=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
