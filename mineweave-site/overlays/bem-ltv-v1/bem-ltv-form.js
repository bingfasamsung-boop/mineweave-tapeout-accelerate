(function(g){
 'use strict';
 const forms=new WeakMap(),BEM=100000000n,MAX=2n**128n-1n,TTL=30000;
 const need=(ok,message)=>{if(!ok)throw Error(message);},min=(a,b)=>a<b?a:b;
 function required(principal,unitValue){need(principal>0n&&unitValue>0n,'请填写有效借款金额。');const d=unitValue*6000n;return(principal*10000n*BEM+d-1n)/d;}
 function parse(value,decimals,E){need(typeof value==='string'&&value.length<=80&&/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value),'请填写普通正数金额。');const n=E.parseUnits(value,decimals);need(n>0n&&n<(decimals===8?MAX+1n:2n**256n),'金额超出允许范围。');return n;}
 function mount({form,action,current,E=g.ethers,reader=opts=>g.HashpoolBemLtvRead.create(opts),clock=Date.now,set=g.setTimeout,clear=g.clearTimeout,delay=400}={}){
  if(action!=='requestLoan'||!form?.elements?.collateral||!form.elements.quantity||!form.elements.principal||!form.elements.asset)return null;
  forms.get(form)?.dispose();const doc=form.ownerDocument,dialog=form.closest('dialog'),quantity=form.elements.quantity,principal=form.elements.principal,kind=form.elements.collateral,asset=form.elements.asset,owner=current(),panel=doc.createElement('div'),note=doc.createElement('output'),retry=doc.createElement('button');panel.dataset.bemLtv='true';panel.className='bltv-limit';panel.hidden=true;note.setAttribute('role','status');note.setAttribute('aria-live','polite');retry.type='button';retry.className='bltv-retry';retry.textContent='重新读取额度';retry.hidden=true;panel.append(note,retry);quantity.closest('label').after(panel);
  let stopped=false,seq=0,timer,liveReader,ready=null,owned=false,updating=false,side='quantity';
  const enabled=()=>kind.value==='BEM',contextOK=()=>{const c=current();return c.chain===56&&c.walletVersion===owner.walletVersion&&String(c.account).toLowerCase()===String(owner.account).toLowerCase();},active=()=>!stopped&&form.isConnected&&(!dialog||dialog.open)&&contextOK(),format=(n,d)=>E.formatUnits(n,d).replace(/\.0$/,'');
  const validity=text=>{if(enabled()){principal.setCustomValidity(text);owned=true;}else if(owned){principal.setCustomValidity('');owned=false;}};
  function invalidate(){seq++;clear(timer);timer=null;liveReader?.dispose();liveReader=null;ready=null;retry.hidden=true;}
  function write(el,value){if(el.value===value)return;updating=true;try{el.value=value;el.dispatchEvent(new doc.defaultView.Event('input',{bubbles:true}));}finally{updating=false;}}
  function valid(){need(active(),'钱包或表单已变化，请重新打开。');if(!enabled())return true;need(asset.value==='USDT','BEM 抵押只支持借入 USDT。');need(ready&&clock()-ready.time<=TTL&&ready.quantity===quantity.value&&ready.principal===principal.value,'BEM 60% 额度尚未核验，请等待或重新读取额度。');need(parse(principal.value,18,E)<=ready.maximum,'借入金额超过 BEM 抵押估值的 60%，请调整。');return true;}
  async function update(which=side){
   invalidate();panel.hidden=!enabled();if(!enabled()){validity('');note.textContent='';return;}if(!active())return;side=which;
   let p,q;try{need(asset.value==='USDT','BEM 抵押只支持借入 USDT。');if(which==='principal')p=parse(principal.value,18,E);else q=parse(quantity.value,8,E);}catch(e){validity('请填写 BEM 抵押数量和借入金额。');note.textContent='按核验抵押价值的 60% 计算最高可借额。';return;}
   const ticket=seq,check=()=>{need(active()&&enabled()&&ticket===seq,'BEM_LTV_CANCELLED');};let r;
   note.textContent='正在核验 BEM 60% 可借额度…';validity('BEM 60% 额度正在核验，请稍候。');
   try{
    r=liveReader=reader({E,clock,assertCurrent:check});let result,changed=false;
    if(which==='principal'){
     const unit=await r.quote(BEM);check();q=required(p,unit.value);need(q>0n&&q<=MAX,'所需 BEM 数量超出允许范围。');result=await r.quote(q);check();need(p<=result.maximum,'该借款金额超过当前 BEM 可借上限，请减少金额。');
     const v=format(q,8);changed=quantity.value!==v;write(quantity,v);
    }else{
     result=await r.quote(q);check();need(result.maximum>0n,'当前抵押数量不足以形成可借额度。');let old;try{old=parse(principal.value,18,E);}catch{old=0n;}if(old===0n||old>result.maximum){write(principal,format(result.maximum,18));changed=true;}
    }
    check();ready={time:clock(),quantity:quantity.value,principal:principal.value,maximum:result.maximum};validity('');note.textContent='按核验抵押价值的 60%，最多可借 '+format(result.maximum,18)+' USDT。'+(which==='principal'&&changed?'已向上计算所需 BEM 抵押数量。':changed?'借入金额已联动调整至额度内。':'');retry.hidden=true;
   }catch(e){if(active()&&enabled()&&ticket===seq){validity('BEM 可借额度暂未核验，请重新读取。');note.textContent=/超过|超出|不足/.test(e.message)?e.message:'BEM 额度暂未读全，已保留填写；请重新读取。';retry.hidden=false;}}
   finally{r?.dispose();if(liveReader===r)liveReader=null;}
  }
  function schedule(which){if(updating)return;side=which;invalidate();panel.hidden=!enabled();if(!enabled()){validity('');note.textContent='';return;}validity('BEM 60% 额度正在核验，请稍候。');note.textContent='按核验抵押价值的 60% 自动联动。';timer=set(()=>{timer=null;void update(which);},delay);}
  const input=e=>{if(updating)return;if(e.target===principal)schedule('principal');else if(e.target===quantity)schedule('quantity');},change=e=>{if(updating)return;if(e.target===kind||e.target===asset)schedule(quantity.value?'quantity':'principal');},submit=e=>{if(!enabled())return;try{valid();}catch(error){e.preventDefault();e.stopImmediatePropagation();note.textContent=error.message;if(active())void update(side);}},retryClick=()=>void update(side);
  function dispose(){if(stopped)return;invalidate();stopped=true;form.removeEventListener('input',input);form.removeEventListener('change',change);form.removeEventListener('submit',submit,true);retry.removeEventListener('click',retryClick);dialog?.removeEventListener('close',dispose);if(owned)principal.setCustomValidity('');panel.remove();forms.delete(form);}
  const api={dispose,assertReady:valid,update};forms.set(form,api);form.addEventListener('input',input);form.addEventListener('change',change);form.addEventListener('submit',submit,true);retry.addEventListener('click',retryClick);dialog?.addEventListener('close',dispose);if(enabled())schedule(quantity.value?'quantity':'principal');return api;
 }
 function assertReady(form){const s=forms.get(form);need(s,'BEM 60% 额度尚未连接，请重新打开表单。');return s.assertReady();}
 const api=Object.freeze({mount,assertReady,required,parse});if(typeof module==='object'&&module.exports)module.exports=api;else g.HashpoolBemLtv=api;
})(typeof globalThis==='object'?globalThis:this);
