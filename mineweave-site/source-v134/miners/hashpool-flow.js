(function(g){
 'use strict';
 const publish=a=>['requestLoan','createOffer'].includes(a),name=a=>a==='createOffer'?'借出单':'借入单';
 const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 // Only unsigned local reads may be retried after a restarted server's CSRF rotation.
 function transport({api,post}){
  let token,renewing;const jobs=new Map();
  const renew=()=>renewing||(renewing=(async()=>{const s=await api('/api/session');if(!/^[0-9a-f]{64}$/i.test(s?.csrf||'')||!['customer','management'].includes(s.workspace))throw Error('本地会话未核验，请刷新页面；原交易记录保留。');return token=s.csrf;})().finally(()=>{renewing=null;}));
  return(url,input)=>{
   if(!/^\/api\/(hashpool-next|miner-collateral)\/app\/(prepare|verify|estimate)$/.test(url)&&url!=='/api/hashpool-next/app/recover')return Promise.reject(Error('仅允许核对本地只读操作。'));
   const body=JSON.stringify(input),key=url+':'+body;if(jobs.has(key))return jobs.get(key);
   const direct=()=>api(url,{method:'POST',headers:{'content-type':'application/json','x-local-csrf':token},body,signal:AbortSignal.timeout(45000)});
   const job=(async()=>{try{return await(token?direct():post(url,JSON.parse(body)));}catch(e){if(e.status!==403||e.message!=='LOCAL_CSRF_REQUIRED')throw e;await renew();return direct();}})().finally(()=>jobs.delete(key));jobs.set(key,job);return job;
  };
 }
 function failure(e,hash){const code=String(e?.message||'读取失败');return{hash,blocked:e?.code!=='H_READ_TIMEOUT'&&!/WAIT_|PENDING|UNAVAILABLE|P2P_READ_CLOSED|network|timeout|fetch failed|failed to fetch|load failed|network request failed|socket|读取服务暂不可达|网络/i.test(code),unavailable:true,error:code==='LOCAL_CSRF_REQUIRED'?'本地会话已变化，请刷新页面后重试；原交易记录保留。':/MISMATCH|CHANGED|IDENTITY|ACTION|BUILD/.test(code)?'原交易与本机核对记录不一致，已停止重复核验；原记录保留，不会重发交易。':code};}
 function assertFresh(q,now=Date.now()){if(!Number.isSafeInteger(q.expiresAt)||q.expiresAt<=Math.floor(now/1000))throw Error('本笔报价已到期，请重新核对；不会打开钱包或自动重发。');}
 function nextInput(last,account){if(last?.recovery)return(g.HashpoolRecovery||(typeof require==='function'?require('./hashpool-recovery.js'):null))?.nextInput(last,account)||null;const p=last?.proof,q=last?.prepared;if(!q?.request||!q?.input||!p?.businessSuccess||p.confirmed!==true||p.status!==1||p.stage!=='approval'||q.stage!=='approval'||p.hash!==last.hash||p.action!==q.action||p.planHash!==q.planHash||p.nonce!==q.request.nonce||String(last.account).toLowerCase()!==String(account).toLowerCase()||String(p.account).toLowerCase()!==String(account).toLowerCase())return null;const{deadline,...input}=q.input;return input;}
 function sameReview(q,f){
  if(q.stage!==f.stage||q.action!==f.action||q.planHash!==f.planHash||q.artifactHash!==f.artifactHash||q.account.toLowerCase()!==f.account.toLowerCase()||JSON.stringify(q.input)!==JSON.stringify(f.input))return false;
  const a=q.request,b=f.request;for(const k of['chainId','from','to','data','value','nonce'])if(String(a[k]).toLowerCase()!==String(b[k]).toLowerCase())return false;
  return BigInt(b.gasLimit)<=BigInt(a.gasLimit)&&BigInt(b.gasPrice)<=BigInt(a.gasPrice);
 }
 function preflight({prepare,review,current,assertCurrent,clock=Date.now,reconcile}){
  let saved;
  async function check(q,c){
   assertCurrent(c,current());assertFresh(q,clock());
   if(saved?.q===q&&saved.c.walletVersion===c.walletVersion&&saved.c.account===c.account&&(saved.done===null||clock()-saved.done<=2000))return saved.job;
   const item={q,c,done:null};saved=item;item.job=(async()=>{const f=await prepare(q),rows=await review(f,q.input,c);assertCurrent(c,current());if(!sameReview(q,f)&&!(reconcile&&await reconcile(q,f,c))){const error=Error('条款、数量、授权或所需网络费已变化，请重新核对。本次未请求钱包。');if(reconcile)Object.assign(error,{code:'P2P_REVIEW_UPDATED',fresh:f,reviewRows:rows});throw error;}assertCurrent(c,current());item.done=clock();return f;})().catch(e=>{if(saved===item)saved=null;throw e;});return item.job;
  }
  return{check,clear(){saved=null;}};
 }
 function progress(q,hash){
  if(q?.schema!=='h-transaction-progress-v1'||q.chainId!==56||q.hash?.toLowerCase()!==hash.toLowerCase()||q.readOnly!==true||q.required!==13||!Number.isSafeInteger(q.confirmations)||q.confirmations<0||!['pending','confirming','ready'].includes(q.state)||q.ready!==(q.state==='ready')||q.ready&&q.confirmations<13)throw Error('交易进度暂未核验，原记录保留。');
  return q;
 }
 function pending(entry,last,account,p,button){
  const compact=g.HashpoolConversion?.pending(entry,p,button);if(compact)return compact;
  if(!entry||entry.phase==='wallet-rejected'){const input=nextInput(last,account);return input?'<section class="hn-pending hn-flow-card" role="status"><strong>授权已完成，'+(publish(input.action)?name(input.action)+'还未发布':'原操作还未完成')+'</strong><p>资产授权已确认；下一步核对后签名'+(publish(input.action)?'发布订单':'完成操作')+'，无需重复授权。</p>'+button(publish(input.action)?'继续发布'+name(input.action):'继续完成原操作','continue')+'</section>':'';}
  const a=entry.prepared?.action,isPublish=publish(a),approval=entry.prepared?.stage==='approval',title=isPublish?'正在发布'+name(a):'正在处理原操作';
  const detail=entry.hash?(p?.blocked?p.error:p?.unavailable?'网络暂时较慢，正在自动重试；原交易记录保留，请勿重复提交。':p?.state==='ready'?'区块确认已足够，正在核验真实交易结果…':(approval?'授权已提交':'发布交易已提交')+'，正在自动等待链上确认'+(p?.confirmations!=null?'（'+Math.min(p.confirmations,13)+' / 13）':'')+'。'+(approval?'确认后会自动进入下一步。':'确认后会自动显示结果。')):'钱包尚未返回可核验的交易哈希，请从原钱包找回原交易，不要重新发布。';
  const recovery=entry.hash?'<a href="https://bscscan.com/tx/'+esc(entry.hash)+'" target="_blank" rel="noopener noreferrer">查看链上交易</a>'+button('立即重新检查','verify','',true):'<form class="hn-recovery" data-hn-form="recover"><input name="hash" placeholder="粘贴原钱包中的交易哈希 0x…" aria-label="原交易哈希" pattern="0x[0-9a-fA-F]{64}" required><button class="btn secondary">找回原交易</button></form>';
  return'<section class="hn-pending hn-flow-card'+(p?.blocked?' hn-flow-blocked':'')+'" role="status" aria-live="polite"><strong>'+(p?.blocked?'当前操作核验遇到问题':entry.hash?title:'需要找回原交易')+'</strong><ol class="hn-flow-steps"><li class="'+(approval?'current':'done')+'">资产授权</li><li class="'+(!approval?'done':'')+'">'+(isPublish?'确认发布':'确认操作')+'</li><li class="'+(!approval?'current':'')+'">'+(isPublish?'订单上链':'链上确认')+'</li></ol><p>'+esc(detail)+'</p>'+(entry.hash?(p?.blocked?button('重新核对原交易（不会重发）','verify'):'')+'<details><summary>交易详情与异常恢复</summary>'+recovery+'</details>':recovery)+'</section>';
 }
 function feedback(root,text){let el=root.querySelector('.hn-step-feedback');if(!el){el=root.ownerDocument.createElement('p');el.className='hn-step-feedback';el.setAttribute('role','status');el.setAttribute('aria-live','polite');root.prepend(el);}el.textContent=text;}
 const submitted=q=>q.stage==='approval'?'授权已提交，正在自动确认；完成后会进入下一步，请勿重复操作。':'交易已提交，正在自动确认；成功后自动显示结果，请勿重复发布。';
 function focus(root){(root.querySelector('.hn-flow-card')||root.querySelector('.hn-p2p-list'))?.scrollIntoView?.({behavior:'smooth',block:'start'});}
 function publishButton(mode,entry,last,account,button,disabled,p){const a=mode==='lend'?'createOffer':'requestLoan',input=nextInput(last,account),pending=entry&&entry.phase!=='wallet-rejected',retry=pending&&entry.hash&&p?.blocked;const label=!entry?.hash?'需要找回原交易':retry?'核验遇到问题，点击重试':p?.unavailable?'网络较慢，正在重试…':p?.state==='ready'?'链上已确认，正在核对结果…':p?.confirmations!=null?'等待链上确认（'+Math.min(p.confirmations,13)+' / 13）':'正在自动确认当前操作…';return button(pending?label:input?.action===a?'继续发布'+name(a):'发布'+name(a),retry?'verify':input?.action===a&&!pending?'continue':a,'',false,disabled||!!pending&&!retry);}
 function destination(proof,entry){const a=entry.prepared.action,o=proof.createdOrder;if(proof.status!==1||proof.stage!=='execute'||!proof.businessSuccess||!publish(a)||!o)return null;if(o.kind!==(a==='createOffer'?'offer':'loan')||o.module!==(entry.prepared.schema==='miner-collateral-prepared-v1'?'miner':'h')||!/^[1-9]\d{0,77}$/.test(o.id))throw Error('订单编号需重新核验，原成功回执已保留。');return{mode:a==='createOffer'?'lend':'borrow',cursor:String((BigInt(o.id)-1n)/8n*8n+1n),label:name(a)+' #'+(o.module==='miner'?'m:':'')+o.id};}
 const title=q=>publish(q.action)?'发布'+name(q.action)+' · '+(q.stage==='approval'?'资产授权':'最终确认'):q.stage==='approval'?'先核对本笔授权':'核对本笔真实操作';
 const confirm=q=>publish(q.action)?q.stage==='approval'?'确认授权，继续发布':'确认发布'+name(q.action):'确认并打开原钱包';
 const api={nextInput,sameReview,preflight,progress,pending,feedback,destination,title,confirm,submitted,focus,publishButton,assertFresh,transport,failure};if(typeof module==='object'&&module.exports)module.exports=api;else g.HashpoolFlow=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
