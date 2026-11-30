'use strict';
(() => {
  const host=document.getElementById('spot-view');
  const E=window.ethers, fixed=window.MineWeaveBusinessOperations.fixed, UNIT=10n**18n;
  const abi=new E.Interface([...window.MineWeaveMarketViews.spot,
    'function credits(address,address) view returns(uint256)','function reservedH(address) view returns(uint256)',
    'function fmmReserved(address) view returns(uint256)']);
  const balanceAbi=new E.Interface(['function balanceOf(address) view returns(uint256)','function lossEpoch() view returns(uint256)']);
  const pairs={fab:['FAB','FMM'],rig:['BEM','OKB']};
  const symbols={BEM:'X-BEM'};
  const label=s=>symbols[s]||s;
  const number=(raw,decimals)=>E.formatUnits(raw,decimals).replace(/\.0$/,'');
  const short=(raw,decimals,digits=8)=>{
    const full=number(raw,decimals);
    const [whole,fraction]=full.split('.');
    if(!fraction||fraction.length<=digits)return full;
    const cut=fraction.slice(0,digits).replace(/0+$/,'');
    if(!cut&&whole==='0')return '<0.'+'0'.repeat(digits-1)+'1';
    return cut?whole+'.'+cut:whole;
  };
  const node=(tag,text,cls)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text!=null)el.textContent=display(text);return el;};
  const time=t=>new Date(Number(t)*1000).toLocaleTimeString();
  const field=name=>host.querySelector('[data-xspot="'+name+'"]');
  const all=selector=>Array.from(host.querySelectorAll(selector));
  let context, key='', family='', walletAccount='', pair='', side='buy', mode='limit', tab='current', preset=0;
  const display=text=>window.MineWeaveHashrateLabels.copy(text,family);
  let request, snapshot=null, accountState=null, readError='', timer, mounted=false, reviewing=false;
  const bookPage={ask:0,bid:0};
  const states=['','等待成交','已全部成交','已撤单','已过期','结算版本已变','余额或授权不足','尘埃余量已退出','已阻止自成交'];
  function mount(){
    if(mounted)return;
    mounted=true;
    host.innerHTML=`
<section class="hs-terminal" aria-label="H 现货交易">
  <header class="hs-market-head"><div class="hs-pair"><img src="/miners/h-token-v1.webp" width="34" height="34" alt=""><div><label for="xspot-pair">交易对</label><select id="xspot-pair" data-xspot="pair"></select></div><span class="hs-chain">X Layer 现货</span></div>
    <div class="hs-last"><small>最新成交价</small><strong data-xspot="last">—</strong><span data-xspot="last-time"></span></div>
    <button type="button" class="hs-icon" data-xspot="refresh" aria-label="刷新交易数据"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5M19 11a7 7 0 0 0-12-5L4 9m1 4a7 7 0 0 0 12 5l3-3"/></svg></button></header>
  <p class="hs-read-note" data-xspot="warning" role="status" hidden></p>
  <div class="hs-workspace">
    <section class="hs-ticket" aria-label="买卖下单">
      <div class="hs-side" role="group" aria-label="买卖方向"><button type="button" data-hs-side="buy">买入</button><button type="button" data-hs-side="sell">卖出</button></div>
      <form data-xspot="ticket"><div class="hs-types" role="group" aria-label="委托类型"><button type="button" data-hs-kind="limit">限价</button><button type="button" data-hs-kind="protected">保护市价</button></div>
        <label class="hs-field"><span data-xspot="price-label">每 H 限价</span><span class="hs-input"><input data-xspot="price" inputmode="decimal" autocomplete="off" aria-label="每 H 价格" required><span data-xspot="unit"></span></span></label>
        <div class="hs-field"><div class="hs-quantity-label"><label for="xspot-quantity">H 数量</label><small data-hs-balance data-xspot="balance"></small><a href="#my" class="wl-convert-link" data-xspot="convert" aria-label="用整机或矿机份额兑换 H" title="用整机或矿机份额兑换 H" hidden><span aria-hidden="true">+</span></a></div><span class="hs-input"><input id="xspot-quantity" data-xspot="quantity" inputmode="decimal" autocomplete="off" required><span>H</span></span></div>
        <div class="hs-percent" role="group" aria-label="按可用余额填写">${[25,50,75,100].map(n=>'<button type="button" data-hs-percent="'+n+'">'+n+'%</button>').join('')}</div>
        <p class="hs-gas" data-xspot="gas"></p><div class="hs-estimate"><div><span data-xspot="total-label"></span><strong data-xspot="total">—</strong></div><div><span>本方交易费</span><span>0.5% · 按实际成交</span></div></div>
        <label class="hs-expiry">有效期<select data-xspot="days" aria-label="挂单有效期"><option value="7">7 天</option><option value="30">30 天</option><option value="90">90 天</option></select></label>
        <p class="hs-rest-note">先成交可匹配部分，余量按本单限价继续挂单。</p><button class="hs-submit" data-xspot="submit" type="submit"></button><small class="hs-sign-note">核对后在原钱包确认。</small>
      </form></section>
    <section class="hs-book" aria-label="买卖盘口"><div class="hs-section-head"><h2>盘口</h2><span>价格 / H 数量</span></div><div class="hs-book-head"><span data-xspot="book-unit"></span><span>数量（H）</span></div>
      <div data-xspot="ask"></div><div class="hs-mid" data-xspot="mid">—</div><div data-xspot="bid"></div><p class="hs-book-note">按挂单展示，实际以成交为准</p></section>
    <section class="hs-chart" aria-label="近期真实成交"><div class="hs-section-head"><h2>近期成交走势</h2><span>最近 32 笔</span></div><div data-hs-chart data-xspot="chart"></div><div class="hs-chart-caption">按链上实际成交绘制。</div></section>
  </div>
  <section class="hs-orders"><div class="hs-orders-head"><div role="tablist" aria-label="交易记录分类"><button type="button" role="tab" data-hs-scope="current">当前委托</button><button type="button" role="tab" data-hs-scope="history">历史委托</button><button type="button" role="tab" data-hs-scope="trades">市场成交</button></div><span data-xspot="scope"></span></div><div data-hs-orders data-xspot="orders"></div><button type="button" class="hs-more" data-xspot="more" hidden>继续加载</button></section>
  <footer class="hs-foot"><span data-xspot="block" role="status"></span><details><summary>成交与费用规则</summary><p>同价按挂单顺序成交，未成交部分可撤单。买卖双方各按实际成交支付 0.5% 交易费，网络费用使用 OKB。</p></details></footer>
</section><div class="hs-credit" data-xspot="credit"></div>`;
    window.MineWeaveHashrateLabels.apply(host,family);
    field('pair').onchange=()=>{pair=field('pair').value;resetTicket();resetMarket();};
    field('refresh').onclick=()=>load();
    field('convert').onclick=event=>{event.preventDefault();context.getH();};
    all('[data-hs-side]').forEach(b=>b.onclick=()=>{if(side===b.dataset.hsSide)return;side=b.dataset.hsSide;preset=0;field('quantity').value='';paintTicket();});
    all('[data-hs-kind]').forEach(b=>b.onclick=()=>{mode=b.dataset.hsKind;
      if(mode==='protected'&&!field('price').value){const best=snapshot?.[side==='buy'?'ask':'bid']?.rows[0];if(best)field('price').value=number(best.price,fixed[pair][1]);}paintTicket();});
    all('[data-hs-percent]').forEach(b=>b.onclick=()=>applyPercent(Number(b.dataset.hsPercent)));
    all('[data-hs-scope]').forEach(b=>b.onclick=()=>{tab=b.dataset.hsScope;paintOrders();});
    field('more').onclick=()=>more(tab==='trades'?'trades':'owned');
    field('price').oninput=()=>{if(preset)applyPercent(preset);else paintTicket();};
    field('quantity').oninput=()=>{preset=0;paintTicket();};
    field('submit').onclick=event=>{if(!context.account){event.preventDefault();window.MineWeaveWallet?.connect();}};
    field('ticket').onsubmit=event=>{event.preventDefault();
      if(!context.account){window.MineWeaveWallet?.connect();return;}
      if(!context.enabledActions.has('spot.'+side))return;
      void review('spot.'+side,{asset:pair,mode,price:field('price').value.trim(),quantity:field('quantity').value.trim(),days:field('days').value});
    };
  }
  async function review(id,params){
    if(reviewing||!context.enabledActions.has(id))return;
    reviewing=true;paintTicket();paintOrders();
    try{await context.review(id,params);}finally{reviewing=false;paintTicket();paintOrders();}
  }
  function resetTicket(){preset=0;mode='limit';field('price').value='';field('quantity').value='';field('days').value='7';}
  function available(){
    if(!accountState)return null;
    return side==='sell'?accountState.availableH:accountState.availableQuote;
  }
  function parse(input,decimals){
    if(!/^\d+(?:\.\d+)?$/.test(input)||input.length>88)return null;
    try{return E.parseUnits(input,decimals);}catch{return null;}
  }
  function gasReserve(){return side==='buy'&&pair==='OKB'&&accountState?accountState.gasPrice*window.HashpoolAmount.GAS_UNITS:0n;}
  function applyPercent(p){
    const raw=available(),price=parse(field('price').value,fixed[pair][1]);
    if(raw==null||side==='buy'&&!price){preset=0;paintTicket();return;}
    const q=window.HashpoolAmount.quantity({side,balance:raw,price:price||0n,percent:p,reserve:gasReserve()});
    preset=p;field('quantity').value=number(q,18);paintTicket();
  }
  function paintTicket(){
    const buy=side==='buy',unit=label(pair),v=available(),reserve=gasReserve();
    const p=parse(field('price').value,fixed[pair][1]),q=parse(field('quantity').value,18);
    for(const b of all('[data-hs-side]'))b.setAttribute('aria-pressed',String(b.dataset.hsSide===side));
    for(const b of all('[data-hs-kind]'))b.setAttribute('aria-pressed',String(b.dataset.hsKind===mode));
    for(const b of all('[data-hs-percent]')){
      b.setAttribute('aria-pressed',String(Number(b.dataset.hsPercent)===preset));b.disabled=v==null||buy&&!p;
    }
    field('unit').textContent=unit;field('price-label').textContent=display(mode==='limit'?'每 H 限价':buy?'每 H 最高买入价':'每 H 最低卖出价');
    const net=v==null?null:v>reserve?v-reserve:0n;
    field('balance').textContent=display('可用 '+(net==null?'—':short(net,buy?fixed[pair][1]:18,6))+' '+(buy?unit:'H'));
    field('convert').hidden=buy;
    field('gas').textContent=reserve?'已为网络费预留 '+short(reserve,18)+' OKB。':'';
    field('total-label').textContent=buy?'最高支付（含费用）':'限价参考实收（扣费用）';
    let total='—';if(p&&q){const gross=q*p/UNIT,fee=gross/200n;total=short(buy?gross+fee:gross-fee,fixed[pair][1])+' '+unit;}field('total').textContent=total;
    const b=field('submit');b.textContent=display(reviewing?'正在核对…':!context.account?'连接钱包':buy?'确认买入 H':'确认卖出 H');
    b.disabled=reviewing||!!context.account&&!context.enabledActions.has('spot.'+side);b.classList.toggle('hs-sell',!buy);
  }
  function emptyBook(kind){
    if(!snapshot)return readError?'暂时无法读取':'正在读取…';
    return (snapshot[kind]?.next?'本页暂无':'暂无')+(kind==='ask'?'卖单':'买单');
  }
  function paintBook(kind){
    const group=snapshot?.[kind],where=field(kind);where.replaceChildren();
    const index=bookPage[kind],rows=group?.rows.slice(index*8,index*8+8)||[];
    if(!rows.length)where.append(node('div',emptyBook(kind),'hs-book-empty'));
    for(const row of rows){
      const b=node('button',null,'hs-level '+kind);b.type='button';b.title='填入此价格';
      b.append(node('span',short(row.price,fixed[pair][1])),node('span',short(row.quantity-row.filled,18,5)));
      b.onclick=()=>{field('price').value=number(row.price,fixed[pair][1]);if(preset)applyPercent(preset);else paintTicket();};where.append(b);
    }
    if(index>0||group&&(group.rows.length>(index+1)*8||group.next!==0n)){
      const nav=node('div',null,'xspot-book-pager');
      for(const [name,dir] of [['上一页',-1],['下一页',1]]){
        const b=node('button',name);b.type='button';b.disabled=dir<0?index===0:group.rows.length<=(index+1)*8&&group.next===0n;
        b.onclick=async()=>{if(dir>0&&group.rows.length<=(index+1)*8){if(!await more(kind))return;}
          if(snapshot?.[kind]!==group)return;
          if(dir<0||group.rows.length>(index+1)*8)bookPage[kind]+=dir;paintBook(kind);};
        nav.append(b);
      }where.append(nav);
    }
  }
  function paintChart(){
    const chart=field('chart'),trades=snapshot?.trades.rows.slice(0,32)||[],last=trades[0],unit=fixed[pair][1];
    field('book-unit').textContent='价格（'+label(pair)+'）';field('mid').textContent=last?short(last.price,unit):'—';
    field('last').textContent=last?short(last.price,unit)+' '+label(pair):'—';
    field('last-time').textContent=last?time(last.timestamp):snapshot?'暂无真实成交价':'';
    chart.replaceChildren();
    if(!trades.length){
      const box=node('div',null,'hs-chart-empty'),img=document.createElement('img');img.src='/miners/h-token-v1.webp';img.width=42;img.height=42;img.alt='';
      box.append(img,node('strong',snapshot?'暂无真实成交':readError?'暂时无法读取':'正在读取…'));
      if(snapshot)box.append(node('span','首笔成交后显示走势'));chart.append(box);return;
    }
    const prices=trades.reverse().map(r=>r.price),low=prices.reduce((a,b)=>a<b?a:b),high=prices.reduce((a,b)=>a>b?a:b);
    const svg=(tag,attrs)=>{const el=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);return el;};
    const plot=svg('svg',{viewBox:'0 0 300 180',role:'img','aria-label':'最近真实成交价格走势'});
    const points=prices.map((p,i)=>(16+268*i/Math.max(1,prices.length-1)).toFixed(2)+','+(high===low?80:145-Number((p-low)*12000n/(high-low))/100));
    plot.append(svg('path',{d:'M16 25H284M16 85H284M16 145H284',class:'hs-chart-grid'}),svg('polyline',{points:points.join(' '),class:'hs-chart-line'}));
    if(prices.length===1)plot.append(svg('circle',{cx:16,cy:80,r:3,fill:'#2176ee'}));
    const range=node('div',null,'hs-chart-range');for(const p of [prices[0],prices.at(-1)])range.append(node('span',short(p,unit)+' '+label(pair)));
    chart.append(plot,range);
  }
  function paintOrders(){
    all('[data-hs-scope]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.hsScope===tab)));
    const group=tab==='trades'?snapshot?.trades:snapshot?.owned,where=field('orders');where.replaceChildren();
    field('scope').textContent=tab==='trades'?'当前交易对 · 近期市场成交':'本人订单 · 全部交易对';
    for(const r of group?.rows||[]){
      const line=node(tab==='trades'?'div':'article',null,tab==='trades'?'hs-order-row':'hs-order-card');
      if(tab==='trades'){
        line.append(node('span',time(r.timestamp)),node('strong',short(r.price,fixed[pair][1])+' '+label(pair)),node('span',short(r.quantity,18)+' H'));
      }else{
        const live=r.status===1n&&r.expiry>=BigInt(snapshot.timestamp);
        if((tab==='current')!==live)continue;
        const s=pairs[family].find(k=>fixed[k][0].toLowerCase()===r.asset.toLowerCase());if(!s)continue;
        const head=node('div');head.append(node('b',(r.bid?'买入':'卖出')+' H'),node('span',r.status===1n&&!live?'已过期':states[Number(r.status)]||''),node('small','#'+r.id+' · 我的挂单'));
        line.append(head,node('strong',short(r.quantity-r.filled,18)+' H 剩余'),
          node('p','已成交 '+short(r.filled,18)+' / '+short(r.quantity,18)+' H · 限价 '+short(r.price,fixed[s][1])+' '+label(s)));
        if(r.status===1n&&context.enabledActions.has('spot.cancel')){const b=node('button','撤回未成交部分');b.type='button';b.disabled=reviewing;b.onclick=()=>review('spot.cancel',{id:String(r.id)});line.append(b);}
      }where.append(line);
    }
    if(!where.childElementCount)where.append(node('div',tab!=='trades'&&!context.account?'连接钱包后查看自己的订单。':
      !group?(readError?'暂时无法读取':'正在读取…'):tab==='trades'?'暂无真实成交记录。':tab==='current'?'当前批次暂无未成交委托。':'当前批次暂无历史委托。','hs-orders-empty'));
    field('more').hidden=!group?.next;field('more').disabled=!!group?.loading;
    const credit=field('credit');credit.replaceChildren();credit.hidden=!(accountState?.credit>0n);
    if(accountState?.credit>0n){
      const b=node('button','领取 '+short(accountState.credit,fixed[pair][1])+' '+label(pair));b.type='button';b.disabled=reviewing||!context.enabledActions.has('spot.withdraw');b.onclick=()=>review('spot.withdraw',{asset:pair});credit.append(b);
    }
  }
  function paint(){
    const warning=field('warning');warning.hidden=!readError;warning.textContent=readError;
    field('block').textContent=snapshot?'区块 '+snapshot.reader.block:'';
    paintBook('ask');paintBook('bid');paintChart();paintOrders();paintTicket();
  }
  async function part(s,kind,start){
    const args=kind==='owned'?[s.account,start,16]:kind==='trades'?[s.token,start,32]:[s.token,kind==='bid',start,8];
    const method=kind==='owned'?'readOwned':kind==='trades'?'readTrades':'readBook';
    const data=await s.call(s.spot,abi,method,args);
    const rows=data.rows.map((r,i)=>kind==='trades'?r:{...r.toObject(),id:data.ids[i]}).filter(r=>{
      if(kind==='trades')return true;
      if(kind==='owned')return r.maker.toLowerCase()===s.account.toLowerCase();
      return r.status===1n&&r.asset.toLowerCase()===s.token.toLowerCase()&&r.expiry>=BigInt(s.timestamp)&&r.epoch===s.epoch&&r.quantity>r.filled;
    });
    return {rows,next:data.next,loading:false};
  }
  async function more(kind){
    const s=snapshot,group=s?.[kind];if(!group?.next||group.loading)return false;
    group.loading=true;field('more').disabled=true;
    try{const data=await part(s,kind,group.next);if(s!==snapshot)return false;
      group.rows.push(...data.rows);group.next=data.next;return true;
    }catch{if(s===snapshot)readError='本批记录暂未读取，可重试。';return false;}
    finally{group.loading=false;if(s===snapshot)paint();}
  }
  function scheduleRefresh(){
    clearTimeout(timer);
    if(host.hidden||document.hidden)return;
    timer=setTimeout(()=>{
      if(host.hidden||document.hidden)return;
      if(host.querySelector('input:focus, select:focus')||document.querySelector('dialog[open]')||bookPage.ask||bookPage.bid){
        scheduleRefresh();
      }else void load();
    },45000);
  }
  document.addEventListener('visibilitychange',()=>{
    if(mounted&&!host.hidden)scheduleRefresh();
  });
  async function load(){
    request?.abort();clearTimeout(timer);
    const run=request=new AbortController(),cfg=context.manifest?.families?.[family],account=context.account;
    if(!cfg?.contracts?.spot||!cfg.contracts.hashpool){readError=context.manifest?'该系列市场暂不可读取。':'';paint();return;}
    try{
      const reader=await window.MineWeaveRead.blockReader(run.signal),contracts=cfg.contracts;
      const refs=[contracts.spot,contracts.hashpool];
      await Promise.all(refs.map(async ref=>{const code=await reader.call('eth_getCode',[ref.address]);
        if(E.keccak256(code).toLowerCase()!==ref.runtimeHash.toLowerCase())throw Error('Market code changed');}));
      const call=async(to,iface,fn,args)=>{const raw=await reader.call('eth_call',[{to,data:iface.encodeFunctionData(fn,args)}]);
        const value=iface.decodeFunctionResult(fn,raw);return value.length===1?value[0]:value;};
      const spot=refs[0].address,h=refs[1].address,token=fixed[pair][0];
      const s={reader,account,token,spot,call,timestamp:reader.timestamp,epoch:await call(h,balanceAbi,'lossEpoch',[])};
      const wallet=async()=>{
        if(!account)return null;
        const [hBalance,heldH,quote,heldQuote,gasPrice,credit]=await Promise.all([
          call(h,balanceAbi,'balanceOf',[account]),call(spot,abi,'reservedH',[account]),pair==='OKB'?reader.call('eth_getBalance',[account]).then(BigInt):call(token,balanceAbi,'balanceOf',[account]),
          pair==='FMM'?call(spot,abi,'fmmReserved',[account]):0n,pair==='OKB'?reader.call('eth_gasPrice',[],false).then(BigInt):0n,call(spot,abi,'credits',[account,token])]);
        return {availableH:hBalance>heldH?hBalance-heldH:0n,availableQuote:quote>heldQuote?quote-heldQuote:0n,gasPrice,credit};
      };
      const [ask,bid,trades,owned,funds]=await Promise.allSettled([part(s,'ask',0n),part(s,'bid',0n),part(s,'trades',0n),account?part(s,'owned',0n):null,wallet()]);
      run.signal.throwIfAborted();
      if([ask,bid,trades].some(result=>result.status==='rejected'))throw Error('Market read failed');
      Object.assign(s,{ask:ask.value,bid:bid.value,trades:trades.value,owned:owned.value});
      snapshot=s;accountState=funds.value||null;bookPage.ask=bookPage.bid=0;
      readError=[owned,funds].some(result=>result.status==='rejected')?'部分钱包数据暂未读取，可刷新。':'';
    }catch{if(run.signal.aborted)return;accountState=null;readError=snapshot?'暂时无法更新，正在显示上次读取的盘口。':'暂时无法读取交易数据，请刷新。';}
    if(run.signal.aborted)return;
    paint();
    scheduleRefresh();
  }
  function resetMarket(){snapshot=null;accountState=null;bookPage.ask=bookPage.bid=0;readError='';paint();void load();}
  function setView(next){
    if(!host)return;
    context=next;
    if(next.page!=='hashpool'){host.hidden=true;request?.abort();clearTimeout(timer);key='';return;}
    const cfg=next.manifest?.families?.[next.family];
    const account=(next.account||'').toLowerCase();
    if(family!==next.family){
      family=next.family;pair=pairs[family][0];side='buy';tab='current';mounted=false;mount();resetTicket();
      field('pair').replaceChildren(...pairs[family].map(k=>new Option(display('H / '+label(k)),k)));
    }else if(walletAccount&&walletAccount!==account)resetTicket();
    host.hidden=false;
    walletAccount=account;
    const nextKey=[family,cfg?.contracts?.spot?.runtimeHash,account].join('/');
    if(key!==nextKey){key=nextKey;resetMarket();}else paintTicket();
  }
  window.MineWeaveSpotView=Object.freeze({setView});
})();
