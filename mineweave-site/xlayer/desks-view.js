'use strict';
(() => {
  const byId = id => document.getElementById(id);
  const html = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fixed = window.MineWeaveBusinessOperations.fixed;
  const collections = window.MineWeaveBusinessOperations.collections;
  const money = (value, decimals) => ethers.formatUnits(value, decimals).replace(/\.0$/, '');
  const symbol = address => Object.keys(fixed).find(s => fixed[s][0].toLowerCase() === String(address).toLowerCase());
  const same = (a,b) => Boolean(a && b && String(a).toLowerCase() === String(b).toLowerCase());
  const root = () => byId('desks-view') || byId('x-desk-view');
  const reward = () => ctx.family === 'fab' ? 'FAB' : 'BEM';
  const familyName = () => ctx.family === 'fab' ? 'FAB 矿机' : 'RIG 凭证';
  const glyphs={mine:'M3 7h18v13H3z M3 7l13-4v4 M16 12h5v4h-5z',menu:'M4 6h13 M4 12h10 M4 18h8 M18 14a3 3 0 1 0 0 6 3 3 0 1 0 0-6 M20 19l3 3',refresh:'M20 8a8 8 0 1 0 .3 7 M20 3v5h-5',connect:'M3 7h18v13H3z M3 7l13-4v4 M16 12h5v4h-5z','campaign.create':'M12 4v16 M4 12h16','shares.lock':'M12 3l9 5-9 5-9-5z M3 12l9 5 9-5 M3 16l9 5 9-5'};
  const icon = key => glyphs[key]?'<svg class="tf-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+glyphs[key]+'"></path></svg>':'';
  const bt = (name, command, id='', style='secondary', attrs='') => '<button type="button" class="btn '+style+'" data-xd="'+html(command)+'" data-xv="'+html(id)+'" '+attrs+'>'+icon(command==='action'?id:command)+html(name)+'</button>';
  const action = (title,id,params={},style='') => bt(title,'action',id,style,'data-input="'+html(JSON.stringify(params))+'"');
  const menu = (title,group='') => bt(title,'menu',group);
  const tabs = (pairs,selected,key,cls='tabs') => '<div class="'+cls+'" role="group">'+pairs.map(([val,name])=>'<button type="button" data-xd="'+html(key)+'" data-xv="'+html(val)+'" class="'+(val===selected?'selected':'')+'" aria-pressed="'+(val===selected)+'">'+html(name)+'</button>').join('')+'</div>';
  const dataRow = (label,value) => '<div class="data-row"><span>'+html(label)+'</span><strong>'+html(value)+'</strong></div>';
  const empty = (title,caption='',control='',image='') => '<section class="empty ux-empty xd-empty">'+(image?'<img src="/miners/'+image+'" alt="" width="54" height="54">':'<div class="empty-symbol" aria-hidden="true">◇</div>')+'<strong>'+html(title)+'</strong>'+(caption?'<p>'+html(caption)+'</p>':'')+control+'</section>';
  const steps = (title,labels) => '<details class="journey-guide"><summary>'+title+'</summary><ol class="journey">'+labels.map((l,i)=>'<li class="'+(i?'':'current')+'"><span>'+String(i+1)+'</span>'+l+'</li>').join('')+'</ol></details>';
  const rules = (title,message) => '<details class="ux-details"><summary>'+title+'</summary><div class="xd-rule-copy">'+message+'</div></details>';
  const refresh = () => bt('刷新','refresh');
  const feedSlot = '<div data-x-slot="feed"></div>';
  const summarySlot = '<div id="xd-summary" aria-live="polite"></div>';
  const portfolioSlot = '<details id="xd-portfolio-details" class="ux-details"><summary>钱包与矿机查询</summary><div data-x-slot="portfolio"></div></details>';
  const labelFor = mode => ({asks:'份额卖单',bids:'份额买单',whole:'整机出售',minerLoan:'整机与份额',minerOffer:'整机与份额',hLoan:'H 抵押',hOffer:'H 抵押'}[mode] || '');
  let ctx, viewKey='', run, batch, sharePage=0, myTab='assets', assetTab='shares', income=false, inventory='';
  const labelHashrate=host=>window.MineWeaveHashrateLabels.apply(host,ctx.family);
  let marketAsset='all',marketMine=false,query='',campaignScope='all',loanSide='borrow',loanScope='market',loanAsset='USD₮0';
  let holdings=null, loanOverview=null, reference=null;
  const getFeed = () => ctx.feed || byId('market-feed');
  const getPortfolio = () => ctx.portfolio || byId('portfolio');
  function goAction(id,params={}) {
    const tab=ctx.entries?.find(entry=>entry.id===id)?.tab;
    let destination=ctx.page;
    if(tab==='campaigns')destination='campaigns';
    else if(tab==='hash'||tab==='whole'||['shares.lock','shares.redeem','shares.claim','shares.transfer'].includes(id))destination='my';
    else if(tab==='spot')destination='hashpool';
    else if(tab==='p2p')destination='p2p';
    (ctx.choose||ctx.openAction)(id,params,destination);
  }
  function header(icon,title,description,controls='') {
    return '<header class="hn-head"><div><h1><img src="/miners/'+icon+'" alt="">'+title+'</h1><p>'+description+'</p></div><div class="wl-head-actions"><span class="hn-status">X Layer · 链上资产</span>'+controls+'</div></header>';
  }
  function market(){
    const currencies=['all','OKB',...(ctx.family==='fab'?['FAB','FMM']:['BEM'])];
    return '<section class="page-intro market-intro"><div><span class="intro-label">按份持有 · 实际产出</span><h1>份额交易</h1><p class="intro-subtitle">从一份开始，合伙一台矿机。</p><p class="intro-description">自由买卖份额，收取实际到账的 '+reward()+'。集齐全部份额，可赎回'+(ctx.family==='fab'?'整机':'矿机凭证')+'。</p></div><div class="actions market-entry-actions">'+action('发起拼单','campaign.create')+action('已有矿机拆分份额','shares.lock',{},'secondary')+'</div></section>'+
      steps('三步了解份额交易',['选择矿机份额','核对费用并付款','查看份额 / 收取 '+reward()])+
      '<div class="toolbar">'+tabs(currencies.map(s=>[s,s==='all'?'全部':s==='BEM'?'X-BEM':s]),marketAsset,'marketAsset')+bt('我的挂单','mine','',marketMine?'selected secondary':'secondary','aria-pressed="'+marketMine+'"')+menu('交易操作')+'<label class="market-search"><span class="sr-only">搜索本批矿机或份额编号</span><input id="xd-query" type="search" placeholder="搜索本批矿机号 / 份额号" maxlength="78" autocomplete="off" value="'+html(query)+'"></label></div>'+
      feedSlot+rules('交易规则与费用','每笔挂单使用卖方选定的币种。成交前可核对价格、数量与网络费，到账金额以实际成交为准。');
  }
  function campaigns(){
    return '<section class="page-intro campaign-intro"><div><span class="intro-label">一起买 · 按份持有</span><h1>拼单广场</h1><p class="intro-subtitle">一起买，按份持有。</p><p class="intro-description">参与矿机拼单。买入成功后，链上份额归你持有。</p></div><div class="actions">'+action('发起拼单','campaign.create')+'</div></section>'+
      steps('三步了解矿机拼单',['挑选整机','认购份额 / 募集满额','买入并发行份额'])+
      '<div class="toolbar">'+tabs([['all','进行中'],['joined','我参与的'],['created','我发起的'],['ended','已结束']],campaignScope,'campaignScope','tabs campaign-tabs')+bt('刷新进度','refresh')+menu('管理拼单','管理拼单')+'</div>'+feedSlot+rules('采购、退款与手续费','购机按原整机的 OKB 报价募集。满额后执行购机，退款时退回原付款地址。各项金额在钱包确认前显示。');
  }
  function mine(){
    const nav=tabs([['assets','矿机与份额'],['power','算力管理']],myTab,'myTab','wl-tabs');
    if(myTab==='power')return nav+'<div class="hn-shell xd-management">'+
      header('hashpool-icon.webp','算力管理','整机、份额转换 H，管理存取、转账与算力收益。',bt(income?'存入与赎回':'收益','income'))+summarySlot+
      '<div class="wl-asset-tools">'+refresh()+'</div>'+
      (income?'<div class="hn-toolbar"><div><h2>H 池收益</h2><p class="hn-muted">按持有记录领取全池已经到账的 '+reward()+'。</p></div>'+action('领取 '+reward(),'hash.claim')+'</div><div id="xd-income-card" class="hn-card"><span>当前可领</span><div class="hn-price"><span data-metric="credit">—</span> <small>'+reward()+'</small></div></div>':
        '<section id="xd-conversion"><div class="hn-toolbar"><div><h2>存入与赎回</h2><p class="hn-muted">支持整机或部分矿机份额转 H，按已验证算力折算。</p></div><div class="hn-actions id-conversion-actions">'+action('整机转 H','hash.deposit')+action('矿机份额转 H','hash.depositShares',{},'secondary')+bt('H 转整机','inventory','hash.redeem',inventory==='hash.redeem'?'selected':'secondary','aria-expanded="'+(inventory==='hash.redeem')+'"')+bt('H 转份额','inventory','hash.redeemShares',inventory==='hash.redeemShares'?'selected':'secondary','aria-expanded="'+(inventory==='hash.redeemShares')+'"')+'</div></div><p class="hn-rule">H 可兑换池内合格整机或可用份额，取回的资产由所选库存决定。</p></section>'+feedSlot)+'</div>';
    return nav+'<div class="page-heading assets-heading"><div><div class="eyebrow">MY MINERS</div><h1>我的矿机</h1><p class="muted">'+(assetTab==='whole'?'管理钱包内整机':'按份持有')+'，收取实际到账的 '+reward()+'。</p></div></div>'+summarySlot+
      '<div class="xd-assets-toolbar"><div class="asset-tabs" role="group" aria-label="选择资产类型">'+[['shares','份额','已拆分的矿机权益'],['whole','整机','钱包中的完整矿机']].map(([id,label,desc])=>'<button type="button" data-xd="assetTab" data-xv="'+id+'" class="'+(assetTab===id?'selected':'')+'" aria-pressed="'+(assetTab===id)+'">'+label+'<small>'+desc+'</small></button>').join('')+'</div><div class="actions">'+menu('矿机操作','整机与份额')+action('存入并拆分','shares.lock',{},'secondary')+(assetTab==='shares'?action('领取 '+reward(),'shares.claim'):'')+'</div></div><div id="xd-assets-list"></div>'+portfolioSlot;
  }
  const shortcuts=[['market','市场挂单','receipt'],['mine','我的订单','wallet'],['history','历史订单','clock'],['collateral','抵押管理','shield']];
  const lineIcons={receipt:'M5 3h14v18l-3-2-4 2-4-2-3 2z M8 8h8 M8 12h6',wallet:'M3 7h16a2 2 0 0 1 2 2v10H3z M4 7l12-4v4 M16 12h5v4h-5z',clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 6v6l4 2',shield:'M12 2l8 4v6c0 5-4 8-8 10-4-2-8-5-8-10V6z M9 12l2 2 4-5'};
  function referencePanel(){
    return '<section class="hn-market-reference" aria-label="当前系列的算力与矿机行情"><div class="hn-reference-main"><span class="hn-reference-icon"><img src="/miners/h-token-v1.webp" alt=""></span><div><span class="hn-reference-label">每 H 成交价 <em>最近一笔</em></span><div class="hn-reference-price"><strong class="xd-reference-value"><span data-metric="hPrice">—</span> <small>'+reward()+'</small></strong></div></div></div><div class="hn-reference-floors"><div class="hn-reference-floor"><span>'+familyName()+' 地板参考</span><strong><span data-metric="floor">—</span> <small>OKB</small></strong><small data-metric="floorCount">核对整机挂单中</small></div></div><div class="hn-reference-note" data-metric="referenceNote">读取 X Layer 同系列交易与挂单。地板参考取最近四笔挂单中的最低有效售价。</div></section>';
  }
  function p2p(){
    const borrow=loanSide==='borrow', verb=borrow?'借入':'出借';
    const tokenChoices=['USD₮0',...(ctx.family==='fab'?['FAB','FMM']:['BEM'])];
    return '<div class="hn-shell xd-p2p">'+header('p2p-icon.webp','P2P 借贷','按约借还 · 抵押资产链上托管')+
      (!ctx.account?'<div class="hn-rule xd-connect-note"><span>连接钱包后查看本人借贷或发布订单。</span>'+bt('连接钱包','connect','')+'</div>':'')+
      tabs([['borrow','借入'],['lend','借出']],loanSide,'loanSide','hn-p2p-modes')+referencePanel()+
      '<section class="hn-p2p-overview"><div class="hn-p2p-overview-top"><span>本批我的'+(borrow?'借款':'出借')+'本金 · '+loanAsset+'</span>'+tabs(tokenChoices.map(s=>[s,s==='BEM'?'X-BEM':s]),loanAsset,'loanAsset','hn-p2p-assets')+'</div><strong class="hn-p2p-total"><span data-metric="principal">—</span> <small>'+loanAsset+'</small></strong><div class="hn-p2p-summary"><div><span>约定周期利息 · 本批</span><strong data-metric="interest">—</strong></div><div><span>最近到期日 · 本批</span><strong data-metric="due">—</strong></div><div><span>钱包可用余额</span><strong data-metric="balance">—</strong></div></div>'+action('发布'+verb+'单',borrow?'rights.request':'rights.offer',{asset:loanAsset})+'<p class="hn-p2p-batch-note">'+(ctx.account?'汇总最近每类八笔订单中仍在履行的本人借贷。':'连接钱包后查看本人的借贷金额。')+'</p></section>'+
      '<nav class="hn-p2p-shortcuts" aria-label="借贷订单分类">'+shortcuts.filter(([k])=>borrow||k!=='collateral').map(([k,title,icon])=>'<button type="button" data-xd="loanScope" data-xv="'+k+'" aria-pressed="'+(k===loanScope)+'"><svg class="tf-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+lineIcons[icon]+'"></path></svg><span>'+title+'</span></button>').join('')+'</nav>'+
      '<div class="hn-toolbar"><div><h2>'+({market:borrow?'可借入市场':'待出借市场',mine:'我的订单',history:'历史订单',collateral:'抵押管理'}[loanScope])+'</h2><p class="hn-muted">当前已核验批次</p></div><div class="hn-actions">'+refresh()+menu('借贷操作')+'</div></div>'+feedSlot+
      rules('借贷规则与交割说明','借贷双方约定本金、到期本息与期限，提前偿还也按约定完整周期结算。已到账的抵押收益按合约分配。')+'</div>';
  }
  function put(node,holder){if(node && holder && node.parentNode!==holder)holder.append(node);}
  function setMode(mode){
    const select=byId('feed-mode');
    if(select && select.value!==mode && [...select.options].some(o=>o.value===mode)){select.value=mode;select.dispatchEvent(new Event('change',{bubbles:true}));}
  }
  function defaultLoanMode(){
    return loanScope==='market'&&loanSide==='borrow'||loanScope==='mine'&&loanSide==='lend'?'minerOffer':'minerLoan';
  }
  function syncFeed(){
    if(ctx.page==='my'){
      window.MineWeaveMarketFeed?.setView({...ctx,selected:myTab==='power'&&!income?inventory:'',choose:(id,p)=>goAction(id,p)});
    }else if(ctx.page==='p2p'){
      const mode=byId('feed-mode');
      for(const option of mode?.options||[]){
        const offer=option.value.endsWith('Offer');
        const hidden=loanScope==='market'?offer!==(loanSide==='borrow'):loanScope==='collateral'&&offer;
        option.hidden=hidden;option.disabled=hidden;
      }
    }
  }
  function draw(){
    const host=root(),feed=getFeed(),portfolio=getPortfolio();if(!host)return;
    const markup={my:mine,p2p,campaigns,market}[ctx.page];
    put(feed,byId('feed-home'));put(portfolio,byId('portfolio-home'));
    if(portfolio)portfolio.hidden=true;
    host.hidden=!markup;host.dataset.xpage=ctx.page;
    if(!markup){host.replaceChildren();return;}
    host.innerHTML=markup();
    labelHashrate(host);
    put(feed,host.querySelector('[data-x-slot="feed"]'));
    const walletSlot=host.querySelector('[data-x-slot="portfolio"]');
    put(portfolio,walletSlot);
    if(portfolio)portfolio.hidden=!walletSlot;
    syncFeed();
    if(ctx.page==='my')showHoldings();
    if(ctx.page==='p2p'){
      showLoanOverview();
      if(reference)for(const [name,value] of Object.entries(reference))meter(name,value);
    }
    paintBatch();
  }
  function setView(next){
    const registry=next.manifest?.families?.[next.family];
    const key=[next.page,next.family,next.account||'',registry?.status||'',registry?.contracts?.shares?.address||'',registry?.trading||''].join('/');
    const prior=ctx;
    ctx=next;
    if(key===viewKey){if(ctx.page==='my')syncFeed();return;}
    viewKey=key;run?.abort();run=new AbortController();batch=null;holdings=null;loanOverview=null;reference=null;
    if(prior?.family!==ctx.family || prior?.account!==ctx.account){marketAsset='all';loanAsset='USD₮0';sharePage=0;query='';}
    draw();
    if(ctx.page==='p2p')setMode(defaultLoanMode());
    void readDashboard();
  }
  const signatures={
    shares:[
      'function nextSeries() view returns(uint256)','function balanceOf(address,uint256) view returns(uint256)',
      'function seriesInfo(uint256) view returns(address collection,uint256 tokenId,uint256 total,address originator,bool redeemed)',
      'function expected(uint256,address) view returns(uint256)'
    ],
    hashpool:['function totalSupply() view returns(uint256)','function balanceOf(address) view returns(uint256)','function fundedClaim(address) view returns(uint256)'],
    coin:['function balanceOf(address) view returns(uint256)','function tokenOfOwnerByIndex(address,uint256) view returns(uint256)']
  };
  const interfaces=new Map();
  function iface(key){
    if(!interfaces.has(key))interfaces.set(key,new ethers.Interface(signatures[key]||window.MineWeaveMarketViews[key]));
    return interfaces.get(key);
  }
  async function read(reader,address,kind,method,args=[]){
    const abi=iface(kind), raw=await reader.call('eth_call',[{to:address,data:abi.encodeFunctionData(method,args)}]);
    const decoded=abi.decodeFunctionResult(method,raw);
    return decoded.length===1?decoded[0]:decoded;
  }
  const checked=new WeakMap();
  function checkedAddress(reader,contracts,key){
    const asset=contracts[key];
    if(!asset?.address || !asset.runtimeHash)return Promise.reject(Error('未取得合约'));
    if(!checked.has(reader))checked.set(reader,new Map());
    const map=checked.get(reader);
    if(!map.has(asset.address))map.set(asset.address,reader.call('eth_getCode',[asset.address]).then(code=>{
      if(code==='0x'||ethers.keccak256(code)!==asset.runtimeHash)throw Error('合约代码待核验');
      return asset.address;
    }));
    return map.get(asset.address);
  }
  function idsBefore(next,skip,count){
    const ids=[];
    for(let i=BigInt(next)-1n-BigInt(skip);i>0n&&ids.length<count;i--)ids.push(i);
    return ids;
  }
  function meter(name,val){for(const el of root()?.querySelectorAll('[data-metric="'+name+'"]')||[])el.textContent=val;}
  function statusWord(value,decimals,unit=''){
    return typeof value==='bigint'?money(value,decimals)+(unit?' '+unit:''):'—';
  }
  function shareTile(item){
    return '<article class="card mainnet-card share-card"><div class="card-top"><span class="tag green">金库托管</span><span class="tag">系列 #'+html(item.id)+'</span></div><h3>'+familyName()+' #'+html(item.info.tokenId)+'</h3><div class="holding-size">持有 <strong>'+html(item.held)+' / '+html(item.info.total)+'</strong> 份</div><div class="yield-block"><div><span>预计本次可收</span><strong>'+statusWord(item.earn,8)+' <small>'+reward()+'</small></strong></div>'+action('收取 '+reward(),'shares.claim',{id:String(item.id)},'secondary')+'</div><div class="actions">'+action('出售份额','shares.list',{id:String(item.id)})+action('转让份额','shares.transfer',{id:String(item.id)},'secondary')+'</div></article>';
  }
  function ownedTile(id){
    return '<article class="card mainnet-card"><span class="tag green">钱包持有</span><h3>'+familyName()+' #'+html(id)+'</h3><div class="actions">'+action('存入并拆分','shares.lock',{id:String(id)})+action('出售整机','whole.list',{id:String(id)},'secondary')+'</div></article>';
  }
  function showHoldings(){
    const host=byId('xd-summary');if(!host||ctx.page!=='my')return;
    const info=holdings||{}, mine=ctx.account, coin=reward();
    if(myTab==='power'){
      const marker='<img class="xd-h-token" src="/miners/h-token-v1.webp" alt="">';
      host.innerHTML='<section class="hn-stats"><div><span>我的算力</span><strong>'+statusWord(info.h,18)+' '+marker+' <small>H</small></strong><div class="wl-balance-actions"><a class="btn secondary wl-trade-link" href="#hashpool">买卖 H</a>'+action('H 转账','hash.transfer')+'</div></div><div><span>全池算力</span><strong>'+statusWord(info.supply,18)+' '+marker+' <small>H</small></strong></div><div><span>我的钱包 '+coin+'</span><strong>'+statusWord(info.reward,8)+' <small>'+coin+'</small></strong></div></section>'+
        (!mine?'<p class="hn-rule">连接钱包后查看自己的算力与收益。</p>':info.error?'<p class="hn-rule">部分余额暂未读到，可刷新核对。</p>':'');
      labelHashrate(host);meter('credit',statusWord(info.credit,8));return;
    }
    const isShares=assetTab==='shares',items=info.rows||[];
    const summaryValue=isShares?info.held:info.count;
    const scope=mine?(info.error?'部分未读':info.more||sharePage?'本批已查到':'钱包持有'):'未连接钱包';
    const basic='<div class="portfolio-stats portfolio-overview"><section class="holdings-stat"><div><span>'+(isShares?'持有份额':'钱包整机')+'</span><strong>'+statusWord(summaryValue,0)+' <small>'+(isShares?'份':'台')+'</small></strong></div>'+(isShares?'<div><span>来自</span><strong>'+(info.held!=null?items.length:'—')+' <small>台矿机</small></strong></div>':'')+'</section><section class="yield-stat"><span>'+(isShares?'我预计可收':'收益币种')+' <small class="portfolio-scope">'+scope+'</small></span><strong>'+(isShares?statusWord(info.earn,8)+' ':'')+'<small>'+coin+'</small></strong></section><section class="distribution-stat"><span>'+(mine?(info.block?'已核对至区块 '+html(info.block):info.error?'持仓暂未读到':'正在读取链上持仓'):'连接钱包后读取真实持仓')+'</span></section></div>';
    let cards;
    if(!mine)cards=empty('连接钱包查看我的'+(isShares?'份额':'整机'),isShares?'购买、拼单或拆分整机后，份额在这里显示。':'连接钱包后查看持有的矿机。',bt('连接钱包','connect','',''),'pinhaokuang-share-icon-v1.png');
    else if(!holdings)cards=empty('正在读取链上持仓');
    else if(info.error&&!items.length)cards=empty('部分持仓暂未读到','',refresh());
    else if(items.length)cards=items.map(i=>isShares?shareTile(i):ownedTile(i)).join('');
    else if(!isShares&&info.count>0n)cards=empty('持有 '+info.count+' 台整机','输入矿机编号查看详情或管理整机。',bt('查询矿机编号','lookup'));
    else cards=empty(isShares?'本批暂无持有份额':'钱包暂无整机',isShares?'可以前往份额交易挑选矿机份额。':'',isShares?'<a class="btn secondary" href="#market">浏览份额交易</a>':'','pinhaokuang-share-icon-v1.png');
    const pager=mine&&(sharePage||info.more)?'<div class="xd-pager">'+bt('上一批','older-wallet','-1','secondary',sharePage?'':'disabled')+bt('下一批','older-wallet','1','secondary',info.more?'':'disabled')+'</div>':'';
    host.innerHTML=basic;
    byId('xd-assets-list').innerHTML='<div class="grid my-assets-grid">'+cards+'</div>'+pager;
  }
  function showLoanOverview(){
    if(ctx.page!=='p2p')return;
    const info=loanOverview||{}, d=fixed[loanAsset][1];
    meter('principal',statusWord(info.principal,d));
    meter('interest',statusWord(info.interest,d,loanAsset));
    meter('due',info.due?new Date(Number(info.due)*1000).toLocaleDateString('zh-CN'):'—');
    meter('balance',statusWord(info.balance,d,loanAsset));
    const note=root()?.querySelector('.hn-p2p-batch-note');if(note&&info.error)note.textContent='部分订单暂未读到，当前批次汇总不完整。';
  }
  async function readReference(reader,contracts,job,coin){
    const collection=collections[ctx.family];
    const [trade,floor]=await Promise.allSettled([
      checkedAddress(reader,contracts,'spot').then(addr=>read(reader,addr,'spot','readTrades',[fixed[coin][0],0,1])),
      checkedAddress(reader,contracts,'whole').then(async addr=>{
        const ids=idsBefore(await read(reader,addr,'whole','nextListing'),0,4);
        const rows=await Promise.all(ids.map(id=>read(reader,addr,'whole','listingView',[id])));
        return rows.filter(r=>r.valid&&same(r.collection,collection)).map(r=>r.price);
      })
    ]);
    if(job.signal.aborted)return;
    const tradeRows=trade.value?.rows,samples=floor.value;
    const price=tradeRows?.length?tradeRows[0]:null;
    reference={
      hPrice:statusWord(price?.price,fixed[coin][1]),
      floor:statusWord(samples?.reduce((a,b)=>a==null||b<a?b:a,null),18),
      floorCount:samples===undefined?'挂牌暂未读到':samples.length?'本批 '+samples.length+' 台有效挂牌':'本批暂无有效挂牌',
      referenceNote:(trade.status==='rejected'?'成交价暂未读到':price?'最近成交 '+new Date(Number(price.timestamp)*1000).toLocaleString('zh-CN'):'该交易对暂无成交')+' · 地板参考取最近四笔挂单中的最低有效售价。'
    };
    for(const [name,value] of Object.entries(reference))meter(name,value);
  }
  async function readDashboard(){
    if(!['my','p2p'].includes(ctx.page))return;
    const contracts=ctx.manifest?.families?.[ctx.family]?.contracts;
    if(!contracts)return;
    const {account,family,page}=ctx, coin=reward();
    run?.abort();const job=run=new AbortController();
    if(!account&&page==='my'&&myTab!=='power')return;
    try{
      const reader=await window.MineWeaveRead.blockReader(job.signal);
      if(job.signal.aborted)return;
      const info={block:reader.block};
      if(page==='p2p'){
        void readReference(reader,contracts,job,coin);
        if(!account)return;
        const debt=fixed[loanAsset][0],borrow=loanSide==='borrow';
        const markets=['minerLending','hLending','lendingFab','lendingFmm','lendingBem'].filter(key=>contracts[key]?.runtimeHash);
        const result=await Promise.allSettled(markets.map(async key=>{
          const kind=key==='minerLending'?'minerLoan':'loan',addr=await checkedAddress(reader,contracts,key);
          const ids=idsBefore(await read(reader,addr,kind,'nextLoan'),0,8);
          return Promise.all(ids.map(id=>read(reader,addr,kind,'loan',[id])));
        }).concat(read(reader,debt,'coin','balanceOf',[account])));
        if(job.signal.aborted)return;
        info.balance=result.at(-1).value;info.error=result.some(r=>r.status==='rejected');
        const loanBatches=result.slice(0,-1);
        if(loanBatches.length&&loanBatches.every(r=>r.status==='fulfilled')){
          info.principal=0n;info.interest=0n;
          for(const row of loanBatches.flatMap(r=>r.value)){
            if(row.status!==2n||!same(row.terms.loanToken,debt)||!same(borrow?row.borrower:row.lender,account))continue;
            info.principal+=row.terms.principal;info.interest+=row.repayment-row.terms.principal;
            if(!info.due||row.dueAt<info.due)info.due=row.dueAt;
          }
        }
        loanOverview=info;showLoanOverview();return;
      }
      if(myTab==='power'){
        const pool=await checkedAddress(reader,contracts,'hashpool'),calls=[read(reader,pool,'hashpool','totalSupply')];
        if(account)calls.push(read(reader,pool,'hashpool','balanceOf',[account]),read(reader,fixed[coin][0],'coin','balanceOf',[account]),read(reader,pool,'hashpool','fundedClaim',[account]));
        const result=await Promise.allSettled(calls);
        [info.supply,info.h,info.reward,info.credit]=result.map(r=>r.value);info.error=result.some(r=>r.status==='rejected');
      }else if(assetTab==='whole'){
        const collection=collections[family];
        info.count=await read(reader,collection,'coin','balanceOf',[account]);info.rows=[];
        if(family==='rig'){
          const from=BigInt(sharePage*8),ids=[];
          for(let n=from;n<info.count&&ids.length<8;n++)ids.push(n);
          const found=await Promise.allSettled(ids.map(n=>read(reader,collection,'coin','tokenOfOwnerByIndex',[account,n])));
          info.rows=found.filter(r=>r.status==='fulfilled').map(r=>r.value);
          info.error=found.some(r=>r.status==='rejected');info.more=from+8n<info.count;
        }
      }else{
        const ledger=await checkedAddress(reader,contracts,'shares'),limit=8,next=await read(reader,ledger,'shares','nextSeries');
        const ids=idsBefore(next,sharePage*limit,limit);
        const found=await Promise.allSettled(ids.map(async id=>{
          const held=await read(reader,ledger,'shares','balanceOf',[account,id]);if(!held)return null;
          const [data,earn]=await Promise.all([read(reader,ledger,'shares','seriesInfo',[id]),read(reader,ledger,'shares','expected',[id,account])]);
          return {id,held,info:data,earn};
        }));
        info.error=found.some(r=>r.status==='rejected');info.rows=found.filter(r=>r.value&&!r.value.info.redeemed).map(r=>r.value);
        if(!info.error){info.held=info.rows.reduce((v,i)=>v+i.held,0n);info.earn=info.rows.reduce((v,i)=>v+i.earn,0n);}
        info.more=ids.at(-1)>1n;
      }
      if(job.signal.aborted)return;holdings=info;showHoldings();
    }catch{
      if(job.signal.aborted)return;
      if(page==='my'){holdings={error:true};showHoldings();}
      else {loanOverview={error:true};showLoanOverview();meter('floorCount','行情暂未读到');}
    }
  }
  const matchesSearch = values => !query || values.some(v=>v!=null&&String(v).includes(query.replace(/^#/,'')));
  function marketCard({id,row,available},b){
    const whole=b.mode==='whole',bid=b.mode==='bids',s=whole?'OKB':symbol(row.asset);
    if(!s||marketAsset!=='all'&&marketAsset!==s)return '';
    const own=same(bid?row.buyer:row.seller,ctx.account);
    if(marketMine&&!own)return '';
    if(whole?!row.valid:row.deadline<=b.reader.timestamp || (bid?(row.closed||row.remaining<=0n):(row.cancelled||available<=0n)))return '';
    const info=whole?null:b.series?.get(String(row.series)),tokenId=whole?row.tokenId:info?.tokenId;
    if(!matchesSearch([tokenId,row.series,id]))return '';
    const title=tokenId!=null?familyName()+' #'+tokenId:'份额系列 #'+row.series;
    const command=whole?(own?'whole.cancel':'whole.buy'):bid?(own?'shares.cancelBid':'shares.acceptBid'):(own?'shares.cancel':'shares.fill');
    const caption=own?'撤销挂单':whole?'购买整机':bid?'卖给买单':'购买份额';
    return '<article class="card mainnet-card market-card"><div class="card-top"><span class="tag '+(bid?'':'green')+'">'+(own?'我的挂单 · ':'')+(whole?'整机在售':bid?'求购份额':'份额在售')+'</span></div><h3>'+html(title)+'</h3><p class="muted market-entitlement">'+(whole?'成交后接收对应的整台矿机或凭证':info?.total?'每份代表整机的 1 / '+html(info.total):'交易矿机对应的链上份额')+'</p><div class="market-price-grid"><div class="price-block"><span>'+(whole?'整机售价':bid?'每份出价':'每份售价')+'</span><strong>'+money(whole?row.price:row.unitPrice,fixed[s][1])+' <small>'+s+'</small></strong></div><div class="market-available"><span>'+(bid?'求购':'可购买')+'</span><strong>'+html(whole?1:(bid?row.remaining:available))+' <small>'+(whole?'台':'份')+'</small></strong></div></div><div class="actions market-card-actions">'+action(caption,command,{id:String(id),...(whole||own?{}:{quantity:'1'})})+'</div>'+rules('挂单详情',dataRow('挂单编号','#'+id)+dataRow(bid?'买方':'卖方',bid?row.buyer:row.seller))+'</article>';
  }
  function groupCard({id,row},b){
    if(!row.listed)return '';
    const open=row.state===0n&&row.deadline>b.reader.timestamp, joined=b.paid?.get(String(id))>0n, owner=same(row.initiator,ctx.account);
    if(campaignScope==='all'&&!open||campaignScope==='ended'&&open||campaignScope==='created'&&!owner||campaignScope==='joined'&&!joined)return '';
    const name=open?(row.sold===row.parts?'募集满额':'正在募集'):['募集到期','购机中','已发行份额','等待退款','退款完成'][Number(row.state)]||'状态待核对';
    const opts={id:String(id)},controls=[];
    const prefix=b.mode==='firstoGroups'?'firsto.':'campaign.';
    if(open&&row.sold<row.parts)controls.push(action('认购份额',prefix+'join',{...opts,quantity:'1'}));
    if(open&&joined)controls.push(action('退出募集',prefix+'leave',opts,'secondary'));
    if(open&&row.sold===row.parts&&owner)controls.push(action('完成购机',prefix+'complete',opts));
    if(row.state===0n&&!open)controls.push(action('结束拼单',prefix+'end',opts,'secondary'));
    if(row.state===3n)controls.push(action('办理退款',prefix+'refund',opts,'secondary'));
    return '<article class="card mainnet-card campaign-card"><div class="card-top"><span class="tag '+(open?'green':'')+'">'+name+'</span><span class="tag">拼单 #'+html(id)+'</span></div><h3>'+familyName()+' #'+html(row.tokenId)+'</h3><div class="price-block"><span>募集总额</span><strong>'+money(row.price+row.fee,18)+' <small>OKB</small></strong></div><div class="progress"><progress max="'+html(row.parts)+'" value="'+html(row.sold)+'" aria-label="已认购份数"></progress></div><div class="split"><span>已认购 '+html(row.sold)+' / '+html(row.parts)+' 份</span><strong>剩余 '+html(row.parts-row.sold)+' 份</strong></div><div class="actions">'+controls.join('')+'</div>'+rules('拼单详情',dataRow('发起人',row.initiator)+dataRow('募集到期',new Date(Number(row.deadline)*1000).toLocaleString('zh-CN')))+'</article>';
  }
  function loanCard({id,row,available},b){
    const offer=b.mode.endsWith('Offer'),token=symbol(row.terms.loanToken);
    if(!token||!row.status)return '';
    const isMine=same(loanSide==='borrow'?row.borrower:row.lender,ctx.account),live=row.status===1n&&row.terms.offerExpiry>b.reader.timestamp;
    if(loanScope==='market'&&(!live||offer!==(loanSide==='borrow'))||loanScope==='mine'&&(!isMine||row.status>2n)||loanScope==='history'&&(!isMine||row.status<=2n)||loanScope==='collateral'&&(!isMine||offer||row.status>3n))return '';
    const prefix=b.mode.startsWith('miner')?'rights':b.mode.startsWith('h')?'hloan':'loan';
    const opts={id:String(id),...(prefix==='loan'?{asset:b.mode.startsWith('bem')?'BEM':b.mode.startsWith('fmm')?'FMM':'FAB'}:{})};
    const borrower=same(row.borrower,ctx.account),lender=same(row.lender,ctx.account);
    const controls=[];
    const use=(title,op,style)=>{const key=prefix+'.'+op;if(ctx.enabledActions?.has(key))controls.push(action(title,key,opts,style));};
    if(!offer&&row.status===1n&&borrower)use('撤回借款申请','cancel');
    else if(offer&&row.status===1n&&lender)use('撤回出借单','cancelOffer');
    else if(live){
      if(offer)use(lender?'撤回出借单':'抵押并借入',lender?'cancelOffer':'take');
      else use(borrower?'撤回借款申请':'出借并接受条款',borrower?'cancel':'fund');
    }else if(!offer&&row.status===2n&&borrower)use('偿还借款','repay');
    else if(!offer&&row.status===3n&&borrower&&(prefix!=='loan'||available>0n))use('领取抵押物',prefix==='loan'?'withdraw':'return');
    if(prefix==='loan'&&!offer&&borrower&&opts.asset==='FMM')use('领取抵押收益','farm','secondary');
    const raw=row.repayment||row.terms.repayment;
    const collateral=prefix==='rights'?(row.terms.kind===0n?'整台矿机':'矿机份额'):prefix==='hloan'?'H':money(row.terms.collateralAmount,fixed[opts.asset][1])+' '+(opts.asset==='BEM'?'X-BEM':opts.asset);
    const returned=prefix==='loan'&&borrower&&!offer&&row.status===3n&&available===0n;
    return '<article class="hn-card"><div class="hn-tags"><span class="hn-tag '+(live?'green':'')+'">'+(offer?'出借单':'借款单')+'</span><span class="hn-scope">#'+html(id)+'</span></div><h3>'+money(row.terms.principal,fixed[token][1])+' <small>'+token+'</small></h3><div class="hn-p2p-amounts"><span>到期应还（含本期利息）</span><strong>'+money(raw,fixed[token][1])+' '+token+'</strong></div><div class="hn-p2p-order-meta"><span>抵押：'+html(collateral)+(returned?' · 已返还':'')+'</span><span>周期 '+String(row.terms.duration/86400n)+' 天</span></div><div class="hn-actions">'+controls.join('')+'</div></article>';
  }
  function paintBatch(){
    const b=batch, rows=byId('feed-rows');
    if(!b||!rows||!b.isCurrent()||b.page!==ctx.page||b.family!==ctx.family||byId('feed-mode').value!==b.mode)return;
    const custom={market:marketCard,campaigns:groupCard,p2p:loanCard}[b.page];if(!custom)return;
    byId('feed-status').textContent='已读取区块 '+b.reader.block+(b.unread?' · '+b.unread+' 条记录待刷新':'');
    const personal=b.page==='market'&&marketMine||b.page==='campaigns'&&['joined','created'].includes(campaignScope)||b.page==='p2p'&&loanScope!=='market';
    if(personal&&!ctx.account){rows.innerHTML=empty('连接钱包查看本人记录','',bt('连接钱包','connect','',''));return;}
    const cards=b.rows.map(row=>custom(row,b)).filter(Boolean);
    const uncertain=b.unread||b.extraError;
    if(!cards.length) {
      const message=b.page==='market'?'本批暂无符合条件的挂单':b.page==='campaigns'?'本批暂无符合条件的拼单':'本批暂无符合条件的订单';
      rows.innerHTML=empty(uncertain?'部分记录暂未读到':message,uncertain?'请刷新后再核对当前批次。':(b.rows.length?'可切换筛选条件或查看其他批次。':''),'',b.page==='p2p'?'p2p-icon.webp':'pinhaokuang-share-icon-v1.png');
    } else rows.innerHTML=cards.join('');
    labelHashrate(rows);
  }
  async function marketBatch(b){
    if(!ctx||!b.isCurrent()||ctx.page!==b.page||ctx.family!==b.family||!['market','campaigns','p2p'].includes(b.page))return;
    batch=b;
    paintBatch();
    if(!b.rows.length)return;
    try{
      if(b.page==='market'&&['asks','bids'].includes(b.mode)){
        const addr=await checkedAddress(b.reader,ctx.manifest.families[ctx.family].contracts,'shares');
        const ids=[...new Set(b.rows.map(d=>String(d.row.series)))];
        const result=await Promise.allSettled(ids.map(id=>read(b.reader,addr,'shares','seriesInfo',[id])));
        b.series=new Map(ids.map((id,i)=>[id,result[i].value]));b.extraError=result.some(r=>r.status==='rejected');
      }else if(b.page==='campaigns'&&b.account){
        const result=await Promise.allSettled(b.rows.map(({id})=>b.call('groups','paidIn',[id,b.account])));
        b.paid=new Map(b.rows.map(({id},i)=>[String(id),result[i].value]));b.extraError=result.some(r=>r.status==='rejected');
      }
    }catch{b.extraError=true;}
    if(batch===b)paintBatch();
  }
  function renew(){
    holdings=null;loanOverview=null;draw();void readDashboard();
  }
  function onCommand(event){
    const control=event.target.closest('[data-xd]');if(!control||!root()?.contains(control))return;
    const cmd=control.dataset.xd,v=control.dataset.xv;
    if(cmd==='action'){goAction(v,JSON.parse(control.dataset.input||'{}'));return;}
    if(cmd==='menu'){ctx.openMenu?.(v||undefined);return;}
    if(cmd==='connect'){byId('connect')?.click();return;}
    if(cmd==='refresh'){
      const b=byId('feed-refresh');if(b&&!getFeed()?.hidden)b.click();
      void readDashboard();return;
    }
    if(cmd==='lookup'){
      const details=byId('xd-portfolio-details');if(details)details.open=true;
      const select=byId('collection');if(select)select.value=ctx.family==='fab'?'fabMiner':'rigVoucher';
      byId('token-id')?.focus();return;
    }
    if(cmd==='myTab'){if(myTab===v)return;myTab=v;income=false;inventory='';renew();return;}
    if(cmd==='assetTab'){if(assetTab===v)return;assetTab=v;sharePage=0;renew();return;}
    if(cmd==='income'){income=!income;inventory='';draw();return;}
    if(cmd==='inventory'){inventory=inventory===v?'':v;draw();return;}
    if(cmd==='older-wallet'){sharePage=Math.max(0,sharePage+Number(v));renew();return;}
    if(cmd==='loanSide'){loanSide=v;loanScope='market';renew();setMode(defaultLoanMode());return;}
    if(cmd==='loanAsset'){loanAsset=v;renew();return;}
    if(cmd==='loanScope'){loanScope=v;draw();setMode(defaultLoanMode());return;}
    if(cmd==='marketAsset')marketAsset=v;
    else if(cmd==='mine')marketMine=!marketMine;
    else if(cmd==='campaignScope')campaignScope=v;
    else return;
    draw();
  }
  document.addEventListener('click',onCommand);
  document.addEventListener('input',e=>{if(e.target.id==='xd-query'){query=e.target.value.trim();paintBatch();}});
  function getH(){
    myTab='power';income=false;inventory='';
    if(location.hash!=='#my')location.hash='my';
    else if(ctx?.page==='my')renew();
    requestAnimationFrame(()=>byId('xd-conversion')?.scrollIntoView({block:'nearest'}));
  }
  window.MineWeaveDesks=Object.freeze({setView,marketBatch,getH});
})();
