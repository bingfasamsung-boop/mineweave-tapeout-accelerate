(function(g){
 'use strict';
 // Read-only reconciliation, not a signer or a replacement-transaction service.
 const same=(a,b)=>String(a||'').toLowerCase()===String(b||'').toLowerCase(),need=(x,s)=>{if(!x)throw Error(s);};
 const eligible=q=>q?.schema==='h-production-prepared-v1'&&q.stage==='approval'&&q.method==='approve'&&['requestLoan','createOffer'].includes(q.action);
 function bound(p,entry){const q=entry?.prepared,r=q?.request;return eligible(q)&&p?.schema==='h-confirmed-approval-recovery-v1'&&p.confirmed===true&&p.originalMatched===false&&p.safeToReview===true&&p.readOnly===true&&p.status===1&&p.stage==='approval'&&p.action===q.action&&same(p.hash,entry.hash)&&same(p.account,entry.account)&&same(p.account,q.account)&&same(r?.from,q.account)&&same(q.input?.account,q.account)&&q.input?.action===q.action&&p.nonce===r.nonce&&p.planHash===q.planHash&&p.artifactHash===q.artifactHash&&same(p.token,r.to)&&Number.isSafeInteger(p.latestNonce)&&p.latestNonce>p.nonce&&p.latestNonce===p.pendingNonce;}
 function nextInput(last,account){if(!same(last?.account,account)||!bound(last?.recovery,last))return null;const{deadline,...input}=last.prepared.input;return input;}
 async function validate(p,entry,{wallet,E,plan}){
  need(bound(p,entry)&&plan?.planHash===p.planHash&&plan.artifactHash===p.artifactHash&&same(plan.addresses.PolicyP2PLending,p.spender),'授权恢复凭据未核验；原记录保留。');
  const q=entry.prepared,r=q.request,key=q.action==='requestLoan'?q.input.collateral:q.input.asset;
  const tokens={H:plan.addresses.BscPooledH,BEM:'0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a',USDT:'0x55d398326f99059fF775485246999027B3197955'};
  need(tokens[key]&&same(r.to,tokens[key])&&r.chainId===56&&q.chainId===56&&r.value==='0','授权币种或网络不匹配；原记录保留。');
  const rpc=(method,params=[])=>wallet.request({method,params}),[chain,t,receipt,head,latest,pending]=await Promise.all([rpc('eth_chainId'),rpc('eth_getTransactionByHash',[entry.hash]),rpc('eth_getTransactionReceipt',[entry.hash]),rpc('eth_blockNumber'),rpc('eth_getTransactionCount',[entry.account,'latest']),rpc('eth_getTransactionCount',[entry.account,'pending'])]);
  need(BigInt(chain)===56n&&t&&receipt&&same(t.hash,entry.hash)&&same(t.from,entry.account)&&same(t.to,r.to)&&BigInt(t.nonce)===BigInt(r.nonce)&&BigInt(t.chainId)===56n&&BigInt(t.value)===0n&&same(receipt.transactionHash,entry.hash)&&same(receipt.from,entry.account)&&same(receipt.to,r.to)&&BigInt(receipt.status)===1n,'原钱包未确认同一笔已完成授权；原记录保留。');
  const iface=new E.Interface(['function approve(address,uint256) returns(bool)','event Approval(address indexed owner,address indexed spender,uint256 value)']);
  const decode=data=>{const d=iface.parseTransaction({data});need(d?.name==='approve'&&same(d.args[0],p.spender)&&d.args[1]<E.MaxUint256&&same(iface.encodeFunctionData('approve',[...d.args]),data),'原交易不是固定借贷合约的有限授权。');return d.args[1];};
  const actual=decode(t.input??t.data),reviewed=decode(r.data);
  need(actual!==reviewed&&String(actual)===p.actualAmount&&String(reviewed)===p.reviewedAmount,'实际授权与恢复凭据不一致；原记录保留。');
  need((receipt.logs||[]).some(log=>{try{const e=iface.parseLog(log);return same(log.address,r.to)&&e?.name==='Approval'&&same(e.args.owner,entry.account)&&same(e.args.spender,p.spender)&&e.args.value===actual;}catch{return false;}}),'原钱包未核验授权事件；原记录保留。');
  const block=await rpc('eth_getBlockByNumber',[receipt.blockNumber,false]);
  need(block&&same(block.hash,receipt.blockHash)&&same(block.hash,p.blockHash)&&BigInt(receipt.blockNumber)===BigInt(p.block)&&BigInt(head)-BigInt(receipt.blockNumber)+1n>=13n&&BigInt(latest)===BigInt(p.latestNonce)&&BigInt(latest)===BigInt(pending),'区块或钱包待处理交易已变化；原记录保留。');
  const again=await rpc('eth_getTransactionReceipt',[entry.hash]);need(again&&same(again.blockHash,receipt.blockHash)&&BigInt(again.status)===1n,'授权回执已变化；原记录保留。');
 }
 function archive(storage,key,entry,original,recovery){
  need(storage.getItem(key)===original&&bound(recovery,entry),'原操作记录已变化；保留并重新核验。');
  const archiveKey=key+':archive:'+entry.hash.toLowerCase(),previous=storage.getItem(archiveKey);
  if(previous)need(JSON.parse(previous).original===original,'原授权存档冲突；原记录保留。');
  else storage.setItem(archiveKey,JSON.stringify({schema:'h-approval-recovery-archive-v1',original,recovery}));
  // Both archive and continuation must persist before removing the blocking key.
  storage.setItem(key+':last',JSON.stringify({...entry,recovery}));
  need(storage.getItem(key)===original,'原操作记录已变化；原记录保留。');storage.removeItem(key);
 }
 async function verify(o){
  const{key,before,current,storage,product,flow,api,post,prefix,mcPrefix,lock,update,message,quiet}=o;
  let{hash,progress}=o;const originalAtStart=storage.getItem(key),entry=JSON.parse(originalAtStart||'null');
  need(entry?.prepared,'没有可恢复的原交易记录。');hash=hash||entry.hash;need(/^0x[0-9a-f]{64}$/i.test(hash||''),'请填写原钱包中的完整交易哈希。');need(!entry.hash||same(entry.hash,hash),'原哈希已保存，不能用另一笔交易覆盖。');
  if(quiet&&progress?.blocked&&same(progress.hash,hash))return null;
  if(quiet){try{const p=flow.progress(await api(prefix+'transaction-status?'+new URLSearchParams({hash})),hash);if(!product.current(before,current()))return null;update(p);if(!p.ready)return null;}catch{if(product.current(before,current()))update({unavailable:true});return null;}}
  need(typeof lock==='function','缺少跨页面记录保护，原记录已保留。');
  entry.hash=hash;let original;await lock('pinhaokuang-h-wallet-'+entry.account.toLowerCase(),()=>{product.assertCurrent(before,current());need(same(entry.account,before.account)&&storage.getItem(key)===originalAtStart,'原操作记录已变化；原记录保留。');storage.setItem(key,JSON.stringify(entry));original=storage.getItem(key);});
  let proof,recovered=false;
  try{try{proof=await post((entry.prepared.schema==='miner-collateral-prepared-v1'?mcPrefix:prefix)+'verify',{hash,prepared:entry.prepared});}catch(e){
    if(e.message!=='H_ORIGINAL_TRANSACTION_MISMATCH'||!eligible(entry.prepared))throw e;
    message('正在核实已完成授权并恢复发布，无需重复提交原交易。');
    proof=await post(prefix+'recover',{hash,prepared:entry.prepared});await o.ensureBuild();product.assertCurrent(before,current());
    const reader=o.p2pRead?.(entry.prepared,before,entry.hash);try{await product.bounded(()=>validate(proof,entry,{wallet:reader||before.wallet,E:o.E,plan:o.plan()}),20000)();}finally{reader?.dispose();}recovered=true;
   }
   await lock('pinhaokuang-h-wallet-'+entry.account.toLowerCase(),()=>{product.assertCurrent(before,current());if(recovered)archive(storage,key,entry,original,proof);else product.complete(storage,key,entry,original,proof);});
  }catch(e){if(product.current(before,current())){const p=flow.failure(e,hash);update(p);message(p.error);}if(!quiet)throw e;return null;}
  if(!product.current(before,current()))return null;update(null);return{entry,proof,recovered,before};
 }
 // A stale pool observation is not a failed approval. Only repeat unsigned
 // preparation; a recovered quote still requires a NEW explicit final review.
 function priceWait({current,blocked,ready,resume,held,changed,visible=()=>!g.document?.hidden,clock=Date.now,set=setTimeout,clear=clearTimeout}){
  const delays=[3000,8000];let job,timer,version=0;
  const matches=c=>{const n=current();return c.chain===56&&n.chain===56&&c.wallet===n.wallet&&c.walletVersion===n.walletVersion&&!!c.account&&same(c.account,n.account);};
  const allowed=(i,c)=>!i.module&&['requestLoan','createOffer'].includes(i.action)&&i.collateral==='BEM'&&same(i.account,c.account);
  const stale=e=>/^(?:POOL_ACTIVITY_STALE|execution reverted: ["']POOL_ACTIVITY_STALE["'])$/.test(String(e?.shortMessage||e?.message||''));
  const stopTimer=()=>{if(timer!=null)clear(timer);timer=null;};
  function cancel(){version++;stopTimer();job=null;}
  function state(){if(job&&(!matches(job.context)||blocked()))cancel();return job;}
  function schedule(delay){stopTimer();const j=state();if(!j||j.paused)return;timer=set(async()=>{
   timer=null;if(state()!==j)return;if(clock()-j.started>=60000||j.attempts>=delays.length){j.paused=true;changed();return;}
   if(!visible()||!ready()){schedule(3000);return;}
   j.attempts++;j.checking=true;changed();try{await resume({...j.input});}finally{if(state()===j){j.checking=false;changed();}}
  },delay);}
  function hold(input,c,e){
   const timeout=e?.code==='H_READ_TIMEOUT';if(!allowed(input,c)||!(stale(e)||timeout)||!matches(c)||blocked())return false;
   const copy=JSON.parse(JSON.stringify(input));delete copy.deadline;const identity=JSON.stringify(copy);
   if(!job||job.identity!==identity||!matches(job.context))job={identity,input:copy,context:{...c},attempts:0,started:clock(),paused:false};
   job.readTimeout=timeout;job.checking=false;if(timeout||job.attempts>=delays.length||clock()-job.started>=60000)job.paused=true;
   held();changed();schedule(delays[job.attempts]||60000);return true;
  }
  async function check(input,c,fn){
   const ticket=++version;stopTimer();if(job?.paused){job.paused=false;job.attempts=0;job.started=clock();}
   try{const result=await fn();if(ticket!==version||!matches(c))return null;cancel();return result;}
   catch(e){if(ticket!==version||!matches(c))return null;if(hold(input,c,e))return null;cancel();throw e;}
  }
  function action(a){
   if(!['priceRetry','pricePause'].includes(a))return false;const j=state();if(!j)return true;
   if(a==='pricePause'){version++;stopTimer();j.paused=true;j.checking=false;changed();}
   else{j.attempts=0;j.started=clock();j.paused=false;schedule(0);}return true;
  }
  function render(button){const j=state();return j?'<section class="hn-pending hn-flow-card" role="status" aria-live="polite"><strong>'+(j.readTimeout?'只读核验超时，填写与授权保留':j.paused?'BEM 抵押借款暂不可用':'正在检查 BEM 安全报价')+'</strong><p>'+(j.readTimeout?'读取服务未及时响应。':j.checking?'正在核验（'+j.attempts+' / '+delays.length+'），本次最多 25 秒。':'交易池观测过期，最多自动检查两次。')+'本次未请求钱包，不影响其他功能。可更换 H、整机或矿机份额继续；不会重复授权或自动发交易。</p><div class="hn-actions">'+button('更换抵押物',j.input.action)+button('重新检查 BEM 报价','priceRetry','',true)+(j.paused?'':button('停止等待','pricePause','',true))+'</div></section>':'';}
  return{check,hold,render,action,cancel,state};
 }
 const api={eligible,bound,nextInput,validate,archive,verify,priceWait};if(typeof module==='object'&&module.exports)module.exports=api;else g.HashpoolRecovery=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
