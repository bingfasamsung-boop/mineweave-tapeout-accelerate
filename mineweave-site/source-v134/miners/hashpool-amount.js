(function(global){
 'use strict';
 // Read-only form assistance. Final balances, allowance, value and gas are
 // independently checked by the unchanged transaction preparation/review.
 const UNIT=10n**18n,MAX_H=10n**30n,GAS_UNITS=500000n;
 const equal=(a,b)=>String(a||'').toLowerCase()===String(b||'').toLowerCase();
 function quantity({side,balance,price=0n,percent,reserve=0n}){
  balance=BigInt(balance);price=BigInt(price);reserve=BigInt(reserve);
  if(![25,50,75,100].includes(percent)||balance<0n||reserve<0n)throw Error('INVALID_AMOUNT_INPUT');
  const budget=(balance>reserve?balance-reserve:0n)*BigInt(percent)/100n;
  if(side==='sell')return budget;
  if(side!=='buy'||price<=0n)return 0n;
  // Match HashrateMarket.list: floor(q*p/1e18) + floor(gross*50/10000).
  let lo=0n,hi=budget;
  while(lo<hi){const mid=(lo+hi+1n)/2n;if(mid+mid/200n<=budget)lo=mid;else hi=mid-1n;}
  let q=((lo+1n)*UNIT-1n)/price;if(q>MAX_H)q=MAX_H;
  return q*price/UNIT>=200n?q:0n;
 }
 async function readBalance({wallet,account,token,native=false,current,timeout=8000,set=setTimeout,clear=clearTimeout}){
  let timer;
  const work=(async()=>{
   const identity=async()=>{const[c,a]=await Promise.all([wallet.request({method:'eth_chainId'}),wallet.request({method:'eth_accounts'})]);if(BigInt(c)!==56n||!equal(a?.[0],account)||!current())throw Error('AMOUNT_WALLET_CHANGED');};
   await identity();const block=await wallet.request({method:'eth_blockNumber'});
   if(!/^0x[0-9a-f]+$/i.test(block))throw Error('AMOUNT_BLOCK_UNKNOWN');
   const params=native?[account,block]:[{to:token,data:'0x70a08231'+account.slice(2).toLowerCase().padStart(64,'0')},block];
   const [raw,gas]=await Promise.all([wallet.request({method:native?'eth_getBalance':'eth_call',params}),native?wallet.request({method:'eth_gasPrice'}):'0x0']);
   if(!/^0x[0-9a-f]+$/i.test(raw)||!/^0x[0-9a-f]+$/i.test(gas)||native&&BigInt(gas)<=0n)throw Error('AMOUNT_BALANCE_UNKNOWN');
   await identity();return{balance:BigInt(raw),reserve:native?BigInt(gas)*GAS_UNITS:0n,block};
  })();
  try{return await Promise.race([work,new Promise((_,reject)=>{timer=set(()=>reject(Error('AMOUNT_READ_TIMEOUT')),timeout);})]);}finally{clear(timer);}
 }
 function mount({form,side,current,E,state}){
  if(!form||!['sell','buy'].includes(side))return;
  const c=current(),dialog=form.closest('dialog'),input=form.elements.quantity,asset=form.elements.asset,price=form.elements.price,doc=form.ownerDocument;
  if(!input||!asset||!price||c.chain!==56||!/^0x[0-9a-f]{40}$/i.test(c.account||''))return;
  const field=input.closest('label'),wrapper=doc.createElement('div'),balance=doc.createElement('small'),presets=doc.createElement('div'),note=doc.createElement('div'),status=doc.createElement('span'),retry=doc.createElement('button');
  wrapper.className='ha-quantity';field.before(wrapper);wrapper.append(field);balance.className='ha-balance';balance.setAttribute('aria-live','polite');field.querySelector('.hn-field-label').append(balance);
  presets.className='ha-presets';presets.setAttribute('role','group');presets.setAttribute('aria-label',side==='sell'?'按 H 余额填写':'按结算余额及买方手续费计算 H 数量');
  for(const p of[25,50,75,100]){const b=doc.createElement('button');b.type='button';b.textContent=p+'%';b.dataset.haPercent=p;b.setAttribute('aria-pressed','false');presets.append(b);}wrapper.append(presets);
  note.className='ha-note';status.setAttribute('role','status');retry.type='button';retry.textContent='重读余额';note.append(status,retry);wrapper.append(note);
  let latest=null,running=false,active=0,sequence=0,disposed=false;
  const valid=()=>{const n=current();return!disposed&&form.isConnected&&!!dialog?.open&&equal(c.account,n.account)&&n.chain===56&&c.wallet===n.wallet&&c.walletVersion===n.walletVersion;};
  const unit=()=>side==='sell'?'H':asset.value;
  const fmt=(n,a)=>E.formatUnits(n,a==='BEM'?8:18).replace(/\.0$/,'');
  const parsedPrice=()=>{try{const s=price.value.trim();return /^\d+(\.\d+)?$/.test(s)?E.parseUnits(s,asset.value==='BEM'?8:18):0n;}catch{return 0n;}};
  function apply(){
   if(!valid()||!latest||!active)return;
   const p=parsedPrice();if(side==='buy'&&p<=0n)return;
   input.value=fmt(quantity({side,...latest,price:p,percent:active}),'H');input.dispatchEvent(new Event('input',{bubbles:true}));
  }
  let filling=false;
  function paint(){
   const u=unit(),cached=side==='sell'?state?.myH:u==='BEM'?state?.myBem:state?.myBnb;
   balance.textContent=latest?'可用 '+fmt(latest.balance>latest.reserve?latest.balance-latest.reserve:0n,u)+' '+u:running&&cached!=null?'余额 '+fmt(cached,u)+' '+u+' · 更新中':running?'正在读取余额…':'余额暂未读到';
   for(const b of presets.children){b.disabled=!valid()||!latest||side==='buy'&&parsedPrice()<=0n;b.setAttribute('aria-pressed',String(Number(b.dataset.haPercent)===active));}
   retry.disabled=running||!valid();
   status.textContent=!latest?(running?'仅查询，不会请求签名。':'读取失败不影响手动填写，可重试。'):side==='sell'?'未成交卖单不冻结 H，实际成交时重新核验余额。':parsedPrice()<=0n?'先填写价格，自动计算可买 H 数量。':'已计入买方 0.5% 手续费。';
   if(latest?.reserve)status.textContent+=' 已按 500,000 Gas 预留约 '+fmt(latest.reserve,'BNB')+' BNB；最终网络费由钱包核验。';
  }
  async function refresh(){
   const ticket=++sequence,u=unit();latest=null;running=true;paint();
   try{const token=side==='sell'?state?.addresses?.BscPooledH:state?.bem;if(u!=='BNB'&&!/^0x[0-9a-f]{40}$/i.test(token||''))throw Error('AMOUNT_TOKEN_UNKNOWN');
    const result=await readBalance({wallet:c.wallet,account:c.account,token,native:u==='BNB',current:valid});
    if(ticket!==sequence||!valid()||u!==unit())return;latest=result;if(active){filling=true;try{apply();}finally{filling=false;}}
   }catch{}finally{if(ticket===sequence&&valid()){running=false;paint();}}
  }
  presets.addEventListener('click',e=>{const b=e.target.closest('[data-ha-percent]');if(!b||b.disabled||!valid())return;active=Number(b.dataset.haPercent);filling=true;try{apply();}finally{filling=false;}paint();});
  input.addEventListener('input',()=>{if(!filling){active=0;paint();}});
  price.addEventListener('input',()=>{if(active){filling=true;try{apply();}finally{filling=false;}}paint();});
  asset.addEventListener('change',()=>{if(side==='buy'){if(active)input.value='';void refresh();}});
  retry.addEventListener('click',()=>{void refresh();});dialog.addEventListener('close',()=>{disposed=true;++sequence;},{once:true});void refresh();
  return{dispose(){disposed=true;++sequence;}};
 }
 const exported={quantity,readBalance,mount,GAS_UNITS};if(typeof module==='object'&&module.exports)module.exports=exported;else global.HashpoolAmount=Object.freeze(exported);
})(typeof globalThis==='object'?globalThis:this);
