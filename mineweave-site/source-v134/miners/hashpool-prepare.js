(function(g){
 'use strict';
 const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const same=(a,b)=>String(a||'').toLowerCase()===String(b||'').toLowerCase();
 // Unsigned preparation only. Cancellation discards late reads, never an intent.
 function create({open,modal,body,current,assertCurrent,E,retry,quoteWait={check:(_i,_c,fn)=>fn(),cancel(){}},set=setTimeout,clear=clearTimeout,clock=Date.now,timeout=20000}){
  let active,last,stopped=false;
  const guard=t=>{if(stopped||active!==t)throw Error('H_PREPARATION_DISCARDED');const c=current();assertCurrent(t.context,c);if(t.context.wallet!==c.wallet)throw Error('钱包连接已变化，请重新核验。');};
  function cancel(){if(!active)return false;const t=active;active=null;quoteWait.cancel();t.cancel();if(modal.open)modal.close();return true;}
  function click(e){const b=e.target.closest('[data-hp-cancel],[data-hp-retry],[data-hn-action="close"]');if(!b)return;if(active){e.preventDefault();e.stopImmediatePropagation();cancel();}else if(b.matches('[data-hp-retry]')&&last){e.preventDefault();e.stopImmediatePropagation();try{assertCurrent(last.context,current());retry(last.input);}catch(error){body.querySelector('[data-hp-error]').textContent=error.message;}}}
  function escape(e){if(active){e.preventDefault();e.stopImmediatePropagation();cancel();}}
  modal.addEventListener('click',click,true);modal.addEventListener('cancel',escape,true);
  async function balance(input,c,state,step){
   if(input.action!=='redeemNative'||!same(state?.account,c.account))return;
   const m=state.rows?.find(r=>r.id===input.id&&!r.unavailable)?.value,pool=state.addresses?.BscPooledH;
   if(!m?.power||!pool)return;
   step('正在查询可用 H…');
   const i=new E.Interface(['function balanceOf(address) view returns(uint256)']);
   const[chain,raw]=await Promise.all([c.wallet.request({method:'eth_chainId',params:[]}),c.wallet.request({method:'eth_call',params:[{to:pool,data:i.encodeFunctionData('balanceOf',[c.account])},'latest']})]);
   if(BigInt(chain)!==56n)throw Error('请切换至 BSC 主网后重试。');
   step('正在核验库存与网络费…');const held=i.decodeFunctionResult('balanceOf',raw)[0],needed=BigInt(m.power);
   if(held<needed)throw Error('取回这台矿机需要 '+E.formatUnits(needed,18)+' H，当前可用 '+E.formatUnits(held,18)+' H，还差 '+E.formatUnits(needed-held,18)+' H。补足后可直接重试。');
  }
  async function read(input,c,state,work){
   if(stopped)return null;cancel();last={input:JSON.parse(JSON.stringify(input)),context:c};
   const t={context:c},start=clock();active=t;let timer,tick;
   const aborted=new Promise((resolve,reject)=>{t.cancel=()=>resolve(null);t.fail=reject;});
   const m=input.action==='redeemNative'?state?.rows?.find(r=>r.id===input.id)?.value:null;
   const miner=m?'<p class="hn-price">'+(same(m.collection,'0x1F5Cb4aeaE1807Bf60c3b9C0D8aDBCC14e91f12C')?'Behemoth':'TapeOut')+' #'+esc(m.tokenId)+'</p><p>预计使用 '+esc(E.formatUnits(m.power,18))+' H · 最终以核验结果为准</p>':'';
   open(input.action==='redeemNative'?'准备取回整机':'正在准备本次操作','<section class="hp-prepare">'+miner+'<p class="hp-stage" role="status" aria-live="polite">正在准备安全确认…</p><p class="hp-elapsed"></p><p>暂未请求钱包，也未发送交易。</p><div class="hn-actions"><button type="button" class="btn secondary" data-hp-cancel>取消等待</button></div></section>');
   const close=modal.querySelector?.('[data-hn-action="close"]');if(close)close.disabled=false;
   const step=text=>{guard(t);const el=body.querySelector('.hp-stage');if(el)el.textContent=text;};
   const elapsed=()=>{if(active!==t)return;try{guard(t);}catch(e){t.fail(e);return;}const el=body.querySelector('.hp-elapsed');if(el)el.textContent='已等待 '+Math.floor((clock()-start)/1000)+' 秒'+(clock()-start>=5000?' · 网络较慢，可以取消等待':'');tick=set(elapsed,1000);};elapsed();
   try{
    const result=await Promise.race([Promise.resolve().then(async()=>{guard(t);await balance(input,c,state,step);step('正在核验库存与网络费…');const value=await quoteWait.check(input,c,()=>work(step));guard(t);return value;}),aborted,new Promise((_,reject)=>{timer=set(()=>reject(Error('网络核验超时，未打开钱包。可以重试，或取消后继续使用其他功能。')),timeout);})]);
    if(result!==null)guard(t);return result;
   }catch(error){
    if(active!==t||stopped)return null;quoteWait.cancel();
    if(modal.open){const reason=/H_BALANCE_LOW|H_TOKEN_BALANCE_LOW/.test(error.message)?'可用 H 或代币不足，请刷新余额后重试。':/RPC|UNAVAILABLE|network|fetch failed|socket/i.test(error.message)?'网络读取暂不可用。请重试，未发送任何交易。':error.message;
     body.innerHTML='<section class="hp-prepare"><p class="hn-warning" role="alert" data-hp-error>'+esc(reason)+'</p><p>未请求钱包，未扣除 H。原操作记录保持不变。</p><div class="hn-actions"><button type="button" class="btn secondary" data-hn-action="close">返回</button><button type="button" class="btn" data-hp-retry>重新核验</button></div></section>';
    }return null;
   }finally{clear(timer);clear(tick);if(active===t)active=null;}
  }
  return{read,cancel,dispose(){stopped=true;cancel();modal.removeEventListener('click',click,true);modal.removeEventListener('cancel',escape,true);last=null;}};
 }
 const api={create};if(typeof module==='object'&&module.exports)module.exports=api;else g.HashpoolPrepare=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
