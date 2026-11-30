(function(g){
 'use strict';
 const U=10n**18n,same=(a,b)=>String(a||'').toLowerCase()===String(b||'').toLowerCase(),esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const supports=q=>['depositNative','depositShares'].includes(q?.action),format=(n,E)=>E.formatUnits(n,18).replace(/\.0$/,'');
 const fee=q=>BigInt(q.request.gasLimit)*BigInt(q.request.gasPrice),budget=q=>fee(q)+(q.stage==='approval'?8000000n*BigInt(q.request.gasPrice):0n),decimal=n=>{const s=n.toString().padStart(19,'0');return(s.slice(0,-18)+'.'+s.slice(-18)).replace(/\.?0+$/,'');};
 const terms=q=>JSON.stringify(Object.fromEntries(Object.entries(q.input).filter(([k])=>k!=='deadline').sort(([a],[b])=>a.localeCompare(b)))),result=rows=>[...rows.primary,...rows.detail].find(r=>r.label==='转入后预计获得');
 function grant(q,rows,context,now){const r=result(rows);return supports(q)&&q.stage==='approval'&&/^[1-9]\d*$/.test(r?.amount||'')?{context:{...context},terms:terms(q),action:q.action,planHash:q.planHash,artifactHash:q.artifactHash,amount:r.amount,nonce:q.request.nonce,steps:2,remaining:budget(q),after:now,until:now+180000}:null;}
 function canContinue(f,q,c,rows,now){return!!(f&&supports(q)&&now>=f.after&&now<=f.until&&f.steps>0&&f.context.wallet===c.wallet&&f.context.walletVersion===c.walletVersion&&f.context.chain===56&&c.chain===56&&same(f.context.account,c.account)&&same(q.account,c.account)&&f.terms===terms(q)&&f.action===q.action&&f.planHash===q.planHash&&f.artifactHash===q.artifactHash&&f.amount===result(rows)?.amount&&q.request.nonce===f.nonce&&fee(q)<=f.remaining&&BigInt(q.request.value)===0n&&(f.steps===2?q.stage==='approval':q.stage==='execute'));}
 function consume(f,q,c,rows,now){if(!canContinue(f,q,c,rows,now))throw Error('矿机、算力、网络费用或确认时效已变化，请重新核对。');f.remaining-=fee(q);f.steps--;f.nonce++;}
 function authorize(q,rows,c,now,automatic,f){if(!automatic)return grant(q,rows,c,now);if(!canContinue(f,q,c,rows,now))throw Error('原确认条件已变化，请重新核对。');return f;}
 function builder({api,readBytes,signing,E,status}){let saved,pending;return async()=>{if(saved&&saved.plan.planHash===status()?.planHash)return saved;if(!pending)pending=(async()=>{const[p,bytes]=await Promise.all([api('/api/hashpool-next/app/plan'),readBytes('/api/hashpool-next/app/artifacts')]),a=await signing.artifactsFromBytes(bytes);await signing.validatePlan(p,a,E);if(p.planHash!==status()?.planHash)throw Error('H 冻结版本已变化，请重新核验。');return saved={plan:p,artifacts:a};})().finally(()=>{pending=null;});return pending;};}

 // Retry only a failed eth_call once. Never retry signatures, sends or wallet permissions.
 async function readCall(wallet,params,live=()=>true){
  for(let attempt=0;attempt<2;attempt++){
   if(!live())throw Error('只读核验已结束，请重新核验。');
   try{const result=await wallet.request({method:'eth_call',params});if(!live())throw Error('只读核验已结束，请重新核验。');return result;}
   catch(e){if(!live()||attempt||[4001,4100,4200,-32601].includes(Number(e?.code))||e?.code==='CALL_EXCEPTION'||!/(?:failed to fetch|fetch failed|load failed|network|timeout|socket)/i.test(String(e?.message||e)))throw e;}
  }
 }
 function ready(q,rows){
  if(!supports(q))return true;
  const all=[...(rows?.primary||[]),...(rows?.detail||[])],r=all.find(x=>x.label==='转入后预计获得'),identity=all.find(x=>['本次转入','对应矿机份额'].includes(x.label));
  return /^[1-9]\d*$/.test(r?.amount||'')&&/^(?:TapeOut|Behemoth) #[1-9]\d*/.test(identity?.value||'')&&!/待核验|未核验/.test(identity?.value||'');
 }
 const previews=new WeakMap();
 function remember(q,c,now){if(supports(q))previews.set(q,{context:{...c},at:now,json:JSON.stringify(q)});}
 function fresh(q,c,now){const p=previews.get(q);return p&&now>=p.at&&now-p.at<=2000&&p.context.wallet===c.wallet&&p.context.walletVersion===c.walletVersion&&p.context.chain===56&&c.chain===56&&same(p.context.account,c.account)&&p.json===JSON.stringify(q)?q:null;}
 // Result preview only. The unchanged builder and calldata validator decide transfers.
 async function related(q,{plan,artifacts,wallet,E,assets},set=setTimeout,clear=clearTimeout){
  if(!supports(q))return[];const shares=q.action==='depositShares',fallback=[{label:'转入后预计获得',value:'暂未核验，请重新核验'}];let timer,live=true,direct;
  try{if(g.HashpoolConversionRead)wallet=direct=g.HashpoolConversionRead.create({q,plan,artifacts,E,assets});return await Promise.race([(async()=>{
   const call=async(address,abi,method,args)=>{const i=new E.Interface(abi),v=await readCall(wallet,[{to:address,data:i.encodeFunctionData(method,args)},'latest'],()=>live);return i.decodeFunctionResult(method,v);};
   const ledgerAbi=['function seriesInfo(uint256) view returns(address collection,uint256 tokenId,uint256 total,address creator,bool redeemed)','function balanceOf(address,uint256) view returns(uint256)'];
   let collection=q.input.collection==='tapeOut'?assets.TAPE:q.input.collection==='behemoth'?assets.BEHEMOTH:null,id=q.input.id,total,quantity,stock,held=0n,oldPower=0n,oldPowerRead=async()=>0n;
   if(shares){const [s,inv,h]=await Promise.all([call(assets.LEDGER,ledgerAbi,'seriesInfo',[id]),call(plan.addresses.BscPooledH,artifacts.BscPooledH.abi,'legacyInventory',[id]),call(assets.LEDGER,ledgerAbi,'balanceOf',[plan.addresses.BscPooledH,id])]);collection=s.collection;id=String(s.tokenId);total=s.total;quantity=BigInt(q.input.quantity);held=h[0];stock=inv[0];if(s.redeemed||quantity<=0n||total<quantity)throw Error('SHARE_IDENTITY');if(stock>0n)oldPowerRead=async()=>(await call(plan.addresses.BscPooledH,artifacts.BscPooledH.abi,'miner',[stock]))[0].power;}
   const name=same(collection,assets.TAPE)?'TapeOut':same(collection,assets.BEHEMOTH)?'Behemoth':null;if(!name)throw Error('MINER_IDENTITY');
   const [source,previousPower]=await Promise.all([call(plan.children.inspector,artifacts.BscHashrateSource.abi,'inspect',[collection,id]),oldPowerRead()]);oldPower=previousPower;if(!source.eligible||source.power<=0n)throw Error('POWER_UNAVAILABLE');
   const mint=shares?source.power*U*(held+quantity)/total-oldPower:source.power*U;if(mint<=0n)throw Error('POWER_UNAVAILABLE');
   const rows=[{label:shares?'对应矿机份额':'本次转入',value:name+' #'+id+(shares?' · 本次转换 '+quantity+' 份 / 整机共 '+total+' 份':' · 整机 1 台')},{label:'矿机算力',value:String(source.power)+' H'},{label:'转入后预计获得',value:format(mint,E)+' H',amount:String(mint)}];
   if(q.stage==='execute'){const d=new E.Interface(artifacts.BscPooledH.abi).parseTransaction({data:q.request.data});if(d.name!==q.action||d.args[2]!==mint)throw Error('POWER_CHANGED');}return rows;
  })(),new Promise(resolve=>{timer=set(()=>resolve(fallback),12000);})]);}catch{return fallback;}finally{live=false;direct?.dispose();clear(timer);}
 }
 function markup(q,rows,button,confirm){
  const all=[...rows.primary,...rows.detail],result=all.find(r=>r.label==='转入后预计获得'),identity=all.find(r=>['本次转入','对应矿机份额'].includes(r.label)),scope=all.find(r=>r.label==='授权范围'),fee=all.find(r=>r.label==='最高网络费');
  const row=r=>'<div class="hn-review-row"><span>'+esc(r.label)+'</span><strong>'+esc(r.value)+'</strong></div>',details=all.filter(r=>r.label!=='本笔作用'&&![identity,result,fee].includes(r));
  const joint=q.stage==='approval'&&/^[1-9]\d*$/.test(result?.amount||'');
  if(!ready(q,rows))return '<div class="hc-result"><span>转入后预计获得</span><strong>暂未核验</strong></div>'+(identity?row(identity):'')+'<p class="hc-note" role="status">钱包网络读取暂未完成，请重新核验后继续。本次未请求签名。</p><details class="hn-review-args"><summary>合约与技术详情</summary>'+details.map(row).join('')+'</details><div class="hn-actions">'+button('返回','close','',true)+button('重新核验','retryReadiness')+'</div>';

  return'<div class="hc-result"><span>转入后预计获得</span><strong>'+esc(result?.value||'待核验')+'</strong></div>'+(identity?row(identity):'')+(joint?row({label:'全流程网络费预留上限',value:decimal(budget(q))+' BNB'}):fee?row(fee):'')+'<p class="hc-note">'+(joint?'页面只核对一次；首次需在钱包确认授权和转入两笔。授权本身不会获得 H。':q.stage==='approval'?'本次仅授权，完成转入后才获得 H。':'矿机将转入算力池；H 按实际核验算力发到当前钱包。')+'</p><details class="hn-review-args"><summary>合约与技术详情</summary>'+details.map(row).join('')+'<p>网络费为保护上限，不是实际收费。数量、费用或钱包变化时会停止自动接续。</p></details><label class="hn-check"><input id="hn-real-confirm" type="checkbox">我已核对矿机、算力、权限和网络费。</label><div class="hn-actions">'+button('返回','close','',true)+button(joint?'授权并继续转入':q.stage==='execute'?'确认转入':confirm(q),'sign','',false,true)+'</div>';
 }
 function waiting(body,q,rows){body.innerHTML='<div class="hc-result"><span>转入后预计获得</span><strong>'+esc(result(rows)?.value||'待核验')+'</strong></div><p class="hc-note" role="status">授权已完成，请在钱包确认转入；无需再次核对页面。</p>';const close=body.closest('dialog')?.querySelector('[data-hn-action="close"]');if(close)close.disabled=true;}
 function pending(entry,p,button){if(!supports(entry?.prepared)||!/^0x[0-9a-f]{64}$/i.test(entry?.hash||'')||p?.blocked)return'';const approval=entry.prepared.stage==='approval';return'<section class="hn-pending hn-flow-card" role="status" aria-live="polite"><strong>'+(approval?'正在确认授权':'正在核验 H 到账')+'</strong><p>'+esc(p?.unavailable?'网络较慢，正在重试；原交易已保留，不会重复提交。':approval?'授权确认后自动进入下一步，请留意钱包或页面提示。':'转入已提交，确认后自动刷新余额。')+'</p><details><summary>交易进度与恢复</summary><p>'+esc(p?.confirmations!=null?'区块确认 '+Math.min(p.confirmations,13)+' / 13':'正在读取链上确认')+'</p><a href="https://bscscan.com/tx/'+esc(entry.hash)+'" target="_blank" rel="noopener noreferrer">查看链上交易</a>'+button('重新检查','verify','',true)+'</details></section>';}
 function failed(body){if(!body.querySelector('.hc-result'))return;body.querySelector('.hn-step-feedback')?.remove();const note=body.querySelector('.hc-note');if(note)note.textContent='操作已暂停；原记录保留，不会自动重发交易。';if(!body.querySelector('[data-hn-action="close"]'))body.insertAdjacentHTML('beforeend','<div class="hn-actions"><button type="button" class="btn secondary" data-hn-action="close">返回，保留原记录</button></div>');}
 const api={ready,readCall,supports,related,markup,grant,canContinue,consume,budget,builder,waiting,remember,fresh,authorize,pending,failed};if(typeof module==='object'&&module.exports)module.exports=api;else g.HashpoolConversion=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
