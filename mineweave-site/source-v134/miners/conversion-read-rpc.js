(function(root){
 'use strict';
 // Conversion reads only. Wallet identity and every write stay on the wallet;
 // pending/latest nonce equality stays enforced in the original signing path.
 const URLS=Object.freeze(['https://bsc-dataseed.bnbchain.org','https://tapeout.net/rpc']);
 const FIXED=Object.freeze({LEDGER:'0xc52b3180ee65190b1a887c3e7dc1b7ee8087804f',TAPE:'0xb1024b89886b9a34aa4ff5f31c411d708b20a14c',BEHEMOTH:'0x1f5cb4aeae1807bf60c3b9c0d8adbcc14e91f12c'});
 const same=(a,b)=>String(a||'').toLowerCase()===String(b||'').toLowerCase(),uint=x=>typeof x==='string'&&/^[1-9]\d{0,77}$/.test(x)&&BigInt(x)<2n**256n;
 const need=(v,message='只读算力核验不一致，请重新核验。')=>{if(!v)throw Error(message);};
 const supportsRead=q=>['depositNative','depositShares','redeemNative','redeemShares'].includes(q?.action);
 function create({q,plan,artifacts,E,assets,fetch:fetcher=root.fetch?.bind(root),clock=Date.now}){
  need(supportsRead(q)&&q.chainId===56&&q.planHash===plan?.planHash&&q.artifactHash===plan?.artifactHash);
  need(Number.isSafeInteger(q.block)&&q.block>0&&/^0x[0-9a-f]{64}$/i.test(q.blockHash||'')&&uint(q.input?.id)&&typeof fetcher==='function');
  for(const [name,address]of Object.entries(FIXED))need(same(assets?.[name],address));
  const redeem=q.action.startsWith('redeem'),shares=q.action.endsWith('Shares'),pool=plan.addresses?.BscPooledH,inspector=plan.children?.inspector;
  need(E.isAddress(pool)&&E.isAddress(inspector)&&!same(pool,E.ZeroAddress)&&!same(inspector,E.ZeroAddress));
  if(shares)need(uint(q.input.quantity));else if(!redeem)need(['tapeOut','behemoth'].includes(q.input.collection));
  const ledger=new E.Interface(['function seriesInfo(uint256) view returns(address collection,uint256 tokenId,uint256 total,address creator,bool redeemed)','function balanceOf(address,uint256) view returns(uint256)']),pooled=new E.Interface(artifacts.BscPooledH.abi),source=new E.Interface(artifacts.BscHashrateSource.abi),blockTag=E.toQuantity(q.block),controllers=new Set(),until=clock()+11000;
  let live=true,sequence=0,current=0,ready,failover,series,inventory,redeemMiner;
  const active=()=>{need(live&&clock()<until,'只读核验已结束，请重新核验。');};
  const unavailable=()=>Object.assign(Error('只读节点连接暂不可用，请重新核验。'),{readUnavailable:true});
  async function rpc(index,method,params){
   active();need(['eth_chainId','eth_getBlockByNumber','eth_call','eth_getTransactionCount'].includes(method));
   const controller=new AbortController(),id=++sequence;controllers.add(controller);const timer=setTimeout(()=>controller.abort(),4000);
   try{
    let response;try{response=await fetcher(URLS[index],{method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',signal:controller.signal,body:JSON.stringify({jsonrpc:'2.0',id,method,params})});}catch{active();throw unavailable();}
    active();if(!response.ok)throw unavailable();let body;try{body=await response.json();}catch(e){active();if(controller.signal.aborted||['AbortError','TypeError'].includes(e?.name)||/(?:failed to fetch|network|socket|timeout)/i.test(String(e?.message||'')))throw unavailable();throw Error('只读节点响应未通过核验，请重新核验。');}
    active();need(body?.jsonrpc==='2.0'&&body.id===id&&!body.error&&Object.hasOwn(body,'result'),'只读节点响应未通过核验，请重新核验。');return body.result;
   }finally{clearTimeout(timer);controllers.delete(controller);}
  }
  async function probe(index){
   const [chain,block]=await Promise.all([rpc(index,'eth_chainId',[]),rpc(index,'eth_getBlockByNumber',[blockTag,false])]);active();
   need(chain==='0x38'&&same(block?.hash,q.blockHash)&&/^0x[0-9a-f]+$/i.test(block?.number||'')&&BigInt(block.number)===BigInt(q.block)&&/^0x[0-9a-f]+$/i.test(block?.timestamp||''));
   need(Math.abs(Math.floor(clock()/1000)-Number(BigInt(block.timestamp)))<=120,'核验区块已过期，请重新核验。');return index;
  }
  function start(){return ready||(ready=(async()=>{try{return current=await probe(0);}catch(e){if(!e.readUnavailable)throw e;return current=await probe(1);}})());}
  async function call(data){await start();let index=current;try{return await rpc(index,'eth_call',[data,blockTag]);}catch(e){if(!e.readUnavailable||index===1)throw e;if(!failover)failover=probe(1).then(n=>current=n);index=await failover;return rpc(index,'eth_call',[data,blockTag]);}}
  function validate(params){
   need(Array.isArray(params)&&params.length===2&&params[1]==='latest');const tx=params[0];need(tx&&Object.keys(tx).sort().join(',')==='data,to'&&/^0x(?:[0-9a-f]{2}){4,512}$/i.test(tx.data||''));
   const iface=same(tx.to,assets.LEDGER)?ledger:same(tx.to,pool)?pooled:same(tx.to,inspector)?source:null;need(iface);let decoded;try{decoded=iface.parseTransaction({data:tx.data});}catch{}need(decoded&&['view','pure'].includes(decoded.fragment.stateMutability)&&same(iface.encodeFunctionData(decoded.fragment,[...decoded.args]),tx.data));
   const args=decoded.args,name=decoded.name,id=BigInt(q.input.id);
   if(redeem){
    if(same(tx.to,pool))need(name==='miner'&&args[0]===id);
    else if(same(tx.to,assets.LEDGER))need(shares&&redeemMiner&&(name==='seriesInfo'&&args[0]===redeemMiner.tokenId||name==='balanceOf'&&same(args[0],pool)&&args[1]===redeemMiner.tokenId));
    else need(false);return{tx,iface,decoded};
   }
   if(same(tx.to,assets.LEDGER))need(shares&&(name==='seriesInfo'&&args[0]===id||name==='balanceOf'&&same(args[0],pool)&&args[1]===id));
   else if(same(tx.to,pool))need(shares&&(name==='legacyInventory'&&args[0]===id||name==='miner'&&inventory>0n&&args[0]===inventory));
   else{const collection=shares?series?.collection:q.input.collection==='tapeOut'?assets.TAPE:assets.BEHEMOTH,tokenId=shares?series?.tokenId:id;need(name==='inspect'&&[assets.TAPE,assets.BEHEMOTH].some(x=>same(x,collection))&&same(args[0],collection)&&args[1]===tokenId);}
   return{tx,iface,decoded};
  }
  async function nonces(account){active();need(E.isAddress(account)&&same(account,q.account)&&same(account,q.request?.from)&&same(account,q.input?.account)&&Number.isSafeInteger(q.request.nonce)&&q.request.nonce>=0);await start();const pair=async index=>Promise.all(['pending','latest'].map(tag=>rpc(index,'eth_getTransactionCount',[account,tag])));let values;try{values=await pair(current);}catch(e){if(!e.readUnavailable||current===1)throw e;if(!failover)failover=probe(1).then(n=>current=n);await failover;values=await pair(current);}active();need(values.every(x=>typeof x==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(x)),'账户交易序号未通过核验，本次未请求签名。');return values;}
  return Object.freeze({nonces,async request(request){active();need(request?.method==='eth_call');const {tx,iface,decoded}=validate(request.params),raw=await call({to:tx.to,data:tx.data});active();need(/^0x(?:[0-9a-f]{2})+$/i.test(raw||''));const result=iface.decodeFunctionResult(decoded.fragment,raw);if(redeem&&decoded.name==='miner'){const m=result[0];need(m.active===true&&m.writtenOff===false&&m.quarantined===false&&m.tokenId>0n&&m.power>0n&&(shares?same(m.collection,assets.LEDGER):[assets.TAPE,assets.BEHEMOTH].some(x=>same(x,m.collection))));redeemMiner=m;}if(decoded.name==='seriesInfo'){need(!result.redeemed&&result.total>=BigInt(q.input.quantity)&&result.tokenId>0n&&[assets.TAPE,assets.BEHEMOTH].some(x=>same(x,result.collection)));series=result;}if(decoded.name==='balanceOf'&&redeem)need(result[0]>=BigInt(q.input.quantity),'可兑换份数已变化，请重新选择。');if(decoded.name==='legacyInventory')inventory=result[0];return raw;},dispose(){live=false;for(const c of controllers)c.abort();controllers.clear();}});
 }
 async function noncePair(config){const{q,account,wallet}=config;need(config.E.isAddress(account)&&q?.chainId===56&&supportsRead(q)&&Number.isSafeInteger(q.request?.nonce)&&q.request.nonce>=0&&same(account,q.account)&&same(account,q.request.from)&&same(account,q.input?.account));const seen=[];let fault;
  for(const tag of ['pending','latest']){let timer;try{const value=await Promise.race([Promise.resolve().then(()=>wallet.request({method:'eth_getTransactionCount',params:[account,tag]})),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error('nonce read timeout'),{nonceTimeout:true})),1200);})]);need(typeof value==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(value),'账户交易序号未通过核验，本次未请求签名。');seen.push(value);}catch(e){if([4001,4100,4200,-32601].includes(Number(e?.code))||!e?.nonceTimeout&&!/(?:failed to fetch|fetch failed|load failed|network|timeout|socket)/i.test(String(e?.message||'')))throw e;fault=e;break;}finally{clearTimeout(timer);}}
  if(!fault)return seen;const reader=create(config);try{const values=await reader.nonces(account);need(seen.every((v,i)=>BigInt(v)===BigInt(values[i])),'钱包与节点交易序号不一致，请先检查原交易；本次未请求签名。');return values;}catch(e){if(e?.readUnavailable)throw Object.assign(Error('H_NONCE_READ_UNAVAILABLE'),{code:'H_NONCE_READ_UNAVAILABLE'});throw e;}finally{reader.dispose();}
 }
 async function redemptionRows(q,config){
  need(['redeemNative','redeemShares'].includes(q?.action));const reader=create({...config,q}),{E,plan,artifacts,assets}=config,shares=q.action==='redeemShares';
  try{const read=async(to,iface,method,args)=>iface.decodeFunctionResult(method,await reader.request({method:'eth_call',params:[{to,data:iface.encodeFunctionData(method,args)},'latest']})),p=new E.Interface(artifacts.BscPooledH.abi),m=(await read(plan.addresses.BscPooledH,p,'miner',[q.input.id]))[0];
   if(!shares){const name=same(m.collection,assets.TAPE)?'TapeOut':'Behemoth';return[{label:'本次取回整机',value:name+' #'+m.tokenId+' · 整机 1 台'}];}
   const l=new E.Interface(['function seriesInfo(uint256) view returns(address collection,uint256 tokenId,uint256 total,address creator,bool redeemed)','function balanceOf(address,uint256) view returns(uint256)']),[s]=await Promise.all([read(assets.LEDGER,l,'seriesInfo',[m.tokenId]),read(assets.LEDGER,l,'balanceOf',[plan.addresses.BscPooledH,m.tokenId])]),name=same(s.collection,assets.TAPE)?'TapeOut':'Behemoth';
   return[{label:'对应矿机份额',value:name+' #'+s.tokenId+' · 本次取回 '+q.input.quantity+' 份 / 整机共 '+s.total+' 份'}];
  }catch(e){if(e?.readUnavailable)throw Error('H_REDEMPTION_READ_UNAVAILABLE');throw e;}finally{reader.dispose();}
 }
 const api=Object.freeze({create,noncePair,supportsRead,redemptionRows,URLS});if(typeof module==='object'&&module.exports)module.exports=api;else root.HashpoolConversionRead=api;
})(typeof globalThis==='object'?globalThis:this);
