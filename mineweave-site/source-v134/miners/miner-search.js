'use strict';
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.MinerSearch=Object.freeze(factory());})(globalThis,function(){
 const collections=Object.freeze({TapeOut:'0xb1024b89886b9a34aa4ff5f31c411d708b20a14c',Behemoth:'0x1f5cb4aeae1807bf60c3b9c0d8adbcc14e91f12c'});
 const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
 function parse(input){
  if(typeof input!=='string'||input.length>600)throw Error('请输入矿机编号或 Firsto 矿机详情链接');
  let value=input.trim().replace(/[０-９]/g,c=>String(c.charCodeAt(0)-65296)).replace(/．/g,'.'),collection=null,processorNumber=null;
  if(/^https?:\/\//i.test(value)){
   let u;try{u=new URL(value);}catch{throw Error('矿机链接格式不正确');}
   if(u.protocol!=='https:'||!['firsto.ai','www.firsto.ai','tapeout.firsto.ai'].includes(u.hostname.toLowerCase())||u.username||u.password||u.port)throw Error('请粘贴 Firsto 的矿机详情链接，不接受其他网站地址');
   const match=u.pathname.match(/^\/circuits\/(0x[0-9a-f]{40})\/(\d{1,20})\/?$/i);
   if(!match||!Object.values(collections).some(a=>same(a,match[1])))throw Error('请复制 TapeOut 或 Behemoth 的矿机详情链接，不是市场首页');
   collection=match[1].toLowerCase();value=match[2];
  }else{
   const name=value.match(/^(TapeOut|Behemoth)\s*/i);if(name){collection=collections[Object.keys(collections).find(n=>n.toLowerCase()===name[1].toLowerCase())];value=value.slice(name[0].length);}
  }
  const match=value.match(/^#?\s*(\d{1,20})(?:\.(\d{1,6}))?$/);
  if(!match||BigInt(match[1])>=(1n<<64n))throw Error('请输入如 17662、17662.30、TapeOut 17662.30，或粘贴矿机详情链接');
  if(match[2]!==undefined)processorNumber=Number(match[2]);
  return {tokenId:String(BigInt(match[1])),collection,processorNumber};
 }
 const key=o=>o.source+':'+o.id;
 function validateDiscovery(r,input){
  const p=parse(input);if(r?.schema!=='miner-search-v1'||r.chainId!==56||r.readOnly!==true||!Array.isArray(r.groups)||r.groups.length>2||!Array.isArray(r.warnings)||r.query?.tokenId!==p.tokenId||r.query?.collection!==p.collection||r.query?.processorNumber!==p.processorNumber)throw Error('矿机查询结果尚未通过身份核验，请重试');
  const seen=new Set();for(const g of r.groups){if(!Object.values(collections).includes(g.collection)||p.collection&&g.collection!==p.collection||g.tokenId!==p.tokenId||seen.has(g.collection)||!Array.isArray(g.orders)||g.orders.length>32||!['found','unknown','not-found'].includes(g.state)||p.processorNumber!==null&&g.state==='found'&&g.processorNumber!==p.processorNumber)throw Error('矿机类型或编号与本次搜索不一致');seen.add(g.collection);
   const ids=new Set();for(const o of g.orders){if(!['official','firsto'].includes(o.source)||typeof o.id!=='string'||!(o.source==='official'?/^[1-9]\d{0,15}$/:/^0x[0-9a-f]{64}$/i).test(o.id)||!same(o.collection,g.collection)||o.tokenId!==g.tokenId||ids.has(key(o)))throw Error('矿机卖单身份不完整，请重新查询');ids.add(key(o));}
  }return r;
 }
 function validateQuote(q,o,c){
  const integer=x=>typeof x==='string'&&/^\d{1,78}$/.test(x);
  if(!q||q.schema!=='miner-search-quote-v1'||q.chainId!==56||q.readOnly!==true||q.source!==o.source||q.id!==o.id||!same(q.collection,o.collection)||q.tokenId!==o.tokenId||!same(q.existingShares,c.sharesAddress)||typeof q.eligible!=='boolean')throw Error('报价与搜索矿机或当前份额系统不一致');
  if(q.eligible){if(!['minerPrice','sourceFee','platformFee','target'].every(k=>integer(q[k]))||BigInt(q.minerPrice)<=0n||BigInt(q.platformFee)!==BigInt(q.minerPrice)/100n||BigInt(q.target)!==BigInt(q.minerPrice)+BigInt(q.sourceFee)+BigInt(q.platformFee)||!Number.isSafeInteger(q.block)||q.block<1||!/^0x[0-9a-f]{64}$/i.test(q.blockHash||'')||!/^0x[0-9a-f]{40}$/i.test(q.seller||''))throw Error('矿机完整费用或核验区块不一致');
   if(o.source==='official'&&(!Number.isSafeInteger(q.feeBps)||q.feeBps<0||q.feeBps>10000||q.sourceFee!=='0'))throw Error('官方市场报价未核验');
  }return q;
 }
 function frozen(q){return JSON.stringify([q.source,q.id,q.collection.toLowerCase(),q.tokenId,q.seller.toLowerCase(),q.minerPrice,q.sourceFee,q.platformFee,q.target,q.feeBps??null,q.existingShares.toLowerCase()]);}
 function create(h){
  const V=h.view,esc=V.esc;let state,ticket=0;
  const button=(label,action,id='',disabled=false)=>'<button type="button" class="btn '+(action==='minerChoose'?'':'secondary')+'" data-action="'+action+'" data-id="'+esc(id)+'" '+(disabled?'disabled':'')+'>'+esc(label)+'</button>';
  const row=(label,value)=>'<div class="data-row"><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong></div>',money=x=>V.units(x,18)+' BNB';
  function current(s){const c=h.context();return state===s&&s.ticket===ticket&&c.chain===56&&c.account===s.context.account&&c.walletVersion===s.context.walletVersion&&same(c.sharesAddress,s.context.sharesAddress)&&h.document.querySelector('#dialog')?.open&&h.document.querySelector('#miner-search-results')===s.host;}
  function paint(s){
   if(!current(s))return;const r=s.result,groups=r?.groups||[],pending=s.orders.filter(o=>!s.quotes.has(key(o))).length;
   let html='<div class="miner-search-status" role="status" aria-live="polite" aria-busy="'+s.busy+'">'+(s.busy?'<span class="loading-spinner" aria-hidden="true"></span>':'')+'<strong>'+esc(s.error?'查询暂未完成':!r?'正在查找矿机…':s.busy?'已找到矿机，正在核验卖单（'+(s.orders.length-pending)+' / '+s.orders.length+'）':r.warnings.length?'已显示可读取的结果，部分市场暂不可读':'查询完成')+'</strong></div>';
   if(s.error)html+='<p class="note warning">'+esc(s.error)+'。这不表示矿机不存在或已售出。</p>';
   if(r?.warnings.length)html+='<p class="note warning">'+esc(r.warnings.join('；'))+'。已找到的结果保留，可以重试查询。</p>';
   if(groups.length>1)html+='<p class="note">不同类型的矿机使用了相同编号，请核对名称后选择；系统不会替你选择另一台。</p>';
   html+=groups.map(g=>{
    const name=Object.keys(collections).find(n=>collections[n]===g.collection),choices=g.orders.map(o=>({o,q:s.quotes.get(key(o))})),valid=choices.filter(x=>x.q?.eligible).sort((a,b)=>BigInt(a.q.target)<BigInt(b.q.target)?-1:BigInt(a.q.target)>BigInt(b.q.target)?1:0),best=valid[0];
    const choice=({o,q},recommended=false)=>'<section class="miner-search-offer">'+row('采购来源',o.source==='official'?'官方市场':'Firsto')+(q?.eligible?row('矿机价格',money(q.minerPrice))+row('本次募集总额',money(q.target))+V.details('费用明细',row('矿机价格',money(q.minerPrice))+row('来源手续费',money(q.sourceFee))+row('TapeFlow 成功拼单费 · 矿机价 1%',money(q.platformFee))+'<p>不含发起人独立退款 Gas 预算及网络费。采购前仍会核对原矿机和报价。</p>'):'<p class="action-hint">'+esc(q?.reason||'正在核验这笔卖单…')+'</p>')+(recommended?'<span class="tag green">当前已核验报价较低</span>':'')+'<div class="actions">'+button(q?.eligible?(h.context().account?'发起矿机拼单':'连接钱包后发起'):'暂不可发起',q?.eligible&&!h.context().account?'connectMiner':'minerChoose',key(o),!q?.eligible||s.selecting)+'</div></section>';
    const others=choices.filter(x=>x!==best&&key(x.o)!==key(best?.o||{}));
    return '<article class="card official-card miner-art miner-art-'+(name==='TapeOut'?'tapeout':'behemoth')+'"><span class="tag '+(best?'green':'orange')+'">'+(best?'已核验，可发起拼单':g.state==='unknown'?'暂时无法核验':choices.length?'卖单核验中 / 暂不可用':g.unsupported?'已找到，卖单暂不支持':!g.complete&&g.state==='found'?'卖单暂未查全':g.state==='found'?'目前未挂牌出售':'未找到该矿机')+'</span><h3>'+esc(name)+' #'+esc(g.tokenId)+'</h3>'+(best?choice(best,valid.length>1):choices.length?choice(choices[0]):'<p>'+esc(g.state==='unknown'?'市场数据暂不可读，请重试，不代表没有资产。':g.unsupported?'已找到矿机和卖单，但当前采购通道暂不支持。':g.state==='found'?(g.complete?'已找到矿机，但当前未找到在售订单。':'已找到矿机，部分市场暂不可读，请重试核对在售订单。'):'请核对矿机类型和编号；完整编号中的后缀也需要一致。')+'</p>')+(others.length&&best?V.details('查看其他卖单（'+others.length+'）',others.map(x=>choice(x)).join('')):!best&&choices.length>1?choices.slice(1).map(x=>choice(x)).join(''):'')+(g.truncated?'<p class="note warning">卖单较多，本次只核验部分报价，不保证是全市场最低价。</p>':'')+'</article>';
   }).join('');
   if(r&&!groups.length&&!s.error)html+=V.emptyState(r.warnings.length?'暂时无法确认这台矿机':'未找到对应矿机','请核对完整编号或粘贴矿机详情链接。');
   s.host.innerHTML=html;h.decorate?.(s.host);
  }
  function form(){if(h.context().chain!==56)throw Error('矿机查找当前仅支持 BSC');return h.form('查找矿机',h.field('矿机编号或 Firsto 详情链接','query',state?.input||'','text','required maxlength="600" placeholder="例如 17662.30，或粘贴矿机详情链接"')+'<p class="muted">支持 17662、17662.30、TapeOut 17662.30。自动查询官方市场和 Firsto，无需选择卖单来源。</p>',v=>run(v.query),'查找矿机');}
  async function quote(o,c){return validateQuote(await h.api('/api/miner-search-quote?source='+o.source+'&id='+encodeURIComponent(o.id)+'&collection='+o.collection+'&tokenId='+o.tokenId),o,c);}
  async function run(input){
   parse(input);const c=h.context();if(c.chain!==56)throw Error('矿机查找当前仅支持 BSC');if(!/^0x[0-9a-f]{40}$/i.test(c.sharesAddress||''))throw Error('矿机系统尚未读取完成，请稍后重试');
   const s=state={ticket:++ticket,context:c,input,result:null,orders:[],quotes:new Map(),busy:true,selecting:false,error:''};
   h.open('查找矿机','<div class="actions miner-search-actions">'+button('修改搜索','minerLookup')+button('重新查询','minerRetry')+'</div><div id="miner-search-results"></div>');s.host=h.document.querySelector('#miner-search-results');paint(s);
   try{
    const r=validateDiscovery(await h.api('/api/miner-search?query='+encodeURIComponent(input)),input);if(!current(s))return;s.result=r;s.orders=r.groups.flatMap(g=>g.orders);paint(s);
    let next=0;await Promise.all(Array.from({length:Math.min(2,s.orders.length)},async()=>{while(current(s)&&next<s.orders.length){const o=s.orders[next++];try{const q=await quote(o,c);if(!current(s))return;s.quotes.set(key(o),q);}catch(e){if(!current(s))return;s.quotes.set(key(o),{eligible:false,reason:'暂时无法完成核验：'+e.message});}paint(s);}}));
   }catch(e){if(current(s))s.error=e.message;}
   finally{s.busy=false;if(current(s))paint(s);}
  }
  async function select(id){
   const s=state;if(!s||!current(s)||s.selecting)return;const o=s.orders.find(x=>key(x)===id),old=o&&s.quotes.get(id);if(!old?.eligible)throw Error('请先完成这笔卖单的核验');s.selecting=true;paint(s);
   try{const q=await quote(o,s.context);if(!current(s))return;if(!q.eligible||frozen(q)!==frozen(old)){s.quotes.set(id,{eligible:false,reason:'原卖单或报价已变化，请重新查询并选择；未提交交易'});throw Error('原卖单或报价已变化，请重新查询并选择');}if(o.source==='official')return await h.startOfficial(q);return await h.startFirsto(q.id);}
   catch(e){if(current(s))s.error=e.message;else throw e;}
   finally{s.selecting=false;if(current(s))paint(s);}
  }
  return {form,run,select,retry:()=>state?run(state.input):form()};
 }
 return {collections,parse,key,validateDiscovery,validateQuote,frozen,create};
});
