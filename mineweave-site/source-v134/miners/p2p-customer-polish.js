(function(g){
 'use strict';
 // Presentation adapter only. Existing form values, validation and wallet workflow remain authoritative.
 const TYPES=Object.freeze([['H','H 算力','H','income'],['BEM','BEM','BEM','income'],['MINER','矿机整机','台','miner'],['SHARES','矿机份额','份','shares']]);
 const MINER=new Set(['MINER','SHARES']);
 function gateMatches(s,p){return !!(p&&s&&s.chainId===56&&p.chain===56&&s.deployed===true&&s.gate?.ok===true&&s.planHash===p.planHash&&s.artifactHash===p.artifactHash);}
 function create({document:doc,request,identity,plan=()=>g.MinerCollateralCore?.P,set=g.setTimeout,clear=g.clearTimeout}={}){
  if(!doc)return{scan(){},dispose(){}};
  const forms=new WeakMap(),liveForms=new Set();let observer,scheduled=false,stopped=false;
  identity ||= ()=>{const account=doc.querySelector('#wallet-address')?.title||'',chain=doc.querySelector('#network')?.value||'';return JSON.stringify([account.toLowerCase(),chain]);};
  request ||= async()=>{const url=g.MinerRelease?.api('/api/miner-collateral/app/status');if(!url)throw Error('OFFICIAL_READ_ENDPOINT_REQUIRED');const r=await g.fetch(url,{method:'GET',cache:'no-store',credentials:'omit',signal:g.AbortSignal.timeout(8000)});if(!r.ok)throw Error('MC_STATUS_UNAVAILABLE');const raw=await r.text();if(raw.length>131072)throw Error('MC_STATUS_SIZE');return JSON.parse(raw);};
  const text=(node,value)=>{if(node.textContent!==value)node.textContent=value;};
  const isCurrent=s=>!stopped&&s.form.isConnected&&identity()===s.identity;
  function refreshState(s){
   const kind=s.select.value,miner=MINER.has(kind),current=isCurrent(s),busy=s.select.disabled||s.form.closest('.hn-shell')?.getAttribute('aria-busy')==='true';
   for(const [value]of TYPES){const option=[...s.select.options].find(o=>o.value===value),optionDisabled=!(current&&s.phase==='ready');if(MINER.has(value)&&option&&option.disabled!==optionDisabled)option.disabled=optionDisabled;}
   // Native controls own the busy lock. Only invalidate this editor after an identity change;
   // never re-enable it here while the original workflow is awaiting a read or wallet.
   if(!current&&!s.select.disabled)s.select.disabled=true;
   const labels={H:['抵押 H 数量','H'],BEM:['抵押 BEM 数量','BEM'],MINER:['抵押整机数量','台'],SHARES:['抵押份额数量','份']},label=labels[kind]||labels.H;
   text(s.quantityText,label[0]);text(s.unit,label[1]);text(s.legend,s.lender?'接受的抵押物':'选择抵押物');
   text(s.context,s.lender?'这是借款方需要提供的抵押物，不是从你的钱包扣除抵押物。':kind==='MINER'?'选择本钱包的一台矿机，数量固定为 1 台。':kind==='SHARES'?'从本钱包选择矿机份额，数量填写可用范围内的整数。':kind==='BEM'?'BEM 抵押仅支持借入 USDT，具体额度以本次核验为准。':'按 H 数量抵押，支持借入 USDT 或 BEM。');
   const note=!current?'钱包或网络已变化，请关闭后重新打开表单。':s.phase==='ready'?'四种抵押物均可选择；资产与借贷条件会在提交前再次核验。':s.phase==='loading'?'正在连接整机与份额通道… H / BEM 可继续填写。':'整机与份额暂未连接，可重试；H / BEM 可继续填写。';
   text(s.status,note);const retryHidden=s.phase!=='error'||!current;if(s.retry.hidden!==retryHidden)s.retry.hidden=retryHidden;if(s.retry.disabled!==busy)s.retry.disabled=busy;
   if(miner&&(!current||s.phase!=='ready')){s.select.setCustomValidity('整机与份额通道尚未核验，请重试或选择其他抵押物。');s.validityOwned=true;}else if(s.validityOwned){s.select.setCustomValidity('');s.validityOwned=false;}
  }
  async function load(s){
   if(!isCurrent(s)||s.phase==='loading')return;
   const ticket=++s.ticket;s.phase='loading';refreshState(s);let timer;
   try{const result=await Promise.race([Promise.resolve().then(()=>request()),new Promise((_,reject)=>{timer=set(()=>reject(Error('MC_STATUS_TIMEOUT')),8500);})]);if(!isCurrent(s)||ticket!==s.ticket)return;if(!gateMatches(result,plan()))throw Error('MC_BINDING_CHANGED');s.phase='ready';}
   catch{if(isCurrent(s)&&ticket===s.ticket)s.phase='error';}
   finally{clear(timer);if(isCurrent(s)&&ticket===s.ticket)refreshState(s);}
  }
  function mount(form){
   if(forms.has(form))return forms.get(form);
   const select=form.elements.collateral,quantity=form.elements.quantity;if(!select||!quantity||!form.elements.principal||!form.elements.asset)return;
   const dialog=form.closest('.hn-dialog');if(!dialog)return;
   const label=select.closest('label'),grid=select.closest('.hn-dialog-grid');if(!label||!grid)return;
   const s={form,select,identity:identity(),phase:'idle',ticket:0,lender:/借出/.test(dialog.querySelector('h2')?.textContent||''),validityOwned:false};forms.set(form,s);liveForms.add(s);dialog.classList.add('pc-polished');form.classList.add('pc-loan-form');label.classList.add('pc-collateral-select');select.tabIndex=0;select.dataset.pcCollateral='true';select.setAttribute('aria-label',s.lender?'接受的抵押物':'抵押物类型');const nativeTitle=label.querySelector('.hn-field-label');if(nativeTitle)nativeTitle.hidden=true;
   for(const [value,name]of TYPES)if(![...select.options].some(o=>o.value===value)){const o=doc.createElement('option');o.value=value;o.textContent=name;o.disabled=MINER.has(value);o.dataset.pcAdded='true';select.append(o);}
   const fieldset=doc.createElement('fieldset');fieldset.className='pc-collateral';s.legend=doc.createElement('legend');fieldset.append(s.legend,label);
   s.context=doc.createElement('p');s.context.className='pc-context';s.status=doc.createElement('p');s.status.className='pc-connection';s.status.setAttribute('role','status');s.status.setAttribute('aria-live','polite');s.retry=doc.createElement('button');s.retry.type='button';s.retry.className='pc-retry';s.retry.textContent='重新连接整机 / 份额';s.retry.hidden=true;fieldset.append(s.context,s.status,s.retry);grid.before(fieldset);
   const qLabel=quantity.closest('label'),qTitle=qLabel.querySelector('.hn-field-label');s.quantityText=doc.createElement('span');for(const child of [...qTitle.childNodes])if(child.nodeType===3)child.remove();qTitle.append(s.quantityText);qLabel.classList.add('pc-quantity-field');const wrap=doc.createElement('span');wrap.className='pc-input-wrap';quantity.before(wrap);wrap.append(quantity);s.unit=doc.createElement('span');s.unit.className='pc-unit';s.unit.setAttribute('aria-hidden','true');wrap.append(s.unit);
   select.addEventListener('change',()=>refreshState(s));s.retry.addEventListener('click',()=>{void load(s);});refreshState(s);void load(s);return s;
  }
  function footer(dialog){
   const body=dialog.querySelector('.hn-dialog-content');if(!body)return;const edit=body.querySelector('form.pc-loan-form');if(edit){const actions=[...edit.children].find(n=>n.classList?.contains('hn-actions'));actions?.classList.add('pc-form-footer');}
   const consent=body.querySelector('.hn-check:has(#hn-real-confirm)');if(consent&&consent.parentElement===body){const actions=consent.nextElementSibling;if(actions?.classList.contains('hn-actions')){const bar=doc.createElement('div');bar.className='pc-review-footer';consent.before(bar);bar.append(consent,actions);dialog.classList.add('pc-polished');}}
  }
  function scan(){if(stopped)return;for(const form of doc.querySelectorAll('.hn-dialog form[data-hn-form="edit"]'))mount(form);for(const s of liveForms){if(!s.form.isConnected){s.ticket++;liveForms.delete(s);continue;}refreshState(s);}for(const dialog of doc.querySelectorAll('.hn-dialog'))footer(dialog);}
  function schedule(){if(scheduled||stopped)return;scheduled=true;g.queueMicrotask(()=>{scheduled=false;scan();});}
  function observe(){if(g.MutationObserver){observer=new g.MutationObserver(schedule);observer.observe(doc.body,{subtree:true,childList:true,attributes:true,attributeFilter:['title','value','disabled','aria-busy','open']});}scan();}
  return{scan,observe,dispose(){stopped=true;observer?.disconnect();for(const s of liveForms)s.ticket++;liveForms.clear();}};
 }
 const exported={create,gateMatches,TYPES};if(typeof module==='object'&&module.exports)module.exports=exported;else{g.P2PCustomerPolish=Object.freeze(exported);const start=()=>{if(docReady())create({document:g.document}).observe();};const docReady=()=>g.document?.body?.dataset.workspace==='customer';if(g.document?.readyState==='loading')g.document.addEventListener('DOMContentLoaded',start,{once:true});else start();}
})(typeof globalThis==='object'?globalThis:this);
