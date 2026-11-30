(function(global){
 'use strict';
 const prefix='/api/hashpool-next/app/owned-assets?',same=(a,b)=>String(a||'').toLowerCase()===String(b||'').toLowerCase();
 const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const integer=x=>typeof x==='string'&&/^[1-9]\d*$/.test(x)&&x.length<=78&&BigInt(x)<2n**256n;
 function validate(q,{account,kind,version}){
  if(q?.schema!=='h-wallet-assets-v1'||q.scope!=='hashpool-entry'||q.chainId!==56||!same(q.account,account)||q.kind!==kind||q.planHash!==version.planHash||q.artifactHash!==version.artifactHash||q.readOnly!==true||!Number.isSafeInteger(q.block)||q.block<1||!/^0x[0-9a-f]{64}$/i.test(q.blockHash||'')||!Array.isArray(q.rows)||q.rows.length>512)throw Error('钱包资产核验不一致，请刷新后再试。');
  const keys=new Set();
  for(const r of q.rows){const k=r.collection+':'+r.tokenId;if(!integer(r.tokenId)||!integer(r.quantity)||typeof r.eligible!=='boolean'||keys.has(k)||(kind==='SHARES'?r.collection!=='shares':!['tapeOut','behemoth'].includes(r.collection)||r.quantity!=='1'))throw Error('钱包资产格式暂未核验，请重试。');keys.add(k);}
  return q;
 }
 function createReader({api,current,kind,version,onBatch=()=>{},onState=()=>{},live=()=>true,set=setTimeout,clear=clearTimeout,maxRounds=24}){
  const initial=current(),account=initial.account;let serial=0,timer=null,active=false,closed=false,rounds=0;
  const valid=()=>!closed&&live()&&current().chain===56&&current().walletVersion===initial.walletVersion&&same(current().account,account);
  const cancelTimer=()=>{if(timer!==null)clear(timer);timer=null;};
  function pause(note='已暂停查找；已找到的资产保留。'){serial++;active=false;cancelTimer();onState({running:false,note});}
  async function tick(ticket,reset){
   if(ticket!==serial||!active||!valid())return;
   try{
    const q=validate(await api(prefix+new URLSearchParams({account,kind,...(reset?{reset:'1'}:{})})),{account,kind,version});
    if(ticket!==serial||!active||!valid())return;
    rounds++;onBatch(q);
    if(q.complete){active=false;onState({running:false,complete:true,note:''});}
    else if(rounds>=maxRounds){active=false;onState({running:false,complete:false,note:'已保留本批结果，可继续自动查找其余资产。'});}
    else{onState({running:true,complete:false,note:''});timer=set(()=>{timer=null;void tick(ticket,false);},350);}
   }catch{if(ticket===serial&&valid()){active=false;onState({running:false,complete:false,note:'资产读取暂不可用，不代表没有资产。已找到的结果保留，可重试或手动核验。'});}}
  }
  return{start(reset=false){cancelTimer();if(!valid())return Promise.resolve();const ticket=++serial;rounds=0;active=true;onState({running:true,complete:false,note:''});return tick(ticket,reset);},pause,dispose(){closed=true;serial++;active=false;cancelTimer();},valid};
 }
 async function shareReview(q,{plan,artifacts,wallet,E,assets},set=setTimeout,clear=clearTimeout){
  if(['redeemNative','redeemShares'].includes(q.action)&&global.HashpoolConversionRead)return global.HashpoolConversionRead.redemptionRows(q,{plan,artifacts,wallet,E,assets});
  if(q.action==='depositNative')return(global.HashpoolConversion||require('./hashpool-conversion.js')).related(q,{plan,artifacts,wallet,E,assets},set,clear);
  if(q.action==='depositShares')return(global.HashpoolConversion||require('./hashpool-conversion.js')).related(q,{plan,artifacts,wallet,E,assets},set,clear);
  const{LEDGER,TAPE,BEHEMOTH}=assets,need=v=>{if(!v)throw Error('H_SHARE_IDENTITY_UNAVAILABLE');};
  if(!['depositShares','redeemShares'].includes(q.action))return[];
  const fallback=[{label:'对应矿机份额',value:'本次 '+q.input.quantity+' 份（矿机名称与整机总份数待核验）'}];let timer,live=true;
  try{return await Promise.race([(async()=>{
   const read=async(address,abi,method,id)=>{const i=new E.Interface(abi),raw=await(global.HashpoolConversion||require('./hashpool-conversion.js')).readCall(wallet,[{to:address,data:i.encodeFunctionData(method,[id])},'latest'],()=>live);return i.decodeFunctionResult(method,raw);};let id=q.input.id;
   if(q.action==='redeemShares'){const m=(await read(plan.addresses.BscPooledH,artifacts.BscPooledH.abi,'miner',id))[0];need(same(m.collection,LEDGER),'H_SHARE_IDENTITY_UNAVAILABLE');id=m.tokenId;}
   const s=await read(LEDGER,['function seriesInfo(uint256) view returns(address collection,uint256 tokenId,uint256 total,address creator,bool redeemed)'],'seriesInfo',id),name=same(s.collection,TAPE)?'TapeOut':same(s.collection,BEHEMOTH)?'Behemoth':null;
   need(name&&s.tokenId>0n&&BigInt(q.input.quantity)>0n&&s.total>=BigInt(q.input.quantity),'H_SHARE_IDENTITY_UNAVAILABLE');
   const rows=[{label:'对应矿机份额',value:name+' #'+s.tokenId+' · 本次'+(q.action==='depositShares'?'转换':'取回')+' '+q.input.quantity+' 份 / 整机共 '+s.total+' 份'}];if(q.action==='depositShares'&&plan.children?.inspector)rows.push(...(await(global.HashpoolConversion||require('./hashpool-conversion.js')).related(q,{plan,artifacts,wallet,E,assets},set,clear)).filter(r=>r.label!=='对应矿机份额'));return rows;
  })(),new Promise(resolve=>{timer=set(()=>resolve(fallback),10000);})]);}catch{return fallback;}finally{live=false;clear(timer);}
 }
 function mount({form,api,current,action,version}){
  if(!form||!['depositNative','depositShares'].includes(action))return;
  const shares=action==='depositShares',kind=shares?'SHARES':'MINER',doc=form.ownerDocument,dialog=form.closest('dialog'),id=form.elements.id,quantity=form.elements.quantity,collection=form.elements.collection;
  const box=doc.createElement('section');box.className='hn-owned-picker hn-entry-picker';box.setAttribute('aria-label',shares?'本钱包矿机份额':'本钱包整机');
  const manual=doc.createElement('details'),summary=doc.createElement('summary');manual.className='hn-manual-asset';summary.textContent='手动输入 / 查看资产编号';manual.append(summary);
  for(const control of [collection,id].filter(Boolean)){const field=control.closest('.form-field');if(field)manual.append(field);}
  form.prepend(box,manual);
  const rows=new Map();let selected=null,running=false,complete=false,note='',assetNote='',selecting=false,reader;
  const label=r=>r.label+(!shares?' · 算力 '+(integer(r.hashrate)?r.hashrate+' H':'待核验'):'');
  const busy=()=>form.closest('.hn-shell')?.getAttribute('aria-busy')==='true';
  function bound(){
   if(!quantity)return;
   quantity.setCustomValidity('');quantity.removeAttribute('max');
   if(selected){quantity.max=selected.quantity;if(!integer(quantity.value)||BigInt(quantity.value)>BigInt(selected.quantity))quantity.setCustomValidity('本次转换请填写 1 到 '+selected.quantity+' 之间的整数份。');}
  }
  function paint(){
   const status=assetNote||note||(running?'正在自动查找，已找到的先显示…':complete?(rows.size?'已核验本钱包资产，点选后即可转换。':'本轮未发现可用资产；可刷新或按编号核验。'):'查找尚未完成，不代表没有资产。');
   box.innerHTML='<div class="hn-owned-top"><strong>'+ (shares?'选择钱包中的矿机份额':'选择钱包中的整机')+'</strong><button type="button" data-hw-refresh '+(running?'disabled':'')+'>刷新</button></div><p role="status">'+esc(status)+'</p><div class="hn-owned-list">'+[...rows.entries()].map(([key,r])=>'<button type="button" data-hw-pick="'+key+'" aria-pressed="'+(selected?.collection+':'+selected?.tokenId===key)+'" '+(!r.eligible?'disabled':'')+'>'+(global.TapeFlowUI?.icon(shares?'shares':'miner')||'')+'<span><strong>'+esc(label(r))+'</strong>'+(r.reason?'<small>'+esc(r.reason)+'</small>':'')+'</span></button>').join('')+'</div>'+(selected?'<p class="hn-entry-selected">已选择：'+esc(label(selected))+'</p>':'')+(!complete?'<button type="button" class="btn secondary" '+(running?'data-hw-pause':'data-hw-more')+'>'+(running?'暂停查找':'继续自动查找')+'</button>':'');
  }
  function select(r){
   if(!r?.eligible||!reader.valid()||busy())return;selected=r;assetNote='';selecting=true;id.value=r.tokenId;if(collection)collection.value=r.collection;
   // Keep a deliberate partial quantity. Selecting an asset never means all shares.
   if(quantity&&(!integer(quantity.value)||BigInt(quantity.value)>BigInt(r.quantity)))quantity.value='1';
   id.setCustomValidity('');for(const control of [collection,id,quantity].filter(Boolean))control.dispatchEvent(new Event('input',{bubbles:true}));
   selecting=false;manual.open=false;bound();paint();
  }
  reader=createReader({api,current,kind,version,live:()=>form.isConnected&&!!dialog?.open,onBatch:q=>{
   if(q.replaceRows)rows.clear();for(const key of q.checkedKeys||[])rows.delete(key);for(const r of q.rows)rows.set(r.collection+':'+r.tokenId,r);
   if(selected){const next=rows.get(selected.collection+':'+selected.tokenId);if(!next?.eligible){selected=null;id.value='';selecting=true;id.dispatchEvent(new Event('input',{bubbles:true}));selecting=false;id.setCustomValidity('资产状态已变化，请重新选择。');assetNote='所选资产已变化，请选择当前钱包中的可用资产。';}else selected=next;}
   else if(id.value){const restored=rows.get((shares?'shares':collection?.value)+':'+id.value);if(restored?.eligible)selected=restored;}
   complete=q.complete===true;bound();paint();
  },onState:s=>{running=s.running;complete=s.complete===true;note=s.note||'';paint();}});
  box.addEventListener('click',e=>{
   if(busy()||!reader.valid())return;const pick=e.target.closest('[data-hw-pick]');
   if(pick&&!pick.disabled)select(rows.get(pick.dataset.hwPick));else if(e.target.closest('[data-hw-refresh]'))void reader.start(true);else if(e.target.closest('[data-hw-pause]'))reader.pause();else if(e.target.closest('[data-hw-more]'))void reader.start();
  });
  form.addEventListener('input',()=>{if(selecting)return;id.setCustomValidity('');if(selected&&(id.value!==selected.tokenId||collection&&collection.value!==selected.collection))selected=null;bound();paint();});
  form.addEventListener('invalid',e=>{if(manual.contains(e.target))manual.open=true;},true);
  dialog?.addEventListener('close',()=>reader.dispose(),{once:true});void reader.start();return{dispose:()=>reader.dispose()};
 }
 const exported={validate,createReader,mount,shareReview};if(typeof module==='object'&&module.exports)module.exports=exported;else global.HashpoolOwnedPicker=Object.freeze(exported);
})(typeof globalThis==='object'?globalThis:this);
