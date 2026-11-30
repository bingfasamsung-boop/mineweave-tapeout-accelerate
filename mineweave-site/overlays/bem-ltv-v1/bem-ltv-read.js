(function(root){
 'use strict';
 // Lightweight form estimate only. Final preparation repeats all contract checks.
 // No wallet provider, signatures, arbitrary address, RPC URL or transaction API.
 const URLS=Object.freeze(['https://bsc-dataseed.bnbchain.org','https://tapeout.net/rpc']);
 const ORACLE='0xEECcf577a948E385466b38ab199Dbd4BbD0f4BbC',LENDING='0x48dd7012b8DFB8040650b315bFD18431f98B0F30';
 const ABI=Object.freeze({oracle:['function quote(uint256 amount) view returns(uint256 value,uint64 observedAt)'],lending:['function admissionOracle() view returns(address)','function riskOracle() view returns(address)','function INITIAL_BPS() view returns(uint256)','function maximumBemPrincipal() view returns(uint256)','function riskValues(uint256 amount) view returns(uint256 minimumValue,uint256 maximumValue)']});
 const same=(a,b)=>String(a||'').toLowerCase()===String(b||'').toLowerCase(),hex=x=>typeof x==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(x),hash=x=>typeof x==='string'&&/^0x[0-9a-f]{64}$/i.test(x),bytes=x=>typeof x==='string'&&/^0x(?:[0-9a-f]{2})*$/i.test(x);
 const need=(v,m='BEM_LTV_READ_RESPONSE')=>{if(!v)throw Error(m);},network=e=>['AbortError','TypeError'].includes(e?.name)||/(?:failed to fetch|fetch failed|load failed|network|timeout|socket|connection)/i.test(String(e?.message||''));
 function create({E,assertCurrent=()=>{},fetch:fetcher=root.fetch?.bind(root),clock=Date.now}){
  need(E&&typeof E.Interface==='function'&&typeof fetcher==='function'&&typeof assertCurrent==='function','BEM_LTV_READ_CONTEXT');
  const oracle=new E.Interface(ABI.oracle),lending=new E.Interface(ABI.lending),controllers=new Set(),cache=new Map(),until=clock()+20000;
  let live=true,sequence=0,index=0,ready,setup,failover,anchor,cap;
  const active=()=>{need(live&&clock()<until,'BEM_LTV_READ_CLOSED');assertCurrent();},unavailable=()=>Object.assign(Error('BEM_LTV_READ_UNAVAILABLE'),{readUnavailable:true});active();
  async function rpc(node,method,params){
   active();need(['eth_chainId','eth_getBlockByNumber','eth_call'].includes(method),'BEM_LTV_READ_METHOD');
   const controller=new AbortController(),id=++sequence;controllers.add(controller);let timer,abort;
   try{return await Promise.race([(async()=>{let response;try{response=await fetcher(URLS[node],{method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',signal:controller.signal,body:JSON.stringify({jsonrpc:'2.0',id,method,params})});}catch(e){active();if(network(e))throw unavailable();throw Error('BEM_LTV_READ_RESPONSE');}active();if(!response.ok){if(response.status>=500||[408,429].includes(response.status)||response.status==null)throw unavailable();throw Error('BEM_LTV_READ_RESPONSE');}let body;try{body=await response.json();}catch(e){active();if(controller.signal.aborted||network(e))throw unavailable();throw Error('BEM_LTV_READ_RESPONSE');}active();need(body?.jsonrpc==='2.0'&&body.id===id&&!body.error&&Object.hasOwn(body,'result'));return body.result;})(),new Promise((_,reject)=>{abort=()=>reject(live?unavailable():Error('BEM_LTV_READ_CLOSED'));controller.signal.addEventListener('abort',abort,{once:true});timer=setTimeout(()=>controller.abort(),Math.max(1,Math.min(4000,until-clock())));})]);}
   finally{clearTimeout(timer);controller.signal.removeEventListener('abort',abort);controllers.delete(controller);}
  }
  function block(b){need(b&&hash(b.hash)&&hex(b.number)&&hex(b.timestamp),'BEM_LTV_READ_BLOCK');const at=BigInt(b.timestamp),now=BigInt(Math.floor(clock()/1000));need(at>0n&&at<=now+15n&&now-at<=120n,'BEM_LTV_READ_STALE');if(anchor)need(same(b.hash,anchor.hash)&&BigInt(b.number)===anchor.number&&at===anchor.timestamp,'BEM_LTV_READ_REORG');else{need(BigInt(b.number)<=BigInt(Number.MAX_SAFE_INTEGER),'BEM_LTV_READ_BLOCK');anchor={hash:b.hash,number:BigInt(b.number),timestamp:at,tag:b.number};}}
  async function probe(node){need(await rpc(node,'eth_chainId',[])==='0x38','BEM_LTV_READ_CHAIN');block(await rpc(node,'eth_getBlockByNumber',[anchor?.tag||'latest',false]));return node;}
  const start=()=>ready||(ready=(async()=>{try{return index=await probe(0);}catch(e){if(!e.readUnavailable)throw e;return index=await probe(1);}})());
  async function read(method,params){await start();active();const used=index;try{return await rpc(used,method,params);}catch(e){if(!e.readUnavailable||used===1)throw e;failover||(failover=probe(1).then(n=>index=n));await failover;return rpc(index,method,params);}}
  async function call(target,iface,name,args=[]){
   active();const allowed=target===ORACLE&&iface===oracle&&name==='quote'&&args.length===1||target===LENDING&&iface===lending&&((['admissionOracle','riskOracle','INITIAL_BPS','maximumBemPrincipal'].includes(name)&&args.length===0)||name==='riskValues'&&args.length===1);need(allowed,'BEM_LTV_READ_SCOPE');
   if(args.length)need(typeof args[0]==='bigint'&&args[0]>0n&&args[0]<(1n<<128n),'BEM_LTV_READ_AMOUNT');
   const raw=await read('eth_call',[{to:target,data:iface.encodeFunctionData(name,args)},anchor.tag]);active();need(bytes(raw));let result;try{result=iface.decodeFunctionResult(name,raw);}catch{throw Error('BEM_LTV_READ_RESPONSE');}need(same(iface.encodeFunctionResult(name,[...result]),raw));return result;
  }
  const initialize=()=>setup||(setup=(async()=>{await start();active();const [admission,risk,bps,maximum]=await Promise.all(['admissionOracle','riskOracle','INITIAL_BPS','maximumBemPrincipal'].map(n=>call(LENDING,lending,n)));active();need(same(admission[0],ORACLE)&&same(risk[0],ORACLE)&&bps[0]===6000n&&maximum[0]>0n,'BEM_LTV_READ_CONFIG');cap=maximum[0];})());
  async function quote(amount){
   active();need(typeof amount==='bigint'&&amount>0n&&amount<(1n<<128n),'BEM_LTV_READ_AMOUNT');const key=String(amount);if(cache.has(key)){const result=await cache.get(key);active();return result;}
   const work=(async()=>{await initialize();active();const [admission,risk]=await Promise.all([call(ORACLE,oracle,'quote',[amount]),call(LENDING,lending,'riskValues',[amount])]);active();need(admission[0]>0n&&admission[1]<=anchor.timestamp&&anchor.timestamp-admission[1]<=300n&&risk[0]>0n&&risk[1]>=risk[0],'BEM_LTV_READ_PRICE');block(await read('eth_getBlockByNumber',[anchor.tag,false]));active();const value=admission[0]<risk[0]?admission[0]:risk[0],limit=value*6000n/10000n;return Object.freeze({quantity:amount,value,maximum:limit<cap?limit:cap,block:Number(anchor.number),blockHash:anchor.hash,readAt:clock()});})();cache.set(key,work);
   try{return await work;}catch(e){cache.delete(key);throw e;}
  }
  return Object.freeze({quote,dispose(){live=false;cache.clear();for(const c of controllers)c.abort();controllers.clear();}});
 }
 const api=Object.freeze({create,URLS,ORACLE,LENDING,ABI});if(typeof module==='object'&&module.exports)module.exports=api;else root.HashpoolBemLtvRead=api;
})(typeof globalThis==='object'?globalThis:this);
