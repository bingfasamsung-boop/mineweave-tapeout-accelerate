'use strict';
(() => {
  const E=window.ethers, $=id=>document.getElementById(id);
  const interfaces=Object.fromEntries(Object.entries(window.MineWeaveMarketViews).map(([name,abi])=>[name,new E.Interface(abi)]));
  const zero=E.ZeroAddress;
  const tokens=window.MineWeaveBusinessOperations.fixed;
  const symbolOf=address=>Object.keys(tokens).find(key=>tokens[key][0].toLowerCase()===address.toLowerCase());
  const amount=(value,symbol)=>E.formatUnits(value,tokens[symbol][1]).replace(/\.0$/,'')+' '+symbol;
  const h=value=>E.formatUnits(value,18).replace(/\.0$/,'')+' H';
  const pages={
    market:[['asks','份额卖单','exchange'],['bids','份额买单','exchange'],['whole','整机出售','whole']],
    campaigns:[['groups','本站整机拼单','campaigns'],['firstoGroups','Firsto 矿机拼单','firstoCampaigns']],
    hashpool:[['asksH','H 卖单','spot'],['bidsH','H 买单','spot'],['trades','最近成交','spot'],['owned','我的委托','spot']],
    p2p:[['minerLoan','整机与份额借款','minerLending'],['hLoan','H 抵押借款','hLending'],['minerOffer','整机与份额出借','minerLending'],['hOffer','H 出借','hLending'],['fabLoan','FAB 抵押借款','lendingFab'],['fmmLoan','FMM 抵押借款','lendingFmm'],['bemLoan','X-BEM 抵押借款','lendingBem'],['fabOffer','FAB 抵押出借','lendingFab'],['fmmOffer','FMM 抵押出借','lendingFmm'],['bemOffer','X-BEM 抵押出借','lendingBem']],
    my:[['inventory','可赎库存','hashpool']]
  };
  let job,view,context,options,current,token,start=0n,stack=[],after=null;
  const node=(tag,label)=>{const el=document.createElement(tag);el.textContent=window.MineWeaveHashrateLabels.copy(label,context.family);return el;};
  function selectOptions(el,items){
    el.replaceChildren(...items.map(([value,label])=>{const option=node('option',label);option.value=value;return option;}));
  }
  function resetPage(){stack=[];start=0n;after=null;}
  function setView(next){
    const relevant=next.page!=='my'||['hash.redeem','hash.redeemShares'].includes(next.selected);
    const cfg=next.manifest?.families?.[next.family];
    const entries=relevant&&['verified','deployed'].includes(cfg?.status)?(pages[next.page]||[]).filter(([, ,key])=>cfg.contracts?.[key]?.runtimeHash):[];
    const nextKey=[next.page,next.family,cfg?.status,next.account||'',next.page==='my'?next.selected:'',entries.map(a=>a[0]).join('|'),[...next.enabledActions].join('|')].join('/');
    context=next;
    if(nextKey===view)return;
    view=nextKey;job?.abort();options=entries;resetPage();
    $('market-feed').hidden=!entries.length;
    if(!entries.length)return;
    selectOptions($('feed-mode'),entries);current=entries[0];
    const symbols=next.family==='fab'?['FAB','FMM']:['BEM','OKB'];
    selectOptions($('feed-token'),symbols.map(s=>[s,'H / '+s]));token=symbols[0];
    void load();
  }
  async function load(){
    job?.abort();const run=job=new AbortController(), {family,account,manifest,choose}=context;
    const [mode,,target]=current, market=manifest.families[family].contracts[target];
    $('feed-status').textContent='正在读取链上记录…';$('feed-rows').replaceChildren();
    $('feed-pages').hidden=true;$('feed-token').hidden=!['asksH','bidsH','trades'].includes(mode);
    try{
      const reader=await window.MineWeaveRead.blockReader(run.signal);
      const code=await reader.call('eth_getCode',[market.address]);
      if(code==='0x'||E.keccak256(code).toLowerCase()!==market.runtimeHash.toLowerCase())throw Error();
      const call=async(iface,key,args=[])=>{
        const abi=interfaces[iface],raw=await reader.call('eth_call',[{to:market.address,data:abi.encodeFunctionData(key,args)}]);
        const result=abi.decodeFunctionResult(key,raw);
        return result.length===1?result[0]:result;
      };
      const records=[];
      const add=(title,sub,action,params={})=>records.push({title,sub,action,params});
      let next=null,unread=0;
      const batch=[];
      if(['asksH','bidsH','trades','owned'].includes(mode)){
        if(mode==='owned'&&!account){$('feed-status').textContent='连接钱包查看自己的委托。';return;}
        const args=mode==='owned'?[account,start,8]:mode==='trades'?[tokens[token][0],start,8]:[tokens[token][0],mode==='bidsH',start,8];
        const data=await call('spot',mode==='owned'?'readOwned':mode==='trades'?'readTrades':'readBook',args);
        data.rows.forEach((row,i)=>{
          const id=data.ids[i],s=mode==='owned'?symbolOf(row.asset):token;
          if(!s)return;
          if(mode==='trades')add('#'+id+' · '+h(row.quantity),amount(row.price,s)+' / H');
          else if(mode==='owned')add('#'+id+' · '+(row.bid?'买入':'卖出')+' '+h(row.quantity),
            '已成交 '+h(row.filled)+' · '+amount(row.price,s)+' / H',row.status===1n?'spot.cancel':null,{id});
          else if(row.status===1n&&row.expiry>=reader.timestamp)add(h(row.quantity-row.filled),amount(row.price,s)+' / H',
            row.bid?'spot.sell':'spot.buy',{asset:s,price:E.formatUnits(row.price,tokens[s][1]),quantity:E.formatUnits(row.quantity-row.filled,18)});
        });
        if(data.next!==0n)next=data.next;
      }else{
        const lookups={asks:['shares','nextOrder','orders'],bids:['shares','nextBid','bids'],whole:['whole','nextListing','listingView'],
          groups:['groups','nextCampaign','campaigns'],firstoGroups:['groups','nextCampaign','campaigns'],inventory:['hash','minerCount','miner'],minerLoan:['minerLoan','nextLoan','loan'],
          hLoan:['loan','nextLoan','loan'],minerOffer:['minerLoan','nextOffer','offer'],hOffer:['loan','nextOffer','offer'],fabLoan:['loan','nextLoan','loan'],fmmLoan:['loan','nextLoan','loan'],bemLoan:['loan','nextLoan','loan']};
        const tokenOffer=['fabOffer','fmmOffer','bemOffer'].includes(mode);
        const [iface,counter,method]=tokenOffer?['loan','nextOffer','offer']:lookups[mode];
        const count=await call(iface,counter),includedZero=mode==='inventory',floor=includedZero?0n:1n;
        const end=count-1n,first=stack.length?start:end,ids=[];
        for(let id=first;id>=floor&&ids.length<8;id--)ids.push(id);
        const rows=await Promise.allSettled(ids.map(async id=>{
          const value=await call(iface,method,[id]);
          let available=null;
          if(mode==='asks'&&!value.cancelled)available=await call(iface,'orderAvailable',[id]);
          if(['fabLoan','fmmLoan','bemLoan'].includes(mode)&&value.status===3n&&value.borrower.toLowerCase()===account?.toLowerCase())available=await call(iface,'collateralNow',[id]);
          return {id,row:value,available};
        }));
        for(const result of rows){
          if(result.status==='rejected'){unread++;continue;}
          const {id,row,available}=result.value;
          batch.push(result.value);
          if(mode==='asks'||mode==='bids'){
            const valid=mode==='asks'?!row.cancelled&&available>0n:!row.closed&&row.remaining>0n;
            const s=symbolOf(row.asset);
            if(valid&&s&&row.deadline>reader.timestamp)add('系列 #'+row.series+' · '+(available??row.remaining)+' 份',amount(row.unitPrice,s)+' / 份',
              mode==='asks'?'shares.fill':'shares.acceptBid',{id,quantity:1});
          }else if(mode==='whole'&&row.valid)add('矿机 #'+row.tokenId,amount(row.price,'OKB'),'whole.buy',{id});
          else if(['groups','firstoGroups'].includes(mode)&&row.listed&&row.state===0n&&row.deadline>reader.timestamp&&row.sold<row.parts)
            add('拼单 #'+id+' · 矿机 #'+row.tokenId,'已认购 '+row.sold+' / '+row.parts+' 份',mode==='firstoGroups'?'firsto.join':'campaign.join',{id,quantity:1});
          else if(mode==='inventory'&&row.active&&!row.quarantined&&!row.writtenOff){
            const isShare=String(row.collection).toLowerCase()===String(manifest.families[family].contracts.bridge?.address || '').toLowerCase();
            const action=isShare?'hash.redeemShares':'hash.redeem';
            if(context.selected===action)add((isShare?'份额库存 #':'整机 #')+row.tokenId,'库存算力 '+h(row.power),action,{id,...(isShare?{quantity:1}:{})});
          }else if((mode.endsWith('Loan')||mode.endsWith('Offer'))&&row.status===1n&&row.terms.offerExpiry>reader.timestamp){
            const s=symbolOf(row.terms.loanToken);
            if(s)add((mode.endsWith('Offer')?'出借 #':'借款 #')+id+' · '+amount(row.terms.principal,s),'到期 '+amount(row.terms.repayment,s)+' · '+(row.terms.duration/86400n)+' 天',
              {minerLoan:'rights.fund',minerOffer:'rights.take',hLoan:'hloan.fund',hOffer:'hloan.take',fabLoan:'loan.fund',fmmLoan:'loan.fund',bemLoan:'loan.fund',fabOffer:'loan.take',fmmOffer:'loan.take',bemOffer:'loan.take'}[mode],
              {id,...(mode.startsWith('fab')?{asset:'FAB'}:mode.startsWith('fmm')?{asset:'FMM'}:mode.startsWith('bem')?{asset:'BEM'}:{})});
          }
        }
        if(ids.length && ids.at(-1)>floor)next=ids.at(-1)-1n;
      }
      if(run.signal.aborted)return;
      after=next;
      $('feed-rows').replaceChildren(...records.map(item=>{
        const row=document.createElement('div'),label=document.createElement('div');
        label.append(node('strong',item.title),node('small',item.sub));row.append(label);
        if(item.action&&context.enabledActions.has(item.action)){const b=node('button','选择');b.type='button';b.onclick=()=>choose(item.action,item.params);row.append(b);}
        return row;
      }));
      $('feed-status').textContent=(records.length||unread?'已读取区块 ':'本页暂无符合条件的记录 · 区块 ')+reader.block+
        (unread?' · '+unread+' 条记录暂无法核对，可刷新。':'');
      $('feed-pages').hidden=!stack.length&&after===null;
      $('feed-back').disabled=!stack.length;$('feed-next').disabled=after===null;
      window.MineWeaveDesks?.marketBatch({mode,family,rows:batch,reader,market,call,unread,page:context.page,account,isCurrent:()=>!run.signal.aborted});
    }catch{if(!run.signal.aborted)$('feed-status').textContent='暂时无法核对这批链上记录，请刷新。';}
  }
  $('feed-mode').onchange=()=>{current=options.find(([key])=>key===$('feed-mode').value);resetPage();void load();};
  $('feed-token').onchange=()=>{token=$('feed-token').value;resetPage();void load();};
  $('feed-back').onclick=()=>{if(stack.length){start=stack.pop();void load();}};
  $('feed-next').onclick=()=>{if(after!==null){stack.push(start);start=after;void load();}};
  $('feed-refresh').onclick=()=>{resetPage();void load();};
  window.MineWeaveMarketFeed=Object.freeze({setView});
})();
