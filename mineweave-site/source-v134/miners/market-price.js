'use strict';
// Read-only response validation and comparison. No wallet/provider dependencies.
(function(root){
  const ADDRESS=/^0x[0-9a-f]{40}$/i,HASH=/^0x[0-9a-f]{64}$/i,UINT=/^(0|[1-9]\d*)$/;
  const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&ADDRESS.test(a)&&ADDRESS.test(b)&&a.toLowerCase()===b.toLowerCase();
  const integer=(n,min=0)=>Number.isSafeInteger(n)&&n>=min;
  const atom=x=>{if(typeof x!=='string'||!UINT.test(x)||x.length>78||BigInt(x)>=(1n<<256n))throw Error('最低价金额未核验');return BigInt(x);};
  const key=(series,asset)=>String(series)+':'+String(asset).toLowerCase();
  function validate(r,ctx){
    if(!r||r.schema!=='same-miner-prices-v1'||r.chainId!==56||ctx.chain!==56||!same(r.exchangeAddress,ctx.exchangeAddress)||!same(r.sharesAddress,ctx.sharesAddress)||r.series!==ctx.series||!same(r.asset,ctx.asset)||r.block!==ctx.block||!HASH.test(r.blockHash)||!integer(r.timestamp)||!integer(r.confirmations,12)||r.readOnly!==true||typeof r.complete!=='boolean'||!integer(r.totalOrders)||!integer(r.scanned)||r.scanned>r.totalOrders||r.complete!==(r.scanned===r.totalOrders)||!Array.isArray(r.rows)||r.rows.length>r.scanned||r.rows.length>5000||r.comparison!=='listed-unit-price-excluding-fees-and-gas'||r.scope!=='current-exchange')throw Error('同机最低价查询结果未通过核验，请刷新');
    if(![ctx.protocol.tapeOut,ctx.protocol.behemoth].some(a=>same(a,r.identity?.collection))||typeof r.identity?.tokenId!=='string'||!UINT.test(r.identity.tokenId)||r.identity.tokenId.length>78||BigInt(r.identity.tokenId)>=(1n<<256n)||!integer(r.identity.total,1))throw Error('最低价矿机身份未核验');
    const seen=new Set();let minimum=null;
    for(const o of r.rows){
      if(!integer(o.id,1)||o.id>r.totalOrders||o.id<=r.totalOrders-r.scanned||seen.has(o.id)||o.series!==r.series||!same(o.asset,r.asset)||!ADDRESS.test(o.seller)||/^0x0{40}$/i.test(o.seller)||!same(o.collection,r.identity.collection)||o.tokenId!==r.identity.tokenId||o.total!==r.identity.total||!integer(o.available,1)||!integer(o.remaining,o.available)||!integer(o.deadline,r.timestamp+1)||o.cancelled!==false)throw Error('最低价挂单范围或身份未核验');
      seen.add(o.id);const price=atom(o.unitPrice);if(price<=0n||price>=(1n<<96n))throw Error('最低价每份挂牌价未核验');
      minimum=minimum===null||price<minimum?price:minimum;
    }
    if(r.minimum!==(r.complete&&minimum!==null?String(minimum):null))throw Error('未查全或最低价不一致，不能标记最低价');
    return r;
  }
  function classify(order,state,ctx,now=Date.now()){
    const fallback={kind:'lookup',series:order.series,asset:order.asset};
    if(state?.status==='loading')return {...fallback,kind:'loading'};
    if(!state?.result||!Number.isFinite(state.receivedAt)||now-state.receivedAt<0||now-state.receivedAt>30000)return fallback;
    try{
      const r=validate(state.result,{...ctx,series:order.series,asset:order.asset});if(!r.complete||r.minimum===null)return fallback;
      const currentTime=Math.max(r.timestamp+Math.floor((now-state.receivedAt)/1000),Math.floor(now/1000));
      if(r.rows.some(o=>o.deadline<=currentTime))return fallback;
      const o=r.rows.find(o=>o.id===order.id&&same(o.seller,order.seller)&&same(o.collection,order.collection)&&o.tokenId===order.tokenId&&o.unitPrice===order.unitPrice&&o.deadline===order.deadline&&o.available===order.available);
      if(!o)return fallback;
      return {...fallback,kind:o.unitPrice===r.minimum?'lowest':'lookup',minimum:r.minimum,block:r.block};
    }catch{return fallback;}
  }
  function createController({context,read,onChange=()=>{},now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout}){
    let signature='',epoch=0;const groups=new Map();
    const fingerprint=c=>c?[c.chain,c.account||'',c.exchangeAddress,c.sharesAddress,c.block,c.generation].join(':'):'';
    function sync(){const ctx=context(),next=fingerprint(ctx);if(next!==signature){for(const g of groups.values())clearTimer(g.timer);groups.clear();signature=next;epoch++;}return ctx;}
    function state(series,asset){sync();return groups.get(key(series,asset));}
    async function load(series,asset,rounds=4){
      const ctx=sync();if(!ctx)return null;const at=epoch,k=key(series,asset),prior=groups.get(k);
      if(prior?.promise)return prior.promise;
      if(prior?.status==='ready'&&now()-prior.receivedAt<=30000)return prior.result;
      const g=prior||{};clearTimer(g.timer);g.status='loading';g.error='';groups.set(k,g);onChange();
      const current=()=>{sync();return epoch===at&&groups.get(k)===g;};
      g.promise=(async()=>{
        try{for(let round=0;round<rounds;round++){
          const result=validate(await read({...ctx,series,asset}),{...ctx,series,asset});if(!current())return null;
          if(g.result&&(g.result.blockHash!==result.blockHash||result.scanned<g.result.scanned))throw Error('最低价快照已变化，请刷新后重查');
          g.result=result;g.receivedAt=now();if(result.complete)break;
        }
        if(!current())return null;g.status=g.result.complete?'ready':'partial';
        g.timer=setTimer(()=>{if(current()){g.status='expired';g.receivedAt=-Infinity;onChange();}},30001);
        onChange();return g.result;
        }catch(error){if(current()){g.status='error';g.error=String(error.message||'最低价暂不可读');g.result=undefined;onChange();}return null;}
        finally{if(current())g.promise=undefined;}
      })();return g.promise;
    }
    return {state,load};
  }
  const api={key,validate,classify,createController};if(typeof module==='object'&&module.exports)module.exports=api;else root.MinerPrice=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
