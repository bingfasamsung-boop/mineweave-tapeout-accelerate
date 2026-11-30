(function(root){
 'use strict';
 const formInput=(v,a,E,C)=>C.normalize({recipient:v.recipient.trim(),quantity:C.amount(v.quantity.trim(),E)},a,E);
 function create({host,context,checkWallet,storage=root.localStorage,lock,E=root.ethers,C=root.HashpoolTransferCore,clock=Date.now}){
  const doc=host.ownerDocument,ctx=()=>context(),product=root.HashpoolProduct;let identity=ctx(),prepared,balance=null,busy=false,checking=false,stopped=false,serial=0,debounce,watchTimer,identityTimer,attempt=0,discovered=false,anchor,info='';
  const dialog=doc.createElement('dialog');dialog.className='ht-dialog';dialog.setAttribute('aria-labelledby','ht-title');
  dialog.innerHTML='<form class="ht-form"><header><h2 id="ht-title"><span class="coin-logo coin-logo-h" aria-hidden="true"></span>H 转账</h2><button type="button" class="ht-close" data-ht="close" aria-label="关闭 H 转账">×</button></header><div class="ht-scroll"><div class="ht-status" role="status" aria-live="polite"></div><div class="ht-fields"><label class="ht-field">收款地址<input name="recipient" aria-label="收款地址" type="text" placeholder="0x 开头的 BSC 地址" autocomplete="off" spellcheck="false" maxlength="42" required></label><label class="ht-field"><span class="ht-amount-label">H 数量 <small data-ht-balance>余额读取中…</small></span><span class="ht-quantity"><input name="quantity" aria-label="转账 H 数量" type="text" inputmode="decimal" placeholder="0.00" autocomplete="off" maxlength="32" required><span>H</span></span></label><div class="ht-presets" aria-label="转账数量比例">'+[25,50,75,100].map(n=>'<button type="button" data-ht-percent="'+n+'">'+n+'%</button>').join('')+'</div><div class="ht-result"><span>对方收到</span><strong data-ht-result>— H</strong></div><div class="ht-fee"><span>网络费上限</span><strong data-ht-fee>填写后自动核验</strong></div><p class="ht-note">BSC 主网 · 无需授权 · 转账平台费 0</p><details class="ht-details"><summary>转账须知</summary><p>请核对完整收款地址，转账不能撤回。对方应使用支持 BSC 的钱包。转出前已记账的收益保留给你；之后按持有 H 参与分配。转走 H 可能导致现有卖单余额不足，卖单不会自动取消。合约地址收款后可能无法取回 H。</p></details></div><div class="ht-recovery" hidden><p data-ht-progress></p><a data-ht-link target="_blank" rel="noopener noreferrer" hidden>查看链上交易</a><div class="ht-hash" hidden><label class="ht-field">原钱包交易哈希<input name="hash" aria-label="原钱包交易哈希" type="text" autocomplete="off" placeholder="0x… 或 BscScan 交易链接"></label><button type="button" data-ht="recover">核验原交易（不会重发）</button></div></div></div><footer><button class="ht-submit" type="submit" disabled>填写地址和数量</button><small>仅一笔 H 转账，由原钱包确认；BNB 网络费另计。</small></footer></form>';
  host.append(dialog);const $=s=>dialog.querySelector(s),form=$('form'),recipient=$('[name="recipient"]'),quantity=$('[name="quantity"]'),submit=$('.ht-submit'),notice=$('.ht-status');
  const format=n=>E.formatUnits(n,18).replace(/\.0$/,''),entry=()=>ctx().account?C.pending(storage,ctx().account):null,liveEntry=()=>{const p=entry();return p&&p.phase!=='wallet-rejected'?p:null;};
  const source=c=>({...c,E,clock,storage,lock,current:ctx});
  const errorText=e=>product.friendly(e.shortMessage||e.message||'读取暂不可用，请稍后重试。');
  function say(text,error=false){info=text;notice.textContent=text;notice.classList.toggle('ht-error',error);}
  function paintEntry(){
   const slot=host.querySelector('[data-ht-slot]')||host.querySelector('.hn-head>div');if(!slot)return;if(anchor!==slot){anchor?.querySelector('[data-ht="open"]')?.remove();anchor=slot;}let b=slot.querySelector('[data-ht="open"]');if(!b){b=doc.createElement('button');b.type='button';b.className='ht-entry';b.dataset.ht='open';b.innerHTML=(root.TapeFlowUI?.icon('arrow')||'')+'<span>H 转账</span>';slot.append(b);}let p;try{p=liveEntry();}catch(e){b.disabled=false;return;}b.disabled=busy;const label=p?'查看转账进度':'H 转账',span=b.querySelector('span');if(span.textContent!==label)span.textContent=label;
  }
  function clearPreview(){prepared=null;serial++;clearTimeout(debounce);submit.disabled=true;$('[data-ht-fee]').textContent='填写后自动核验';$('[data-ht-result]').textContent='— H';}
  function inputs(){return formInput({recipient:recipient.value,quantity:quantity.value},ctx().account,E,C);}
  function isCurrent(c){const n=ctx();return c.wallet===n.wallet&&C.same(c.account,n.account)&&c.chain===n.chain&&c.walletVersion===n.walletVersion;}
  async function wallet(c){if(!c.account||!c.wallet)throw Error('请先连接页面右上方的钱包。');if(c.chain!==56)throw Error('请切换到 BSC 主网。');C.current(c,ctx());await product.bounded(checkWallet,10000)();C.current(c,ctx());}
  async function loadBalance(){const c=ctx();balance=null;$('[data-ht-balance]').textContent='余额读取中…';try{await wallet(c);const s=await C.snapshot(source(c));if(!isCurrent(c)||stopped)return;balance=s.balance;$('[data-ht-balance]').textContent='可用 '+format(balance)+' H';if(s.paused)say('算力池暂停 H 流转，请稍后再试。',true);}catch(e){if(isCurrent(c)){$('[data-ht-balance]').textContent='余额未读取';say(errorText(e),true);}}}
  async function preview(){
   clearTimeout(debounce);if(busy||stopped||!dialog.open||liveEntry())return;let input;try{input=inputs();C.normalize(input,ctx().account,E);}catch(e){say(errorText(e),true);submit.textContent='填写有效地址和数量';return;}
   const ticket=++serial,c=ctx();checking=true;submit.disabled=true;submit.textContent='正在核验转账…';say('正在核验余额和网络费，不会请求签名。');
   try{await wallet(c);const q=await C.prepare(input,source(c));if(ticket!==serial||!isCurrent(c)||stopped)return;prepared=q;balance=q.balance;$('[data-ht-balance]').textContent='可用 '+format(balance)+' H';$('[data-ht-result]').textContent=format(input.quantity)+' H';$('[data-ht-fee]').textContent=format(BigInt(q.request.gasLimit)*BigInt(q.request.gasPrice))+' BNB';say('请核对收款地址和数量，再到原钱包确认。');submit.textContent='确认转出 '+format(input.quantity)+' H';submit.disabled=false;}catch(e){if(ticket===serial&&isCurrent(c)){prepared=null;say(errorText(e),true);submit.textContent='重新核验';submit.disabled=false;}}finally{if(ticket===serial)checking=false;}
  }
  function showProgress(p){
   $('.ht-fields').hidden=!!p;$('.ht-recovery').hidden=!p;if(!p)return;clearPreview();submit.hidden=true;const q=p.prepared;let label='转账结果正在核验，不会重复发送。';if(q?.input)label=format(q.input.quantity)+' H → '+q.input.recipient;
   $('[data-ht-progress]').textContent=label;const link=$('[data-ht-link]');link.hidden=!C.hash(p.hash);if(!link.hidden)link.href='https://bscscan.com/tx/'+p.hash;$('.ht-hash').hidden=!!p.hash;
   say(p.hash?'已提交，正在等待链上确认。你可以关闭窗口继续浏览。':'原钱包提交结果未返回，正在查找原交易；请勿重复发送。');schedule();
  }
  async function open(){
   if(busy)return;identityChanged();let p;try{p=liveEntry();}catch(e){say(errorText(e),true);if(!dialog.open)dialog.showModal();return;}
   if(!ctx().account||!ctx().wallet){host.ownerDocument.getElementById('connect')?.focus();throw Error('请先连接页面右上方的钱包，再转账。');}
   submit.hidden=false;$('.ht-fields').hidden=false;$('.ht-recovery').hidden=true;if(!dialog.open)dialog.showModal();showProgress(p);
   if(!p){delete submit.dataset.done;clearPreview();submit.textContent='填写地址和数量';say('输入对方的 BSC 地址和 H 数量。');void loadBalance().then(()=>{if(recipient.value&&quantity.value)void preview();});recipient.focus();}
  }
  function frozen(value){for(const el of dialog.querySelectorAll('input,button'))el.disabled=value;paintEntry();}
  async function send(){
   if(busy||checking)return;if(!prepared){await preview();return;}const q=prepared,c=ctx();if(JSON.stringify(inputs())!==JSON.stringify(q.input)){clearPreview();await preview();return;}
   busy=true;frozen(true);say('正在完成签名前核验，随后打开原钱包；请勿重复点击。');
   try{await wallet(c);await C.submit(q,source(c));if(isCurrent(c)){prepared=null;discovered=false;attempt=0;showProgress(liveEntry());}}catch(e){if(isCurrent(c)){say(errorText(e),true);const p=liveEntry();if(p){showProgress(p);say(errorText(e),true);}else{prepared=null;submit.textContent='重新核验';}}}finally{busy=false;frozen(false);if(!liveEntry())submit.disabled=false;paintEntry();schedule();}
  }
  function identityChanged(){const c=ctx();if(identity.wallet===c.wallet&&identity.account===c.account&&identity.chain===c.chain&&identity.walletVersion===c.walletVersion)return;identity=c;clearPreview();balance=null;recipient.value='';quantity.value='';attempt=0;discovered=false;clearTimeout(watchTimer);watchTimer=null;if(dialog.open&&!busy)dialog.close();paintEntry();schedule();}
  async function verify(manualHash){
   if(checking||busy||stopped)return;const c=ctx(),k=C.key(c.account),original=storage.getItem(k),p=liveEntry();if(!p||!c.wallet||c.chain!==56)return;checking=true;
   try{
    let h=manualHash||p.hash;if(!h&&!discovered){discovered=true;h=await C.discover(p,source(c));}
    if(!h){say('暂未找到原交易。请在原钱包查看状态；可粘贴交易哈希继续核验，不会重新转账。');return;}
    const proof=await C.verify(p,h,source(c));C.current(c,ctx());if(storage.getItem(k)!==original)return;
    if(proof.confirmed){C.complete(storage,original,proof);attempt=0;paintEntry();$('.ht-hash').hidden=true;const success=proof.success;say(success?'转账成功，对方已收到 '+format(proof.quantity)+' H。':proof.outcome==='replaced'?'原交易已被钱包替换，未将本次 H 转账显示为成功。':proof.outcome==='reverted'?'链上交易已回滚，H 未转出；已支付的网络费不会退回。':'交易已确认，但未核实到预期 H 转账，请查看链上详情。',!success);$('[data-ht-progress]').textContent=proof.recipient+' · '+format(proof.quantity)+' H';const a=$('[data-ht-link]');a.hidden=false;a.href='https://bscscan.com/tx/'+h;submit.hidden=false;submit.textContent='完成';submit.disabled=false;submit.dataset.done='true';return;}
    if(!p.hash&&proof.located)C.save(storage,k,{...p,hash:h,phase:'pending'});say(proof.located?'已提交，正在等待安全确认（'+proof.confirmations+' / '+C.P.confirmations+'）；无需再次操作。':'暂未找到该交易，请核对原钱包交易哈希。');if(dialog.open&&proof.located)showLink(h);
   }catch(e){if(isCurrent(c))say(errorText(e),true);}finally{checking=false;paintEntry();schedule();}
  }
  function showLink(h){if(!C.hash(h))return;const a=$('[data-ht-link]');a.hidden=false;a.href='https://bscscan.com/tx/'+h;$('.ht-hash').hidden=true;}
  function schedule(){if(watchTimer||stopped)return;let p;try{p=liveEntry();}catch{return;}if(!p||!ctx().wallet||ctx().chain!==56||!p.hash&&discovered)return;const delay=attempt<2?1500:attempt<5?4000:15000;watchTimer=setTimeout(async()=>{watchTimer=null;if(stopped)return;if(!doc.hidden&&host.isConnected){attempt++;await verify();}else schedule();},delay);}
  host.addEventListener('click',async e=>{
   const b=e.target.closest('[data-ht],[data-ht-percent]');if(!b||b.disabled||busy)return;
   try{if(b.dataset.ht==='open')await open();else if(b.dataset.ht==='close')dialog.close();else if(b.dataset.ht==='recover'){const raw=$('[name="hash"]').value.trim(),h=/^https:\/\/bscscan\.com\/tx\/(0x[0-9a-f]{64})(?:[?#].*)?$/i.exec(raw)?.[1]||raw;if(!C.hash(h))throw Error('请填写原钱包的完整交易哈希或 BscScan 交易链接。');attempt=0;await verify(h);}else if(b.dataset.htPercent){if(balance===null)throw Error('请先等余额读取完成。');quantity.value=format(C.fraction(balance,Number(b.dataset.htPercent)));clearPreview();for(const el of $('.ht-presets').children)el.setAttribute('aria-pressed',String(el===b));void preview();}}catch(e){if(dialog.open)say(errorText(e),true);else{const slot=anchor;if(slot){slot.setAttribute('role','status');let note=slot.querySelector('.ht-entry-note');if(!note){note=doc.createElement('small');note.className='ht-entry-note';slot.append(note);}note.textContent=errorText(e);}}}
  });
  form.addEventListener('submit',e=>{e.preventDefault();if(submit.dataset.done){delete submit.dataset.done;recipient.value='';quantity.value='';dialog.close();return;}void send();});
  form.addEventListener('input',e=>{if(!['recipient','quantity'].includes(e.target.name)||busy)return;clearPreview();submit.textContent='填写地址和数量';for(const el of $('.ht-presets').children)el.setAttribute('aria-pressed','false');if(recipient.value&&quantity.value)debounce=setTimeout(()=>void preview(),350);});
  dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});dialog.addEventListener('close',()=>{clearTimeout(debounce);serial++;prepared=null;checking=false;});
  function attach(){if(stopped)return;if(!host.isConnected){dispose();return;}paintEntry();}
  const observer=new MutationObserver(records=>{if(records.some(r=>!dialog.contains(r.target)&&!r.target.closest?.('[data-ht-slot]')))attach();});observer.observe(host,{childList:true,subtree:true});
  function tick(){if(stopped)return;identityChanged();schedule();identityTimer=setTimeout(tick,2000);}
  function dispose(){stopped=true;serial++;clearTimeout(debounce);clearTimeout(watchTimer);clearTimeout(identityTimer);observer.disconnect();if(dialog.open)dialog.close();}
  attach();tick();return{open,preview,verify,dispose,state:()=>({balance,prepared,busy,checking,info})};
 }
 let mounted;
 function mount(host,deps){if(mounted?.host===host)return mounted.app;mounted?.app.dispose();const lock=root.navigator?.locks?(name,fn)=>root.navigator.locks.request(name,{mode:'exclusive',ifAvailable:true},held=>{if(!held)throw Error('另一页面正在处理本钱包交易，请先核验原交易。');return fn();}):null;const app=create({host,...deps,lock});mounted={host,app};return app;}
 const api={create,mount,formInput};if(typeof module==='object'&&module.exports)module.exports=api;else root.HashpoolTransferUI=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
