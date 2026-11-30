(function(root){
 'use strict';
 // Read-only transport for the unchanged spot proof validators. Never a signer.
 const URLS=Object.freeze(['https://bsc-dataseed.bnbchain.org','https://tapeout.net/rpc']);
 const same=(a,b)=>String(a||'').toLowerCase()===String(b||'').toLowerCase(),hex=x=>typeof x==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(x),hash=x=>typeof x==='string'&&/^0x[0-9a-f]{64}$/i.test(x),bytes=x=>typeof x==='string'&&/^0x(?:[0-9a-f]{2})*$/i.test(x);
 const need=(ok,message='SPOT_READ_SCOPE')=>{if(!ok)throw Error(message);},quantity=x=>hex(x)?BigInt(x):null;
 function create({q,account,wallet,E,C=root.HashpoolSpotCore,artifact,address,creation,hash:originalHash,historical=false,assertCurrent=()=>{},fetch:fetcher=root.fetch?.bind(root),clock=Date.now}){
  need(C&&E&&q?.schema==='h-spot-prepared-v1'&&q.chainId===56&&q.artifactHash===C.P.artifactHash&&E.isAddress(account)&&same(q.account,account)&&same(q.request?.from,account)&&q.request.chainId===56&&Number.isSafeInteger(q.request.nonce)&&q.request.nonce>=0&&typeof fetcher==='function');
  need(E.isAddress(address)&&!same(address,E.ZeroAddress)&&same(address,q.address)&&creation?.schema==='h-spot-registration-v1'&&same(creation.address,address)&&creation.artifactHash===C.P.artifactHash&&hash(creation.hash)&&hash(creation.blockHash)&&Number.isSafeInteger(creation.block)&&creation.block>=0&&Number.isSafeInteger(creation.nonce)&&creation.nonce>=0&&same(address,E.getCreateAddress({from:C.P.treasury,nonce:creation.nonce})));
  need(Number.isSafeInteger(q.block)&&q.block>=0&&hash(q.blockHash)&&hash(q.operationHash)&&artifact?.abi&&wallet&&typeof wallet.request==='function'&&(!originalHash||hash(originalHash))&&(!historical||!!originalHash));
  C.normalize(q.input);const snapshot=JSON.stringify(q),targets=[address,C.P.H,C.P.BEM];need(targets.some(a=>same(a,q.request.to))&&bytes(q.request.data)&&/^\d+$/.test(q.request.value)&&/^\d+$/.test(q.request.gasLimit)&&/^\d+$/.test(q.request.gasPrice)&&typeof assertCurrent==='function');assertCurrent();
  const market=new E.Interface(artifact.abi),token=new E.Interface(C.erc20),h=new E.Interface(C.hAbi),controllers=new Set(),until=clock()+15000;
  let live=true,current=0,ready,failover,sequence=0,nonceJob;
  const active=()=>{need(live&&clock()<until,'SPOT_READ_CLOSED');assertCurrent();need(JSON.stringify(q)===snapshot,'SPOT_READ_CONTEXT_CHANGED');},unavailable=()=>Object.assign(Error('SPOT_READ_UNAVAILABLE'),{readUnavailable:true});
  async function rpc(index,method,params){
   active();const controller=new AbortController(),id=++sequence;controllers.add(controller);let timer,abort;
   try{return await Promise.race([(async()=>{let response;try{response=await fetcher(URLS[index],{method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',signal:controller.signal,body:JSON.stringify({jsonrpc:'2.0',id,method,params})});}catch(e){active();throw unavailable();}active();if(!response.ok){if(response.status>=500||[408,429].includes(response.status)||response.status==null)throw unavailable();throw Error('SPOT_READ_RESPONSE');}let body;try{body=await response.json();}catch(e){active();if(controller.signal.aborted||e?.name==='AbortError'||e?.name==='TypeError'||/(?:failed to fetch|network|timeout|socket)/i.test(String(e?.message||'')))throw unavailable();throw Error('SPOT_READ_RESPONSE');}active();need(body?.jsonrpc==='2.0'&&body.id===id&&!body.error&&Object.hasOwn(body,'result'),'SPOT_READ_RESPONSE');return body.result;})(),new Promise((_,reject)=>{abort=()=>reject(live?unavailable():Error('SPOT_READ_CLOSED'));controller.signal.addEventListener('abort',abort,{once:true});timer=setTimeout(()=>controller.abort(),Math.max(1,Math.min(4000,until-clock())));})]);}
   finally{clearTimeout(timer);controller.signal.removeEventListener('abort',abort);controllers.delete(controller);}
  }
  const probe=async index=>{need(await rpc(index,'eth_chainId',[])==='0x38','SPOT_READ_CHAIN');return index;};
  const start=()=>ready||(ready=(async()=>{try{return current=await probe(0);}catch(e){if(!e.readUnavailable)throw e;return current=await probe(1);}})());
  async function read(method,params){await start();const index=current;try{return await rpc(index,method,params);}catch(e){if(!e.readUnavailable||index===1)throw e;failover||(failover=probe(1).then(n=>current=n));await failover;return rpc(current,method,params);}}
  const block=x=>x==='latest'||hex(x),only=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k));
  function simulation(tx){
   if(!only(tx,['from','to','data','value','gas','gasPrice','nonce','chainId','type']))return false;
   const r=q.request;if(!same(tx.from,account)||!same(tx.to,r.to)||!same(tx.data,r.data)||quantity(tx.value??'0x0')!==BigInt(r.value))return false;
   for(const [key,expected]of [['gas',r.gasLimit],['gasPrice',r.gasPrice],['nonce',r.nonce],['chainId',56],['type',0]])if(tx[key]!=null&&quantity(tx[key])!==BigInt(expected))return false;
   return true;
  }
  function view(tx){
   need(only(tx,['to','data','from','value'])&&targets.some(a=>same(a,tx.to))&&bytes(tx.data)&&(!tx.from||same(tx.from,account))&&(tx.value==null||quantity(tx.value)===0n));
   const iface=same(tx.to,address)?market:same(tx.to,C.P.H)?h:token;let d;try{d=iface.parseTransaction({data:tx.data});}catch{}need(d&&['view','pure'].includes(d.fragment.stateMutability)&&same(iface.encodeFunctionData(d.fragment,[...d.args]),tx.data));const a=d.args,n=d.name,i=q.input;
   if(!same(tx.to,address)){need(['balanceOf','allowance'].includes(n)?same(a[0],account)&&(n!=='allowance'||same(a[1],address)):same(tx.to,C.P.H)&&['paused','lossEpoch'].includes(n)&&a.length===0);}
   else if(n==='reservedH')need(i.action==='place'&&i.side==='sell'&&same(a[0],account));
   else if(n==='orders')need(i.action==='cancel'&&a[0]===BigInt(i.id)||i.action==='place'&&q.resolved?.hint!=null&&a[0]===BigInt(q.resolved.hint));
   else if(n==='credits')need(i.action==='withdraw'&&same(a[0],account)&&same(a[1],i.asset==='BEM'?C.P.BEM:E.ZeroAddress));
   else need(false);
  }
  async function nonces(){
   const seen=[];let fault;
   for(const tag of ['pending','latest']){active();let timer;try{const value=await Promise.race([Promise.resolve().then(()=>wallet.request({method:'eth_getTransactionCount',params:[account,tag]})),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error('nonce read timeout'),{nonceTimeout:true})),1200);})]);active();need(hex(value),'SPOT_READ_NONCE');seen.push(value);}catch(e){if([4001,4100,4200,-32601].includes(Number(e?.code))||!e?.nonceTimeout&&!/(?:failed to fetch|fetch failed|load failed|network|timeout|socket)/i.test(String(e?.message||'')))throw e;fault=e;break;}finally{clearTimeout(timer);}}
   if(!fault)return seen;const values=await Promise.all(['pending','latest'].map(tag=>read('eth_getTransactionCount',[account,tag])));active();need(values.every(hex),'SPOT_READ_NONCE');need(seen.every((v,i)=>BigInt(v)===BigInt(values[i])),'SPOT_WALLET_NONCE_CONFLICT');return values;
  }
  return Object.freeze({async request(request){
   active();need(only(request,['method','params'])&&typeof request.method==='string');const m=request.method,p=request.params??[];need(Array.isArray(p));
   if(m==='eth_chainId'){need(p.length===0);await start();return'0x38';}
   if(m==='eth_blockNumber')need(p.length===0);
   else if(m==='eth_getBlockByNumber')need(p.length===2&&block(p[0])&&p[1]===false);
   else if(m==='eth_getTransactionByHash'||m==='eth_getTransactionReceipt')need(p.length===1&&hash(p[0])&&(same(p[0],creation.hash)||!!originalHash&&same(p[0],originalHash)));
   else if(m==='eth_getCode')need(p.length===2&&targets.some(a=>same(a,p[0]))&&block(p[1]));
   else if(m==='eth_getBalance')need(p.length===2&&same(p[0],account)&&block(p[1]));
   else if(m==='eth_getTransactionCount'){need(p.length===2&&same(p[0],account)&&(p[1]==='pending'||block(p[1])));if(['pending','latest'].includes(p[1])){nonceJob||(nonceJob=nonces());return(await nonceJob)[p[1]==='pending'?0:1];}}
   else if(m==='eth_estimateGas')need(p.length===1&&simulation(p[0]));
   else if(m==='eth_call'){need(p.length===2&&block(p[1]));if(!simulation(p[0]))view(p[0]);}
   else need(false,'SPOT_READ_METHOD');
   const value=await read(m,p);active();if(['eth_blockNumber','eth_getBalance','eth_getTransactionCount','eth_estimateGas'].includes(m))need(hex(value),'SPOT_READ_RESPONSE');if(['eth_call','eth_getCode'].includes(m))need(bytes(value),'SPOT_READ_RESPONSE');return value;
  },dispose(){live=false;for(const c of controllers)c.abort();controllers.clear();}});
 }
 const api=Object.freeze({create,URLS});if(typeof module==='object'&&module.exports)module.exports=api;else root.HashpoolSpotRead=api;
})(typeof globalThis==='object'?globalThis:this);
