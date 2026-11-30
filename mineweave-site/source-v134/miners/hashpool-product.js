(function(global){
 'use strict';
 // Product-level UX safeguards. No signer, arbitrary transaction or price oracle.
 const same=(a,b)=>String(a||'').toLowerCase()===String(b||'').toLowerCase();
 const current=(a,b)=>a.walletVersion===b.walletVersion&&a.chain===b.chain&&same(a.account,b.account);
 function assertCurrent(a,b){if(!current(a,b)||b.chain!==56)throw Error('钱包或网络已变化，请重新核对原操作。');}
 function controls(root){
  const nodes=[...root.querySelectorAll('button,input,select,textarea')].map(el=>[el,el.disabled]);
  for(const[el]of nodes)el.disabled=true;root.setAttribute('aria-busy','true');
  return()=>{for(const[el,disabled]of nodes)if(el.isConnected)el.disabled=disabled;root.setAttribute('aria-busy','false');};
 }
 function complete(storage,key,entry,original,proof){
  if(storage.getItem(key)!==original)throw Error('原操作记录已变化，保留记录并重新核验。');
  if(proof.confirmed!==true||!same(proof.hash,entry.hash)||!same(proof.account,entry.account)||proof.nonce!==entry.prepared.request.nonce||![0,1].includes(proof.status)||proof.planHash!==entry.prepared.planHash||proof.stage!==entry.prepared.stage||proof.action!==entry.prepared.action)throw Error('原交易身份未核验，记录保留。');
  // Persist proof FIRST. A storage failure must never erase the original intent.
  storage.setItem(key+':last',JSON.stringify({...entry,proof}));storage.removeItem(key);
 }
 function friendly(s){
  const labels={P2P_READ_UNAVAILABLE:'借贷信息暂未读全，请稍后重试；未请求新签名。',P2P_READ_CLOSED:'本次借贷核验已暂停，请重新核对；未请求新签名。',P2P_READ_NONCE:'钱包连接暂未就绪，本次尚未请求签名；请返回钱包后重试。',P2P_READ_CHAIN:'读取网络与 BSC 不一致，已停止本次操作。',P2P_READ_BLOCK:'核验区块不一致，已停止本次操作，请重新核对。',P2P_READ_BLOCK_STALE:'本次核验已过期，请重新核对借贷信息。',P2P_READ_SCOPE:'借贷信息与本次操作不一致，请重新核对。',P2P_READ_RESPONSE:'暂未获得完整链上核验结果，请稍后重试。',P2P_READ_CONTEXT_CHANGED:'钱包或本次借贷信息已变化，请重新核对。',P2P_WALLET_NONCE_CONFLICT:'钱包中有待核验交易，请先确认原交易状态，不要重复提交。','钱包 nonce 已变化，请先核验原交易。':'钱包交易状态已更新，请先核验原交易，避免重复提交。',H_REDEMPTION_READ_UNAVAILABLE:'兑换信息暂未读全，正在保留原选择；请重新核验，本次未请求签名。',H_NONCE_READ_UNAVAILABLE:'钱包交易序号暂未读全，本次尚未请求签名；可再次点击确认继续。',H_INVENTORY_QUANTITY:'可兑换份数已变化，请刷新库存后重新选择；本次未提交交易。',H_INITIAL_LTV_MAX_60_PERCENT:'BEM 初始借款不能超过当前核验抵押价值的 60%。',H_REMAINING_LTV_MAX_65_PERCENT:'取回后抵押率不能超过 65%，请减少数量或先补充抵押。',H_GRACE_NOT_FINISHED:'尚未到期满 3 天，不能执行逾期交割。',H_TOKEN_BALANCE_LOW:'本次使用的代币余额不足。',H_BNB_GAS_LOW:'钱包 BNB 不足支付本次操作及预留网络费。',H_ORIGINAL_WALLET_TRANSACTION_PENDING:'钱包仍有待处理交易，请先核验原交易，不要重复提交。',H_WAIT_THIRTEEN_CONFIRMATIONS:'原交易正在等待安全确认，记录已保留。',H_ORIGINAL_TRANSACTION_PENDING_OR_UNKNOWN:'暂未读到完整回执，不代表失败；原哈希已保留。',H_RENEWAL_UNAVAILABLE:'本单未允许续期、已续过一次或已经结清。',H_TOPUP_EXACT_SHORTFALL_REQUIRED:'所选卖单需要恰好补齐缺少的 H。',H_TOPUP_USER_LIMIT:'本次补齐付款超过最高限价，请重新选择。',H_LOAN_CHOICES_REQUIRED:'请核对币种、续期和交割方式。',H_POOL_PAUSED:'算力池暂停新资产流转；历史实收收益可另行核验。',MC_APPLICATION_TESTS_REQUIRED:'整机 / 份额模块正在复核，暂不开放新操作；原订单和资产不会被删除。',MC_NO_PROCEEDS:'当前没有已到账的待领款。',MC_NOT_REPAYABLE:'订单已结清或不在可还款状态，请刷新。',MC_BNB_GAS_LOW:'钱包 BNB 不足支付本次网络费。',MC_ORDER_OWNER_ONLY:'该操作仅限订单记载的钱包。',MC_INTEGER_REQUIRED:'矿机编号和份额数量请填写整数。',MC_SHARE_BALANCE_LOW:'可用份额不足，请刷新钱包资产。',MC_ASSET_UNAVAILABLE:'该资产当前未通过抵押核验。',MC_OFFER_UNAVAILABLE:'该出借单已失效或状态变化，请刷新。'};
  return labels[s]||(/RPC|UNAVAILABLE|network|timeout|fetch failed|failed to fetch|load failed|network request failed|socket/i.test(s)?'网络读取暂未完成，请稍后重新核验；原交易记录保留，请勿重复提交。':s);
 }
 function terms(values,E){
  if(!['USDT','BEM'].includes(values.asset))throw Error('请选择 USDT 或 BEM。');
  const digits=values.asset==='BEM'?8:18,parse=v=>{if(!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(v||''))throw Error('金额请填写普通数字，不使用负数、逗号或科学计数法。');return E.parseUnits(v,digits);};
  const principal=parse(values.principal),repayment=parse(values.repayment),days=Number(values.durationDays);
  if(principal<=0n)throw Error('借款金额必须大于零。');if(repayment<principal)throw Error('到期应还不能低于借款本金。');if(!Number.isSafeInteger(days)||days<1||days>365)throw Error('周期请填写 1–365 的整天数。');
  return{interest:E.formatUnits(repayment-principal,digits).replace(/\.0$/,''),repayment:E.formatUnits(repayment,digits).replace(/\.0$/,''),days,asset:values.asset};
 }
 function bindTerms(form,E){
  if(!form?.elements.repayment)return;const output=form.ownerDocument.createElement('output');output.className='hn-loan-preview';output.setAttribute('aria-live','polite');form.elements.repayment.closest('label').after(output);
  const update=()=>{const values=Object.fromEntries(new FormData(form));form.elements.repayment.setCustomValidity('');if(!values.principal||!values.repayment){output.textContent='填写金额后，这里会显示本期利息和到期还款。';return;}try{const q=terms(values,E);output.textContent=q.days+' 天 · 本期利息 '+q.interest+' '+q.asset+' · 到期还款 '+q.repayment+' '+q.asset+'（提前还款相同）';output.classList.remove('invalid');}catch(e){output.textContent=e.shortMessage||e.message;output.classList.add('invalid');form.elements.repayment.setCustomValidity(output.textContent);}};
  for(const name of['principal','repayment','durationDays','asset']){form.elements[name].addEventListener('input',update);form.elements[name].addEventListener('change',update);}update();
 }
 // Only a known, stored hash is polled. Never retries a transaction or signs.
 function watcher({read,current:ctx,verify,run,visible=()=>!global.document?.hidden,set=setTimeout,clear=clearTimeout}){
  let timer=null,attempt=0,identity='',stopped=false;
  function poke(){if(stopped||timer)return;const c=ctx(),entry=read();if(!c.account||c.chain!==56||!entry?.hash||!same(entry.account,c.account)||entry.phase==='wallet-rejected')return;const key=c.walletVersion+':'+c.account+':'+entry.hash;if(identity!==key){identity=key;attempt=0;}timer=set(async()=>{timer=null;if(stopped)return;if(!visible()){poke();return;}const now=ctx(),latest=read();if(!current(c,now)||!same(latest?.hash,entry.hash)){poke();return;}attempt++;try{await run(()=>verify(entry.hash,true));}finally{poke();}},attempt<2?1500:attempt<5?4000:10000);}
  return{poke,stop(){stopped=true;if(timer)clear(timer);timer=null;}};
 }
 const period=v=>/^\d+ 秒$/.test(v)&&BigInt(v.split(' ')[0])%86400n===0n?String(BigInt(v.split(' ')[0])/86400n)+' 天':v;
 // Apply ONLY to unsigned reads, never a wallet submission or stored intent.
 function bounded(fn,ms=25000,set=setTimeout,clear=clearTimeout){return(...args)=>{let timer;return Promise.race([Promise.resolve().then(()=>fn(...args)),new Promise((_,reject)=>{timer=set(()=>reject(Object.assign(Error('只读核验超时，未请求钱包；请重试或更换抵押物。'),{code:'H_READ_TIMEOUT'})),ms);})]).finally(()=>clear(timer));};}

 function redemptionMarkup(q,rows,button){
  const all=[...rows.primary,...rows.detail],identity=all.find(r=>['本次取回整机','对应矿机份额'].includes(r.label)),cost=all.find(r=>r.label==='最多销毁'),fee=all.find(r=>r.label==='最高网络费');
  if(!identity||!cost||!fee)throw Error('兑换信息暂未读全，请重新核验；本次未请求签名。');
  const escape=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),row=r=>'<div class="hn-review-row"><span>'+escape(r.label)+'</span><strong>'+escape(r.value)+'</strong></div>';
  return '<div class="hc-result"><span>最多使用</span><strong>'+escape(cost?.value||'待核验')+'</strong></div>'+(identity?row({label:'获得'+(q.action==='redeemShares'?'份额':'整机'),value:identity.value}):'')+(fee?row(fee):'')+'<details class="hn-review-args"><summary>兑换与合约详情</summary>'+all.map(row).join('')+'</details><label class="hn-check"><input id="hn-real-confirm" type="checkbox">我已核对兑换资产、H 数量和网络费。</label><div class="hn-actions">'+button('返回','close','',true)+button('确认兑换','sign','',false,true)+'</div>';
 }


 const p2pActions=new Set(['requestLoan','createOffer','takeOffer','fundLoan','repay','renew','addCollateral','withdrawPartial','withdrawCollateral','claimCollateralIncome','foreclose','observeRisk','priceDelivery','cancelRequest','cancelOffer','withdrawFundingExcess','withdrawLending']);
 function p2pMarkup(q,rows,button){
  const all=[...rows.primary,...rows.detail],escape=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),row=r=>'<div class="hn-review-row"><span>'+escape(r.label)+'</span><strong>'+escape(r.label==='周期'?period(r.value):r.value)+'</strong></div>';
  const technical=/^参数|核验摘要|资产核验摘要|^真实方法$|^钱包 nonce$|^网络 \/ 签名钱包$|^钱包$|^网络$|目标合约|调用合约|^调用$|^nonce$|授权对象|授权范围|授权给|本笔授权|本笔只授权|^本笔作用$|^本笔 BNB|^入账|^借款人$|^出借人$/;
  const fee=all.find(r=>['最高网络费','最大网络费（预留上限）'].includes(r.label)),dedupe=new Set(),primary=all.filter(r=>!technical.test(r.label)&&!['最高网络费','最大网络费（预留上限）','平台借贷费','本金 / 一期应还','本笔作用','规则','交割','续期','续期风险规则','最大卖出滑点','挂单截止','收益口径'].includes(r.label)).filter(r=>{const k=r.label+':'+r.value;if(dedupe.has(k))return false;dedupe.add(k);return true;});
  const titles={requestLoan:'确认借入',createOffer:'确认借出',takeOffer:'确认借入',fundLoan:'确认出借',repay:'确认还款',renew:'确认续期',addCollateral:'补充抵押',withdrawPartial:'取回抵押',withdrawCollateral:'取回抵押',claimCollateralIncome:'领取收益',foreclose:'确认交割',observeRisk:'确认观察',priceDelivery:'确认交割',cancelRequest:'撤回借入单',cancelOffer:'撤回借出单',withdrawFundingExcess:'领取余款',withdrawLending:'领取资金'};
  return '<section class="pc-operation-summary">'+primary.map(row).join('')+(fee?row({label:'网络费上限',value:fee.value}):'')+'</section><details class="hn-review-args"><summary>授权与完整借贷条款</summary>'+all.map(row).join('')+'</details><p class="pc-operation-note">'+(q.stage==='approval'?'本次先授权，完成后继续本笔借贷；每笔交易仍由你在钱包确认。':'请核对金额与条款，再在钱包确认。')+'</p><label class="hn-check"><input id="hn-real-confirm" type="checkbox">我已核对金额、期限、授权范围和网络费。</label><div class="hn-actions pc-operation-actions">'+button('返回','close','',true)+button(q.stage==='approval'?'授权并继续':titles[q.action]||'确认并继续','sign','',false,true)+'</div>';
 }

 function reviewMarkup(q,rows,button,confirm){
  if(p2pActions.has(q.action))return p2pMarkup(q,rows,button);
  if(['redeemNative','redeemShares'].includes(q.action))return redemptionMarkup(q,rows,button);
  if(global.HashpoolConversion?.supports(q))return global.HashpoolConversion.markup(q,rows,button,confirm);
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const markup=list=>list.map(r=>'<div class="hn-review-row"><span>'+esc(r.label)+'</span><strong>'+esc(r.label==='周期'?period(r.value):r.value)+'</strong></div>').join('');
  return'<div>'+markup(rows.primary)+'</div><details class="hn-review-args"><summary>完整调用参数</summary>'+markup(rows.detail)+'</details><div class="hn-warning">'+(q.stage==='approval'?'本笔只做资产授权。确认后页面会自动进入下一步发布确认；不会自动签名或重复提交。':'真实资产操作。请核对数量、币种、费用、接收人和完整借贷条款；网络费由本次签名人承担。')+'</div><label class="hn-check"><input id="hn-real-confirm" type="checkbox">我已核对本笔权限或付款及条款，理解风险，再打开原钱包确认。</label><div class="hn-actions">'+button('返回 / 暂不签署','close','',true)+button(confirm(q),'sign','',false,true)+'</div>';
 }
 const api={current,assertCurrent,controls,complete,friendly,terms,bindTerms,watcher,period,reviewMarkup,bounded};if(typeof module==='object'&&module.exports)module.exports=api;else global.HashpoolProduct=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
