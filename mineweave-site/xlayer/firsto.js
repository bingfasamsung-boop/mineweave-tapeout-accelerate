(function(root){
  'use strict';
  const E=root.ethers,F=root.MineWeaveFirstoCore;
  const ensure=F.ensure;
  const rows=[{id:'firsto.create',title:'从 Firsto 发起拼单',tab:'campaigns',families:['fab','rig'],required:'firstoBook firstoCampaigns shares factory adapter',fields:[
    {key:'id',label:'矿机编号',type:'uint',readOnly:true},{key:'askHash',label:'Firsto 卖单',type:'hash',hidden:true},
    {key:'parts',label:'总份数',type:'uint',default:10},{key:'initial',label:'我先认购的份数',type:'uint',default:1},
    {key:'days',label:'募集天数',type:'uint',default:7}]}];
  for(const [op,title,fields] of [['join','认购 Firsto 拼单',[{key:'quantity',label:'认购份数',type:'uint',default:1}]],['complete','完成 Firsto 拼单购机',[]],['leave','退出 Firsto 拼单',[]],['end','结束 Firsto 拼单',[]],['refund','办理 Firsto 拼单退款',[]]])
    rows.push({id:'firsto.'+op,title,tab:'campaigns',families:['fab','rig'],required:'firstoCampaigns',fields:[{key:'id',label:'拼单编号',type:'uint'},...fields]});
  async function json(path,signal){
    const res=await fetch(F.config.api+path,{signal,cache:'no-store',credentials:'omit',redirect:'error'});
    ensure(res.ok,'Firsto 市场读取暂未完成，请点击刷新。');return res.json();
  }
  async function resolve(family,id,key,now,signal){
    const data=await json('/v1/circuit/'+F.config[family]+'/'+id,signal);
    const asks=data.orders?.signedAsks;
    ensure(Array.isArray(asks),'Firsto 原卖单读取暂未完成。');
    const ask=asks.find(a=>a.status==='open'&&F.same(a.leafHash||a.askHash,key));
    ensure(ask,'Firsto 原卖单已撤回，请重新选择矿机。');
    const n=F.normalize(ask.execution,family,now);
    ensure(String(n.ask.tokenId)===String(id)&&F.same(n.key,key),'Firsto 卖单已更新，请重新选择矿机。');return n;
  }
  async function build(ctx,row,input,anchor){
    const {read,rawRead,contract,family,now,account}=ctx;
    const summary=[],note=(label,value)=>summary.push({label,value:String(value)});
    const plan={target:'firstoCampaigns',checks:[],summary,args:[],value:0n};
    const money=(label,value)=>note(label,E.formatEther(value)+' OKB');
    if(row.id==='firsto.create'){
      const n=await resolve(family,input.id,input.askHash,now);
      const adapter=contract('adapter');
      await F.verify(n,{call:ctx.chainRead},adapter);
      const parts=BigInt(input.parts),initial=BigInt(input.initial),reserve=E.parseEther('0.001');
      ensure(initial<=parts,'首次认购份数不能超过总份数。');
      const until=Math.min(anchor+Number(input.days)*86400,Number(n.ask.expiry));
      ensure(until>now+60,'这笔 Firsto 卖单即将到期，请选择其他矿机。');
      note('矿机', (family==='fab'?'FAB':'RIG')+' #'+n.ask.tokenId);note('来源','Firsto · X Layer');
      money('矿机价格',n.principal);money('Firsto 原订单手续费',n.firstoFee);money('拼单成功服务费（矿机价 1%）',n.platformFee);money('募集总额',n.target);
      note('份数',initial+' / '+parts);note('募集截止',new Date(until*1000).toLocaleString('zh-CN'));
      money('首次认购金额',n.target*initial/parts);money('退款准备金',reserve);
      plan.method=n.batch?'createFirstoBatchAndContribute':'createFirstoAndContribute';
      plan.args=[F.askArgs(n.ask),...(n.batch?[F.batchArgs(n.batch)]:[]),n.signature,...(n.batch?[n.venue]:[]),parts,until,true,initial,reserve,n.target];
      plan.value=reserve+n.target*initial/parts;
    }else{
      const id=BigInt(input.id),op=row.id.split('.')[1];note('Firsto 拼单编号',id);
      if(op==='join'){
        const cost=await read('firstoCampaigns','quote',[id,BigInt(input.quantity)]);money('本次出资',cost);
        plan.method='contribute';plan.args=[id,BigInt(input.quantity)];plan.value=cost;
      }else{
        if(op==='complete'){
          const [c,platform,executor]=await Promise.all([read('firstoCampaigns','campaigns',[id]),read('firstoCampaigns','platform'),read('firstoCampaigns','executor')]);
          ensure([c.initiator,platform,executor].some(a=>F.same(a,account)),'满员后由发起人完成购机。');ensure(c.sold===c.parts,'拼单尚未满员。');money('购机支出',c.price);
        }
        if(op==='leave')money('原地址退出金额',await read('firstoCampaigns','paidIn',[id,account]));
        plan.method={complete:'fulfill',leave:'withdrawContribution',end:'terminate',refund:'refund'}[op];
        plan.args=op==='refund'?[id,0,20]:[id];
      }
    }
    return plan;
  }
  let dialog,view,browse;
  const firstPages=new Map(),snapshots=new Map(),CACHE_MS=10000;
  const referenceKey=ref=>[ref?.contracts?.adapter?.address,ref?.contracts?.adapter?.runtimeHash,ref?.contracts?.firstoCampaigns?.address,ref?.contracts?.firstoCampaigns?.runtimeHash].join('/');
  function clearCache(family){firstPages.get(family)?.job.abort();firstPages.delete(family);snapshots.delete(family);}
  function firstPage(family){
    const cached=firstPages.get(family);if(cached&&Date.now()-cached.at<CACHE_MS)return cached.promise;
    const job=new AbortController(),entry={job,at:Date.now()};
    const timeout=setTimeout(()=>job.abort(),6500);
    const params=new URLSearchParams({collection:F.config[family],askPresence:'listed',sort:'recently_listed',page:'1',pageSize:'50'});
    entry.promise=json('/v1/circuits?'+params,job.signal).then(data=>{entry.at=Date.now();return data;}).catch(error=>{if(firstPages.get(family)===entry)firstPages.delete(family);throw error;}).finally(()=>clearTimeout(timeout));
    entry.promise.catch(()=>{});firstPages.set(family,entry);return entry.promise;
  }
  function preload({family}){if(['fab','rig'].includes(family)&&document.visibilityState!=='hidden')void firstPage(family);}
  const node=(tag,text)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
  function message(text){dialog.querySelector('[data-firsto-status]').textContent=text;}
  function buttons(label,fn,primary=false){const b=node('button',label);b.type='button';b.className='btn '+(primary?'primary':'secondary');b.onclick=fn;return b;}
  function current(run){return browse===run&&!run.job.signal.aborted&&dialog.open;}
  function stop(){
    browse?.job.abort();browse?.observer?.disconnect();clearTimeout(browse?.timer);browse=null;
  }
  function close(){stop();dialog?.close();}
  function nearEnd(){
    const body=dialog.querySelector('.xl-dialog-scroll');
    return body.scrollTop+body.clientHeight+500>=body.scrollHeight;
  }
  function continueLoading(run){
    if(current(run)&&!run.loading&&!run.failed&&!run.done&&nearEnd())void loadMore(run);
  }
  function open(next){
    view=next;
    if(!dialog){
      dialog=document.createElement('dialog');dialog.className='xl-dialog xl-firsto';dialog.setAttribute('aria-labelledby','firsto-title');
      const head=node('div');head.className='dialog-top';const title=node('h2','选择拼单矿机');title.id='firsto-title';
      const actions=node('div');actions.className='actions firsto-heading-actions';
      const refresh=buttons('刷新',()=>reset(true)),x=buttons('关闭',close);x.setAttribute('aria-label','关闭矿机来源');actions.append(refresh,x);head.append(title,actions);
      const body=node('div');body.className='xl-dialog-scroll';
      const tabs=node('div');tabs.className='actions firsto-source-tabs';tabs.append(buttons('Firsto 市场',()=>reset(true),true),buttons('本站整机',()=>{close();view.native();}));
      const status=node('p');status.dataset.firstoStatus='';status.setAttribute('role','status');
      const list=node('div');list.className='firsto-miners';list.dataset.firstoList='';
      const more=node('div');more.className='firsto-more';more.dataset.firstoMore='';
      const progress=node('p');progress.dataset.firstoProgress='';progress.setAttribute('role','status');
      const retry=buttons('重新加载',()=>{if(browse){browse.failed=false;void loadMore(browse);}});retry.dataset.firstoRetry='';retry.hidden=true;
      more.append(progress,retry);body.append(tabs,status,list,more);dialog.append(head,body);document.body.append(dialog);
      body.addEventListener('scroll',()=>{if(browse)continueLoading(browse);},{passive:true});
      dialog.addEventListener('close',()=>{if(!dialog.open)stop();});
    }
    if(!dialog.open)dialog.showModal();reset();
  }
  function reset(fresh=false){
    stop();if(fresh)clearCache(view.family);
    const run=browse={family:view.family,manifest:view.manifest,job:new AbortController(),pages:new Map(),viewId:'',page:0,cursor:0,count:0,seen:new Set(),loading:false,failed:false,done:false,firstItems:[]};
    dialog.querySelector('[data-firsto-list]').replaceChildren();dialog.querySelector('.xl-dialog-scroll').scrollTop=0;
    dialog.querySelector('[data-firsto-progress]').textContent='';dialog.querySelector('[data-firsto-retry]').hidden=true;
    dialog.querySelector('[data-firsto-more]').setAttribute('aria-busy','false');
    message('正在读取 Firsto 的 '+(run.family==='fab'?'FAB 矿机':'RIG 凭证')+'…');
    const saved=snapshots.get(run.family),ref=run.manifest?.families?.[run.family];
    if(saved&&Date.now()-saved.at<CACHE_MS&&referenceKey(saved.ref)===referenceKey(ref)&&saved.items.every(item=>Number(item.n.ask.expiry)>Date.now()/1000+60)){
      run.page=1;run.data=saved.data;run.viewId=saved.data.viewId;run.cursor=saved.cursor;run.registry=ref;
      run.pages.set(1,Promise.resolve(saved.data));run.done=run.cursor>=saved.data.rows.length&&saved.data.totalPages<=1;
      for(const item of saved.items)append(run,item.row,item.n,item.live);
    }
    if(typeof IntersectionObserver==='function'){
      run.observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))continueLoading(run);},{root:dialog.querySelector('.xl-dialog-scroll'),rootMargin:'500px 0px'});
      run.observer.observe(dialog.querySelector('[data-firsto-more]'));
    }
    if(run.done)dialog.querySelector('[data-firsto-progress]').textContent='已经到底了';
    else void loadMore(run);
  }
  async function catalogue(run,page){
    if(!run.pages.has(page)){
      const params=new URLSearchParams({collection:F.config[run.family],askPresence:'listed',sort:'recently_listed',page:String(page),pageSize:'50'});
      if(run.viewId)params.set('viewId',run.viewId);
      const pending=(page===1?firstPage(run.family):json('/v1/circuits?'+params,run.job.signal)).then(data=>{
        ensure(Array.isArray(data.rows)&&data.rows.length<=50&&data.page===page&&data.pageSize===50&&Number.isSafeInteger(data.total)&&Number.isSafeInteger(data.totalPages)&&typeof data.viewId==='string','Firsto 列表已更新，请刷新。');
        ensure(!run.viewId||data.viewId===run.viewId,'Firsto 列表已更新，请刷新。');run.viewId=data.viewId;return data;
      }).catch(error=>{run.pages.delete(page);throw error;});
      run.pages.set(page,pending);
    }
    return run.pages.get(page);
  }
  async function chainReader(run){
    if(run.reader&&Date.now()-run.readerAt<15000)return run.reader;
    const source=await root.MineWeaveXReader(run.job.signal,{batch:true}),calls=new Map();
    run.readerAt=Date.now();
    run.reader={...source,parallel:true,call(method,args){
      const key=JSON.stringify([method,args]);
      if(!calls.has(key))calls.set(key,source.call(method,args).catch(error=>{
        calls.delete(key);if(error.message==='CONTRACT_REVERT'||run.job.signal.aborted)throw error;
        throw Object.assign(Error('矿机信息读取暂未完成，请重新加载。'),{readUnavailable:true});
      }));
      return calls.get(key);
    }};
    return run.reader;
  }
  async function registry(run){
    if(run.registry)return run.registry;
    if(run.manifest?.chainId===196&&run.manifest.families?.[run.family])return run.registry=run.manifest.families[run.family];
    const response=await fetch('/xlayer/business/markets.json',{signal:run.job.signal,cache:'no-store',credentials:'same-origin',redirect:'error'});
    ensure(response.ok,'矿机来源读取暂未完成，请重新加载。');const data=await response.json();ensure(data.chainId===196,'请选择 X Layer 矿机来源。');
    run.registry=data.families?.[run.family];return run.registry;
  }
  function append(run,row,n,live){
    const key=n.ask.collection.toLowerCase()+':'+n.ask.tokenId;if(run.seen.has(key))return;run.seen.add(key);
    const card=node('article');card.className='card firsto-miner';card.dataset.firstoMiner=key;
    const name=node('h3',(run.family==='fab'?'FAB 矿机':'RIG 凭证')+' #'+n.ask.tokenId),source=node('span','Firsto');source.className='tag';
    const price=node('strong',E.formatEther(n.target)+' OKB');price.className='firsto-price';
    const label=node('p','募集总额 · 已含 Firsto 手续费与 1% 拼单成功服务费');
    const expiry=node('p','卖单有效至 '+new Date(Number(n.ask.expiry)*1000).toLocaleDateString('zh-CN'));
    const select=buttons(live?'选这台发起拼单':'拼单合约待启用',()=>{if(!current(run))return;close();view.choose({id:n.ask.tokenId,askHash:n.key,parts:10,initial:1,days:7});},true);select.disabled=!live;
    card.append(source,name,price,label);if(row.mining?.weight)card.append(node('p','当前算力 '+row.mining.weight));card.append(expiry,select);
    dialog.querySelector('[data-firsto-list]').append(card);run.count++;message('已加载 '+run.count+' 台可拼矿机'+(live?'':'，完成合约部署后开放发起。'));
    if(run.page===1&&run.cursor===0){
      run.firstItems.push({row,n,live});
      snapshots.set(run.family,{at:Date.now(),data:run.data,ref:run.registry,cursor:run.data.rows.indexOf(row)+1,items:run.firstItems.slice()});
    }
  }
  async function loadMore(run){
    if(!current(run)||run.loading||run.done)return;run.loading=true;
    const progress=dialog.querySelector('[data-firsto-progress]'),retry=dialog.querySelector('[data-firsto-retry]');
    progress.parentElement.setAttribute('aria-busy','true');
    progress.textContent=run.count?'正在加载更多…':'';retry.hidden=true;
    try{
      const nextPage=!run.page||run.cursor>=run.data.rows.length;
      const [data,reader,ref]=await Promise.all([nextPage?catalogue(run,run.page+1):run.data,chainReader(run),registry(run)]);if(!current(run))return;
      if(nextPage){run.page++;run.cursor=0;run.data=data;}
      ensure(ref?.contracts?.adapter?.runtimeHash&&F.same(E.keccak256(await reader.call('eth_getCode',[ref.contracts.adapter.address])),ref.contracts.adapter.runtimeHash),'矿机来源需要重新核验。');
      const batch=data.rows.slice(run.cursor,run.cursor+(run.count?12:6)),results=[];let assigned=0,rendered=0,readFailure;
      const live=!!ref.contracts.firstoCampaigns?.runtimeHash;
      async function worker(){
        while(current(run)&&!readFailure&&assigned<batch.length){
          const index=assigned++,row=batch[index];let n;
          try{n=F.normalize(row.bestAsk?.execution,run.family,reader.timestamp);await F.verify(n,reader,ref.contracts.adapter.address);}
          catch(error){n=null;if(error.readUnavailable)readFailure=error;}
          if(!current(run))return;results[index]={row,n};
          while(results[rendered]){const item=results[rendered++];if(item.n)append(run,item.row,item.n,live);}
        }
      }
      await Promise.all(Array.from({length:Math.min(3,batch.length)},()=>worker()));if(!current(run))return;
      if(readFailure){snapshots.delete(run.family);throw readFailure;}
      if(run.page===1&&run.cursor===0&&run.firstItems.length)snapshots.set(run.family,{at:Date.now(),data,ref,cursor:batch.length,items:run.firstItems.slice()});
      run.cursor+=batch.length;run.done=run.cursor>=data.rows.length&&run.page>=data.totalPages;
      if(!run.count)message(run.done?'Firsto 暂无本系列可拼矿机。':'正在继续查找可拼矿机…');
      progress.textContent=run.done&&run.count?'已经到底了':'';
      if(!run.done&&run.cursor+12>=data.rows.length)void catalogue(run,run.page+1).catch(()=>{});
    }catch(error){
      if(current(run)){run.failed=true;progress.textContent=/[\u3400-\u9fff]/u.test(error.message)?error.message:'Firsto 市场读取暂未完成，请重新加载。';retry.hidden=false;}
    }finally{
      run.loading=false;
      if(current(run))progress.parentElement.setAttribute('aria-busy','false');
      if(current(run)&&!run.failed&&!run.done)run.timer=setTimeout(()=>continueLoading(run),0);
    }
  }
  root.MineWeaveFirsto={rows,build,open,resolve,preload};
})(window);
