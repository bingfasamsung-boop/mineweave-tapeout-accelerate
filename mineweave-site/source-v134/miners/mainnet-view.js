'use strict';
// Presentation only. No provider, signer, transaction request, fee or custody authority.
(function(root){
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const atomic=value=>{if(!['string','bigint'].includes(typeof value)||!/^\d+$/.test(String(value)))throw Error('金额尚未核验');return BigInt(value);};
  const address=value=>typeof value==='string'&&/^0x[0-9a-f]{40}$/i.test(value);
  const same=(a,b)=>address(a)&&address(b)&&a.toLowerCase()===b.toLowerCase();
  const units=(value,decimals=8)=>{const n=atomic(value),base=10n**BigInt(decimals),fraction=(n%base).toString().padStart(decimals,'0').replace(/0+$/,'');return String(n/base)+(fraction?'.'+fraction:'');};
  const button=(label,action,id='',primary=false,disabled=false)=>'<button type="button" class="btn '+(primary?'':'secondary')+'" data-action="'+esc(action)+'" data-id="'+esc(id)+'" '+(disabled?'disabled':'')+'>'+esc(label)+'</button>';
  const row=(label,value)=>'<div class="data-row"><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong></div>';
  const short=value=>address(value)?value.slice(0,6)+'…'+value.slice(-4):'—';
  const link=(label,href,external=false)=>'<a class="btn secondary" href="'+esc(href)+'"'+(external?' target="_blank" rel="noopener noreferrer"':'')+'>'+esc(label)+'</a>';
  function compactUnits(value,decimals=18,places=6){
    const n=atomic(value),full=units(n,decimals);if(n===0n)return '0';
    const factor=10n**BigInt(Math.max(0,decimals-places));
    if(n<factor)return '< '+units(factor,decimals);
    return n%factor===0n?full:'≈ '+units(n/factor*factor,decimals);
  }
  function dayHours(value){
    if(!/^[1-9]\d*$/.test(String(value))||Number(value)>30)throw Error('有效期请填写 1 至 30 天的整数');
    return Number(value)*24;
  }
  function minerName(collection,protocol={}){
    return same(collection,protocol.tapeOut)?'TapeOut':same(collection,protocol.behemoth)?'Behemoth':'官方矿机';
  }
  // Decoration is selected only from the verified collection, never eligibility or wallet state.
  function minerTheme(collection,ctx={}){
    return same(collection,ctx.protocol?.tapeOut)?' miner-art miner-art-tapeout':same(collection,ctx.protocol?.behemoth)?' miner-art miner-art-behemoth':'';
  }
  function reasonLabel(value){
    return ({EXPIRED:'募集已到期',OFFER_SOLD_OR_REMOVED:'原矿机已售出或下架',PRICE_CHANGED:'原市场价格已变化',OWNER_CHANGED:'矿机持有人已变化',MINING_INELIGIBLE:'矿机不再符合准入条件',INITIATOR_CANCELLED:'发起人已取消',UNKNOWN:'尚未找到该拼单'})[value]||String(value||'');
  }
  function phase(p,now){
    if(p.state===0&&p.deadline<=now)return {title:'已到期，等待处理',tone:'orange',help:'此单已停止认购，退款需执行后到账。',canJoin:false};
    if(p.state===0&&p.sold===p.parts)return {title:'募集已满，等待采购',tone:'orange',help:'尚未买到矿机，成功入库后才发行份额。',canJoin:false};
    return [
      {title:'正在募集',tone:'green',help:'认购剩余份额，买到整机后按份额持有。',canJoin:true},
      {title:'采购待确认',tone:'orange',help:'以链上采购结果为准，尚不代表份额已到账。',canJoin:false},
      {title:'采购成功',tone:'green',help:'矿机已入库，固定份额已发行。',canJoin:false},
      {title:'等待退款',tone:'orange',help:'本金及预付成功费按原付款地址退回，执行后核验到账。',canJoin:false},
      {title:'退款流程完成',tone:'green',help:'请核对原付款钱包的 BNB / WBNB 到账记录。',canJoin:false}
    ][p.state]||{title:'状态待核验',tone:'orange',help:'先刷新读取，不要重复付款。',canJoin:false};
  }
  function emptyState(title,description,action=''){
    return '<section class="empty ux-empty"><div class="empty-symbol" aria-hidden="true">◇</div><strong>'+esc(title)+'</strong><p>'+esc(description)+'</p>'+action+'</section>';
  }
  function loadingState(title='正在加载…'){
    return '<section class="empty ux-empty ux-loading" role="status" aria-live="polite" aria-busy="true"><span class="loading-spinner" aria-hidden="true"></span><strong>'+esc(title)+'</strong></section>';
  }
  function steps(labels,current=0){
    return '<ol class="journey" aria-label="操作步骤">'+labels.map((text,i)=>'<li class="'+(i===current?'current':i<current?'done':'')+'"><span aria-hidden="true">'+(i+1)+'</span>'+esc(text)+'</li>').join('')+'</ol>';
  }
  function details(title,body){return '<details class="ux-details"><summary>'+esc(title)+'</summary>'+body+'</details>';}
  function certificateName(tokenId){return /^\d{1,78}$/.test(String(tokenId??''))?'#'+tokenId+' · 矿机份额凭证':'矿机份额凭证（矿机编号待核验）';}
  function certificateDetails(series,tokenId,ctx={}){
    const id=String(series),miner=String(tokenId??''),known=/^[1-9]\d{0,77}$/.test(id)&&/^\d{1,78}$/.test(miner);
    const name=known?certificateName(miner):'矿机份额凭证';
    const href=known&&ctx.chain===56&&address(ctx.sharesAddress)&&!/^0x0{40}$/i.test(ctx.sharesAddress)?'https://bscscan.com/token/'+ctx.sharesAddress+'?a='+id:null;
    return '<div class="data-row"><span>矿机份额凭证</span><strong>'+(href?'<a class="certificate-link" href="'+esc(href)+'" target="_blank" rel="noopener noreferrer" aria-label="'+esc(name+'，在 BscScan 查看链上凭证')+'">'+esc(name)+' ↗</a>':esc(name))+'</strong></div>'+(ctx.showChainDetails===false?'':details('链上详情',row('链上凭证编号','#'+id)+row('凭证合约',ctx.sharesAddress||'暂不可读')));
  }
  function lowestHint(o,ctx={}){
    const p=ctx.price||{},id=o.series+':'+o.asset;
    if(p.kind==='lowest')return '<span class="lowest-price-badge">同机在售最低价</span>';
    if(p.kind==='loading')return '<span class="lowest-price-pending" role="status">正在核对同机最低价…</span>';
    return button('查找同机在售最低价','lowest',id);
  }
  let currencyPickerId=0;
  const currencyNames=new Set(['BEM','BNB','WBNB']);
  function currencyLabel(name){
    if(!currencyNames.has(name))return esc(name);
    return '<span class="token-symbol"><span class="coin-logo coin-logo-'+(name==='BEM'?'bem':'bnb')+'" aria-hidden="true"></span><span>'+name+'</span></span>';
  }
  // Progressive display enhancement. The original select is the only asset
  // submitted to transaction code; logos and unit suffixes never enter prices.
  function decorateCurrencies(host){
    if(!host?.ownerDocument)return;const doc=host.ownerDocument;
    for(const select of host.querySelectorAll('select[name="asset"]')){
      if(select.dataset.currencyEnhanced)continue;
      const options=Array.from(select.options),names=options.map(o=>o.textContent.trim());
      if(options.length!==2||names[0]!=='BEM'||names[1]!=='BNB')continue;
      const id='currency-choice-'+(++currencyPickerId),choices=doc.createElement('div');choices.className='token-choice-grid';choices.setAttribute('role','group');choices.setAttribute('aria-label','成交币种（挂牌后固定）');
      choices.innerHTML=options.map((o,i)=>'<label class="token-choice"><input type="radio" name="_'+id+'" value="'+esc(o.value)+'"'+(o.selected?' checked':'')+'>'+currencyLabel(names[i])+'</label>').join('');
      select.after(choices);select.hidden=true;select.dataset.currencyEnhanced='true';
      const price=select.closest('form')?.querySelector('input[name="price"]');let suffix;
      if(price){const wrap=doc.createElement('div');wrap.className='amount-input';price.before(wrap);wrap.append(price);suffix=doc.createElement('span');suffix.className='amount-input-unit';suffix.id=id+'-unit';wrap.append(suffix);price.setAttribute('aria-describedby',[price.getAttribute('aria-describedby'),suffix.id].filter(Boolean).join(' '));}
      const sync=()=>{for(const radio of choices.querySelectorAll('input'))radio.checked=radio.value===select.value;if(suffix)suffix.textContent=select.selectedOptions[0]?.textContent.trim()||'';};
      choices.addEventListener('change',event=>{const radio=event.target;if(radio.type!=='radio'||!radio.checked||!options.some(o=>o.value===radio.value))return;select.value=radio.value;select.dispatchEvent(new doc.defaultView.Event('change',{bubbles:true}));});select.addEventListener('change',sync);sync();
    }
    const targets=host.querySelectorAll('.data-row strong, .price-block small, .official-daily strong, .daily-estimate strong, .yield-block strong, .harvest-amount small, .form-field>span, .form-field>small, .portfolio-stats strong, .tabs button, .campaign-target small, .income-quantity small, .trade-amount span, .trade-amount b');
    for(const target of targets){
      const walker=doc.createTreeWalker(target,4),nodes=[];let node;while((node=walker.nextNode()))nodes.push(node);
      for(const text of nodes){if(text.parentElement?.closest('.token-symbol,select,option,input,textarea,script,style,a,code,.mono'))continue;
        const value=text.textContent,matches=[...value.matchAll(/\b(BEM|WBNB|BNB)\b/g)];if(!matches.length)continue;
        const fragment=doc.createDocumentFragment();let from=0;for(const match of matches){fragment.append(doc.createTextNode(value.slice(from,match.index)));const label=doc.createElement('span');label.innerHTML=currencyLabel(match[1]);fragment.append(...Array.from(label.childNodes));from=match.index+match[1].length;}fragment.append(doc.createTextNode(value.slice(from)));text.replaceWith(fragment);
      }
    }
  }
  function officialResponse(r,ctx){
    if(!r||r.schema!=='official-miner-catalog-v1'||r.chainId!==56||ctx.chain!==56||r.writeEnabled!==false||!/^[-0-9a-f]{36}$/.test(r.session)||!same(r.addresses?.market,ctx.protocol.market)||!Number.isSafeInteger(r.total)||r.total<0||r.total>100000||!Array.isArray(r.rows)||r.rows.length!==r.total||!Number.isSafeInteger(r.scanned)||r.scanned<0||r.scanned>r.total||r.complete!==(r.scanned===r.total)||r.confirmations!==12||!Number.isSafeInteger(r.failed)||r.failed<0)throw Error('官方市场读取结果未通过核验');
    const ids=new Set();let scanned=0,failed=0;for(const o of r.rows){
      if(!/^[1-9]\d{0,15}$/.test(o.id)||!Number.isSafeInteger(Number(o.id))||ids.has(o.id)||![ctx.protocol.tapeOut,ctx.protocol.behemoth].some(a=>same(a,o.collection))||!/^\d{1,20}$/.test(o.tokenId)||BigInt(o.tokenId)>=(1n<<64n)||o.writeEnabled!==false||typeof o.queued!=='boolean'||![null,true,false].includes(o.eligible))throw Error('官方矿机身份未核验');
      ids.add(o.id);for(const field of ['sourcePriceWei','priceWei','pendingBemAtomic','dailyBem'])if(o[field]!==null&&(typeof o[field]!=='string'||!/^\d{1,78}$/.test(o[field])||BigInt(o[field])>=(1n<<256n)))throw Error('官方矿机数值未核验');
      if(o.queued){if(o.eligible!==null||o.priceWei!==null||o.dailyBem!==null||o.pendingBemAtomic!==null)throw Error('待核验矿机不能冒充已核验');}
      else{scanned++;if(o.eligible===null)failed++;else if(!Number.isSafeInteger(o.block)||o.block<1||!/^0x[0-9a-f]{64}$/i.test(o.blockHash)||o.priceWei===null)throw Error('矿机核验区块或报价未核验');}
    }
    if(scanned!==r.scanned||failed!==r.failed)throw Error('官方矿机读取进度不一致');return r;
  }
  function officialProgress(source,error='',kind='official'){
    const known=!!source&&source.known!==false,total=source?.total||0,scanned=source?.scanned||0,failed=source?.failed||0,complete=source?.complete===true;
    const paused=source?.paused===true,working=!complete&&!error&&!paused,state=error||paused?'paused':complete?(failed?'partial':'complete'):'loading';
    const firsto=kind==='firsto';
    const all=firsto&&source?.scope==='market';
    const title=firsto?(error?'核验暂时中断':paused?'已暂停读取':!known?'正在读取 Firsto 矿机…':!complete?(all?(source.discovered<total?'正在读取官方在售矿机…':'正在分批核验矿机…'):'正在核验本批订单…'):!total?(all?'当前没有官方在售候选':'本批没有官方在售候选'):failed?(all?'在售候选读取完成，部分不可选':'本批核验完成，部分不可选'):(all?'在售候选读取已完成':'本批订单核验已完成')):(error?'核验暂时中断':!known?'正在读取官网矿机…':!complete?'正在分批核验矿机…':!total?'官网当前没有在售候选':failed?'本轮核验完成，部分待重试':'本轮矿机核验已完成');
    const count=firsto?(known?'本批找到 '+total+' 笔候选 · 已读取 '+scanned+' / '+total:error?'尚未取得本批结果，请重试读取。':'正在读取当前批次并核验订单，请稍候。'):(known?'官网找到 '+total+' 台 · 已读取 '+scanned+' / '+total:error?'尚未取得官网候选，请重试读取。':'正在获取全部在售候选，请稍候。');
    const detail=(all?(known?(Number.isSafeInteger(source.discovered)?'候选已读取 '+source.discovered+' / '+total+' · 链上核验 '+scanned+' / '+total+' · 已展示 '+(source.shown||0)+' 笔 Firsto 订单':'市场候选 '+total+' 条 · 已读取 '+scanned+' / '+total+' · 已展示 '+(source.shown||0)+' 笔 Firsto 官方订单'):error?'尚未取得市场候选，请重试读取。':'正在获取官方在售候选，请稍候。'):count)+(failed?' · '+failed+(firsto?' 笔暂不可发起拼单。':' 台暂未核验成功，不可发起拼单。'):'');
    const hint=all?(error||paused?'已读取的结果保留，点击「继续读取」接着读取；快照失效时请刷新全部。':working?'列表自动追加，核验结果自动更新，无需逐页点击；核验中不可发起拼单。':'已读取当前快照的全部候选；是否可发起拼单，以每笔订单重新核验结果为准。'):firsto?(error?'请点击下方「继续读取」，或按矿机编号查询。':working?'完成后显示本批结果；核验通过前不能发起拼单。':total?'这里只表示本批读取结束，是否可发起以每笔订单状态为准。':'可刷新全部，或按矿机编号查找。'):(error?'已读取的结果会保留，请点击下方「继续读取」。':working?'可以继续查看或切换排序，结果会随核验自动更新。':failed?'读取结束不代表全部通过；可点击「刷新全部矿机」重试。':total?'具体是否可发起拼单，以每台矿机的核验状态为准。':'');
    const percentage=known&&total?Math.floor(scanned*100/total):null;
    return '<section class="official-status is-'+state+'" role="status" aria-live="polite" aria-atomic="true" aria-busy="'+working+'"><div class="official-status-top"><span class="official-status-icon" aria-hidden="true">'+(working?'':state==='complete'?'✓':'!')+'</span><div class="official-status-copy"><strong>'+title+'</strong><p>'+esc(detail)+'</p></div>'+(percentage===null?'':'<span class="official-status-percent">'+percentage+'%</span>')+'</div>'+((!known&&working)||total?'<progress class="official-status-meter" max="100"'+(percentage===null?'':' value="'+percentage+'"')+' aria-label="'+(firsto?(all?'Firsto 市场候选读取进度':'Firsto 本批订单核验进度'):'官网矿机核验进度')+'"></progress>':'')+(hint?'<small>'+esc(hint)+'</small>':'')+'</section>';
  }
  function sortOfficial(rows,mode='recent'){
    if(!['priceAsc','priceDesc','dailyAsc','dailyDesc','recent'].includes(mode))throw Error('未知矿机排序');
    return [...rows].sort((a,b)=>{
      if(mode==='recent')return Number(b.id)-Number(a.id);
      const value=o=>mode.startsWith('price')?o.priceWei??o.sourcePriceWei:o.dailyBem,x=value(a),y=value(b);
      if(x===null||x===undefined)return y===null||y===undefined?Number(b.id)-Number(a.id):1;if(y===null||y===undefined)return -1;
      const left=atomic(x),right=atomic(y),direction=mode.endsWith('Desc')?-1:1;return left<right?-direction:left>right?direction:Number(b.id)-Number(a.id);
    });
  }
  function officialCard(o,ctx){
    const verified=o.eligible===true,price=o.priceWei??o.sourcePriceWei,tag=verified?'已核验，可发起拼单':o.queued?'等待核验':o.eligible===false?'不符合当前准入':'核验暂未完成';
    return '<article class="card official-card'+minerTheme(o.collection,ctx)+'"><div class="official-head"><span class="tag '+(verified?'green':'orange')+'">'+tag+'</span><h3>'+esc(minerName(o.collection,ctx.protocol))+' #'+esc(o.tokenId)+'</h3></div><div class="price-block"><span>'+(o.priceWei===null?'官网参考报价 · 待链上核验':'整机报价 · 已链上核验')+'</span><strong>'+(price===null?'暂不可读':esc(ctx.amount(price)))+' <small>BNB</small></strong></div><div class="official-daily">'+row('预计日产出',o.dailyBem===null?'暂不可估算':'≈ '+units(o.dailyBem)+' BEM / 天')+'<small>按当前参数估算，不保证未来产出</small></div><div class="actions">'+(ctx.account?button('发起拼单','createCampaign',o.id,true,!verified):button('连接钱包后发起','connectCreate',o.id,true,!verified))+'</div>'+details('市场订单详情',row('当前待收（非日产）',o.pendingBemAtomic===null?'暂不可读':units(o.pendingBemAtomic)+' BEM')+row('核验说明',o.reason||'等待链上核验')+row('官方订单',o.id)+row('本次核验区块',o.block||'尚未核验'))+'</article>';
  }
  function shareCard(s,ctx){
    const debt=atomic(s.debt),expected=atomic(s.expected),canClaim=!s.quarantined&&!ctx.paused&&expected>0n,name=minerName(s.collection,ctx.protocol);
    const daily=s.quarantined||s.redeemed||s.dailyBem===null||s.dailyBem===undefined?null:atomic(s.dailyBem);
    const dailyText=held=>{
      if(daily===null)return '暂不可估算';
      const weighted=daily*BigInt(held),total=BigInt(s.total);
      return weighted>0n&&weighted<total?'&lt; 0.00000001 BEM / 天':'≈ '+units(weighted/total)+' BEM / 天';
    };
    const perShare=dailyText(1),personalDaily=dailyText(s.held);
    const blocked=s.quarantined?'这台矿机正在应急处理，暂不能收取。':ctx.paused?'平台业务已暂停，暂不能收取。':expected===0n?'暂时没有可收 BEM，稍后再来看看。':'';
    return '<article class="card mainnet-card share-card'+minerTheme(s.collection,ctx)+'"><div class="card-top"><span class="tag '+(s.quarantined?'orange':'green')+'">'+(s.quarantined?'应急处理中':'金库托管')+'</span><span class="tag miner-certificate">#'+esc(s.tokenId)+' · 份额凭证</span></div><h3>'+esc(name)+' #'+esc(s.tokenId)+'</h3><div class="holding-size" aria-label="持有 '+esc(s.held)+' / '+esc(s.total)+' 份"><span>持有 <strong>'+esc(s.held)+' / '+esc(s.total)+'</strong> 份</span><b>持有 '+esc((s.held*100/s.total).toFixed(2).replace(/\.?0+$/,''))+'%</b></div><div class="daily-estimate share-daily"><div class="personal-daily"><span>我的凭证预计日产出</span><strong>'+personalDaily+'</strong></div><div class="per-share-daily"><span>每份预计日产出</span><strong>'+perShare+'</strong></div></div><div class="yield-block share-harvest"><div><span>预计本次可收</span><strong>'+units(expected)+' <small>BEM</small></strong><small title="按收取时的持有人分配">实际到账以回执为准</small></div>'+button('收取 BEM','claim',s.id,true,!canClaim)+'</div>'+(debt>0n?'<p class="inline-warning">另有 '+units(debt)+' BEM 尚未转账成功，可在更多操作里重试。</p>':'')+(blocked?'<p class="action-hint">'+esc(blocked)+'</p>':'')+'<div class="share-footer"><div class="actions primary-actions">'+button('出售份额','list',s.id,false,s.quarantined||ctx.paused)+button('更多','more',s.id)+'</div><div class="related-actions">'+button('同机在售份额','same',s.id)+button('对同机份额出价','bid',s.id,false,s.quarantined||ctx.paused)+'</div>'+details('凭证详情','<p>按当前参数估算，不保证未来产出。BEM 按收取时的持有人分配。</p>'+certificateDetails(s.id,s.tokenId,ctx)+row('累计实际收到',units(s.paid)+' BEM')+row('凭证总份数',s.total+' 份')+row('当前金库',s.vault)+row('底层资产合约',s.collection)+button('这台的收益记录','bemHistory',s.id)).replace('<summary>','<summary aria-label="查看凭证详情">')+'</div></article>';
  }
  function portfolio(series,ctx){
    const active=series.filter(s=>s.held&&!s.redeemed),collectable=active.filter(s=>!s.quarantined&&!ctx.paused),expected=collectable.reduce((sum,s)=>sum+atomic(s.expected),0n);
    return '<div class="portfolio-stats portfolio-overview"><section class="holdings-stat"><div><span>持有份额</span><strong>'+active.reduce((n,s)=>n+s.held,0)+' <small>份</small></strong></div><div><span>来自</span><strong>'+active.length+' <small>台矿机</small></strong></div></section><section class="yield-stat"><span title="'+esc(ctx.portfolioLabel?ctx.portfolioLabel+'预计可收':'本页预计可收')+'">我预计可收 <small class="portfolio-scope">'+esc(ctx.portfolioLabel||'本页')+'</small></span><strong>'+units(expected)+' <small>BEM</small></strong></section><section class="distribution-stat"><details><summary>按收取时的持有人分配</summary><p>统计范围：'+esc(ctx.portfolioLabel||'本页')+'。不按币价换算 · 实际到账以回执为准。已经到账的 BEM 不随份额出售转移。</p></details></section></div>';
  }
  function assetTabs(selected){
    return '<div class="asset-tabs" role="group" aria-label="选择资产类型">'+['shares','whole'].map((id,i)=>'<button type="button" class="'+(selected===id?'selected':'')+'" aria-pressed="'+(selected===id)+'" data-action="assetTab" data-id="'+id+'">'+(i?'整机':'份额')+'<small>'+(i?'钱包中的完整矿机':'已拆分的矿机权益')+'</small></button>').join('')+'</div>';
  }
  function orderCard(o,ctx){
    const owned=same(o.seller,ctx.account),identity=o.tokenId?minerName(o.collection,ctx.protocol)+' #'+o.tokenId:'矿机份额（矿机编号待核验）';
    return '<article class="card mainnet-card market-card'+minerTheme(o.collection,ctx)+'"><div class="card-top"><span class="tag green">份额在售</span></div><h3>'+esc(identity)+'</h3><p class="muted market-entitlement">'+(o.total?'每份代表整机的 1 / '+esc(o.total):'购买该矿机对应的链上份额')+'</p><div class="market-price-grid"><div class="price-block"><span>每份售价</span><strong>'+esc(ctx.amount(o.unitPrice,o.asset))+' <small>'+esc(ctx.symbol(o.asset))+'</small></strong></div><div class="market-available"><span>可购买</span><strong>'+esc(o.available)+' <small>份</small></strong></div></div><div class="market-lowest-slot" data-price-order="'+esc(o.id)+'" data-price-series="'+esc(o.series)+'" data-price-asset="'+esc(o.asset)+'">'+lowestHint(o,ctx)+'</div><p class="action-hint">未收取的收益随份额转移；不保证未来日产。</p><div class="actions market-card-actions">'+(owned?button('撤销挂单','cancelOrder',o.id):button(ctx.account?'购买份额':'连接钱包购买',ctx.account?'buy':'connectBuy',o.id,true))+button('同机在售份额','same',o.series)+'</div>'+details('卖家与挂单详情',row('卖家',o.seller)+row('挂单编号','#'+o.id)+certificateDetails(o.series,o.tokenId,ctx)+row('到期自动下架时间',new Date(o.deadline*1000).toLocaleString('zh-CN')))+'</article>';
  }
  function campaignCard(p,ctx){
    const state=phase(p,ctx.timestamp),target=atomic(p.price)+atomic(p.fee),remaining=Math.max(0,p.parts-p.sold);
    const firsto=p.source==='firsto'||ctx.source==='firsto',action=name=>firsto?({campaign:'firstoCampaign',share:'firstoShare',exitCampaign:'firstoExit',terminate:'firstoTerminate'})[name]:name;
    const personal=p.state===0&&address(ctx.account),canExit=personal&&Number.isSafeInteger(p.myUnits)&&p.myUnits>0&&p.myUnits<=p.parts,canCancel=personal&&same(p.initiator,ctx.account);
    const controls='<div class="actions campaign-card-actions">'+button(state.canJoin?'查看并认购':'查看进度',action('campaign'),p.id,true)+button('分享链接',action('share'),p.id)+(canExit?button('取消认购',action('exitCampaign'),p.id):'')+(canCancel?button('取消募集',action('terminate'),p.id):'')+'</div>';
    // Display-only average, not a payable quote. Final slot rounding and source
    // revalidation remain in the existing contribution preview/contract path.
    const average=Number.isSafeInteger(p.parts)&&p.parts>0?target/BigInt(p.parts):null;
    const reference=average===null?'待核验':average===0n&&target>0n?'&lt; 0.000000000000000001':units(average,18);
    return '<article class="card campaign-card'+minerTheme(p.collection,ctx)+'"><div class="card-top"><span class="tag">'+(p.listed?'公开拼单':'链接拼单')+'</span><span class="tag '+state.tone+'">'+esc(state.title)+'</span></div><h3>'+esc(minerName(p.collection,ctx.protocol))+' #'+esc(p.tokenId)+'</h3>'+
      '<div class="campaign-price-grid"><div class="campaign-unit"><span>每份参考（含费用）</span><strong>'+reference+' <small>'+esc(ctx.protocol.nativeSymbol)+'</small></strong></div><div class="campaign-target"><span>募集目标（含费用）</span><strong>'+units(target,18)+' <small>'+esc(ctx.protocol.nativeSymbol)+'</small></strong></div></div>'+
      '<div class="progress"><progress max="'+esc(p.parts)+'" value="'+esc(p.sold)+'" aria-label="已认购份数"></progress></div><div class="split"><span>已认购 '+esc(p.sold)+' / '+esc(p.parts)+' 份</span><strong>剩余 '+esc(remaining)+' 份</strong></div><p class="action-hint">'+esc(state.help)+'</p>'+(Number.isSafeInteger(p.initiatorUnits)&&p.initiatorUnits>0&&p.initiatorUnits<=p.parts?'<p class="my-position">发起人已认购 '+esc(p.initiatorUnits)+' 份</p>':'')+(p.myUnits?'<p class="my-position">我已认购 '+esc(p.myUnits)+' 份</p>':'')+(p.reason?'<p class="inline-warning">'+esc(reasonLabel(p.reason))+'</p>':'')+controls+details('拼单详情','<p>每份参考为募集总额的平均分摊，仅供比较；实际付款以认购确认报价为准。</p>'+row('拼单编号','#'+p.id)+row('募集到期',new Date(p.deadline*1000).toLocaleString('zh-CN'))+row('展示方式',p.listed?'公开募集市场可见':'不在公开市场展示，持链接可参与'))+'</article>';
  }
  function ownedResponse(result,ctx){
    if(result?.chainId!==ctx.chain||!same(result.wallet,ctx.account)||result.readOnly!==true||!Number.isSafeInteger(result.block)||result.block<0||!Number.isSafeInteger(result.total)||result.total<0||result.total>40000||!Array.isArray(result.rows)||result.found!==result.rows.length||result.found>result.total||typeof result.complete!=='boolean')throw Error('整机持仓读取结果不完整，请重试');
    const seen=new Set();for(const r of result.rows){const key=String(r.collection).toLowerCase()+':'+r.tokenId;if(!same(r.owner,ctx.account)||![ctx.protocol.tapeOut,ctx.protocol.behemoth].some(a=>same(r.collection,a))||!/^\d{1,30}$/.test(r.tokenId)||seen.has(key)||typeof r.eligible!=='boolean'||typeof r.eligibilityKnown!=='boolean')throw Error('整机持仓核验未通过，请重试');seen.add(key);if(r.pendingBem!==null&&r.pendingBem!==undefined)atomic(r.pendingBem);if(r.dailyBem!==null&&r.dailyBem!==undefined)atomic(r.dailyBem);}
    if(result.complete&&result.found!==result.total)throw Error('整机数量核验不一致，请刷新');
    if(result.detailsPending!==undefined&&(typeof result.detailsPending!=='boolean'||result.detailsPending!==result.rows.some(r=>r.detailsRead===false)))throw Error('整机详情读取状态不一致，请刷新');
    if(result.rows.some(r=>r.detailsRead===false&&(r.eligible||r.eligibilityKnown||r.pendingBem!==null||r.activeSeries!==null)))throw Error('矿机详情尚未核验，不可开启操作');
    return result;
  }
  function wholePortfolio(state,ctx){
    let result=null;if(ctx.account&&state.result)try{result=ownedResponse(state.result,ctx);}catch{}
    const rows=result?.rows||[],known=rows.filter(r=>r.activeSeries==='0'&&r.pendingBem!==null&&r.pendingBem!==undefined),
      unknown=rows.filter(r=>r.activeSeries===null||r.activeSeries===undefined||r.activeSeries==='0'&&(r.pendingBem===null||r.pendingBem===undefined)).length,
      reading=state.status==='loading'||!!state.autoSearching,
      complete=!!result?.complete&&!result.detailsPending&&!unknown,
      expected=known.reduce((sum,r)=>sum+atomic(r.pendingBem),0n),
      value=known.length||complete?units(expected):'—',
      scope=!ctx.account?'未连接钱包':state.updating?'上次核验':!result?(state.status==='error'?'暂不可读':'正在读取'):result.detailsPending?'收益核验中':complete?'全部已核验':!result.complete?'部分已核验':'部分暂不可读',
      action=!ctx.account?button('连接钱包','connect','',true):button(reading?'正在读取…':result?.detailsPending?'继续核验收益':!result?.complete&&!result?.exhausted&&result?'继续查找整机':'刷新整机',result?.detailsPending||!result?.complete&&!result?.exhausted&&result?'ownedContinue':'ownedRefresh','',true,reading);
    return '<div class="portfolio-stats portfolio-overview whole-overview'+(!ctx.account?' is-disconnected':'')+'" role="region" aria-label="整机资产汇总" aria-busy="'+reading+'"><section class="holdings-stat"><div><span>钱包整机</span><strong>'+(result?result.total:'—')+' <small>台</small></strong></div><div><span>已核验归属</span><strong>'+(result?result.found:'—')+' <small>台</small></strong></div></section><section class="yield-stat"><span>整机预计可收 <small class="portfolio-scope">'+scope+'</small></span><strong>'+value+' <small>BEM</small></strong></section><section class="distribution-stat"><details><summary>钱包内整机收益，逐台收取</summary><p>仅统计已核验归属、未关联份额且收益可读的整机；未读完不代表没有资产。'+(unknown?'当前 '+unknown+' 台收益或关联状态暂未读全。':'')+'已拆分矿机请切换“份额”，实际到账以回执为准。'+(result?' 核验区块 '+result.block+'。':'')+'</p></details></section>'+action+'</div>';
  }
  function ownedPanel(state,ctx){
    if(!ctx.account)return emptyState('连接钱包查看我的整机','自动查找钱包里的 TapeOut / Behemoth 官方矿机，无需输入矿机号。',button('连接钱包','connect','',true));
    if(!state.result&&(state.status==='loading'||state.status==='idle'))return '<section class="loading owned-loading" role="status"><span class="loading-dot" aria-hidden="true"></span>正在查找钱包中的整机…</section>';
    if(state.status==='error'&&!state.result)return emptyState('整机持仓暂时读不到','这不表示钱包没有矿机。请重试；不要重复存入或授权。',button('重新读取整机','ownedRefresh','',true))+details('读取原因','<p>'+esc(state.error)+'</p>');
    const result=ownedResponse(state.result,ctx),cards=result.rows.map(r=>'<article class="card mainnet-card whole-card'+minerTheme(r.collection,ctx)+'"><div class="card-top"><span class="tag">钱包内整机</span><span class="tag '+(r.eligible?'green':'orange')+'">'+(r.eligible?'可存入拆分':r.eligibilityKnown?'暂不能拆分':'准入待核验')+'</span></div><h3>'+esc(minerName(r.collection,ctx.protocol))+' #'+esc(r.tokenId)+'</h3><p class="muted">矿机目前在你的钱包中，已核验持有归属。</p><div class="daily-estimate"><span>预计日产出</span><strong>'+(r.dailyBem===null||r.dailyBem===undefined?(r.detailsRead===false?'正在读取…':'暂不可估算'):'≈ '+units(r.dailyBem)+' <small>BEM / 天</small>')+'</strong><small>按当前参数估算 · 不保证未来产出</small></div><div class="yield-block"><span>当前可收取</span><strong>'+(r.pendingBem===null||r.pendingBem===undefined?(r.detailsRead===false?'正在读取…':'暂不可读'):units(r.pendingBem)+' <small>BEM</small>')+'</strong></div><div class="actions">'+button('存入并拆分','lockOwned',r.collection+':'+r.tokenId,true,!r.eligible)+(r.activeSeries==='0'?button('收取 BEM','wholeClaim',r.collection+':'+r.tokenId,false,r.pendingBem===null||r.pendingBem===undefined||atomic(r.pendingBem)===0n):'')+'</div><p class="action-hint">'+(r.activeSeries===null||r.activeSeries===undefined?'正在核验矿机及关联份额，完成后开放可用操作。':r.activeSeries==='0'?'无需授权，确认一笔领取交易，BEM 直接到当前钱包。只支付 BNB Gas。':'矿机可能仍关联旧份额。先核验并走恢复流程，不要再次拆分或把合伙收益当作个人收益。')+'</p>'+(!r.eligible?'<p class="inline-warning">'+esc(r.reason)+'</p>':'')+details('整机详情',row('已核验持有人',r.owner)+row('矿机合约',r.collection)+row('核验区块',result.block))+'</article>').join('');
    return '<div class="section-bar"><div><strong>'+(state.updating?'正在更新整机（保留上次核验）':result.detailsPending?'正在补齐矿机收益':result.complete?'已核验全部 '+result.total+' 台整机':'已找到 '+result.found+' / '+result.total+' 台整机')+'</strong><p class="muted">'+(state.updating?'正在重新核验归属与收益，以下为上次核验结果。':result.detailsPending?'矿机归属已核验，收益和可用操作正在补齐。':result.complete?'已拆分入库的矿机请切换到“份额”。':state.autoSearching?'正在自动继续查找，找到的矿机会先显示。':result.exhausted?'当前历史与持仓数量尚未核对一致，请刷新核验。':'查找已暂停或达到本批范围，可以继续；未显示不等于不存在。')+'</p></div>'+(state.status==='loading'?button('正在读取…','ownedRefresh','',false,true):state.autoSearching?button('停止自动查找','ownedStop'):button('刷新整机','ownedRefresh'))+'</div>'+(state.error?'<p class="inline-warning">'+esc(state.error)+' 已找到的核验结果保留，可重试继续查找。</p>':'')+'<div class="grid">'+(cards||emptyState(result.complete?'暂无钱包内整机':'还在查找更早的矿机',result.complete?'已存入金库的矿机显示在“份额”里。':(state.autoSearching?'正在自动查找，请稍候；已核验矿机会先显示。':'可以继续查找，当前结果尚未完整。')))+'</div>'+(!result.complete&&!result.exhausted&&!state.autoSearching?'<div class="pagination">'+button('继续查找更多整机','ownedContinue','',true)+'</div>':'');
  }
  function friendlyError(error){
    const message=String(error?.shortMessage||error?.message||error||'暂时无法完成，请重试。');
    if(error?.code===4001||error?.code==='ACTION_REJECTED')return '你取消了钱包确认。本步没有继续提交；之前已上链的交易不受影响。';
    if(error?.code==='INSUFFICIENT_FUNDS'||/insufficient funds/i.test(message))return '钱包 BNB 不足，请留足本次付款和 Gas，再重新查看报价。';
    if(/PRICE_CHANGED|QUOTE_CHANGED/.test(message))return '订单报价已变化，请重新查看最新报价并核对；尚未按旧报价继续付款。';
    if(/missing response for request|timeout|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|limit exceeded|rate limit|too many requests|NETWORK_ERROR|SERVER_ERROR|failed to fetch|fetch failed/i.test(message)||['TIMEOUT','NETWORK_ERROR','SERVER_ERROR'].includes(error?.code))return '链上数据暂时读取不到，请稍后重试；这不代表订单或交易失败。若已提交交易，请核验原哈希，不要重复签名。';
    if(/Failed to fetch|fetch failed/i.test(message))return '读取服务暂不可用。若已提交交易，请核验原哈希，不要重复签名。';
    if(/could not coalesce error/i.test(message))return '钱包或节点暂未返回明确结果。先检查钱包交易记录；若已提交，请核验原交易，不要重复签名。';
    if(/CUSTODY_LOST/.test(message))return '矿机当前不在登记金库中，暂不能执行此操作。请核对矿机与凭证编号，再检查托管状态。';
    if(/NOT_READY_TO_RESUME/.test(message))return '当前条件尚不允许恢复业务。请先核对矿机是否已回到登记金库、应急提案是否已结束；本提示不表示已恢复。';
    if(/源代码或编译产物已变化|完整验证|本版本.*隔离测试|验证版本已变化/.test(message))return '当前版本正在维护核验，暂不能提交新交易。若已提交，请先核验原交易，不要重签。';
    return /^[\x00-\x7f]+$/.test(message)?'暂时无法完成本次操作，请稍后重试；若已提交交易，请先核验原哈希，不要重复签名。':message;
  }
  function isHarvest(item){return !item?.approvalOnly&&(['harvest','whole-harvest'].includes(item?.metadata?.kind)||['收取并向当前持有人分发 BEM','一键分发实际 BEM','重试原受益人 BEM 到账'].includes(item?.title));}
  function harvestProgress(item,progress={}){
    if(!isHarvest(item))return null;
    const phase=progress.phase||'pending';
    if(phase==='failed')return {title:'收取未成功',message:'链上交易已回滚，本次没有完成收取。已消耗的 Gas 不会退回。',tone:'orange',phase};
    if(phase==='unknown')return {title:'收取结果待核验',message:'原交易已保存。稍后点击“查看收取结果”，无需重新签名。',tone:'orange',phase};
    if(phase==='unavailable')return {title:'正在核验收取结果',message:'连接暂时不稳定，正在自动查询原交易。这不代表收取失败，请勿重复收取。',tone:'orange',phase};
    if(phase==='confirming')return {title:'链上已确认，核对到账中',message:'正在等待安全确认（'+esc(progress.confirmations||0)+' / '+esc(progress.minimum||1)+'），确认后显示实际收到的 BEM。',tone:'blue',phase};
    return {title:'正在收取 BEM',message:'交易已提交，正在等待链上确认。完成后会显示你实际收到多少 BEM。',tone:'blue',phase};
  }
  function harvestStatusBody(item,progress={}){
    const state=harvestProgress(item,progress);if(!state)return '';
    return steps(['已提交','链上确认','查看到账'],1)+'<section class="harvest-status '+(state.tone==='orange'?'status-warning':'')+'"><div class="harvest-symbol" aria-hidden="true">'+(state.phase==='failed'?'!':'…')+'</div><p id="harvest-progress" role="status" aria-live="polite">'+esc(state.message)+'</p></section>'+details('查看本笔交易',row('签名钱包',item.context?.account)+row('网络',item.context?.chain===56?'BSC':item.context?.chain===196?'X Layer':'待核验')+row('交易哈希',item.hash))+'<p class="muted">关闭或刷新页面不会取消这笔交易，不要重复收取。</p>'+(state.phase==='failed'?'<button type="button" class="btn" data-close>知道了</button>':button('查看收取结果','checkReceipt',item.hash));
  }
  function harvestResultBody(summary){
    return steps(['已提交','链上确认','查看到账'],2)+'<section class="harvest-status '+(summary.tone==='orange'?'status-warning':'status-success')+'"><div class="harvest-symbol" aria-hidden="true">'+(summary.success?'✓':'!')+'</div><p class="harvest-label">'+esc(summary.amount?'本次实际收到':'本次收取状态')+'</p>'+(summary.amount?'<strong class="harvest-amount">'+esc(summary.amount)+' <small>BEM</small></strong>':'')+'<p role="status">'+esc(summary.message)+'</p></section>'+(summary.warning?'<p class="note warning">'+esc(summary.warning)+'</p>':'')+'<button type="button" class="btn grow" data-close>知道了</button>';
  }
  function operationSummary(result,options={}){
    const facts=options.facts||result?.facts||[],base={title:'交易已确认',message:'操作结果请查看交易详情。',tone:'orange',action:''};
    if(!result?.confirmed)return {...base,title:'结果待核验',message:'请核验原交易，不要重复提交。'};
    if(options.approvalOnly)return {title:'授权完成',message:'本步只是授权，还未付款、出售或存入。请继续核对下一步。',tone:'green',action:''};
    const failed=(result.payments||[]).some(p=>!p.delivered)||(result.refunds||[]).some(p=>!p.delivered)||(result.settlements||[]).some(p=>!p.delivered)||(result.nativePayments||[]).some(p=>!p.delivered),skipped=facts.some(f=>f.includes('未收取 / 跳过'));
    const warning=failed?'有款项尚未转账成功，已保留原收款人权益，请查看详情并重试。':skipped?'部分矿机本次未收取，请查看详情。':'';
    let summary=base,match;
    if((result.nativePayments||[]).some(p=>p.kind===0))summary={title:failed?'退出已处理，退款待到账':'退出成功，退款已到账',message:failed?'退款转账未成功，应退款仍归原参与者，请查看详情重试。':'款项已直接退回原参与账户；拒收原生币时为等额包装币，无需再次提现。',tone:failed?'orange':'green',action:'#campaigns'};
    else if(facts.some(f=>f.includes('募集本金退款完成'))&&(result.nativePayments||[]).length)summary={title:failed?'退款已处理，部分待到账':'退款完成',message:failed?'参与者本金退款已处理，仍有付款未成功，请核对明细。':'参与者款项已退回原付款地址，正常到账无需再次提现。',tone:failed?'orange':'green',action:'#campaigns'};
    else if(facts.some(f=>f.includes('进入退款')))summary={title:'拼单未完成，等待退款',message:'尚未买到矿机。需要执行退款并核验钱包到账。',tone:'orange',action:'#campaigns'};
    else if(facts.some(f=>f.includes('采购成功，份额已发行')))summary={title:'拼单成功',message:'矿机已入库，固定份额已发行。',tone:'green',action:'#my'};
    else if((match=facts.map(f=>f.match(/^拼单 #(\d+) 已创建/)).find(Boolean))){const created=(result.campaignsCreated||[]).find(p=>p.id===match[1]&&same(p.initiator,options.account)),own=created&&(result.contributions||[]).find(p=>p.id===created.id&&same(p.emitter,created.emitter)&&same(p.who,created.initiator)&&Number.isSafeInteger(p.units)&&p.units>0&&p.units<=created.parts);summary={title:own?'创建并认购成功':'拼单创建成功',message:'拼单 #'+match[1]+' 已创建。'+(own?'你已认购 '+own.units+' / '+created.parts+' 份，剩余 '+(created.parts-own.units)+' 份。':'可以分享链接邀请朋友认购。')+'矿机尚未买入，采购入库后才发行凭证。',tone:'green',action:'#campaigns'};}
    else if((match=facts.map(f=>f.match(/^拼单 #(\d+) 已认购 (\d+) 份/)).find(Boolean)))summary={title:'认购成功',message:'已认购拼单 #'+match[1]+' 的 '+match[2]+' 份。募集满额并买入矿机后才发行凭证。',tone:'green',action:'#campaigns'};
    else if((match=facts.map(f=>f.match(/^矿机入库成功，发行固定份额凭证 #(\d+)/)).find(Boolean)))summary={title:'拆分成功',message:'矿机已存入金库，你已获得对应矿机的固定份额凭证。',tone:'green',action:'#my'};
    else if((match=facts.map(f=>f.match(/^挂单 #(\d+) 已创建，出售 (\d+) 份/)).find(Boolean)))summary={title:'挂牌成功',message:'已挂出 '+match[2]+' 份，等待买家购买。',tone:'green',action:'#market'};
    else if((result.payments||[]).length){const paid=result.payments.filter(p=>p.delivered&&same(p.to,options.account)).reduce((n,p)=>n+atomic(p.amount),0n);summary={title:failed||skipped?'收益已处理，请查看提醒':'收益分发已确认',message:paid>0n?'本次已向你的钱包转入 '+units(paid)+' BEM。':'当前钱包本次没有已核验的 BEM 转账。',tone:failed||skipped?'orange':'green',action:'#my'};}
    else if(facts.some(f=>f.includes('应急提案')&&f.includes('等待固定核对')))summary={title:'应急提案已提交',message:'等待指定核对钱包确认，矿机尚未转移。',tone:'orange',action:'#admin'};
    else if(facts.some(f=>f.includes('全份额已销毁并返还')))summary={title:'整机赎回成功',message:'全部份额已销毁，完整矿机已返还。',tone:'green',action:'#my'};
    else if(facts.length)summary={...base,message:facts[0],tone:failed||skipped?'orange':'green'};
    return {...summary,warning};
  }
  function campaignVisibility(publicValue='true',privateValue='false'){
    return '<fieldset class="campaign-visibility"><legend>拼单展示方式</legend><div class="campaign-visibility-options"><label class="campaign-visibility-option"><input type="radio" name="listed" value="'+esc(publicValue)+'" checked required><span><strong>公开募集市场发起拼单</strong><small>在募集市场展示</small></span></label><label class="campaign-visibility-option"><input type="radio" name="listed" value="'+esc(privateValue)+'" required><span><strong>朋友圈私人发起拼单</strong><small>在募集市场不公开展示，仅通过分享链接邀请</small></span></label></div></fieldset>';
  }
  const api={esc,units,compactUnits,dayHours,minerName,reasonLabel,phase,emptyState,loadingState,steps,details,certificateName,certificateDetails,lowestHint,currencyLabel,decorateCurrencies,officialResponse,officialProgress,sortOfficial,officialCard,shareCard,portfolio,assetTabs,orderCard,campaignCard,campaignVisibility,ownedResponse,wholePortfolio,ownedPanel,friendlyError,isHarvest,harvestProgress,harvestStatusBody,harvestResultBody,operationSummary};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.MinerView=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
