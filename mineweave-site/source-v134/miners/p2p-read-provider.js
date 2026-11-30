(function(root){
 'use strict';
 // One read transport for desktop and mobile. It never requests a signature,
 // broadcasts a transaction, changes a wallet, or accepts a caller-selected RPC.
 const URLS=Object.freeze(['https://bsc-dataseed.bnbchain.org','https://tapeout.net/rpc']);
 const FIXED=Object.freeze({pool:'0x4260bA447d00107d543492Fa99640c001Da83Bb6',lending:'0x48dd7012b8DFB8040650b315bFD18431f98B0F30',root:'0x9F58375CE8Cc3C16bB941238113ffcf5176c9b14',adapter:'0x27FAA351164Ea2BE5Ee1c3124C4EFdBb995c5875',source:'0x2FE39379441B5856870e7CCb7624415dcE5f838B',ledger:'0xc52b3180EE65190B1A887C3E7dc1b7ee8087804f',tapeOut:'0xb1024b89886B9a34Aa4ff5F31C411D708b20a14C',behemoth:'0x1F5Cb4aeaE1807Bf60c3b9C0D8aDBCC14e91f12C',BEM:'0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a',USDT:'0x55d398326f99059fF775485246999027B3197955',mining:'0x7E2E0DC66a3bD9103E69b766afA62d9f7b697b46',implementation:'0xa3DBe873DA37cD4e4a13c7cEf23a7dB6Ca60f898',slot:'0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc'});
 const ACTIONS=Object.freeze(['requestLoan','createOffer','takeOffer','fundLoan','repay','renew','addCollateral','withdrawPartial','withdrawCollateral','claimCollateralIncome','foreclose','observeRisk','priceDelivery','cancelRequest','cancelOffer','withdrawFundingExcess','withdrawLending']);
 const same=(a,b)=>String(a||'').toLowerCase()===String(b||'').toLowerCase(),hex=x=>typeof x==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(x),hash=x=>typeof x==='string'&&/^0x[0-9a-f]{64}$/i.test(x),bytes=x=>typeof x==='string'&&/^0x(?:[0-9a-f]{2})*$/i.test(x),uint=x=>typeof x==='string'&&/^(?:0|[1-9]\d{0,77})$/.test(x)&&BigInt(x)<2n**256n;
 const need=(v,m='P2P_READ_SCOPE')=>{if(!v)throw Error(m);},only=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k)),quantity=x=>hex(x)?BigInt(x):null;
 const supports=q=>['h-production-prepared-v1','miner-collateral-prepared-v1'].includes(q?.schema)&&ACTIONS.includes(q.action);
 function create({q,account,wallet,E,plan,artifacts,minerArtifacts,HCore=root.HashpoolNextCore,MCore=root.MinerCollateralCore,assertCurrent=()=>{},hash:originalHash,historical=false,fetch:fetcher=root.fetch?.bind(root),clock=Date.now}){
  const miner=q?.schema==='miner-collateral-prepared-v1',P=MCore?.P,a=q?.request,input=q?.input;
  need(supports(q)&&E&&wallet&&typeof wallet.request==='function'&&typeof fetcher==='function'&&typeof assertCurrent==='function'&&E.isAddress(account)&&same(q.account,account)&&same(a?.from,account)&&same(input?.account,account)&&q.action===input.action&&a.chainId===56&&Number.isSafeInteger(a.nonce)&&a.nonce>=0&&['approval','execute'].includes(q.stage)&&a.value==='0'&&uint(a.gasLimit)&&uint(a.gasPrice)&&bytes(a.data)&&E.isAddress(a.to));
  need(Number.isSafeInteger(q.block)&&q.block>0&&hash(q.blockHash)&&(!originalHash||hash(originalHash))&&(!historical||!!originalHash));
  if(miner){need(P&&minerArtifacts&&q.planHash===P.planHash&&q.artifactHash===P.artifactHash&&input.module==='miner'&&Object.hasOwn(MCore.methods,q.action));for(const k of ['root','adapter','source','ledger','tapeOut','behemoth','BEM','USDT','mining','implementation','slot'])need(same(P[k],FIXED[k]));}
  else need(q.chainId===56&&HCore&&plan&&artifacts&&q.planHash===plan.planHash&&q.artifactHash===plan.artifactHash&&same(plan.addresses?.BscPooledH,FIXED.pool)&&same(plan.addresses?.PolicyP2PLending,FIXED.lending));
  const lending=miner?FIXED.root:FIXED.lending,main=new E.Interface((miner?minerArtifacts.MinerCollateralLending:artifacts.PolicyP2PLending).abi),pool=new E.Interface(artifacts?.BscPooledH?.abi||['function epochClaimable(address,uint256) view returns(uint256)','function paused() view returns(bool)','function lossEpoch() view returns(uint256)']);
  const token=new E.Interface(['function balanceOf(address) view returns(uint256)','function allowance(address,address) view returns(uint256)']),nft=miner?new E.Interface(MCore.nft):null,ledger=miner?new E.Interface([...MCore.shares,...MCore.seriesAbi]):null,adapter=miner?new E.Interface(minerArtifacts.BscMinerCollateralAdapter.abi):null;
  const fixedCodes=miner?[lending,FIXED.adapter,FIXED.source,FIXED.mining,FIXED.implementation,FIXED.ledger,FIXED.tapeOut,FIXED.behemoth,FIXED.BEM,FIXED.USDT,E.getCreateAddress({from:lending,nonce:1}),E.getCreateAddress({from:lending,nonce:2})]:[lending,FIXED.pool,FIXED.BEM,FIXED.USDT];
  const snapshot=JSON.stringify(q),controllers=new Set(),until=clock()+25000;let live=true,sequence=0,current=0,ready,failover,nonceJob,terms=null,vault=null;
  if(miner&&['requestLoan','createOffer'].includes(q.action))terms={kind:input.collateral==='MINER'?0:input.collateral==='SHARES'?1:-1,collection:input.collateral==='SHARES'?FIXED.ledger:FIXED[input.collection],tokenId:input.tokenId,quantity:input.quantity};
  const active=()=>{need(live&&clock()<until,'P2P_READ_CLOSED');assertCurrent();need(JSON.stringify(q)===snapshot,'P2P_READ_CONTEXT_CHANGED');},unavailable=()=>Object.assign(Error('P2P_READ_UNAVAILABLE'),{readUnavailable:true});active();
  async function rpc(index,method,params){
   active();const controller=new AbortController(),id=++sequence;controllers.add(controller);let timer,abort;
   try{return await Promise.race([(async()=>{let response;try{response=await fetcher(URLS[index],{method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',signal:controller.signal,body:JSON.stringify({jsonrpc:'2.0',id,method,params})});}catch{active();throw unavailable();}active();if(!response.ok){if(response.status>=500||[408,429].includes(response.status)||response.status==null)throw unavailable();throw Error('P2P_READ_RESPONSE');}let body;try{body=await response.json();}catch(e){active();if(controller.signal.aborted||['AbortError','TypeError'].includes(e?.name)||/(?:failed to fetch|network|timeout|socket)/i.test(String(e?.message||'')))throw unavailable();throw Error('P2P_READ_RESPONSE');}active();need(body?.jsonrpc==='2.0'&&body.id===id&&!body.error&&Object.hasOwn(body,'result'),'P2P_READ_RESPONSE');return body.result;})(),new Promise((_,reject)=>{abort=()=>reject(live?unavailable():Error('P2P_READ_CLOSED'));controller.signal.addEventListener('abort',abort,{once:true});timer=setTimeout(()=>controller.abort(),Math.max(1,Math.min(4000,until-clock())));})]);}
   finally{clearTimeout(timer);controller.signal.removeEventListener('abort',abort);controllers.delete(controller);}
  }
  async function probe(index){const chain=await rpc(index,'eth_chainId',[]);need(chain==='0x38','P2P_READ_CHAIN');const b=await rpc(index,'eth_getBlockByNumber',[E.toQuantity(q.block),false]);need(b&&same(b.hash,q.blockHash)&&hex(b.number)&&BigInt(b.number)===BigInt(q.block)&&hex(b.timestamp),'P2P_READ_BLOCK');if(!historical)need(Math.abs(Math.floor(clock()/1000)-Number(BigInt(b.timestamp)))<=120,'P2P_READ_BLOCK_STALE');return index;}
  const start=()=>ready||(ready=(async()=>{try{return current=await probe(0);}catch(e){if(!e.readUnavailable)throw e;return current=await probe(1);}})());
  async function read(method,params){await start();active();const index=current;try{return await rpc(index,method,params);}catch(e){if(!e.readUnavailable||index===1)throw e;failover||(failover=probe(1).then(n=>current=n));await failover;return rpc(current,method,params);}}
  const block=x=>x==='latest'||hex(x),id=x=>uint(input.id)&&BigInt(x)===BigInt(input.id),mine=x=>same(x,account),official=x=>[FIXED.tapeOut,FIXED.behemoth].some(y=>same(x,y));
  function asset(t){return t&&(Number(t.kind)===0?official(t.collection)&&BigInt(t.quantity)===1n:Number(t.kind)===1&&same(t.collection,FIXED.ledger)&&BigInt(t.quantity)>0n&&BigInt(t.quantity)<=20n)&&BigInt(t.tokenId)>0n;}
  function simulation(tx){if(!only(tx,['from','to','data','value','gas','gasPrice','nonce','chainId','type'])||!mine(tx.from)||!same(tx.to,a.to)||!same(tx.data,a.data)||quantity(tx.value??'0x0')!==0n)return false;if(!fixedCodes.some(x=>same(x,tx.to))&&!same(vault,tx.to))return false;for(const [k,v]of[['gas',a.gasLimit],['gasPrice',a.gasPrice],['nonce',a.nonce],['chainId',56],['type',0]])if(tx[k]!=null&&quantity(tx[k])!==BigInt(v))return false;return true;}
  function view(tx){
   need(only(tx,['to','data','from','value'])&&bytes(tx.data)&&(!tx.from||mine(tx.from))&&(tx.value==null||quantity(tx.value)===0n));let iface;
   if(same(tx.to,lending))iface=main;else if([FIXED.BEM,FIXED.USDT].some(x=>same(x,tx.to)))iface=token;else if(!miner&&same(tx.to,FIXED.pool))iface=pool;else if(miner&&same(tx.to,FIXED.adapter))iface=adapter;else if(miner&&same(tx.to,FIXED.ledger))iface=ledger;else if(miner&&official(tx.to))iface=nft;need(iface);
   let d;try{d=iface.parseTransaction({data:tx.data});}catch{}need(d&&['view','pure'].includes(d.fragment.stateMutability)&&same(iface.encodeFunctionData(d.fragment,[...d.args]),tx.data));const n=d.name,v=d.args;
   if(same(tx.to,lending)){
    if(n==='loan')need(id(v[0])&&!['requestLoan','createOffer','takeOffer','cancelOffer','withdrawFundingExcess','withdrawLending'].includes(q.action));
    else if(n==='offer')need(id(v[0])&&['takeOffer','cancelOffer','withdrawFundingExcess'].includes(q.action));
    else if(n==='collateralNow')need(!miner&&id(v[0])&&!['requestLoan','createOffer','takeOffer','cancelOffer','withdrawFundingExcess','withdrawLending'].includes(q.action));
    else if(n==='proceeds')need(q.action==='withdrawLending'&&mine(v[0])&&same(v[1],FIXED[input.asset])&&['BEM','USDT'].includes(input.asset));else need(false);
   }else if([FIXED.BEM,FIXED.USDT].some(x=>same(x,tx.to))){need(n==='balanceOf'&&mine(v[0])||n==='allowance'&&mine(v[0])&&same(v[1],lending));}
   else if(!miner&&same(tx.to,FIXED.pool)){
    if(n==='balanceOf')need(mine(v[0]));else if(n==='allowance')need(mine(v[0])&&same(v[1],lending));else if(['paused','lossEpoch'].includes(n))need(v.length===0);else if(n==='epochClaimable')need(q.action==='claimCollateralIncome'&&vault&&same(v[0],vault)&&input.ids?.map(String).includes(String(v[1])));else need(false);
   }else if(miner&&same(tx.to,FIXED.adapter))need(n==='inspect'&&asset(terms)&&BigInt(v[0])===BigInt(terms.kind)&&same(v[1],terms.collection)&&BigInt(v[2])===BigInt(terms.tokenId)&&BigInt(v[3])===BigInt(terms.quantity));
   else if(miner&&same(tx.to,FIXED.ledger)){need(asset(terms)&&Number(terms.kind)===1);if(n==='seriesInfo')need(BigInt(v[0])===BigInt(terms.tokenId));else if(n==='balanceOf')need(mine(v[0])&&BigInt(v[1])===BigInt(terms.tokenId));else need(n==='isApprovedForAll'&&mine(v[0])&&same(v[1],lending));}
   else{need(miner&&asset(terms)&&Number(terms.kind)===0&&same(tx.to,terms.collection));if(['ownerOf','getApproved'].includes(n))need(BigInt(v[0])===BigInt(terms.tokenId));else need(n==='isApprovedForAll'&&mine(v[0])&&same(v[1],lending));}
   return{iface,d};
  }
  function observe(decoded,raw){if(!decoded||!['loan','offer'].includes(decoded.d.name))return;const l=decoded.iface.decodeFunctionResult(decoded.d.name,raw)[0];if(miner){if(asset(l.terms))terms=l.terms;if(q.action==='claimCollateralIncome'&&decoded.d.name==='loan'&&same(l.borrower,account)&&asset(l.terms)&&same(l.vault,a.to)&&E.isAddress(l.vault)&&!same(l.vault,E.ZeroAddress))vault=l.vault;}
   else if(q.action==='claimCollateralIncome'&&decoded.d.name==='loan'&&same(l.borrower,account)&&same(l.terms.collateralToken,FIXED.pool)&&same(l.vault,a.to)&&E.isAddress(l.vault)&&!same(l.vault,E.ZeroAddress))vault=l.vault;
  }
  async function nonces(){
   // Some EIP-1193 wallets return a decimal/safe integer or padded hex. Only
   // unambiguous primitive integers qualify, and non-standard encodings must
   // agree with both fixed-RPC nonces before the unchanged signing guard runs.
   const normalize=v=>{let n;try{if(typeof v==='number'&&Number.isSafeInteger(v)&&v>=0)n=BigInt(v);else if(typeof v==='bigint')n=v;else if(typeof v==='string'&&(/^[0-9]{1,16}$/.test(v)||/^0x[0-9a-f]{1,64}$/i.test(v)))n=BigInt(v);}catch{}need(n!==undefined&&n>=0n&&n<=BigInt(Number.MAX_SAFE_INTEGER),'P2P_READ_NONCE');return'0x'+n.toString(16);};
   const seen=[];let fault,crossCheck=false;
   for(const tag of ['pending','latest']){active();let timer;try{const value=await Promise.race([Promise.resolve().then(()=>{active();return wallet.request({method:'eth_getTransactionCount',params:[account,tag]});}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error('nonce read timeout'),{nonceTimeout:true})),1200);})]);active();seen.push(normalize(value));crossCheck||=!hex(value);}catch(e){if([4001,4100,4200,-32601].includes(Number(e?.code))||!e?.nonceTimeout&&!/(?:failed to fetch|fetch failed|load failed|network|timeout|socket)/i.test(String(e?.message||'')))throw e;fault=e;break;}finally{clearTimeout(timer);}}
   if(!fault&&!crossCheck)return seen;const values=await Promise.all(['pending','latest'].map(tag=>read('eth_getTransactionCount',[account,tag])));active();need(values.every(hex),'P2P_READ_NONCE');need(seen.every((v,i)=>BigInt(v)===BigInt(values[i])),'P2P_WALLET_NONCE_CONFLICT');return values;
  }
  const noncePair=()=>nonceJob||(nonceJob=nonces());
  return Object.freeze({async request(request){
   active();need(only(request,['method','params'])&&typeof request.method==='string');const m=request.method,p=request.params??[];need(Array.isArray(p));let decoded;
   if(m==='eth_chainId'){need(p.length===0);await start();active();return'0x38';}
   if(m==='eth_blockNumber')need(p.length===0);
   else if(m==='eth_getBlockByNumber')need(p.length===2&&block(p[0])&&p[1]===false);
   else if(m==='eth_getTransactionByHash'||m==='eth_getTransactionReceipt')need(p.length===1&&originalHash&&same(p[0],originalHash));
   else if(m==='eth_getCode')need(p.length===2&&(fixedCodes.some(x=>same(x,p[0]))||vault&&same(vault,p[0]))&&block(p[1]));
   else if(m==='eth_getStorageAt')need(miner&&p.length===3&&same(p[0],FIXED.mining)&&same(p[1],FIXED.slot)&&block(p[2]));
   else if(m==='eth_getBalance')need(p.length===2&&mine(p[0])&&block(p[1]));
   else if(m==='eth_getTransactionCount'){need(p.length===2&&mine(p[0])&&(p[1]==='pending'||block(p[1])));if(['pending','latest'].includes(p[1])){const values=await noncePair();active();return values[p[1]==='pending'?0:1];}need(historical);}
   else if(m==='eth_estimateGas')need(p.length===1&&simulation(p[0]));
   else if(m==='eth_call'){need(p.length===2&&block(p[1]));if(!simulation(p[0]))decoded=view(p[0]);}
   else need(false,'P2P_READ_METHOD');
   const value=await read(m,p);active();if(['eth_blockNumber','eth_getBalance','eth_getTransactionCount','eth_estimateGas'].includes(m))need(hex(value),'P2P_READ_RESPONSE');if(['eth_call','eth_getCode'].includes(m))need(bytes(value),'P2P_READ_RESPONSE');if(m==='eth_getStorageAt')need(hash(value),'P2P_READ_RESPONSE');if(m==='eth_call')observe(decoded,value);return value;
  },nonces:noncePair,dispose(){live=false;for(const c of controllers)c.abort();controllers.clear();}});
 }
 const api=Object.freeze({supports,create,URLS,FIXED,ACTIONS});if(typeof module==='object'&&module.exports)module.exports=api;else root.HashpoolP2PRead=api;
})(typeof globalThis==='object'?globalThis:this);
