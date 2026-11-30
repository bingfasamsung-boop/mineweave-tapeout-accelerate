'use strict';
const $=q=>document.querySelector(q),C=MainnetCore,V=MinerView,H=BemIncomeView,Whole=WholeMiner,P=MinerPrice;
const LOCAL_MANAGEMENT=document.body.dataset.workspace==='management';
const isManagement=()=>typeof LOCAL_MANAGEMENT==='boolean'&&LOCAL_MANAGEMENT;
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const short=x=>x?x.slice(0,6)+'…'+x.slice(-4):'—';
let chain=56,manifest,artifacts,session,data,buildGate,loadFailure,account,provider,signer,selectedWallet,view=location.hash.slice(1)||'market',busy=false,generation=0,page=0,review,pendingDeploy,liveRows;
let walletVersion=0,walletReady=false,walletStarted=false,walletConnecting=false,walletState={status:'idle'};
let assetTab='shares',ownedView={status:'idle'},ownedTicket=0,marketAsset='all',marketQuery='',marketMine=false,campaignFilter='all',toastTimer;
let connectionTarget,connectionTargetWorking=false;
let historyView={status:'idle'},historyTicket=0,historyFilters={series:'',days:0,page:0};
let wholePreparing=false;
let redemptionJob;
const D=typeof MinerDeployFlow==='object'?MinerDeployFlow:{read:()=>({kind:'none'})};
const Firsto=typeof FirstoInterface==='object'?FirstoInterface.create({context:()=>({chain,account,walletVersion,signer,campaignFilter,campaignRows:data?.campaigns||[],campaignAddress:manifest?.networks?.[chain]?.records?.campaigns?.address,campaignPage:page,campaignHasMore:data?.index?.campaignsHasMore||false,campaignTimestamp:data?.timestamp,management:isManagement(),sharesAddress:manifest?.networks?.[chain]?.records?.shares?.address}),api,post:(url,input)=>api(url,{method:'POST',headers:{'content-type':'application/json','x-local-csrf':session.csrf},body:JSON.stringify(input)}),open,form,field:(...args)=>field(...args),quantity,transaction,walletContext,waitReceipt,setCampaignPage:next=>{page=next-1;return refresh({force:true});}}):{sourceTabs:()=>'',interfaces:()=>({}),paintCampaigns:async()=>{},status:async()=>{throw Error('Firsto 来源模块未加载');},handle:async()=>{throw Error('Firsto 来源模块未加载，请刷新本地页面');},detail:async()=>{throw Error('Firsto 来源模块未加载');}};
const Atomic=typeof AtomicCampaignUI==='object'?AtomicCampaignUI.create({context:()=>({chain,account,walletVersion,signer,sharesAddress:manifest?.networks?.[chain]?.records?.shares?.address}),api,post:(url,input)=>api(url,{method:'POST',headers:{'content-type':'application/json','x-local-csrf':session.csrf},body:JSON.stringify(input)}),open,form,field:(...args)=>field(...args),quantity,transaction,walletContext,waitReceipt,refresh:()=>refresh({force:true})}):{interfaces:()=>({}),handle:async()=>{throw Error('一笔认购模块未加载，请刷新');}};
const Search=typeof MinerSearch==='object'?MinerSearch.create({context:()=>({chain,account,walletVersion,sharesAddress:manifest?.networks?.[chain]?.records?.shares?.address}),api,open,form,field:(...args)=>field(...args),document,view:V,decorate:node=>{V.decorateCurrencies(node);TapeFlowUI.enhance(node);},startOfficial:q=>createCampaign(Number(q.id),q),startFirsto:id=>Firsto.handle('firstoCreate',id)}):undefined;
let deploymentPreparing=false,deploymentVerifying=false;
let stateReceivedAt=0,stateUpdating=false;
let syncStatus={phase:'idle'},receiptView,ownedNeedsReset=false;
let tradeView={status:'idle'},tradeTicket=0,tradeIdentity='',tradeFilters={scope:'all',asset:'all',miner:'',days:0,page:0};
let officialSort='recent',officialPanel;
const stateReads=new Map();
const httpReadCache=new Map();
const workflow=CustomerFlow.create({storage:{getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value),removeItem:key=>localStorage.removeItem(key)}});
let activeEditor,lastFormAction,operationJob,preparingEditor;
let customerQueries={series:{status:'idle'},orders:{status:'idle'},tasks:{status:'idle'}},customerQuerySerial=0,marketSearchTimer;
const draftActions=new Set(['list','buy','bid','acceptBid','gift','lock','lockOwned','createCampaign','firstoCreate','firstoContribute','topup','firstoReserve']);
const flowContext=()=>({chain,account,walletVersion,sharesAddress:manifest?.networks?.[chain]?.records?.shares?.address});
const flowCurrent=c=>c?.chain===chain&&c.account?.toLowerCase()===account?.toLowerCase()&&(c.walletVersion===undefined||c.walletVersion===walletVersion)&&(!c.sharesAddress||c.sharesAddress.toLowerCase()===manifest?.networks?.[chain]?.records?.shares?.address?.toLowerCase());
function pendingOperation(){return account?workflow.read(flowContext()):null;}
function operationCopy(phase){return ({checking:'正在核对报价、钱包与本次操作…',wallet:'请在原钱包确认或拒绝本笔请求；网页不会重复打开钱包。',pending:'交易已提交，正在等待链上回执。',confirming:'链上已确认，正在等待安全确认。',unknown:'原操作提交结果待核验，请查看原钱包交易记录，不要重复签名。'})[phase]||'正在核验原交易…';}
function paintOperationStatus(){
  workspaceSyncTabs();
  const host=$('#operation-status');if(!host)return;
  let saved;try{saved=pendingOperation();}catch(error){host.hidden=false;host.innerHTML='<span>'+esc(error.message)+'</span>';return;}
  const job=operationJob&&flowCurrent(operationJob.context)?operationJob:null;
  if(saved||job){const title=job?.title||saved.title,phase=job?.phase||saved.phase;host.hidden=false;host.innerHTML='<span class="loading-spinner" aria-hidden="true"></span><div><strong>'+esc(title)+'</strong><small>'+esc(operationCopy(phase))+'</small></div>'+btn('查看进度','operationProgress');return;}
  const draft=account&&workflow.drafts(flowContext()).find(d=>d.sharesAddress===flowContext().sharesAddress);
  host.hidden=!draft;host.innerHTML=draft?'<div><strong>有未完成的填写</strong><small>'+esc(draft.title)+' · 恢复后会重新核验最新报价，不会自动签名</small></div>'+btn('继续填写','resumeDraft',draft.key):'';
}
function showOperationProgress(){
  const job=operationJob&&flowCurrent(operationJob.context)?operationJob:null;const saved=pendingOperation();
  if(!job&&!saved){paintOperationStatus();return notice('当前没有待核验操作。');}
  if(job){job.hidden=false;open(job.title,'<div class="harvest-status" data-operation-progress role="status"><span class="loading-spinner" aria-hidden="true"></span><h3>'+esc(operationCopy(job.phase))+'</h3><p>可以收起此窗口，进度保留在页面上。收起不会取消钱包请求或链上交易，也不会重新提交。</p></div>'+btn('收起进度','dismissOperation'));return;}
  if(saved.hash)return showPendingReceipt({...saved.item,hash:saved.hash});
  return form('核验原钱包操作',row('原操作',saved.title)+row('原钱包',saved.account)+row('目标合约',saved.to)+row('钱包请求 nonce',saved.nonce)+'<div class="note warning">请在原钱包查找这笔操作的交易哈希。如果钱包仍有待确认请求，请先回原钱包查看。没有明确结果时不会解除保护或再次签名。</div>'+field('原交易哈希（或同 nonce 的已确认替换交易）','hash','','text','required pattern="0x[0-9a-fA-F]{64}"'),async v=>{
    const context=flowContext(),r=workflow.read(context);if(!r||r.id!==saved.id)throw Error('原恢复记录已变化，请重新打开');
    const query=new URLSearchParams({chain:r.chain,address:r.account,hash:v.hash.trim(),to:r.to,nonce:r.nonce,dataHash:r.dataHash,value:r.value,createdBlock:r.createdBlock});
    const proof=await api('/api/submission-proof?'+query);if(!flowCurrent(context)||proof.schema!=='submission-proof-v1'||proof.readOnly!==true||proof.chainId!==context.chain||proof.account?.toLowerCase()!==context.account.toLowerCase()||proof.nonce!==r.nonce||proof.hash?.toLowerCase()!==v.hash.trim().toLowerCase()||proof.matches!==!proof.replaced||!Number.isSafeInteger(proof.confirmations)||proof.confirmations<0)throw Error('原请求身份未核验或钱包已变化，恢复记录保留');
    if(proof.replaced){workflow.finish(context,r,proof);recordReceipt(saved.title,{hash:proof.hash},'原 nonce 已被另一笔内容不同的交易使用；本操作未当作成功',context);$('#dialog').close();paintOperationStatus();return notice('已核验原 nonce 被替换。本操作未完成；可重新选择并核对报价。');}
    const item={...r.item,hash:proof.hash};savePendingReceipt(item);$('#dialog').close();return checkPendingReceipt();
  },'只读核验原交易');
}
function dismissOperation(){if(operationJob&&flowCurrent(operationJob.context)){operationJob.hidden=true;if(operationJob.phase==='checking')operationJob.stopped=true;}$('#dialog').close();paintOperationStatus();}
function assertOperationActive(job){if(job.stopped||!flowCurrent(job.context))throw Object.assign(Error('本次准备已停止或钱包已变化，尚未继续请求钱包。'),{code:'PREPARATION_STOPPED'});}
function showReview(current){
  review=current;const {context,prepared,title,summary}=current,reserve=current.reserve;
  open(title,V.steps(['填写信息','核对 / 钱包确认','查看结果'],1)+row('当前钱包',context.account)+row('网络',C.assertMainnet(context.chain).name)+'<div class="review-summary">'+(summary||'')+'</div><div class="fee-summary">'+V.details('网络费估算详情',prepared.map(x=>row('Gas 估计',x.gas.toString())).join(''))+prepared.map(x=>row('本次操作',x.label||title)).join('')+row('建议预留（付款 + 预计网络费）',amount(reserve)+' '+protocol().nativeSymbol)+'</div>'+(prepared.some(x=>x.continueRequests)?'<div class="note review-explainer">本笔授权后保留参数并准备下一步，下一笔仍需你在网页和钱包确认，不会自动付款或挂牌。</div>':'')+'<div class="note warning review-explainer">本次使用真实资产。预留金额含预计网络费，不是实际收费；每笔操作均需钱包确认。请核对金额、收款及授权对象。</div><label class="check-row"><input id="real-confirm" type="checkbox"><span>我已核对网络、币种、收款/权限地址、费用，理解真实资金风险。</span></label><div class="review-actions">'+(current.editor?btn('返回修改','editReview'):'')+btn('确认并打开钱包','sign','','')+'</div>');
}
function editReview(){if(busy||!review?.editor)return;const editor=review.editor;if(!flowCurrent(editor.context))throw Error('钱包或资产通道已变化，请重新选择');review=undefined;return form(editor.title,editor.body,editor.submit,editor.label,editor);}
async function resumeDraft(key){if(busy)return;const draft=workflow.drafts(flowContext()).find(d=>d.key===key);if(!draft||draft.sharesAddress!==flowContext().sharesAddress||!draftActions.has(draft.action))throw Error('草稿与当前钱包或资产通道不符，请重新选择');return handle(draft.action,draft.id);}
function queryContext(kind){return {...flowContext(),kind,mine:kind==='orders'&&marketMine,query:kind==='orders'?marketQuery.trim().replace(/^#/,'').toLowerCase():'',asset:kind==='orders'?marketAsset:'all',exchangeAddress:data?.contracts?.exchange,campaignAddress:data?.contracts?.campaigns};}
function queryKey(c){return JSON.stringify([c.chain,c.account||'',c.walletVersion,c.kind,c.sharesAddress,c.exchangeAddress,c.campaignAddress,c.mine,c.query,c.asset]);}
function customerQuery(kind){const q=customerQueries[kind];return q.key===queryKey(queryContext(kind))?q:{status:'idle'};}
function queryWanted(kind){return kind==='orders'?view==='market':kind==='series'?view==='my'&&myWorkspaceSection==='assets'&&assetTab==='shares':!!account&&(view==='campaigns'||view==='my'&&myWorkspaceSection==='assets');}
function queryProgress(kind){const q=customerQuery(kind),r=q.result;if(!r&&q.status==='idle')return '';const reading=q.status==='reading',failed=q.status==='error',title=failed?'读取暂时中断':reading?(q.paused?'正在收好本批结果，随后暂停':r?.complete?'正在更新全范围记录（保留上次结果）':'正在自动查找更早的记录'):r?.complete?'已完成全范围查找':'已暂停自动查找';return '<div class="personal-search-status" role="status">'+(reading?'<span class="loading-spinner" aria-hidden="true"></span> ':'')+'<strong>'+title+'</strong>'+(q.error?'<p>'+esc(V.friendlyError(q.error))+'</p>':'')+(r?' · 已核验 '+r.scanned+' / '+r.total+' 条 · 找到 '+r.found+' 条':'')+(!r?.complete?'<p>尚未读完，不代表没有'+(kind==='orders'?'在售份额':'资产或待办')+'。</p>':' · 区块 '+r.block)+(failed&&r?'<p>已保留上次核验结果，未读取的记录暂不能确认。</p>':'')+'<div class="actions">'+(reading?btn(q.paused?'正在暂停…':'暂停查找','customerQueryStop',kind,'secondary',q.paused):btn(failed?'重试读取':r?.complete?'重新查找':'继续查找','customerQuery',kind))+ '</div></div>';}
function tasksMarkup(){
  if(!account)return '';const q=customerQuery('tasks'),r=q.result,rows=r?.rows||[];
  if(!rows.length&&r?.complete&&!q.error&&q.status!=='reading')return '';
  return '<section id="customer-tasks" class="campaign-tasks"><h3>我的待处理拼单</h3>'+(!rows.length?'<p class="muted">'+esc(q.error||'正在核验是否有等待采购、到期处理或退款的拼单…')+'</p>':'')+rows.map(p=>'<div class="campaign-task-row"><div><strong>'+esc(V.minerName(p.collection,protocol())+' #'+p.tokenId)+'</strong><small>'+esc(p.status)+(BigInt(p.paidIn)>0n&&p.state===3?' · 本人待退 '+amount(p.paidIn)+' BNB':'')+'</small><small>'+(p.canOperate?'可由发起人或既有执行钱包按权限办理；不会自动签名。':'由发起人或执行钱包办理；可查看原地址退款进度。')+'</small></div>'+btn('查看处理进度',p.source==='firsto'?'firstoCampaign':'campaign',p.id)+'</div>').join('')+(r&&!r.complete?'<p class="muted">已核验 '+r.scanned+' / '+r.total+' 条，未读完的待办将继续追加。</p>':'')+(!r?.complete||q.error?btn(q.status==='reading'?'正在查找…':'继续查找待办','customerQuery','tasks','secondary',q.status==='reading'):'')+'</section>';
}
function paintCustomerQuery(kind){
  if(kind==='orders'&&view==='market'){const list=$('#market-list');if(list){list.innerHTML=marketCards();TapeFlowUI.enhance(list);}const status=$('#market-query-status');if(status)status.innerHTML=queryProgress(kind);}
  else if(kind==='series'&&view==='my')render();
  if(kind==='tasks'){const host=$('#customer-tasks');if(host){const markup=tasksMarkup();host.outerHTML=markup||'<div id="customer-tasks"></div>';TapeFlowUI.enhance($('#content'));}}
}
async function loadCustomerQuery(kind,reset=false){
  if(isManagement()||chain!==56||!data?.ready||!['series','orders','tasks'].includes(kind)||kind!=='orders'&&!account)return;
  const context=queryContext(kind),key=queryKey(context),prior=customerQueries[kind];if(prior.key===key&&prior.running)return;
  const reuse=!reset&&!prior.error&&prior.key===key&&prior.result&&!prior.result.complete&&prior.result.block>=data.index.block;
  const job={key,context,ticket:++customerQuerySerial,status:'reading',running:true,result:reuse?prior.result:prior.key===key?prior.result:undefined,cursor:reuse?prior.cursor:'',rows:reuse?new Map(prior.rows):new Map(),error:''};customerQueries[kind]=job;paintCustomerQuery(kind);
  const current=()=>customerQueries[kind]===job&&key===queryKey(queryContext(kind))&&queryWanted(kind);
  try{
    let firstoAddress='';if(kind==='tasks'){const f=await Firsto.status();firstoAddress=f.active?f.records.campaigns?.address||'':'';}
    for(let round=0;round<32;round++){
      if(!current()||job.paused)break;
      const params=new URLSearchParams({chain:56,kind,address:context.account||'',mine:context.mine?'1':'0',query:context.query,asset:context.asset,minimum:data.index.block});if(job.cursor){params.set('cursor',job.cursor);params.set('after',job.result.scanned);}
      const r=await api('/api/customer-query?'+params);if(!current())return;
      if(r.schema!=='customer-query-v1'||r.chainId!==56||r.readOnly!==true||r.kind!==kind||(r.address||'').toLowerCase()!==(context.account||'').toLowerCase()||r.query!==context.query||r.mine!==context.mine||r.asset!==context.asset||r.contracts?.shares?.toLowerCase()!==context.sharesAddress.toLowerCase()||r.contracts?.exchange?.toLowerCase()!==context.exchangeAddress.toLowerCase()||r.contracts?.campaigns?.toLowerCase()!==context.campaignAddress.toLowerCase()||r.confirmations!==12||r.block<data.index.block||!/^0x[0-9a-f]{64}$/i.test(r.blockHash)||!/^[-0-9a-f]{36}$/.test(r.cursor)||!Array.isArray(r.rows)||r.rows.length>20||!Number.isSafeInteger(r.scanned)||!Number.isSafeInteger(r.total)||r.total<0||r.scanned<0||r.scanned>r.total||r.complete!==(r.scanned===r.total)||!Number.isSafeInteger(r.found)||r.found<r.rows.length)throw Error('客户查找结果身份或范围尚未核验');
      if(job.cursor&&(r.cursor!==job.cursor||r.blockHash!==job.result.blockHash||r.scanned<job.result.scanned||r.total!==job.result.total))throw Error('客户查找快照已变化，请重新查找');
      if(kind!=='tasks')C.assertIssuedState({ready:true,chainId:56,series:kind==='series'?r.rows:[],orders:kind==='orders'?r.rows:[],contracts:r.contracts},manifest,56);
      else for(const p of r.rows)if(!['original','firsto'].includes(p.source)||p.contract?.toLowerCase()!==(p.source==='firsto'?firstoAddress:context.campaignAddress).toLowerCase()||!Number.isSafeInteger(p.id)||p.id<1||![0,1,3].includes(p.state)||!/^\d+$/.test(p.paidIn)||![protocol().tapeOut,protocol().behemoth].some(a=>a.toLowerCase()===p.collection?.toLowerCase()))throw Error('拼单待办来源尚未核验');
      for(const p of r.rows)job.rows.set((p.source||'')+':'+p.id,p);
      if(job.rows.size!==r.found)throw Error('客户查找条数未核对一致，请重新查找');
      job.cursor=r.cursor;job.result={...r,rows:[...job.rows.values()]};job.updatedAt=Date.now();job.status=r.complete?'ready':'reading';paintCustomerQuery(kind);if(r.complete)return;
    }
    if(current()){job.status='partial';paintCustomerQuery(kind);}
  }catch(error){if(current()){job.status='error';job.error=V.friendlyError(error);paintCustomerQuery(kind);}}
  finally{job.running=false;if(customerQueries[kind]===job&&job.status==='reading'){job.status='partial';if(current())paintCustomerQuery(kind);}}
}
function customerSeries(){const q=customerQuery('series');return q.result?.rows||data?.series||[];}
function seriesById(id){return customerSeries().find(s=>String(s.id)===String(id))||data?.series?.find(s=>String(s.id)===String(id));}
function resetCustomerQueries(){++customerQuerySerial;customerQueries={series:{status:'idle'},orders:{status:'idle'},tasks:{status:'idle'}};clearTimeout(marketSearchTimer);}
const dataSync=MinerReceiptFlow.createDataSync({context:dataSyncContext,canRun:canSyncData,read:async(context,{targetBlock})=>{if(!targetBlock&&data?.ready&&!loadFailure&&Date.now()-stateReceivedAt<15000)return data.index.block;const ok=await refresh({force:true,background:true});if(ok===undefined)return null;if(!ok||!data?.ready)throw Error('链上快照暂不可用');return data.index.block;},onChange:state=>{syncStatus=state;paintReadStatus();},onSynced:refreshDerivedData});
const prices=P.createController({context:lowestContext,read:c=>api('/api/market-lowest?chain='+c.chain+'&series='+c.series+'&asset='+c.asset+'&block='+c.block+'&exchange='+c.exchangeAddress),onChange:paintPrices});
const announced=new Map();window.addEventListener('eip6963:announceProvider',e=>{if(e.detail?.info?.uuid&&e.detail.provider?.request){announced.set(e.detail.info.uuid,e.detail);if(walletStarted&&!walletConnecting)void walletConnection.restore();}});window.dispatchEvent(new Event('eip6963:requestProvider'));
const walletConnection=MinerWalletSession.create({storage:{getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value)},getWallets:()=>[...announced.values()],getInjected:()=>window.ethereum,getChain:()=>chain,checkAddress:value=>ethers.getAddress(C.assertRealWallet(value)),onChange:walletChanged});
const protocol=()=>C.assertMainnet(chain),amount=(value,asset=ethers.ZeroAddress)=>C.formatUnits(value,asset===ethers.ZeroAddress?18:8,asset===ethers.ZeroAddress?18:8),symbol=asset=>asset===ethers.ZeroAddress?protocol().nativeSymbol:'BEM';
const btn=(label,action,id='',cls='secondary',disabled=false)=>`<button type="button" class="btn ${cls}" data-action="${action}" data-id="${esc(id)}" ${disabled?'disabled':''}>${esc(label)}</button>`;
const row=(a,b)=>`<div class="data-row"><span>${esc(a)}</span><strong>${esc(b)}</strong></div>`;
const field=(label,name,value='',type='text',extra='')=>`<label class="form-field"><span>${esc(label)}</span><input type="${type}" name="${name}" value="${esc(value)}" ${extra}></label>`;
const assetField=()=>`<div class="form-field field-asset"><span>成交币种（挂牌后固定）</span><select name="asset" aria-label="成交币种（挂牌后固定）"><option value="${protocol().bem}" selected>BEM</option><option value="${ethers.ZeroAddress}">${protocol().nativeSymbol}</option></select></div>`;
const proceedsLabel=()=>data?.exchangeMode==='direct'?'卖方净款（本笔直接转账）':'卖家到手（待提取）';
const buttons=(label,extra='')=>`<div class="dialog-buttons${extra?' campaign-join-actions':''}"><button type="submit" class="btn grow">${esc(label)}</button>${extra}<button type="button" class="btn secondary" data-close>取消</button></div>`;
const empty=text=>`<div class="empty mainnet-empty"><strong>${esc(text)}</strong></div>`;
function notice(message,error=false){clearTimeout(toastTimer);$('#toast').textContent=message;$('#toast').className='toast visible'+(error?' error':'');if(!error)toastTimer=setTimeout(()=>{$('#toast').classList.remove('visible');},7000);}
function open(title,body,setup){if(officialCurrent(officialPanel))officialPanel.scroll=$('#dialog-body').scrollTop;if(typeof Firsto!=='undefined')Firsto.remember?.();clearTimeout(toastTimer);$('#toast').classList.remove('visible');$('#dialog-title').textContent=title;$('#dialog-body').innerHTML=body;$('#dialog').classList.toggle('wide-dialog',body.includes('class="grid"'));$('#dialog-body').scrollTop=0;if(!$('#dialog').open)$('#dialog').showModal();V.decorateCurrencies($('#dialog-body'));if(setup)setup();TapeFlowUI.enhance($('#dialog-body'));}
function form(title,body,submit,label='下一步：核对费用',restoring){
  const context=flowContext(),origin=restoring?.origin||lastFormAction,editable=!!account&&draftActions.has(origin?.action);
  const editor=editable?{title,body,submit,label,context,origin,key:restoring?.key||ethers.keccak256(ethers.toUtf8Bytes(JSON.stringify([chain,account.toLowerCase(),context.sharesAddress,title,origin.action,origin.id||''])))}:null;
  const stored=editor&&workflow.drafts(context).find(d=>d.key===editor.key&&d.sharesAddress===context.sharesAddress),values=restoring?.values||stored?.values;
  activeEditor=editor;
  open(title,`<form>${body}${buttons(label)}</form>`,()=>{
    const node=$('#dialog-body form');
    if(values)for(const input of Array.from(node.elements||[])){if(!input.name||!(input.name in values))continue;const value=values[input.name];if(input.type==='radio')input.checked=input.value===value;else if(input.type==='checkbox')input.checked=value==='on';else if(input.tagName!=='SELECT'||Array.from(input.options).some(o=>o.value===value))input.value=value;}
    if(values)for(const select of node.querySelectorAll?.('select[name="asset"]')||[])select.dispatchEvent(new Event('change',{bubbles:true}));
    if(typeof CampaignStart==='object')CampaignStart.bind(node);
    const persist=()=>{if(!editor||!flowCurrent(context))return;editor.values=Object.fromEntries(new FormData(node));workflow.saveDraft(context,{...editor,action:origin.action,id:String(origin.id||'')});paintOperationStatus();};
    node.addEventListener('input',persist);node.addEventListener('change',persist);
    let preparing=false;
    node.addEventListener('submit',async e=>{e.preventDefault();if(preparing||busy)return;preparing=true;persist();preparingEditor=editor;
      const button=node.querySelector('[type="submit"]');button.disabled=true;button.textContent='正在准备，请稍候…';button.setAttribute('aria-busy','true');
      try{await submit(Object.fromEntries(new FormData(e.target)));}catch(error){notice(V.friendlyError(error),true);}finally{if(preparingEditor===editor)preparingEditor=undefined;preparing=false;if(node.isConnected){button.disabled=false;button.textContent=label;button.removeAttribute('aria-busy');}}
    });
  });
}
// At most one retry for a failed GET connection; never repeat POST or wallet writes.
async function customerReadFetch(url,request,isGet){
 try{return await fetch(MinerRelease.api(url),request);}catch(error){if(!isGet||request?.signal?.aborted)throw error;return fetch(MinerRelease.api(url),request);}
}
async function api(url,options){
  const isGet=String(options?.method||'GET').toUpperCase()==='GET',cacheable=isGet&&['/api/artifacts','/api/firsto/status'].includes(url),cache=typeof httpReadCache==='object'?httpReadCache:null,cached=cacheable&&cache?.get(url);
  let request=isGet&&!options?.signal?{...options,signal:AbortSignal.timeout(45000)}:options;if(cached?.etag)request={...request,headers:{...request?.headers,'If-None-Match':cached.etag}};
  let r;try{r=await customerReadFetch(url,request,isGet);}catch(cause){const error=Error('查询服务暂不可达。链上交易可能已完成，请恢复服务并核验原哈希，不要重复签名。');error.code='LOCAL_SERVICE_UNAVAILABLE';error.cause=cause;throw error;}
  if(r.status===304&&cached)return JSON.parse(cached.body);
  const j=await r.json();if(!r.ok){const error=Error(j.error||'服务读取失败');error.code=j.code;error.stage=j.stage;error.status=r.status;throw error;}
  if(cacheable&&r.headers?.get('etag'))cache?.set(url,{etag:r.headers.get('etag'),body:JSON.stringify(j)});return j;
}
function contract(key,write=false){const r=key==='exchange'?C.exchangeRecord(manifest.networks[chain]):manifest.networks[chain].records[key];if(!r)throw Error('此链还没有部署 '+key);return new ethers.Contract(r.address,artifacts[r.name].abi,write?signer:provider);}
async function walletContext(expected={chain,account,walletVersion}){
  if(walletConnecting)throw Error('正在连接钱包，请稍候');if(walletState.status==='wrong-chain')throw Error('请在钱包中切回 BSC，再重新预览');
  const wallet=selectedWallet,address=account,version=walletVersion;if(!wallet||!address||!signer)throw Error('请先解锁并连接真实钱包');C.assertRealWallet(address);
  const [rawChain,accounts]=await Promise.all([wallet.request({method:'eth_chainId'}),wallet.request({method:'eth_accounts'})]);
  if(wallet!==selectedWallet||version!==walletVersion||account!==address||Number(BigInt(rawChain))!==chain||accounts[0]?.toLowerCase()!==address.toLowerCase()||expected.chain!==chain||expected.account!==account||expected.walletVersion!==undefined&&expected.walletVersion!==walletVersion)throw Error('钱包账户或网络已变化，请重新预览');return true;
}
async function switchWallet(target){C.assertTransactionChain(target);if(!selectedWallet)return;await selectedWallet.request({method:'wallet_switchEthereumChain',params:[{chainId:ethers.toQuantity(target)}]});}
// One in-memory navigation intent, never a saved quote or a transaction request.
function connectionBinding(){const n=manifest?.networks?.[chain];return JSON.stringify([chain,n?.records?.shares?.address,n?C.exchangeRecord(n)?.address:null,n?.records?.campaigns?.address]).toLowerCase();}
function connectionTargetCurrent(t){return !!t&&connectionTarget===t&&t.route===location.hash&&t.binding===connectionBinding()&&Date.now()-t.createdAt<300000&&(!t.context||flowCurrent(t.context));}
async function connectFor(action,id){
  if(busy||walletConnecting||connectionTargetWorking)return;
  if(!['buy','createCampaign','firstoCreate','campaign','firstoCampaign'].includes(action))throw Error('此入口只能返回原订单或矿机，不能自动提交交易');
  if(action==='firstoCreate'){if(!/^0x[0-9a-f]{64}$/i.test(String(id)))throw Error('Firsto 原订单编号无效');}else id=String(quantity(id,1000000));
  if(account)return handle(action,id);
  const t={action,id:String(id),binding:connectionBinding(),route:location.hash,createdAt:Date.now()};connectionTarget=t;
  if(action.startsWith('firsto')){connectionTargetWorking=true;try{const u=await Firsto.status();if(!connectionTargetCurrent(t))return;t.firstoContract=u.records.campaigns?.address;if(!t.firstoContract)throw Error('Firsto 通道暂不可核验，请重新读取');}catch(error){if(connectionTarget===t)connectionTarget=undefined;throw error;}finally{connectionTargetWorking=false;}}
  return connect().catch(error=>{if(connectionTarget===t)connectionTarget=undefined;throw error;});
}
async function resumeConnectionTarget(loaded=true){
  const t=connectionTarget;if(!t||connectionTargetWorking)return;
  if(!account||!connectionTargetCurrent(t)){connectionTarget=undefined;notice('所选目标已过期，或页面、钱包、通道已变化；请重新选择。',true);return;}
  t.context||=flowContext();connectionTargetWorking=true;
  try{
    if(!loaded)throw Error('读取服务暂不可用，请重试核验所选目标。');
    await walletContext(t.context);
    if(t.firstoContract){const u=await Firsto.status();if(u.records.campaigns?.address?.toLowerCase()!==t.firstoContract.toLowerCase())throw Error('Firsto 采购通道已变化，请重新选择原订单。');}
    if(!connectionTargetCurrent(t))return;
    // Existing handlers re-read the order/ask and open a form/detail only.
    await handle(t.action,t.id);
    if(connectionTarget===t)connectionTarget=undefined;
  }catch(error){if(connectionTargetCurrent(t))open('钱包已连接 · 所选目标待核验','<p class="note warning">'+esc(V.friendlyError(error))+'</p><p class="muted">所选订单仍保留在本页；重新核验后才进入填写，不会自动签名或付款。</p><div class="actions">'+btn('重新核验并继续','resumeConnectionTarget')+btn('取消','cancelConnectionTarget')+'</div>');}
  finally{connectionTargetWorking=false;if(connectionTarget===t&&!connectionTargetCurrent(t))connectionTarget=undefined;}
}
async function connect(providerId){
  if(busy||walletConnecting)return;const wallets=[...announced.values()];if(!providerId&&wallets.length>1){open('选择钱包',wallets.map(w=>btn(w.info.name,'wallet',w.info.uuid,'wallet-provider')).join(''));return;}
  const choice=providerId?announced.get(providerId):wallets[0]||{provider:window.ethereum};if(!choice?.provider)throw Error('未检测到可用钱包。请在钱包内置浏览器打开 TapeFlow 官方页面，或启用官方钱包扩展；不要输入助记词或私钥。');
  walletConnecting=true;review=undefined;paintWallet();let loaded=false;try{
    const accounts=await choice.provider.request({method:'eth_requestAccounts'});C.assertRealWallet(accounts[0]);C.assertTransactionChain(chain);
    if(Number(BigInt(await choice.provider.request({method:'eth_chainId'})))!==chain)await choice.provider.request({method:'wallet_switchEthereumChain',params:[{chainId:ethers.toQuantity(chain)}]});
    await walletConnection.select(choice);if(walletState.status!=='connected')throw Error('钱包连接尚未就绪，请解锁钱包并切回 BSC');
    $('#dialog').close();loaded=await refresh();
  }catch(error){connectionTarget=undefined;throw error;}finally{walletConnecting=false;paintWallet();}
  if(connectionTarget)await resumeConnectionTarget(loaded);
}
function paintWallet(){const status=walletState.status;$('#connect').disabled=walletConnecting;$('#connect').textContent=walletConnecting?'正在连接…':account?'重新连接':status==='restoring'?'正在恢复…':status==='wrong-chain'?'切换到 BSC':'连接钱包';$('#wallet-address').textContent=account?short(account):status==='restoring'?'恢复已有连接…':status==='wrong-chain'?'请切回 BSC':status==='locked'?'请解锁 / 授权钱包':'未连接';$('#wallet-address').title=account||'';}
function walletChanged(next){
  const address=next.status==='connected'?next.address:undefined,wallet=next.wallet?.provider,changed=account!==address||selectedWallet!==wallet||walletState.chainId!==next.chainId;walletState=next;
  if(changed){++walletVersion;invalidateWallet({quiet:true,reload:false});}selectedWallet=wallet;
  if(address){account=address;if(changed||!provider){provider=new ethers.BrowserProvider(wallet,'any');signer=new ethers.JsonRpcSigner(provider,address);}}
  paintWallet();if(walletReady&&changed){render();void refresh();}
}
function invalidateWallet({quiet=false,reload=true}={}){resetCustomerQueries();activeEditor=undefined;lastFormAction=undefined;if(operationJob)operationJob.stopped=true;++generation;receiptView=undefined;dataSync.reset();++ownedTicket;++historyTicket;++tradeTicket;historyView={status:'idle'};historyFilters={series:'',days:0,page:0};tradeView={status:'idle'};tradeIdentity='';account=undefined;signer=undefined;provider=undefined;data=undefined;review=undefined;liveRows=undefined;ownedView={status:'idle'};redemptionJob=undefined;stateReceivedAt=0;loadFailure=undefined;$('#dialog').close();$('#wallet-address').textContent='请重新连接';$('#connect').textContent='连接钱包';$('#native-balance').textContent='— BNB';$('#bem-balance').textContent='— BEM';$('#wallet-address').title='';$('#native-balance').title='';$('#bem-balance').title='';if(!quiet){$('#content').innerHTML=V.emptyState('钱包状态已变化','原交易预览已作废，正在重新读取钱包。',btn('连接钱包','connect','',''));notice('钱包状态变化，原交易预览已作废。',true);}if(reload)void refresh();}
async function refresh({force=false,background=false}={}){
  if(typeof view!=='undefined'&&(['hashpool','p2p'].includes(view)||view==='my'&&myWorkspaceSection!=='assets')){render();return true;}
  if(force)++generation;
  const key=[chain,account||'',page,generation].join(':');
  const current=stateReads.get(key);if(current)return current;
  const job=readFreshState({background});
  // readFreshState advances the generation synchronously. Share only that exact context.
  const activeKey=[chain,account||'',page,generation].join(':');stateReads.set(activeKey,job);
  job.finally(()=>{if(stateReads.get(activeKey)===job)stateReads.delete(activeKey);});return job;
}
function dataSyncContext(){const net=manifest?.networks?.[chain];return net?{chain,account:account||'',walletVersion,sharesAddress:net.records?.shares?.address,exchangeAddress:C.exchangeRecord(net)?.address}:null;}
function canSyncData(afterOperation){if(typeof view!=='undefined'&&(['hashpool','p2p'].includes(view)||view==='my'&&myWorkspaceSection!=='assets'))return false;if(!walletReady||busy||document.visibilityState==='hidden'||document.activeElement?.closest?.('#content input, #content select, #content textarea'))return false;if(afterOperation)return true;return (data?.ready||!!loadFailure)&&!review&&!$('#dialog')?.open&&!['deploy','admin','activity'].includes(view)&&!['loading','indexing'].includes(historyView.status)&&!['loading','indexing'].includes(tradeView.status)&&ownedView.status!=='loading'&&!ownedView.autoSearching&&!Object.values(customerQueries).some(q=>q.status==='reading');}
function refreshDerivedData(_context,{targetBlock=0,force=false}={}){
  for(const kind of ['series','orders','tasks']){const q=customerQueries[kind];if(force||targetBlock>0||!q.updatedAt||Date.now()-q.updatedAt>60000)customerQueries[kind]={...q,status:q.paused&&!force&&!targetBlock?'partial':'idle',running:false,ticket:++customerQuerySerial};}
  ++ownedTicket;++historyTicket;++tradeTicket;ownedNeedsReset=true;ownedView=ownedView.result?{status:'idle',result:ownedView.result,updating:true}:{status:'idle'};historyView={status:'idle'};tradeView={status:'idle'};
  render();if(view==='my'&&myWorkspaceSection==='assets'&&assetTab==='whole'&&account)void loadOwned(true);
}
function syncConfirmedData(context,block){if(dataSync.confirmed(context,block)){++generation;stateReceivedAt=0;}}
function restoreReceiptView(){if(!receiptView?.html||!receiptView.context||receiptView.context.chain!==chain||receiptView.context.account?.toLowerCase()!==account?.toLowerCase()||receiptView.context.walletVersion!==undefined&&receiptView.context.walletVersion!==walletVersion)return;if(!$('#recent-tx-result'))$('#content').insertAdjacentHTML('afterbegin',receiptView.html);}
function paintReadStatus(){const node=$('#read-status');if(node){const pending=['waiting','reading','retrying'].includes(syncStatus.phase)&&syncStatus.targetBlock>0,unavailable=['stale','retrying'].includes(syncStatus.phase);node.hidden=!stateUpdating&&!pending&&!unavailable;node.classList.toggle('is-updating',stateUpdating||pending);node.textContent=pending?(unavailable?'交易已确认，数据读取暂不可用，正在自动重试…':'交易已确认，正在同步最新余额、份额和挂单…'):unavailable?'数据更新暂时受阻，将自动重试；当前保留上次已核验数据。':data?.ready?'正在后台更新链上数据…':'正在读取链上数据…';}}
async function readFreshState({background=false}={}){
  const ticket=++generation,requestedChain=chain,requestedAccount=account,requestedPage=page;
  stateUpdating=true;paintReadStatus();paintPrices();
  try{
  const [next,gate,nextManifest,nextArtifacts]=await Promise.all([api(`/api/state?chain=${chain}&page=${page}${account?'&address='+account:''}`),api('/api/build-status'),api('/api/manifest'),api('/api/artifacts')]);if(ticket!==generation||chain!==requestedChain||account!==requestedAccount||page!==requestedPage)return;
  if(background&&!canSyncData(syncStatus.targetBlock>0))return;
  C.assertIssuedState(next,nextManifest,requestedChain);
  const selected=C.exchangeRecord(nextManifest.networks[chain]);if(next.ready&&((selected?.address||'').toLowerCase()!==(next.contracts?.exchange||'').toLowerCase()||!nextArtifacts[selected?.name]||(nextManifest.networks[chain].records.campaigns?.address||'').toLowerCase()!==(next.contracts?.campaigns||'').toLowerCase()))throw Error('本地结算配置正在切换，请重新读取；不能混用新旧市场编号');
  if(data?.ready&&next.ready&&data.index?.page===next.index?.page&&data.contracts?.shares===next.contracts?.shares&&data.contracts?.exchange===next.contracts?.exchange&&next.index.block<data.index.block)throw Error('读取节点的安全区块落后，保留较新的已核验数据并重试');
  manifest=nextManifest;artifacts=nextArtifacts;data=next;stateReceivedAt=Date.now();buildGate=gate;loadFailure=undefined;$('#brand-name').textContent=chain===196?'TapeFlow X':'TapeFlow';$('#chain-name').textContent=protocol().name+' 主网';$('#chain-note').textContent=`真实资产 · ${protocol().nativeSymbol} Gas`;
  paintWallet();$('#native-balance').textContent=account&&data.balance!==undefined?V.compactUnits(data.balance,18)+' '+protocol().nativeSymbol:'— '+protocol().nativeSymbol;$('#bem-balance').textContent=account&&data.bemBalance!==undefined?V.compactUnits(data.bemBalance,8)+' BEM':'— BEM';$('#native-balance').title=account&&data.balance!==undefined?amount(data.balance)+' '+protocol().nativeSymbol:'余额暂不可读';$('#bem-balance').title=account&&data.bemBalance!==undefined?amount(data.bemBalance,protocol().bem)+' BEM':'余额暂不可读';render();
  if(!background&&view==='my'&&myWorkspaceSection==='assets'&&assetTab==='whole'&&account&&ownedView.status==='idle')loadOwned(ownedNeedsReset);
  if(view==='market')void loadLowestForPage();
  if(view==='campaigns')void Firsto.paintCampaigns();
  return true;
  }catch(error){
    if(ticket!==generation||chain!==requestedChain||account!==requestedAccount||page!==requestedPage)return false;
    if(background)return false;
    error.stage='state-read';loadFailure=error;data=undefined;review=undefined;
    $('#native-balance').textContent='— '+protocol().nativeSymbol;$('#bem-balance').textContent='— BEM';$('#native-balance').title='';$('#bem-balance').title='';
    if(!busy)$('#dialog').close();render();return false;
  }finally{if(ticket===generation){stateUpdating=false;paintReadStatus();}}
}
function readFailureMarkup(error=loadFailure){
  const message=C.loadFailureMessage(error,manifest,chain);
  const pending=pendingReceipt();
  return `<section class="card mainnet-read-failure"><span class="tag orange">数据暂不可用 · 不代表交易失败</span><h2>${esc(message.title)}</h2><p>${esc(message.summary)}</p>${V.details('查看读取详情','<p class="muted">'+esc(message.detail)+'</p>')}<div class="note warning">${esc(message.warning)}</div><div class="actions">${btn('重新读取','refresh','','')}${MinerReceiptFlow.unresolved(pending,chain,account)?btn('核验已提交交易','checkReceipt',pending.hash):''}${manifest&&isManagement()?btn('查看已登记部署','gotoDeploy')+btn('导出部署记录','export'):''}</div></section>`;
}

// Customer workspace navigation owns presentation lifecycle, never transaction state.
let myWorkspaceSection='assets',workspaceActive=null;
const workspaceSections=[['assets','矿机与份额'],['power','算力管理']];
function workspaceTabs(){return '<nav class="wl-tabs" aria-label="我的矿机分类">'+workspaceSections.map(([id,label])=>'<button type="button" data-miner-workspace="'+id+'" aria-current="'+(myWorkspaceSection===id?'page':'false')+'" class="'+(myWorkspaceSection===id?'selected':'')+'">'+label+'</button>').join('')+'</nav>';}
function workspaceSyncTabs(){
 const host=workspaceActive?.host,disabled=busy||host?.getAttribute('aria-busy')==='true'||!!host?.querySelector('dialog[open]');
 for(const button of document.querySelectorAll('[data-miner-workspace]'))if(button.disabled!==!!disabled)button.disabled=!!disabled;
}
function workspaceDispose(){const active=workspaceActive;workspaceActive=null;active?.observer?.disconnect();if(active)for(const app of active.apps)app?.dispose?.();workspaceSyncTabs();}
function workspacePage(){
 const area=view==='hashpool'?'spot':view==='p2p'?'p2p':view==='my'&&myWorkspaceSection!=='assets'?myWorkspaceSection:null;
 if(!area){workspaceDispose();return false;}
 const key=[view,area,chain,String(account||'').toLowerCase(),walletVersion].join(':');
 if(workspaceActive?.key===key&&workspaceActive.wallet===selectedWallet&&workspaceActive.host.isConnected){workspaceSyncTabs();return true;}
 workspaceDispose();
 const postUI=(url,input)=>api(url,{method:'POST',headers:{'content-type':'application/json','x-local-csrf':session.csrf},body:JSON.stringify(input)}),checkWalletUI=()=>walletContext();
 const oldPending=()=>!!operationJob||!!pendingOperation(),transferPending=()=>!!globalThis.HashpoolTransferCore?.active(localStorage,account);
 const legacyContext=()=>({chain,account,walletVersion,wallet:selectedWallet,hasOldPending:oldPending()||transferPending()||!!(typeof HashpoolSpotCore==='object'&&HashpoolSpotCore.pending(localStorage,account)&&HashpoolSpotCore.pending(localStorage,account).phase!=='wallet-rejected')});
 const spotContext=()=>({chain,account,walletVersion,wallet:selectedWallet,hasOldPending:oldPending()||transferPending()});
 const transferContext=()=>({chain,account,walletVersion,wallet:selectedWallet,hasOldPending:oldPending()});
 const content=$('#content');
 if(area==='spot')content.innerHTML='<header class="wl-trade-head"><h1><span class="coin-logo coin-logo-h" aria-hidden="true"></span>算力交易</h1><p>选择交易对，买卖 H 算力。</p></header><section id="workspace-spot-root"></section>';
 else content.innerHTML=(view==='my'?workspaceTabs():'')+'<section id="hashpool-root"></section>';
 const host=content.querySelector(area==='spot'?'#workspace-spot-root':'#hashpool-root'),apps=[];
 const active=workspaceActive={key,wallet:selectedWallet,host,apps};
 try{
  if(area==='spot'){
   if(typeof HashpoolSpotUI!=='object')throw Error('交易模块暂未加载，请刷新页面。');
   apps.push(HashpoolSpotUI.mount(host,{api,post:postUI,context:spotContext,checkWallet:checkWalletUI}));
  }else{
   if(typeof HashpoolNextUI!=='object')throw Error('资产模块暂未加载，请刷新页面。');
   apps.push(HashpoolNextUI.mount(host,{page:area==='p2p'?'p2p':'assets',initialTab:'inventory',api,post:postUI,context:legacyContext,checkWallet:checkWalletUI}));
   if(area!=='p2p'&&typeof HashpoolTransferUI==='object')apps.push(HashpoolTransferUI.mount(host,{context:transferContext,checkWallet:checkWalletUI}));
  }
  if(view==='my'){
   active.observer=new MutationObserver(()=>{if(workspaceActive===active&&host.isConnected)workspaceSyncTabs();});
   active.observer.observe(host,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-busy','open']});workspaceSyncTabs();
  }
 }catch(error){workspaceDispose();host.textContent=error.message;}
 return true;
}
document.addEventListener('click',event=>{
 const convert=event.target.closest('[data-power-convert]');
 if(convert){
  myWorkspaceSection='power';
  if(view==='my'){event.preventDefault();workspaceDispose();render();}
  return;
 }
 const button=event.target.closest('[data-miner-workspace]');
 if(!button||button.disabled||view!=='my'||!workspaceSections.some(([id])=>id===button.dataset.minerWorkspace))return;
 const host=workspaceActive?.host;
 if(busy||host?.getAttribute('aria-busy')==='true'||host?.querySelector('dialog[open]'))return;
 if(myWorkspaceSection===button.dataset.minerWorkspace)return;
 if(myWorkspaceSection==='assets'){
  ++ownedTicket;ownedView=ownedView.result?{...ownedView,status:'ready',autoSearching:false}:{status:'idle'};
 }
 myWorkspaceSection=button.dataset.minerWorkspace;render();
 if(myWorkspaceSection==='assets'){
  if(!data||loadFailure)void refresh();
  else if(assetTab==='whole'&&account&&(ownedView.status==='idle'||ownedView.status!=='loading'&&(!ownedView.result?.complete||ownedView.result?.detailsPending)))void loadOwned();
 }
});

function render(){
  try{
  view=TapeFlowUI.route(view,isManagement());
  document.body.classList?.toggle('hashpool-page',['hashpool','p2p'].includes(view)||view==='my'&&myWorkspaceSection!=='assets');
  const title={market:'份额交易',campaigns:'拼单广场',my:'我的矿机',hashpool:'算力交易',p2p:'P2P 借贷',deploy:'部署与版本',admin:'权限与应急',activity:'交易记录',earnings:'BEM 收益记录',trades:'份额交易查询'};$('#page-title').textContent=title[view]||title.market;
  document.querySelectorAll('nav a').forEach(x=>{const active=x.hash==='#'+view;x.classList.toggle('active',active);if(active)x.setAttribute('aria-current','page');else x.removeAttribute('aria-current');});
  paintReadStatus();
  if(workspacePage())return;
  if(view==='activity'){$('#content').innerHTML=activityMarkup();return;}
  if(view==='trades'){syncTradeContext();$('#content').innerHTML=ShareTradeView.page(tradeView,tradeContext());if(tradeView.status==='idle')void loadTrades();return;}
  if(view==='earnings'){$('#content').innerHTML=H.page(historyView,incomeContext());if(account&&historyView.status==='idle')loadBemHistory();return;}
  if(loadFailure&&view!=='deploy'){$('#content').innerHTML=readFailureMarkup();return;}
  if(view==='deploy'){
    $('#content').innerHTML=(loadFailure?readFailureMarkup():'')+deployMarkup();$('.deploy-review').insertAdjacentHTML('beforeend',row('有限拼单执行钱包',manifest.policy.executor));
    if(chain===56&&manifest.networks[chain].records.exchange){$('#content').insertAdjacentHTML('afterbegin',D.card(D.read(localStorage),!!account,manifest.networks[chain].release==='issued-market-v3'));if(manifest.networks[chain].release!=='issued-market-v3')$('#content').insertAdjacentHTML('beforeend','<details class="card upgrade-history"><summary>历史版本：成交款与手续费直接到账</summary><p class="muted">这里只查看历史部署；本次升级请使用上方新版升级向导。</p>'+btn('查看历史直接到账版本','exchangeUpgrade','','secondary',!account)+'</details>');}
    $('#preflight-result').insertAdjacentHTML('beforebegin',`<div class="note ${buildGate?.ok?'':'warning'}">${esc(buildGate?.reason||'本版本验证未完成')} ${buildGate?.ok?'已通过 '+buildGate.passed+' 项隔离测试；不是主网上线验收。':''}</div>`);
    if(!buildGate?.ok||loadFailure)document.querySelectorAll('[data-action="deploy"]').forEach(x=>x.disabled=true);return;
  }
  if(!data){$('#content').innerHTML=V.loadingState('正在加载'+(title[view]||title.market));return;}
  if(!data.ready){$('#content').innerHTML=isManagement()?`<section class="card"><h1>此链的合伙合约尚未部署完成</h1>${row('待完成步骤',data.missing?.join('、')||'读取中')}${btn('查看部署步骤','gotoDeploy','','')}</section>`:V.emptyState('市场正在准备中','当前暂不接受交易，请稍后再来。',btn('重新读取','refresh'));return;}
  const my=(view==='my'&&!isManagement()?customerSeries():data.series).filter(s=>s.held&&!s.redeemed);let html='';
  if(view==='my'){
    html=workspaceTabs()+myMarkup(my);
  }
  if(view==='market')html=marketMarkup();
  if(view==='campaigns')html=campaignsMarkup();
  if(view==='admin')html=adminMarkup()+`<section class="card"><h3>收益恢复与有限执行</h3><p class="muted">矿机迁移与 BEM 恢复是独立步骤。执行钱包不能转移矿机。</p>${row('已配置执行钱包',manifest.policy.executor)}<div class="actions">${btn('恢复旧金库 BEM','oldBem')}${btn('补回应急期间 BEM','emergencyBem')}${btn('读取采购 / 退款待办','executionPlan')}</div><div class="note warning">自动签名服务尚未接通。这里先读取无签名计划，再由当前授权钱包逐笔确认；不会假装已经后台执行。</div></section>`;if(view==='activity')html=activityMarkup();
  if(view==='market'&&data.exchangeMode==='direct')html=html.replace('价款进入交易合约，卖家可提取成交款，不混入挖矿收益。','卖方净款和平台手续费优先直接到账，转账失败才保留待提取款；不混入挖矿收益。');
  if(view==='market'&&isManagement()&&data.index.ordersHasMore)html+=btn('下一页历史挂单','nextPage');
  if(view==='market'&&isManagement()&&page>0)html+=btn('上一页','previousPage');
  const waiting=pendingReceipt();if(MinerReceiptFlow.unresolved(waiting,chain,account))html='<div class="note warning">有一笔已提交交易尚未核验；先查原回执，不要重签。'+btn('只读核验原交易','checkReceipt',waiting.hash)+ '</div>'+html;
  $('#content').innerHTML=html+`<details class="read-proof"><summary>数据范围与更新说明</summary><div class="note">第 ${page+1} 页 · 已核验至区块 ${data.index.block}（12 个确认），${view==='campaigns'?'拼单每页合并原市场最多 40 条及 Firsto 最多 20 条。':'每页最多读取 40 条记录。'}未显示不表示全部资产为零。交易确认后自动同步；刚完成的操作可能稍后出现在列表。</div></details>`;
  }finally{if(view==='my'&&myWorkspaceSection==='assets'&&!$('#content').querySelector('[data-miner-workspace]'))$('#content').insertAdjacentHTML('afterbegin',workspaceTabs());workspaceSyncTabs();restoreReceiptView();TapeFlowUI.enhance($('#content'));paintOperationStatus();if(!isManagement()&&data?.ready){if(view==='campaigns')void Firsto.paintCampaigns();if(view==='market'&&customerQuery('orders').status==='idle'&&(!marketMine||account))void loadCustomerQuery('orders');if(view==='my'&&myWorkspaceSection==='assets'&&assetTab==='shares'&&account&&customerQuery('series').status==='idle')void loadCustomerQuery('series');if(account&&(view==='campaigns'||view==='my'&&myWorkspaceSection==='assets')&&customerQuery('tasks').status==='idle')void loadCustomerQuery('tasks');}}
}
function deployMarkup(){const p=manifest.policy,n=manifest.networks[chain],steps=C.plan(chain,manifest);let blocked=false;
  return `<section class="card"><div class="eyebrow">真实 BSC 主网 · 网站未发布</div><h1>${esc(protocol().name)} 矿机合伙部署</h1><p class="muted">${steps.filter(x=>!x.method).length} 笔创建交易 + ${steps.filter(x=>x.method).length} 笔配置交易。MinerShares 还会内部创建不可变凭证元数据合约。每一步独立核验回执，可恢复，不自动重复部署。</p><div class="deploy-review">${row('管理 / 固定应急发起地址',p.platform)}${row('固定应急核对确认地址',p.emergencyApprover)}${row('撤离接收地址','由发起人逐笔指定，核对方确认后转移')}${row('服务费收款地址',p.treasury)}${row('首售 / 成功拼单服务费','1%（成功拼单不重复收首售费）')}${row('二级服务费','买方 0.5% + 卖方 0.5%')}${row('费用可调整','未开启；合约没有管理员调费接口')}${row('结算币种',protocol().nativeSymbol+' / BEM')}</div><div class="note warning">两个应急操作地址固定且不可替换。先发起，第二地址核对同一提案并执行；单独一方不能应急转移。撤到普通钱包后，该钱包可自行转走矿机，不宣称恢复钱包仍是双签金库。部署消耗真实 ${protocol().nativeSymbol}。</div><div class="actions">${btn('只读核验协议与余额','preflight','','')}${btn('导出部署记录','export')}${btn('新增 Firsto 矿机来源','firstoDeploy')}${btn('升级：一笔创建并认购','atomicDeploy')}</div><div id="preflight-result"></div>${steps.map((s,i)=>{const done=s.method?n.configuration[s.key]:n.records[s.key],disabled=blocked||!account; if(!done)blocked=true;return `<div class="deploy-step"><span class="deploy-number">${i+1}</span><div><strong>${esc(s.method?s.method:s.name)}</strong><p>${done?'已核验 '+(done.address||done.hash):'尚未确认 · 不会自动创建'}</p></div>${btn(done?'已登记':'预览费用 / 部署','deploy',s.key,done?'secondary':'',!!done||disabled)}</div>`;}).join('')}</section><div class="note">当前仅启用 BSC，X Layer 延后。真实小额入库、成交、收益分发及失败退款仍须逐项验收；创建成功不等于全部商业化验收完成。</div>`;
}
const viewContext=()=>({chain,account,protocol:protocol(),sharesAddress:data?.contracts?.shares,paused:data?.paused,timestamp:data?.timestamp,amount,symbol});
function orderMarkup(o){return V.orderCard(o,{...viewContext(),price:P.classify(o,prices.state(o.series,o.asset),lowestContext()||{})});}
function lowestContext(){return data?.ready&&chain===56?{chain,account,protocol:protocol(),exchangeAddress:data.contracts.exchange,sharesAddress:data.contracts.shares,block:data.index.block,generation}:null;}
async function loadLowestForPage(){
  if(!lowestContext())return;const source=data,groups=[...new Map(marketOrders().filter(o=>o.available>0).map(o=>[P.key(o.series,o.asset),o])).values()].slice(0,12);let next=0;
  await Promise.all(Array.from({length:Math.min(2,groups.length)},async()=>{while(next<groups.length&&source===data&&view==='market'){const o=groups[next++];await prices.load(o.series,o.asset,4);}}));
}
function paintPrices(){
  if(!lowestContext())return;
  for(const node of document.querySelectorAll('[data-price-order]')){
    const series=Number(node.dataset.priceSeries),asset=node.dataset.priceAsset,g=prices.state(series,asset),o=(g?.result?.rows||[]).find(o=>o.id===Number(node.dataset.priceOrder))||marketOrders().find(o=>o.id===Number(node.dataset.priceOrder));
    if(o)node.innerHTML=V.lowestHint(o,{...viewContext(),price:P.classify(o,g,lowestContext())});
  }
  paintLowestPanel();
}
function paintLowestPanel(){
  const host=$('#lowest-panel');if(!host||!$('#dialog').open||!lowestContext())return;
  const series=Number(host.dataset.series),asset=host.dataset.asset,g=prices.state(series,asset),id=series+':'+asset;
  const explanation='<p class="muted">同一矿机、同一币种，仅比较每份挂牌价，不含手续费和 Gas。</p>';
  if(!g||g.status==='loading'){host.innerHTML='<div class="note" role="status">正在核对同机挂牌价…'+(g?.result?' 已核对 '+g.result.scanned+' / '+g.result.totalOrders+' 条挂单。':'')+'</div>'+explanation;return;}
  if(g.status==='error'||g.status==='expired'){host.innerHTML='<div class="note warning">'+esc(g.status==='expired'?'比较结果需要更新，请重新读取。':'同机挂牌价暂不可读，未标记最低价。')+'</div>'+explanation+btn('重新读取','lowestRefresh',id);return;}
  const r=g.result;if(!r)return;
  if(!r.complete){host.innerHTML='<div class="note" role="status">已核对 '+r.scanned+' / '+r.totalOrders+' 条挂单，尚未查全，不标记最低价。</div>'+explanation+btn('继续查找','lowestContinue',id);return;}
  const name=V.minerName(r.identity.collection,protocol())+' #'+r.identity.tokenId;$('#dialog-title').textContent='同机在售最低价 · '+name;$('#dialog').classList.add('wide-dialog');
  host.innerHTML='<div class="same-market-summary">'+row('矿机',name)+row('计价币种',symbol(asset))+(r.minimum===null?'':row('最低每份挂牌价',amount(r.minimum,asset)+' '+symbol(asset)))+'</div>'+explanation+'<div class="grid">'+(r.rows.slice(0,20).map(orderMarkup).join('')||empty('当前确认区块没有有效的同机同币种挂单'))+'</div><p class="muted">'+(r.rows.length>20?'已按挂牌价从低到高展示前 20 条，共 '+r.rows.length+' 条。':'')+'仅比较当前份额市场；不跨币种换算，不包含其他市场。确认区块 '+r.block+'，购买前会重新核验。</p>';
  V.decorateCurrencies(host);
}
async function showLowest(id,refreshSnapshot=false){
  const [raw,asset,...extra]=String(id).split(':'),series=Number(raw);if(extra.length||!/^\d+$/.test(raw)||!Number.isSafeInteger(series)||series<1||series>1000000||!ethers.isAddress(asset)||![ethers.ZeroAddress,protocol().bem].some(a=>a.toLowerCase()===asset.toLowerCase()))throw Error('同机价格查询条件无效');
  if(!lowestContext())throw Error('请先读取当前市场');const ctx={chain,account};
  const identity=seriesById(series)||marketOrders().find(o=>o.series===series),name=identity?V.minerName(identity.collection,protocol())+' #'+identity.tokenId:'矿机份额';
  open('同机在售最低价 · '+name,'<div id="lowest-panel" data-series="'+series+'" data-asset="'+esc(asset)+'"><div class="note" role="status">正在读取同机挂牌价…</div></div>');const host=$('#lowest-panel');
  if(refreshSnapshot||Date.now()-stateReceivedAt>30000){if(!await refresh())return;}
  if(chain!==ctx.chain||account!==ctx.account||host!==$('#lowest-panel')||!$('#dialog').open)return;
  await prices.load(series,asset,8);if(host===$('#lowest-panel'))paintPrices();
}
function campaignMarkup(p){return V.campaignCard(p,viewContext());}
function myMarkup(my){
  const query=!isManagement()?customerQuery('series'):null,rows=!isManagement()?customerSeries():data.series,context={...viewContext(),...(query?.result?{timestamp:query.result.timestamp,paused:query.result.paused,portfolioLabel:query.result.complete?'全部已核验':'已查到'}:{})},heading='<div class="page-heading assets-heading"><div><div class="eyebrow">MY MINERS</div><h1>我的矿机</h1><p class="muted">'+(assetTab==='whole'?'管理钱包内整机，收取实际到账的 BEM。':'按份持有，收取实际到账的 BEM。')+'</p></div><div class="actions">'+btn('收益记录','bemHistory','','secondary')+btn('存入并拆分','lock','','secondary',!account)+(assetTab==='shares'?btn('一键收取 BEM','batch','','',!my.some(s=>!s.quarantined&&BigInt(s.expected)>0n)||data.paused):'')+'</div></div>'+V.assetTabs(assetTab)+(tasksMarkup()||'<div id="customer-tasks"></div>');
  if(assetTab==='whole')return heading+V.wholePortfolio(ownedView,context)+V.ownedPanel(ownedView,context);
  const disconnectedOverview='<div class="portfolio-stats portfolio-overview is-disconnected"><section class="holdings-stat"><div><span>持有份额</span><strong>— <small>份</small></strong></div><div><span>来自</span><strong>— <small>台矿机</small></strong></div></section><section class="yield-stat"><span>我预计可收 <small class="portfolio-scope">未连接钱包</small></span><strong>— <small>BEM</small></strong></section><section class="distribution-stat"><span>连接钱包后读取真实持仓与可收 BEM</span></section></div>';
  let html=heading+(account&&!isManagement()?queryProgress('series'):'')+(account?V.portfolio(rows,context):!isManagement()?disconnectedOverview:'')+'<div class="grid my-assets-grid">'+(my.map(s=>V.shareCard(s,context)).join('')||V.emptyState(account?(query?.status==='error'?'份额读取暂时中断':query&&!query.result?.complete?'正在查找你的矿机份额':'暂无矿机份额'):'连接钱包查看我的份额',account?(query?.status==='error'?'已核验结果保留；请使用上方“重试读取”，未读完不代表没有份额。':'钱包内的完整矿机在“整机”里；未读完时会继续查找更早的份额。'):'购买、拼单或存入整机拆分后，份额会在这里显示。',account?btn('查看我的整机','assetTab','whole'):btn('连接钱包','connect','','')))+'</div>';
  const debts=rows.filter(s=>BigInt(s.debt)>0n&&!s.held);if(debts.length)html+='<section class="note warning"><h3>以前的收益还有待到账款项</h3>'+debts.map(s=>row(V.certificateName(s.tokenId),amount(s.debt,protocol().bem)+' BEM')+btn('重试到账','retry',s.id)).join('')+'</section>';
  if(isManagement()){if(data.index.hasMore)html+=btn('下一页历史凭证','nextPage');if(page>0)html+=btn('上一页','previousPage');}return html;
}
function marketOrders(){return !isManagement()?customerQuery('orders').result?.rows||[]:data.orders;}
function marketCards(){
  if(marketMine&&!account)return V.emptyState('连接钱包查看我的挂单','仅显示当前钱包作为卖方的挂单。',btn('连接钱包','connect','',''));
  const q=!isManagement()?customerQuery('orders'):null;if(q&&!q.result)return q.status==='error'?V.emptyState('在售份额尚未读完','读取暂时中断，请使用上方“重试读取”；这不表示市场没有订单。'):q.status==='partial'?V.emptyState('查找已暂停','尚未确认全部记录，可使用上方“继续查找”。'):V.loadingState('正在查找全部在售份额…');
  const orders=marketOrders().filter(o=>o.available>0&&(!marketMine||o.seller.toLowerCase()===account?.toLowerCase())&&(marketAsset==='all'||o.asset.toLowerCase()===(marketAsset==='native'?ethers.ZeroAddress:protocol().bem).toLowerCase())&&(!marketQuery||(V.minerName(o.collection,protocol())+' #'+(o.tokenId||'')+' 凭证 #'+o.series).toLowerCase().includes(marketQuery.trim().replace(/^#/,'').toLowerCase()))),limit=q?.limit||18;
  return orders.slice(0,limit).map(orderMarkup).join('')+(orders.length>limit?'<div class="actions">'+btn('显示更多在售份额','customerOrdersMore')+'</div>':'')||(q&&q.status==='error'?V.emptyState('暂未确认符合条件的在售份额','读取已中断，上次结果仍保留；重试读取后再确认。'):q&&!q.result?.complete?(q.status==='partial'?V.emptyState('查找已暂停','尚未读完全部记录，可继续查找。'):V.loadingState('正在继续查找更早的挂单…')):V.emptyState(marketMine?'暂无我的在售挂单':marketQuery||marketAsset!=='all'?'没有符合条件的在售挂单':'当前暂无在售份额','可以挑选整机发起拼单，也可以稍后再来看看。',btn('挑选整机 / 发起拼单','live','','')));
}
function marketMarkup(){return '<section class="page-intro market-intro"><div><span class="intro-label">按份持有 · 实际产出</span><h1>份额交易</h1><p class="intro-subtitle">从一份开始，合伙一台矿机。</p><p class="intro-description">自由买卖份额，收取实际到账的 BEM。集齐全部份额，可赎回整机。</p></div><div class="actions market-entry-actions">'+btn('发起拼单','live','','')+btn('已有矿机拆分份额','lock','','secondary',!account)+'</div></section><details class="journey-guide"><summary>三步了解份额交易</summary>'+V.steps(['选择矿机份额','核对费用并付款','查看份额 / 收取 BEM'])+'</details><div class="toolbar"><div class="tabs" role="group" aria-label="筛选成交币种">'+[['all','全部'],['native','BNB'],['bem','BEM']].map(([id,label])=>'<button type="button" data-action="marketAsset" data-id="'+id+'" aria-pressed="'+(marketAsset===id)+'" class="'+(marketAsset===id?'selected':'')+'">'+label+'</button>').join('')+'</div><button type="button" class="btn secondary market-mine '+(marketMine?'selected':'')+'" data-action="marketMine" aria-pressed="'+marketMine+'">我的挂单</button>'+btn('交易查询','tradeQuery')+'<label class="form-field market-search"><span class="sr-only">搜索全部在售矿机号或凭证号</span><input id="market-query" type="search" placeholder="搜索矿机号 / 凭证号" maxlength="40" value="'+esc(marketQuery)+'" autocomplete="off"></label></div>'+(marketMine?'<p class="muted">当前钱包作为卖方的在售挂单；自动核验全部编号范围。'+'</p>':'')+'<div id="market-query-status">'+(!isManagement()?queryProgress('orders'):'')+'</div><div id="market-list" class="grid">'+marketCards()+'</div>'+V.details('交易规则与费用','<p>首售卖方收取 1%；二级买方额外付 0.5%、卖方扣 0.5%，转赠后出售按二级。每笔挂单选择 BNB 或 BEM，不自动兑换，Gas 用 BNB。</p><p>'+(data.exchangeMode==='direct'?'正常成交的卖方净款与平台费用直接转入对应钱包；转账失败的款项保留给原收款人重试。':'成交款需卖方自行提取。')+'未收取收益随份额流转，不保证日产或币价。</p>');}
function campaignsMarkup(){return '<section class="page-intro campaign-intro"><div><span class="intro-label">一起买 · 按份持有</span><h1>拼单广场</h1><p class="intro-subtitle">一起买，按份持有。</p><p class="intro-description">公开募集，或分享链接邀请朋友。买入成功后，链上份额归你持有。</p></div><div class="actions">'+btn('发起拼单','live','','')+'</div></section><details class="journey-guide"><summary>三步了解矿机拼单</summary>'+V.steps(['挑选整机并分享','朋友认购 / 募集满额','买入并发行份额'])+'</details><div class="toolbar"><div class="tabs campaign-tabs" role="group" aria-label="筛选本页拼单">'+[['all','进行中'],['mine','我参与的'],['created','我发起的'],['ended','已结束']].map(([id,label])=>'<button type="button" data-action="campaignFilter" data-id="'+id+'" aria-pressed="'+(campaignFilter===id)+'" class="'+(campaignFilter===id?'selected':'')+'">'+label+'</button>').join('')+'</div>'+btn('刷新进度','refresh')+'</div>'+(tasksMarkup()||'<div id="customer-tasks"></div>')+'<section id="campaign-feed">'+(data.campaigns.length?CampaignStart.feed(data.campaigns,[],{account,campaignFilter,protocol:protocol(),timestamp:data.timestamp,readState:'loading'}):V.loadingState('正在读取拼单…'))+'</section>'+V.details('采购、退款与手续费','<p>两个采购来源统一显示，详情和分享链接仍绑定各自实际合约。整机采购按 BNB 原报价募集；TapeFlow 只对矿机原价收 1%，Firsto 原订单费用另列。成功拼单不再重复收首售费。</p><p>失败时本金及预付成功费退原付款地址，退款 Gas 由发起人承担。当前没有自动签名执行服务，进入退款不代表款项已经到账。</p>');}
async function loadOwned(reset=false){
  if(view==='my'&&myWorkspaceSection!=='assets'||!account||chain!==56||!reset&&(ownedView.status==='loading'||ownedView.autoSearching))return;const context=viewContext(),ticket=++ownedTicket;let previous;try{if(ownedView.result)previous=V.ownedResponse(ownedView.result,context);}catch{}ownedView={status:'loading',result:previous,updating:!!previous};if(view==='my')render();
  let restart=reset||ownedNeedsReset;const minimum=Math.max(data?.index?.block||0,syncStatus.targetBlock||0);
  try{
    for(let round=0;round<32;round++){
      if(view==='my'&&myWorkspaceSection!=='assets')return;
      const result=await api('/api/owned-miners?chain='+context.chain+'&address='+context.account+'&reset='+(restart?1:0)+'&kind=progressive');
      if(ticket!==ownedTicket||chain!==context.chain||account!==context.account||view==='my'&&myWorkspaceSection!=='assets')return;
      V.ownedResponse(result,context);
      if(result.block<minimum){restart=true;await new Promise(resolve=>setTimeout(resolve,1000));continue;}restart=false;ownedNeedsReset=false;
      const more=!result.complete&&!result.exhausted||result.detailsPending===true;
      ownedView={status:'ready',result,autoSearching:more&&round<31};if(view==='my')render();
      if(!more||view!=='my'||myWorkspaceSection!=='assets'||assetTab!=='whole')break;
      await new Promise(resolve=>setTimeout(resolve,150));
      if(ticket!==ownedTicket||chain!==context.chain||account!==context.account||view!=='my'||myWorkspaceSection!=='assets'||assetTab!=='whole')return;
    }
    if(ticket===ownedTicket&&ownedView.status==='loading')throw Error('整机数据尚未追上已确认区块，将在后台继续更新。');
  }catch(error){
    if(ticket!==ownedTicket||chain!==context.chain||account!==context.account||view==='my'&&myWorkspaceSection!=='assets')return;
    ownedView=ownedView.result?{...ownedView,status:'ready',autoSearching:false,error:V.friendlyError(error)}:{status:'error',error:V.friendlyError(error)};
    if(view==='my')render();
  }
}
async function claimWhole(id){
  if(busy||wholePreparing)return;wholePreparing=true;
  try{
    await walletContext();C.assertTransactionChain(chain);if(chain!==56)throw Error('整机领取仅启用 BSC');
    const [collection,tokenId,...extra]=String(id).split(':'),p=protocol();
    if(extra.length||!ethers.isAddress(collection)||![p.tapeOut,p.behemoth].some(a=>a.toLowerCase()===collection.toLowerCase())||!/^(?:0|[1-9][0-9]{0,19})$/.test(tokenId)||BigInt(tokenId)>=(1n<<64n))throw Error('矿机编号或合约未核验');
    const key=ethers.solidityPackedKeccak256(['address','uint256'],[collection,tokenId]),claimData=new ethers.Interface(Whole.abi).encodeFunctionData('claim',[key]),ctx={chain,account,protocol:p,collection,tokenId,key,claimData};
    const read=async()=>{const q=await api('/api/whole-miner-quote?chain='+ctx.chain+'&address='+ctx.account+'&collection='+ctx.collection+'&tokenId='+ctx.tokenId);if(chain!==ctx.chain||account!==ctx.account)throw Error('钱包已变化，请重新选择矿机');return Whole.validateQuote(q,ctx);};
    notice('正在核对整机并准备领取，请稍候…');const quote=await read(),minerName=collection.toLowerCase()===p.tapeOut.toLowerCase()?'TapeOut':'Behemoth';
    let builds=0;return transaction('收取整机 BEM',[{build:async()=>{await walletContext();if(builds++>0)await read();return {to:p.mining,data:claimData,value:0n};},after:async()=>{++ownedTicket;ownedView={status:'idle'};}}],row('本次矿机',minerName+' #'+tokenId)+row('预计可收到（以实际到账为准）',amount(quote.pendingBem,p.bem)+' BEM')+row('BEM 收款钱包',ctx.account)+'<div class="note">无需 NFT 或 BEM 授权，只确认一笔官方领取交易。矿机留在你的钱包，BEM 直接到当前钱包；只支付 BNB Gas。</div>',{kind:'whole-harvest',collection,tokenId,minerKey:key,minerName});
  }finally{wholePreparing=false;}
}
function incomeContext(){return {chain,account,sharesAddress:manifest?.networks[chain]?.records?.shares?.address,bemAddress:protocol().bem,filters:historyFilters};}
function tradeContext(){const net=manifest?.networks[chain];return {chain,account:account||'',protocol:protocol(),sharesAddress:net?.records?.shares?.address,sources:[net?.records?.exchange,net?.exchangeUpgrade].filter(Boolean).map(r=>({address:r.address,start:r.block,name:r.name})),filters:{...tradeFilters}};}
function tradeKey(){const c=tradeContext();return JSON.stringify([c.chain,c.account,c.sharesAddress,c.sources]);}
function syncTradeContext(){const next=tradeKey();if(next!==tradeIdentity){++tradeTicket;tradeIdentity=next;tradeView={status:'idle'};tradeFilters={scope:account?'mine':'all',asset:'all',miner:'',days:0,page:0};}}
async function loadTrades(){
  syncTradeContext();const context=tradeContext(),key=tradeIdentity,ticket=++tradeTicket;
  if(!context.sharesAddress||!context.sources.length){tradeView={status:'error',error:'份额市场合约尚未登记，无法查询历史'};if(view==='trades')render();return;}
  if(tradeFilters.scope!=='all'&&!account)return;
  tradeView={status:'loading'};if(view==='trades')render();
  try{for(let round=0;round<4;round++){
    const f=context.filters,r=await api('/api/share-trades?chain='+chain+'&scope='+f.scope+'&asset='+f.asset+'&miner='+encodeURIComponent(f.miner)+'&days='+f.days+'&page='+f.page+(context.account?'&address='+context.account:''));
    if(ticket!==tradeTicket||key!==tradeKey()||view!=='trades')return;ShareTradeView.validate(r,context);tradeView={status:r.complete?'ready':'indexing',result:r};render();if(r.complete)break;
  }}catch(error){if(ticket===tradeTicket&&key===tradeKey()){tradeView={status:'error',error:V.friendlyError(error)};if(view==='trades')render();}}
}
async function loadBemHistory(resetPage=false){
  if(!account||chain!==56)return;
  if(resetPage)historyFilters={...historyFilters,page:0};
  const context=incomeContext(),filters={...historyFilters},ticket=++historyTicket;historyView={status:'loading'};if(view==='earnings')render();
  try{
    for(let round=0;round<4;round++){
      const result=await api('/api/bem-history?chain='+context.chain+'&address='+context.account+'&page='+filters.page+'&series='+encodeURIComponent(filters.series)+'&days='+filters.days);
      if(ticket!==historyTicket||chain!==context.chain||account!==context.account||view!=='earnings')return;
      H.validate(result,context);if(result.filters.page!==filters.page||result.filters.series!==filters.series||result.filters.days!==filters.days)throw Error('收益筛选条件已变化，请重新读取');
      historyView={status:result.complete?'ready':'indexing',result};render();
      if(result.complete)break;
      await new Promise(resolve=>setTimeout(resolve,150));
    }
    if(ticket===historyTicket&&historyView.status==='indexing'){historyView={...historyView,status:'ready'};render();}
  }catch(error){if(ticket!==historyTicket||chain!==context.chain||account!==context.account)return;historyView={status:'error',error:V.friendlyError(error)};if(view==='earnings')render();}
}
function creditMarkup(){
  const pendingAmount=value=>{if(typeof value!=='string'||!/^\d+$/.test(value))throw Error('待处理款项余额尚未核验，请重新读取');return BigInt(value);};
  if(!Array.isArray(data.credits)||!Array.isArray(data.legacyCredits))throw Error('待处理款项列表尚未核验，请重新读取');
  const current=data.credits.filter(x=>pendingAmount(x.amount)>0n),legacy=data.legacyCredits.filter(x=>pendingAmount(x.amount)>0n),campaign=pendingAmount(data.campaignCredit);
  if(!current.length&&!legacy.length&&campaign===0n)return '';
  const directCampaign=['MinerCampaignsV2','AtomicMinerCampaigns'].includes(manifest.networks[chain].records.campaigns?.name);
  return `<section id="pending-funds" class="card"><h3>待处理款项</h3><p class="muted">${data.exchangeMode==='direct'?'仅显示尚未送达的款项。正常成交已直接到账，无需再次提取。':'以下款项可由本人提取。'}${directCampaign?'新版拼单正常退款和预算直接到账；仅异常收款失败时显示恢复入口。':'旧版遗留款与募集结余分别从原合约提取。'}不计作矿机收益。</p>${current.map(x=>row((data.exchangeMode==='direct'?'待到账 ':'待提取 ')+symbol(x.asset),amount(x.amount,x.asset))+btn('重试收取 '+symbol(x.asset),'withdraw',x.asset)).join('')}${legacy.map(x=>row('旧版遗留款 '+symbol(x.asset),amount(x.amount,x.asset))+btn('提取旧版 '+symbol(x.asset),'legacyWithdraw',x.asset)).join('')}${campaign>0n?row(directCampaign?'拼单异常待到账':'募集结余',amount(data.campaignCredit)+' '+protocol().nativeSymbol)+btn(directCampaign?'恢复本人收款':'提取募集结余','campaignCredit'):''}</section>`;
}
function activityMarkup(){const records=JSON.parse(localStorage.getItem('miner-mainnet-receipts')||'[]').filter(x=>x.chain===chain),recovery=data?.ready&&account&&creditMarkup()?btn('查看待处理款项','pendingFunds'):'';return `<div class="page-heading"><div><h1>交易记录</h1><p class="muted">本设备发起或恢复的操作记录，不代表钱包的全部链上历史。</p></div><div class="actions">${btn('查询链上成交','tradeQuery')}${recovery}${(typeof manifest==='object'&&manifest?.networks?.[chain]?.atomicCampaignVersion)?btn('旧测试单 / 退款','atomicLegacy'):''}</div></div><div class="device-receipts">${records.map(r=>{const valid=/^0x[0-9a-f]{64}$/i.test(r.hash||''),time=Number.isFinite(Date.parse(r.time))?new Date(r.time).toLocaleString('zh-CN',{hour12:false}):'时间未记录';return `<article class="card device-receipt"><div class="device-receipt-icon" data-icon="receipt" aria-hidden="true"></div><div><h3>${esc(r.title||'钱包操作')}</h3><p class="receipt-meta">${esc(time)} · ${esc(C.assertMainnet(chain).name)}</p><p class="receipt-state">${esc(r.status||'结果待核验，请检查原交易')}</p>${valid?`<span class="receipt-hash" title="${esc(r.hash)}">${esc(short(r.hash))}</span>`:'<p class="action-hint">尚无已保存的哈希，请先检查钱包记录，不要重复提交。</p>'}</div>${valid?`<a href="${chain===56?'https://bscscan.com/tx/':'https://www.oklink.com/x-layer/tx/'}${esc(r.hash)}" target="_blank" rel="noopener noreferrer">查看交易 <span data-icon="external" aria-hidden="true"></span></a>`:''}</article>`;}).join('')||V.emptyState('还没有本设备操作记录','完成操作后，确认进度与交易详情会保存在这里。',btn('浏览份额交易市场','marketHome'))}</div>`;}
function adminMarkup(){const proposer=account?.toLowerCase()===manifest.policy.platform.toLowerCase();return `<section class="card"><h1>双地址应急审批</h1>${row('固定发起地址',manifest.policy.platform)}${row('固定核对确认地址',manifest.policy.emergencyApprover)}<div class="note warning">发起人指定接收地址并提交，核对方确认同一提案后才转移。两地址不能替换，没有单地址兜底。提案有效 24 小时，待核对时相关凭证暂时隔离；撤到普通钱包后由该钱包控制。份数和收益归属不变。</div>${btn(data.paused?'恢复业务':'暂停业务','pause','','danger',!proposer)}<div class="form-grid">${field('份额凭证编号','admin-series','1','number','min="1"')}${field('应急原因（简短 ASCII）','admin-reason','EMERGENCY')}${field('撤离接收地址（发起人指定）','admin-destination',manifest.policy.emergency)}</div><div class="actions">${btn('发起：迁移至新兼容金库','rescue','','danger',!proposer)}${btn('发起：撤离到指定地址','evacuate','','danger',!proposer)}${btn('发起：恢复矿机入库','restoreSafe','','secondary',!proposer)}${btn('接收钱包：单枚 NFT 恢复授权','approveRestoreNft')}${btn('核验并恢复业务','resume','','secondary',!proposer)}</div></section><section class="card"><div class="section-bar"><h2>应急提案</h2>${btn('按提案编号查找 / 核对','lookupEmergency')}</div><p class="muted">下方展示最近 20 个提案；更早的提案可按编号精确查询，不把列表外记录当成不存在。</p>${(data.emergencyProposals||[]).map(p=>`<div class="emergency-proposal-row">${row('提案 #'+p.id+' · 凭证 #'+p.series,emergencyAction(p.action)+' · '+emergencyStatus(p.status))}${btn('查看并核对完整内容','emergencyReview',p.id)}</div>`).join('')||empty('暂无应急提案')}</section>`;}
function emergencyAction(action){return ['迁移至新兼容金库','撤离到指定地址','恢复原矿机入库','同源权益恢复'][Number(action)]||'未知操作';}
function emergencyStatus(status){return ['不存在','等待核对','已执行','已撤销','已拒绝','已过期关闭'][Number(status)]||'未知状态';}
function emergencySummary(p){let reason;try{reason=ethers.decodeBytes32String(p.reason);}catch{reason=p.reason;}return `<div class="deploy-review">${row('实际网络 / 应急合约',protocol().name+' / '+manifest.networks[chain].records.rescue.address)}${row('提案 / 凭证','#'+p.id+' / #'+p.series)}${row('操作',emergencyAction(p.action))}${row('状态',emergencyStatus(p.status))}${row('矿机合约',p.collection)}${row('矿机编号',p.tokenId)}${row('转出地址',p.from)}${row('转入位置',Number(p.action)===1?p.destination:'由固定工厂创建本机兼容金库')}${row('发起地址',manifest.policy.platform)}${row('核对确认地址',manifest.policy.emergencyApprover)}${row('原因',reason)}${row('到期时间',new Date(Number(p.expiresAt)*1000).toLocaleString())}${row('提案指纹',p.digest)}</div>`;}
async function readEmergency(id){const q=await contract('rescue').proposals(id);if(Number(q.status)===0)throw Error('提案不存在');return {id,series:Number(q.series),action:Number(q.action),from:q.from,destination:q.destination,collection:q.collection,tokenId:String(q.tokenId),reason:q.reason,expiresAt:Number(q.expiresAt),status:Number(q.status),digest:q.digest};}
async function emergencyReview(id){if(!provider)throw Error('请先连接钱包以读取真实合约');const p=await readEmergency(id),pending=p.status===1,proposer=account?.toLowerCase()===manifest.policy.platform.toLowerCase(),approver=account?.toLowerCase()===manifest.policy.emergencyApprover.toLowerCase(),now=(await provider.getBlock('latest')).timestamp;open('核对应急提案 #'+id,emergencySummary(p)+'<div class="note warning">请逐项核对矿机、转出地址、接收地址与原因。确认执行是实际 NFT 转移，矿机与份额不同步转出；旧金库 BEM 需另行恢复。</div><div class="actions">'+btn('核对无误：确认并转移','emergencyConfirm',id,'danger',!pending||!approver||now>p.expiresAt)+btn('核对方：拒绝提案','emergencyClose','rejectProposal:'+id,'secondary',!pending||!approver)+btn('发起方：撤销提案','emergencyClose','cancel:'+id,'secondary',!pending||!proposer)+btn('关闭过期提案','emergencyClose','expire:'+id,'secondary',!pending||now<=p.expiresAt)+'</div>');}
function recordReceipt(title,tx,status,context={chain,account}){const list=JSON.parse(localStorage.getItem('miner-mainnet-receipts')||'[]');list.unshift({chain:context.chain,account:context.account,title,hash:tx?.hash,status,time:new Date().toISOString()});localStorage.setItem('miner-mainnet-receipts',JSON.stringify(list.slice(0,100)));}
function pendingReceipt(){const saved=pendingOperation();return saved?.hash?{...saved.item,hash:saved.hash}:JSON.parse(localStorage.getItem('miner-mainnet-pending-receipt')||'null');}
function savePendingReceipt(value){localStorage.setItem('miner-mainnet-pending-receipt',JSON.stringify(value));const c=value.context;if(c?.account){const saved=workflow.read(c);if(saved)workflow.update(c,saved,{hash:value.hash,phase:'pending',item:value});}paintOperationStatus();}
function clearPendingReceipt(hash,receipt,context=flowContext()){const legacy=JSON.parse(localStorage.getItem('miner-mainnet-pending-receipt')||'null');if(legacy?.hash===hash)localStorage.removeItem('miner-mainnet-pending-receipt');if(context.account){const saved=workflow.read(context);if(saved?.hash===hash&&receipt)workflow.finish(context,saved,{hash,status:receipt.status});}paintOperationStatus();}
function showPendingReceipt(item,message){
  review=undefined;if(operationJob&&operationJob.context.account?.toLowerCase()===item.context.account?.toLowerCase()){operationJob.phase=message?'unknown':'pending';paintOperationStatus();if(operationJob.hidden||!flowCurrent({chain:item.context.chain,account:item.context.account}))return;}$('#dialog').close();const progress={phase:message?'unknown':'pending'},state=V.harvestProgress(item,progress);
  if(state){open(state.title,V.harvestStatusBody(item,progress));const b=$('#dialog-body [data-action="checkReceipt"]');if(b)b.disabled=busy;return;}
  open('交易已提交 · 只读核验',`<div class="note" role="status">${esc(message||'已提交到链上，正在核验回执；不会重新发起交易。')}</div>${row('本次操作',item.title)}${row('本次网络',C.assertMainnet(item.context.chain).name)}${row('原交易哈希',item.hash)}<p class="muted">关闭或刷新页面不会取消链上交易。结果未确认时不要重复签名。</p>${btn('只读核验这笔交易','checkReceipt',item.hash,'secondary',busy)}`);
}
function confirmedReceiptResult(title,facts,hashes,options={}){
  if(options.context&&!flowCurrent(options.context)){syncConfirmedData(options.context,options.blockNumber);return;}
  review=undefined;$('#dialog').close();const harvested=options.metadata?.kind==='whole-harvest'&&!options.approvalOnly?Whole.claimSummary(options.result,options.metadata,options.context,ethers):MinerBusinessResults.harvestSummary(options.result,options.metadata,options.context,{title,approvalOnly:options.approvalOnly}),compact=MinerBusinessResults.purchaseSummary(options.result,options.metadata,options.context,options.approvalOnly),details=facts.map(f=>`<p>${esc(f)}</p>`).join('')+hashes.map(hash=>row('交易哈希',hash)).join('')+'<p class="muted">页面资产采用安全确认区块；不会自动提交下一笔交易。</p>';
  const general=compact?null:harvested||V.operationSummary(options.result,{facts,approvalOnly:options.approvalOnly,account:options.context?.account});
  notice(compact?compact.toast:general.title,compact?!compact.success:general.tone==='orange');$('#recent-tx-result')?.remove();
  $('#content').insertAdjacentHTML('afterbegin',`<section id="recent-tx-result" class="card receipt-result" role="status">${compact?`<span class="tag ${compact.success?'green':'orange'}">${compact.success?'已获得份额':'请核验'}</span><h3>${esc(compact.title)}</h3><p class="receipt-summary">${esc(compact.message)}</p>${compact.warning?`<p class="note warning">${esc(compact.warning)}</p>`:''}${compact.success?'<a class="btn" href="#my">查看我的份额</a>':''}<details class="receipt-details"><summary>查看交易详情</summary>${details}</details>`:'<span class="tag '+general.tone+'">链上已确认</span><h3>'+esc(general.title)+'</h3><p class="receipt-summary">'+esc(general.message)+'</p>'+(general.warning?'<p class="note warning">'+esc(general.warning)+'</p>':'')+(general.action?'<a class="btn" href="'+general.action+'">'+({'#my':'查看我的矿机','#market':'查看市场','#campaigns':'查看拼单进度','#admin':'查看应急提案'})[general.action]+'</a>':'')+'<details class="receipt-details"><summary>查看交易详情</summary>'+details+'</details>'}</section>`);
  if(harvested)open(harvested.title,V.harvestResultBody(harvested)+V.details('查看本笔交易',details));
  if(options.metadata?.kind==='redemption-cancel')$('#recent-tx-result').insertAdjacentHTML('beforeend',btn('继续检查赎回','redeem',options.metadata.series,''));
  if(options.deploymentKey)$('#recent-tx-result').insertAdjacentHTML('beforeend',btn('查看来源 / 部署进度',options.deploymentKey.startsWith('atomic:')?'atomicDeploy':options.deploymentKey.startsWith('firsto:')?'firstoDeploy':'freshUpgrade','',''));
  receiptView=options.context?{context:{...options.context,walletVersion:typeof walletVersion==='number'?walletVersion:options.context.walletVersion},html:$('#recent-tx-result')?.outerHTML}:undefined;
  syncConfirmedData(options.context,options.blockNumber);
}
async function waitReceipt(hash,expectedChain,minimum=1){return MinerReceiptFlow.wait(hash,expectedChain,minimum,{read:(h,c)=>api('/api/receipt?chain='+c+'&hash='+h,{signal:AbortSignal.timeout(30000)}),onProgress:p=>{
  if(operationJob&&operationJob.context.chain===expectedChain){operationJob.phase=p.phase==='confirming'?'confirming':p.phase==='unavailable'?'unknown':'pending';paintOperationStatus();const status=$('#dialog-body [data-operation-progress] h3');if(status&&!operationJob.hidden)status.textContent=operationCopy(operationJob.phase);}
  const item=pendingReceipt();
  if(item?.hash===hash&&item.context.chain===expectedChain&&V.isHarvest(item)){const node=$('#dialog-body #harvest-progress'),state=V.harvestProgress(item,p);if(node){node.textContent=state.message;$('#dialog-title').textContent=state.title;}return;}
  const node=$('#dialog-body [role="status"]');if(node)node.textContent=p.phase==='unavailable'?'读取服务暂不可用；正在自动重试原哈希，不会重新签名。':p.phase==='confirming'?'链上已确认，正在等待所需确认数（'+p.confirmations+' / '+minimum+'）。':'交易已提交，正在等待链上回执。';
}});}
async function checkPendingReceipt(){
  const item=pendingReceipt();if(!item)throw Error('没有待核验的已提交交易');if(item.metadata?.campaignSource==='firsto')await Firsto.status();busy=true;const job={context:{...item.context,walletVersion},title:item.title,phase:'pending',hidden:false};operationJob=job;showPendingReceipt(item);paintOperationStatus();
  try{const receipt=await waitReceipt(item.hash,item.context.chain,['purchase','whole-harvest'].includes(item.metadata?.kind)&&!item.approvalOnly?C.assertMainnet(item.context.chain).confirmations+1:1);if(receipt.from?.toLowerCase()!==item.context.account.toLowerCase())throw Error('原交易发件钱包不符，不能报告成功');const [m,a]=await Promise.all([api('/api/manifest'),api('/api/artifacts')]),net=m.networks[item.context.chain],interfaces=Object.fromEntries([...Object.values(net.records),...(net.exchangeUpgrade?[net.exchangeUpgrade]:[])].map(r=>[r.address.toLowerCase(),new ethers.Interface(a[r.name].abi)]));Object.assign(interfaces,Firsto.interfaces(),typeof Atomic!=='undefined'?Atomic.interfaces():{});interfaces[C.assertMainnet(item.context.chain).bem.toLowerCase()]=new ethers.Interface(['event Transfer(address indexed from,address indexed to,uint256 value)']);if(item.metadata?.kind==='whole-harvest')interfaces[C.assertMainnet(item.context.chain).mining.toLowerCase()]=new ethers.Interface(Whole.abi);const result=MinerBusinessResults.summarize(receipt,interfaces,{nativeSymbol:C.assertMainnet(item.context.chain).nativeSymbol});
    const facts=item.approvalOnly?[MinerReceiptFlow.approvalFact(item.label)]:result.facts;if(item.deploymentKey)facts.push('创建 / 配置交易已确认，请回到部署页核验已提交部署；不会重复部署。');recordReceipt(item.title,{hash:item.hash},facts.join('；')||'链上已确认',item.context);clearPendingReceipt(item.hash,receipt,item.context);if(!item.approvalOnly&&item.draftKey)workflow.dropDraft(item.context,item.draftKey);if(flowCurrent(job.context)){manifest=m;artifacts=a;}confirmedReceiptResult(item.title,facts,[item.hash],{result,metadata:item.metadata,blockNumber:receipt.blockNumber,context:{...item.context,walletVersion:job.context.walletVersion,bemAddress:C.assertMainnet(item.context.chain).bem,miningAddress:C.assertMainnet(item.context.chain).mining},approvalOnly:item.approvalOnly});
  }catch(error){if(error.code==='TRANSACTION_REVERTED'){syncConfirmedData(item.context,error.receipt?.blockNumber);recordReceipt(item.title,{hash:item.hash},'链上已回滚，未完成本次操作',item.context);clearPendingReceipt(item.hash,error.receipt,item.context);review=undefined;if(flowCurrent(job.context)){$('#dialog').close();if(V.isHarvest(item))open('收取未成功',V.harvestStatusBody(item,{phase:'failed'}));notice(V.isHarvest(item)?'收取未成功，本次链上交易已回滚。':error.message,true);}}else showPendingReceipt(item,'原交易结果暂不可读。保留原哈希，稍后只读核验，不要重复签名。');}finally{busy=false;if(operationJob===job)operationJob=undefined;paintOperationStatus();const b=$('#dialog-body [data-action="checkReceipt"]');if(b)b.disabled=false;}
}
function redemptionContext(series){
  const s=seriesById(series),net=manifest?.networks?.[chain];if(chain!==56||!account||!s||!data.ready||!net?.records.shares||net.records.shares.address.toLowerCase()!==data.contracts?.shares?.toLowerCase())throw Error('请先读取当前钱包的真实矿机份额');
  return {onchainRule:net.release==='issued-market-v3',chain,account,walletVersion,series:String(s.id),sharesAddress:net.records.shares.address,collection:s.collection,tokenId:String(s.tokenId),total:s.total,protocol:protocol(),zeroAddress:ethers.ZeroAddress,minerName:V.minerName(s.collection,protocol()),sources:[net.records.exchange,net.exchangeUpgrade].filter(Boolean).map(x=>({address:x.address,name:x.name}))};
}
function redemptionCurrent(ctx){const net=manifest?.networks?.[chain];return chain===ctx.chain&&account===ctx.account&&walletVersion===ctx.walletVersion&&net?.records.shares?.address.toLowerCase()===ctx.sharesAddress.toLowerCase()&&JSON.stringify([net.records.exchange,net.exchangeUpgrade].filter(Boolean).map(x=>({address:x.address,name:x.name})))===JSON.stringify(ctx.sources);}
async function readRedemption(ctx){const result=await api('/api/redemption-check?chain='+ctx.chain+'&address='+ctx.account+'&series='+ctx.series);if(!redemptionCurrent(ctx))throw Error('钱包或发行合约已变化，原赎回检查已作废');return MinerRedemption.validate(result,ctx);}
function redemptionBlocked(ctx,result){review=undefined;open(result.pendingOrders.length?'赎回前请先处理挂单':'暂不满足赎回条件',MinerRedemption.blocked(result,ctx));}
async function assertRedemptionClear(ctx){
  try{const result=await readRedemption(ctx);if(!result.canRedeem){redemptionBlocked(ctx,result);const error=Error(result.reason);error.code='REDEMPTION_BLOCKED';throw error;}return result;}
  catch(error){if(error.code!=='REDEMPTION_BLOCKED'&&redemptionCurrent(ctx)){review=undefined;open('暂不能继续赎回',MinerRedemption.unavailable(ctx.series,error.message));}throw error;}
}
async function prepareRedemption(series){
  if(redemptionJob)return;const ctx=redemptionContext(series),job={ctx};redemptionJob=job;open('检查赎回条件',V.loadingState('正在核验份额与全部挂单…'));
  try{
    let result;try{result=await readRedemption(ctx);}catch(error){if(redemptionJob===job&&redemptionCurrent(ctx)&&$('#dialog').open&&$('#dialog-title').textContent==='检查赎回条件'){review=undefined;open('暂不能继续赎回',MinerRedemption.unavailable(ctx.series,error.message));}throw error;}
    if(redemptionJob!==job||!redemptionCurrent(ctx)||!$('#dialog').open||$('#dialog-title').textContent!=='检查赎回条件')return;if(!result.canRedeem){redemptionBlocked(ctx,result);return;}
    const shares=new ethers.Contract(ctx.sharesAddress,artifacts.MinerShares.abi,signer);
    await transaction('赎回完整矿机',[{build:()=>shares.redeem.populateTransaction(ctx.series),beforeSign:()=>assertRedemptionClear(ctx)}],row('本次矿机',ctx.minerName+' #'+ctx.tokenId)+row('销毁真实份额',ctx.total+' / '+ctx.total+' 份')+row('份额发行合约',ctx.sharesAddress)+row('整机接收钱包',ctx.account)+'<div class="note">已完整检查自己的有效出售挂单，当前无未撤销挂单；打开钱包前会再次核验。成功赎回会销毁该系列全部份额，并返还整机。'+(ctx.onchainRule?'新版份额合约也会强制检查有效出售挂单，直接调用无法跳过这条规则。':'此检查属于本地客户端保护，不改变已部署合约规则。')+'</div>',{kind:'redemption',series:ctx.series,tokenId:ctx.tokenId});
  }finally{if(redemptionJob===job)redemptionJob=undefined;}
}
async function cancelRedemptionOrder(id){
  const parts=String(id).split(':');if(parts.length!==3||!ethers.isAddress(parts[0])||!/^\d{1,16}$/.test(parts[1])||!/^\d{1,16}$/.test(parts[2]))throw Error('撤单信息无效');
  const ctx=redemptionContext(parts[2]),source=ctx.sources.find(s=>s.address.toLowerCase()===parts[0].toLowerCase());if(!source)throw Error('不是已登记的份额市场');
  const result=await readRedemption(ctx),entry=result.pendingOrders.find(o=>o.exchange.toLowerCase()===source.address.toLowerCase()&&o.id===parts[1]);if(!entry)throw Error('这笔挂单已结束或不属于当前钱包，请重新检查');
  const exchange=new ethers.Contract(source.address,artifacts[source.name].abi,signer),build=async()=>{await walletContext(ctx);const o=await exchange.orders(entry.id);if(o.seller.toLowerCase()!==ctx.account.toLowerCase()||String(o.series)!==ctx.series||o.cancelled||o.remaining===0n||(await exchange.shares()).toLowerCase()!==ctx.sharesAddress.toLowerCase())throw Error('挂单已变化，请重新检查');return exchange.cancel.populateTransaction(entry.id);};
  return transaction('撤销赎回前的份额挂单',[{build}],row('矿机',ctx.minerName+' #'+ctx.tokenId)+row('挂单编号','#'+entry.id)+row('本次撤单合约',source.address)+'<div class="note">仅撤销你在此市场的这笔挂单，不会转走份额或自动赎回。撤销确认后，可继续检查赎回条件。</div>',{kind:'redemption-cancel',series:ctx.series,order:entry.id,exchange:source.address});
}
async function transaction(title,requests,summary,metadata){
  C.assertTransactionChain(chain);
  C.assertIssuedState(typeof data==='undefined'?undefined:data,manifest,chain);
  const original={chain,account,walletVersion};
  const saved=pendingOperation();if(saved&&!saved.hash){showOperationProgress();throw Error('先核验原钱包提交结果，不能重复准备签名。');}const pending=pendingReceipt();if(MinerReceiptFlow.unresolved(pending,chain,account)){showPendingReceipt(pending);throw Error('先核验已提交交易，不能重复准备签名。');}
  const gate=await api('/api/build-status');if(!gate.ok)throw Error(gate.reason);
  await walletContext();const fresh=await api('/api/manifest'),exchangeAddress=C.exchangeRecord(manifest.networks[chain])?.address||'';if((fresh.networks[chain].records.campaigns?.address||'')!==(manifest.networks[chain].records.campaigns?.address||''))throw Error('募集合约已切换，请刷新并重新预览');if((C.exchangeRecord(fresh.networks[chain])?.address||'')!==exchangeAddress)throw Error('结算合约已切换，请刷新页面并重新预览');const context={chain,account,walletVersion,artifactHash:gate.artifactHash,atomicArtifactHash:gate.atomicArtifactHash,campaignAddress:manifest.networks[chain].records.campaigns?.address,exchangeAddress,sharesAddress:manifest.networks[chain].records.shares?.address,bemAddress:protocol().bem,miningAddress:protocol().mining};let prepared=[];
  for(const step of requests){const req=await step.build(),gas=await provider.estimateGas({...req,from:account}),fee=await provider.getFeeData();prepared.push({...step,req,gas,price:fee.maxFeePerGas||fee.gasPrice||0n});}
  const reserve=prepared.reduce((n,x)=>n+x.gas*x.price*12n/10n+BigInt(x.req.value||0),0n),balance=await provider.getBalance(account);
  if(balance<reserve)throw Error('钱包 '+protocol().nativeSymbol+' 不足以覆盖本次付款及保守 Gas 预留');
  if(chain!==original.chain||account!==original.account||walletVersion!==original.walletVersion)throw Error('准备期间钱包或网络已变化，请重新预览');await walletContext(original);
  showReview({context,prepared,title,summary,metadata,reserve,editor:preparingEditor||undefined});
}
async function beginOrdinarySubmission(current,step,req,job){
  if(step.deploymentKey)return null;
  const [nonce,createdBlock]=await Promise.all([provider.getTransactionCount(current.context.account,'pending'),provider.getBlockNumber()]);
  assertOperationActive(job);await walletContext(current.context);assertOperationActive(job);
  return workflow.begin(current.context,{title:current.title,nonce,createdBlock,to:req.to,dataHash:ethers.keccak256(req.data||'0x'),value:String(req.value||0),item:{title:step.label||current.title,label:step.label||'',context:current.context,metadata:current.metadata,approvalOnly:!!step.approvalOnly,draftKey:current.editor?.key}});
}
async function signReview(){
  if(busy||!review||!$('#real-confirm')?.checked)throw Error('请先核对并勾选真实交易确认');const current=review;if(chain!==current.context.chain||account!==current.context.account)throw Error('预览已失效');const saved=pendingOperation();if(saved&&!saved.hash){showOperationProgress();throw Error('原钱包结果尚待核验，不再打开钱包');}busy=true;$('#dialog-body button').disabled=true;
  const prior=pendingReceipt();if(MinerReceiptFlow.unresolved(prior,chain,account)){busy=false;paintOperationStatus();showPendingReceipt(prior);throw Error('原交易尚待核验，不再打开钱包。');}
  const job={context:current.context,title:current.title,phase:'checking',hidden:false,stopped:false};operationJob=job;const sender=signer;
  const facts=[],hashes=[];let submitted,confirmedBlock,lastReceipt,lastConfirmed=false,sendAttempted=false,continueRequests,continueTitle,displayResult;const resultOptions=()=>({result:displayResult,metadata:current.metadata,context:current.context,blockNumber:confirmedBlock,deploymentKey:current.prepared[0]?.deploymentKey,approvalOnly:current.prepared.every(step=>step.approvalOnly)});
  if(current.prepared.some(step=>step.deploymentKey))open(current.title,D.progress('签名前再次核验旧资产和本笔内容…','核验通过后才会请求钱包；现在请勿重复点击。'));else showOperationProgress();paintOperationStatus();
  try{for(const step of current.prepared){const gate=await api('/api/build-status');if(!gate.ok||gate.artifactHash!==current.context.artifactHash)throw Error('验证版本已变化，原预览已作废；不能签名');const fresh=await api('/api/manifest');if((fresh.networks[current.context.chain].records.campaigns?.address||'')!==(current.context.campaignAddress||''))throw Error('募集合约已切换，原预览已作废');if(gate.atomicArtifactHash!==current.context.atomicArtifactHash)throw Error('一笔认购验证版本已变化，原预览已作废');if((C.exchangeRecord(fresh.networks[current.context.chain])?.address||'')!==current.context.exchangeAddress)throw Error('结算合约已切换，原交易预览已作废');await walletContext(current.context);const req=await step.build();if(req.to!==step.req.to||req.data!==step.req.data||BigInt(req.value||0)!==BigInt(step.req.value||0))throw Error('报价或交易内容已变化，请重新预览');await provider.call({...req,from:account});
      let tx,deploymentIntent,ordinaryIntent;try{
        if(step.beforeSign)await step.beforeSign();await walletContext(current.context);assertOperationActive(job);
        ordinaryIntent=await beginOrdinarySubmission(current,step,req,job);job.phase='wallet';paintOperationStatus();if(!job.hidden&&!step.deploymentKey)showOperationProgress();
        if(step.deploymentKey){if(D.read(localStorage).kind!=='none')throw Error('有原部署记录尚待核验，不能覆盖或重签');const nonceHint=await provider.getTransactionCount(account,'pending');await walletContext(current.context);deploymentIntent=JSON.stringify({chain:current.context.chain,account:current.context.account,key:step.deploymentKey,directArtifactHash:step.directArtifactHash,freshArtifactHash:step.freshArtifactHash,firstoArtifactHash:step.firstoArtifactHash,atomicArtifactHash:step.atomicArtifactHash,nonceHint,at:new Date().toISOString()});open(current.title,D.progress('核验通过，正在请求钱包确认…','请查看原钱包弹窗或待处理请求；本页不会自动重复请求。'));localStorage.setItem('miner-mainnet-deploy-intent',deploymentIntent);}
        sendAttempted=true;tx=await sender.sendTransaction({...req,...(ordinaryIntent?{nonce:ordinaryIntent.nonce}:{}),chainId:BigInt(current.context.chain)});submitted={hash:tx.hash,title:step.label||current.title,label:step.label||'',context:current.context,metadata:current.metadata,approvalOnly:!!step.approvalOnly,deploymentKey:step.deploymentKey,draftKey:current.editor?.key};lastConfirmed=false;hashes.push(tx.hash);savePendingReceipt(submitted);showPendingReceipt(submitted);recordReceipt(submitted.title,tx,'已提交，等待回执',current.context);if(step.onBroadcast)await step.onBroadcast(tx,current.context);const receipt=await waitReceipt(tx.hash,current.context.chain,['purchase','whole-harvest'].includes(current.metadata?.kind)&&!step.approvalOnly?C.assertMainnet(current.context.chain).confirmations+1:1);if(receipt.from?.toLowerCase()!==current.context.account.toLowerCase())throw Error('原交易发件钱包不符，不能报告成功');confirmedBlock=receipt.blockNumber;lastReceipt=receipt;lastConfirmed=true;const net=manifest.networks[current.context.chain];const interfaces=Object.fromEntries([...Object.values(net.records),...(net.exchangeUpgrade?[net.exchangeUpgrade]:[])].map(r=>[r.address.toLowerCase(),new ethers.Interface(artifacts[r.name].abi)]));Object.assign(interfaces,Firsto.interfaces(),typeof Atomic!=='undefined'?Atomic.interfaces():{});interfaces[C.assertMainnet(current.context.chain).bem.toLowerCase()]=new ethers.Interface(['event Transfer(address indexed from,address indexed to,uint256 value)']);if(current.metadata?.kind==='whole-harvest')interfaces[C.assertMainnet(current.context.chain).mining.toLowerCase()]=new ethers.Interface(Whole.abi);const result=MinerBusinessResults.summarize(receipt,interfaces,{nativeSymbol:C.assertMainnet(current.context.chain).nativeSymbol});displayResult=result;if(step.approvalOnly)result.facts=[MinerReceiptFlow.approvalFact(step.label,!!step.continueRequests)];facts.push(...result.facts);recordReceipt(submitted.title,tx,result.facts.join('；')||'交易已确认；业务结果需逐项核验',current.context);clearPendingReceipt(tx.hash,receipt,current.context);if(!step.approvalOnly&&current.editor)workflow.dropDraft(current.context,current.editor.key);if(step.after){const message=await step.after(tx,receipt,current.context);if(typeof message==='string')facts.push(message);}if(step.approvalOnly&&step.continueRequests){continueRequests=step.continueRequests;continueTitle=step.continueTitle;}}
      catch(e){if(e.code==='ACTION_REJECTED'||e.code===4001){if(ordinaryIntent&&!tx)workflow.finish(current.context,ordinaryIntent,{rejected:true});if(deploymentIntent&&!tx&&localStorage.getItem('miner-mainnet-deploy-intent')===deploymentIntent)localStorage.removeItem('miner-mainnet-deploy-intent');}else{if(ordinaryIntent&&!tx)workflow.update(current.context,ordinaryIntent,{phase:'unknown'});recordReceipt(step.label||current.title,tx,lastConfirmed?'链上已确认，本地详情 / 登记待核验':'结果未确认，请核对原哈希；禁止自动重发',current.context);}throw e;}
    }review=undefined;$('#dialog').close();try{[manifest,artifacts]=await Promise.all([api('/api/manifest'),api('/api/artifacts')]);}catch{facts.push('本地资产读取暂不可用，但上述链上回执已确认；请勿重签。');}confirmedReceiptResult(current.title,facts,hashes,resultOptions());
  }catch(error){
    continueRequests=undefined;
    if(submitted){
      if(lastConfirmed){clearPendingReceipt(submitted.hash,lastReceipt,current.context);facts.push('链上回执已确认，本地业务详情 / 部署登记暂未完成；请按原哈希核验，不要重签。');confirmedReceiptResult(current.title,facts,hashes,resultOptions());}
      else if(error.code==='TRANSACTION_REVERTED'){syncConfirmedData(current.context,error.receipt?.blockNumber);clearPendingReceipt(submitted.hash,error.receipt,current.context);review=undefined;if(flowCurrent(current.context)){$('#dialog').close();if(V.isHarvest(submitted))open('收取未成功',V.harvestStatusBody(submitted,{phase:'failed'}));notice(V.isHarvest(submitted)?'收取未成功，本次链上交易已回滚。':error.message,true);}}
      else showPendingReceipt(submitted,'原交易已经提交，但读取服务暂不可用。请稍后只读核验原哈希，不要重复签名。');
    }else if(sendAttempted&&error.code!=='ACTION_REJECTED'&&error.code!==4001){
      review=undefined;if(flowCurrent(current.context)&&!job.hidden){$('#dialog').close();open('钱包提交结果待核验','<div class="note warning">原操作恢复记录已保存。请在原钱包查找原哈希核验，不要重复签名；关闭或刷新后仍保留保护。</div>'+btn('核验原钱包操作','operationProgress')+(current.prepared.some(step=>step.deploymentKey)?btn('查看原记录 / 核验原交易','recoverDeploy','',''):''));}
    }else if(current.prepared.some(step=>step.deploymentKey)){review=undefined;if(D.read(localStorage).kind!=='none')await recoverDeployment();else open('本笔尚未提交',D.failure(V.friendlyError(error),'freshUpgrade','返回升级向导重新检查'));}
    else{if(flowCurrent(current.context)&&!job.hidden)showReview(current);throw error;}
  }finally{busy=false;if(operationJob===job)operationJob=undefined;paintOperationStatus();const b=$('#dialog-body [data-action="checkReceipt"]')||$('#dialog-body [data-action="sign"]');if(b)b.disabled=false;}
  if(continueRequests){
    if(!flowCurrent(current.context)){notice('授权已完成。钱包或网络已变化，未自动准备下一步；请切回原钱包再继续。');return;}
    if(job.hidden){notice('授权已完成。填写内容已保留，可点“继续填写”重新核验下一步。');return;}
    try{await transaction(continueTitle||current.title.replace(/^授权并/,''),await continueRequests(),current.summary,current.metadata);review.editor=current.editor;showReview(review);notice('授权已完成，已保留参数并准备下一步。请核对后确认钱包。');}
    catch(error){review=undefined;const editor=current.editor;if(editor&&flowCurrent(editor.context))form(editor.title,editor.body,editor.submit,editor.label,editor);else $('#dialog').close();notice('授权已完成；下一步暂未准备：'+V.friendlyError(error)+'。原参数已保留，请重新核对；不会重复授权。',true);}
  }
}
async function tokenPayment(asset,amountWei,spender,build,label='支付并成交'){
  const steps=[];if(asset!==ethers.ZeroAddress){const token=new ethers.Contract(asset,['function allowance(address,address) view returns(uint256)','function approve(address,uint256) returns(bool)'],signer);if(await token.allowance(account,spender)<amountWei)return [{approvalOnly:true,label:'本笔精确授权 '+amount(amountWei,asset)+' BEM；确认后自动准备付款预览',continueRequests:()=>tokenPayment(asset,amountWei,spender,build,label),build:()=>token.approve.populateTransaction(spender,amountWei)}];}
  steps.push({label,build});return steps;
}
async function shareApproval(build){const c=contract('shares',true),net=manifest.networks[chain],market=C.exchangeRecord(net).address;if(net.exchangeUpgrade?.active===true&&await c.isApprovedForAll(account,net.records.exchange.address))return [{approvalOnly:true,label:'本笔只撤销旧交易合约的份额授权；确认后自动继续新版流程',continueRequests:()=>shareApproval(build),build:()=>c.setApprovalForAll.populateTransaction(net.records.exchange.address,false)}];if(!await c.isApprovedForAll(account,market))return [{approvalOnly:true,label:'本笔仅授权份额交易合约（ERC-1155 全系列）；确认后自动准备挂牌 / 出售预览',continueRequests:()=>shareApproval(build),build:()=>c.setApprovalForAll.populateTransaction(market,true)}];return [{build}];}
function quantity(value,max=20){const n=Number(value);if(!Number.isSafeInteger(n)||n<1||n>max)throw Error('请输入不超过当前可用份数的正整数');return n;}
function expires(hours){const n=quantity(hours,720);return Math.floor(Date.now()/1000)+n*3600;}
function expiresDays(days){return expires(V.dayHours(days));}
async function deployStep(key){
  if(manifest.networks[chain].release==='issued-market-v3')throw Error('新版已登记，不能从旧部署入口重新创建；请核对原哈希恢复配置');
  C.assertTransactionChain(chain);
  await walletContext();if(account.toLowerCase()!==manifest.policy.platform.toLowerCase())throw Error('请用已指定管理钱包部署/配置');const checked=await api('/api/preflight?chain='+chain);if(!checked.deploymentGate.ok)throw Error(checked.deploymentGate.reason);
  manifest=await api('/api/manifest');const step=C.plan(chain,manifest).find(s=>s.key===key);if(!step)throw Error('未知部署步骤');const net=manifest.networks[chain];if(step.method?net.configuration[key]:net.records[key])throw Error('步骤已经登记，不会重复部署');
  const build=async()=>step.method?{to:step.to(),data:new ethers.Interface(artifacts[step.name].abi).encodeFunctionData(step.method,step.args())}:new ethers.ContractFactory(artifacts[step.name].abi,artifacts[step.name].bytecode).getDeployTransaction(...step.args());
  const pending=JSON.parse(localStorage.getItem('miner-mainnet-pending-deploy')||'null');if(pending&&pending.chain===chain&&pending.key===key)throw Error('这一步已提交交易，请恢复核验，不要重复部署');
  const intent=JSON.parse(localStorage.getItem('miner-mainnet-deploy-intent')||'null');if(intent&&intent.chain===chain)throw Error('有钱包提交结果不明的部署意图；先核对钱包哈希并恢复登记，禁止重新部署');
  await transaction('主网 '+(step.method?'配置 '+step.method:'部署 '+step.name),[{deploymentKey:key,build,onBroadcast:async(tx,ctx)=>{pendingDeploy={chain:ctx.chain,key,hash:tx.hash};localStorage.setItem('miner-mainnet-pending-deploy',JSON.stringify(pendingDeploy));localStorage.removeItem('miner-mainnet-deploy-intent');},after:async(tx,receipt,ctx)=>{await waitReceipt(tx.hash,ctx.chain,C.assertMainnet(ctx.chain).confirmations);await api('/api/register',{method:'POST',headers:{'content-type':'application/json','x-local-csrf':session.csrf},body:JSON.stringify({chain:ctx.chain,key,hash:tx.hash})});localStorage.removeItem('miner-mainnet-pending-deploy');pendingDeploy=undefined;}}],`<div class="deploy-review">${row('真实网络',protocol().name)}${row('步骤',step.name+(step.method?' · '+step.method:''))}${step.args().map((x,i)=>row('构造/调用参数 '+i,String(x))).join('')}</div>`);
}
async function exchangeUpgrade(){
  const u=await api('/api/exchange-upgrade?chain='+chain),manager=account?.toLowerCase()===manifest.policy.platform.toLowerCase();
  open('成交即到账 · 独立交易合约更新',row('BSC 原交易合约',u.legacy?.address||'尚未部署')+row('继续使用的份额合约',u.args[0]||'未准备')+row('平台手续费直接收款地址',u.args[2]||manifest.policy.treasury)+row('费率','首售卖方 1%；二级买方 0.5% + 卖方 0.5%')+row('新版状态',u.active?'本地已启用':u.record?'已部署登记，尚未启用':'尚未部署')+(u.record?row('新版交易合约',u.record.address):'')+'<div class="note">挂牌成交、接受出价：卖方净款和平台费用直接转入对应钱包。取消 / 关闭出价：未成交结余退原买家。失败款保留给原收款人自行提取。</div><div class="note warning">不重新存入矿机，不改份额或收益，不更新网站。旧合约不会被关闭；旧款继续可提取，旧挂单和出价要先撤销。拼单募集资金与成功费仍按原募集合约处理，本次只更新份额交易合约。</div>'+(!u.gate.ok?'<div class="note warning">'+esc(u.gate.reason)+'</div>':'')+(u.record?u.active?'':row('部署哈希',u.record.hash)+'<label class="check-row"><input type="checkbox" id="upgrade-confirm"><span>已核对新版合约、份额合约和手续费地址；确认切换本地交易入口，不发布网站。</span></label>'+btn('确认启用本地直接到账交易','activateExchangeUpgrade',u.record.hash,'',!manager||!u.gate.ok):btn('预览费用 / 部署新版交易合约','deployExchangeUpgrade','','',!manager||!u.gate.ok||u.args.length!==3)));
  $('#dialog-body').insertAdjacentHTML('beforeend',btn('核对旧挂单与出价','legacyExchangeCheck'));
}
async function freshUpgrade(){
  if(deploymentPreparing||deploymentVerifying)return;
  if(D.read(localStorage).kind!=='none')return recoverDeployment();
  const context={chain,account,walletVersion};open('新版市场升级进度',D.progress('正在读取已核验的升级步骤…','这里只读取进度，不会请求钱包签名。'));
  try{const u=await api('/api/fresh-upgrade?chain='+chain,{signal:AbortSignal.timeout(15000)});if(chain!==context.chain||account!==context.account||walletVersion!==context.walletVersion||!$('#dialog').open)return;
    if(u.active)return open('正式发行份额市场已启用',row('正式份额合约',u.records.shares.address)+row('唯一份额市场',u.records.exchange.address)+'<div class="note">只接受这个固定份额合约的真实发行系列，不接受同名同号的外部凭证。此版本不是可任意升级代理；今后更换核心合约仍须另行评估兼容和迁移。</div>'+btn('查看旧版可恢复款项','retiredFunds'));
    const manager=account?.toLowerCase()===manifest.policy.platform.toLowerCase();
    open('正式发行市场 · 升级向导',D.overview(u,manager,!!account)+(u.records.shares?row('新版份额合约',u.records.shares.address)+row('唯一防伪市场',u.records.exchange?.address||'待核验'):'')+V.details('升级范围与旧资产说明',row('旧份额账本',u.oldShares)+'<p>4 笔合约部署＋3 笔固定配置＋1 笔旧版暂停，共 8 笔钱包确认。费率、收款地址和固定双地址应急规则不变。</p><p>旧矿机全部赎回、旧款结清后办理；新版准备完成前不切换，不自动搬动资产。防伪市场随账本构造创建，不另签陌生市场地址。合约批量购买暂不加入，不发布网站。</p>'));
  }catch(error){open('升级进度暂不能读取',D.failure(V.friendlyError(error),'freshUpgrade','重新读取升级进度'));}
}
async function deployFreshStep(key){
  if(deploymentPreparing||deploymentVerifying)return;
  if(D.read(localStorage).kind!=='none')return recoverDeployment();
  deploymentPreparing=true;const context={chain,account,walletVersion};open('检查本笔升级条件',D.progress('正在核验旧资产、款项与升级顺序…','核验完成后会显示本笔 Gas 预览；现在还没有请求钱包。'));
  try{
    C.assertTransactionChain(chain);await walletContext(context);if(account.toLowerCase()!==manifest.policy.platform.toLowerCase())throw Error('请用已确认管理钱包部署安全升级');
    const prepare=()=>api('/api/prepare-fresh-upgrade',{method:'POST',headers:{'content-type':'application/json','x-local-csrf':session.csrf},body:JSON.stringify({chain:context.chain,key}),signal:AbortSignal.timeout(45000)}),u=await prepare();
    if(chain!==context.chain||account!==context.account||walletVersion!==context.walletVersion||!$('#dialog').open)return;
    if(u.chainId!==56||u.key!==key||!/^[0-9a-f]{64}$/.test(u.artifactHash)||u.request.value!=='0'||!/^0x[0-9a-f]+$/i.test(u.request.data)||u.request.to!==null&&!ethers.isAddress(u.request.to))throw Error('新版精确部署请求未通过核验');
    if(D.read(localStorage).kind!=='none')return recoverDeployment();
    open('准备本笔费用预览',D.progress('旧资产核验通过，正在估算 Gas…','完成后请核对本次操作，再由你点击「确认并打开钱包」。'));
    const request={data:u.request.data,value:0n,...(u.request.to?{to:u.request.to}:{})},check=async()=>{const fresh=await prepare();if(fresh.artifactHash!==u.artifactHash||JSON.stringify(fresh.request)!==JSON.stringify(u.request))throw Error('新版版本、状态或交易内容已变化，请重新预览');};
    await transaction(u.label,[{deploymentKey:'fresh:'+key,freshArtifactHash:u.artifactHash,build:async()=>{const fresh=await api('/api/fresh-upgrade?chain='+chain);if(fresh.active||!fresh.gate.ok||fresh.gate.freshArtifactHash!==u.artifactHash||fresh.steps.find(s=>!s.record)?.key!==key)throw Error('新版步骤或验证版本已变化');return request;},beforeSign:check,onBroadcast:async(tx,ctx)=>{localStorage.setItem('miner-mainnet-pending-deploy',JSON.stringify({chain:ctx.chain,key:'fresh:'+key,hash:tx.hash,freshArtifactHash:u.artifactHash}));localStorage.removeItem('miner-mainnet-deploy-intent');},after:async(tx,receipt,ctx)=>{await waitReceipt(tx.hash,ctx.chain,13);await api('/api/register-fresh-upgrade',{method:'POST',headers:{'content-type':'application/json','x-local-csrf':session.csrf},body:JSON.stringify({chain:ctx.chain,key,hash:tx.hash,freshArtifactHash:u.artifactHash})});localStorage.removeItem('miner-mainnet-pending-deploy');return '本步骤真实回执已核验登记；请返回新版升级向导继续下一笔，不会自动签名。';}}],row('本次操作',u.label)+row('目标地址',u.request.to||'创建新合约')+u.args.map((arg,i)=>row('固定参数 '+i,String(arg))).join('')+row('原生币付款','0 BNB；仅钱包显示的 Gas')+row('编译版本',u.artifactHash)+(u.audit.warnings?.length?'<div class="note warning">'+u.audit.warnings.map(esc).join('<br>')+'</div>':'')+'<div class="note">旧部署记录保留；本步骤不自动切换市场，不自动转移矿机，也不发起下一笔钱包签名。</div>');
  }catch(error){if(D.read(localStorage).kind!=='none')return recoverDeployment();open('本笔升级尚未提交',D.failure(V.friendlyError(error),'freshUpgrade','返回升级向导重新检查'));}
  finally{deploymentPreparing=false;}
}
async function recoverDeployment(){
  if(deploymentVerifying)return;
  const state=D.read(localStorage);
  if(state.kind==='intent')return form('恢复原交易 · 不重新签名',D.recovery(state)+field('从钱包复制真实交易哈希','hash','','text','required pattern="0x[0-9a-fA-F]{64}" placeholder="0x…"')+'<div class="note warning">若钱包从未弹出、也找不到哈希，请保留此窗口截图；不要猜测哈希，不要清缓存。</div>',async v=>verifyDeployment(v.hash.trim(),state),'只核验原交易');
  open('恢复升级进度 · 不重新签名',D.recovery(state)+(state.kind==='pending'?'<div class="actions">'+btn('核验原交易并恢复进度','verifyDeploy','','')+'</div>':state.kind==='none'?btn('查看新版升级进度','freshUpgrade','',''):'')+'<p class="action-hint">此入口不会请求钱包签名，不会重新部署合约。</p>');
}
async function verifyDeployment(providedHash,snapshot=D.read(localStorage)){
  if(deploymentVerifying)return;const item=snapshot.pending||snapshot.intent,hash=providedHash||item?.hash;
  if(!item||!/^0x[0-9a-f]{64}$/i.test(hash||'')||snapshot.pending&&snapshot.pending.hash.toLowerCase()!==hash.toLowerCase())throw Error('请填写原钱包中的真实交易哈希');
  deploymentVerifying=true;open('只读核验原部署交易',D.progress('正在核验原交易回执与合约身份…','不会打开钱包，也不会重新提交；确认数不足或读取失败时原记录仍保留。')+row('原操作',D.label(item.key))+row('原交易哈希',hash));
  try{
    if(localStorage.getItem(D.pendingKey)!==snapshot.rawPending||localStorage.getItem(D.intentKey)!==snapshot.rawIntent)throw Error('原部署记录已变化，请重新打开恢复入口');
    const input={...item,hash};
    if(item.key?.startsWith('atomic:'))await api('/api/atomic/register',{method:'POST',headers:{'content-type':'application/json','x-local-csrf':session.csrf},body:JSON.stringify({...input,key:item.key.slice(7),atomicArtifactHash:item.atomicArtifactHash})});
    else if(item.key?.startsWith('firsto:'))await api('/api/firsto/register',{method:'POST',headers:{'content-type':'application/json','x-local-csrf':session.csrf},body:JSON.stringify({...input,key:item.key.slice(7),firstoArtifactHash:item.firstoArtifactHash})});
    else if(item.key?.startsWith('fresh:'))await api('/api/register-fresh-upgrade',{method:'POST',headers:{'content-type':'application/json','x-local-csrf':session.csrf},body:JSON.stringify({...input,key:item.key.slice(6),freshArtifactHash:item.freshArtifactHash})});
    else await api(item.key==='exchangeV2'?'/api/register-exchange-upgrade':'/api/register',{method:'POST',headers:{'content-type':'application/json','x-local-csrf':session.csrf},body:JSON.stringify(input)});
    [manifest,artifacts]=await Promise.all([api('/api/manifest'),api('/api/artifacts')]);
    recordReceipt('恢复部署：'+D.label(item.key),{hash},'原回执已核验，未重新发起交易',{chain:item.chain,account:item.account||snapshot.intent?.account||manifest.policy.platform});
    const remaining=D.clearVerified(localStorage,snapshot,hash);clearPendingReceipt(hash);render();
    open('原交易核验完成',row('已恢复步骤',D.label(item.key))+row('原交易哈希',hash)+'<div class="note">原回执已核验，部署记录未被覆盖；没有重新发起交易。</div>'+btn(remaining.kind==='none'?'继续新版升级':'查看另一条待核验记录',remaining.kind==='none'?(item.key?.startsWith('atomic:')?'atomicDeploy':item.key?.startsWith('firsto:')?'firstoDeploy':'freshUpgrade'):'recoverDeploy','',''));
  }catch(error){open('原记录已保留，请继续核验',D.recovery(snapshot)+D.failure(V.friendlyError(error),'recoverDeploy','返回恢复记录')+btn('重新只读核验这笔哈希','verifyDeploy',hash,'secondary'));}
  finally{deploymentVerifying=false;}
}
async function retiredFunds(){
  await walletContext();const r=await api('/api/retired-funds?chain='+chain+'&address='+account);if(r.chainId!==chain||r.wallet.toLowerCase()!==account.toLowerCase()||r.sharesAddress.toLowerCase()!==manifest.networks[chain].retired?.shares.toLowerCase())throw Error('旧版恢复来源不符');
  open('旧版可恢复款项',row('冻结旧发行账本',r.sharesAddress)+'<div class="note">这些属于旧矿机赎回后的原受益人，不计作新版份额产出。恢复仍需钱包确认；不会改变新版份额或把款项付给其他人。</div>'+r.vaults.map(v=>row('旧系列 #'+v.series+' · '+short(v.vault),amount(v.amount,protocol().bem)+' BEM')+btn('恢复到原受益人','recoverRetired',v.series+':'+v.vault)).join('')+r.debts.map(d=>row('旧系列 #'+d.series+' 失败付款债权',amount(d.amount,protocol().bem)+' BEM')+btn('重试本人旧债权','retryRetired',d.series)).join('')+(!r.vaults.length&&!r.debts.length?'<div class="note">当前确认区块没有你的可恢复旧款项。</div>':'')+(r.unassignedLedgerBem!=='0'?'<div class="note warning">旧账本还有未记账余额，不等于任何人的可领取收益。本入口不认领或分配这部分款项。</div>':''));
}
async function recoverRetired(id,retry=false){
  await walletContext();const [series,vault]=String(id).split(':'),read=()=>api('/api/retired-funds?chain='+chain+'&address='+account),r=await read(),oldAddress=manifest.networks[chain].retired?.shares;
  if(!/^\d{1,3}$/.test(series)||!oldAddress||r.sharesAddress.toLowerCase()!==oldAddress.toLowerCase()||r.wallet.toLowerCase()!==account.toLowerCase()||!(retry?r.debts.some(d=>d.series===series):r.vaults.some(v=>v.series===series&&v.vault.toLowerCase()===vault?.toLowerCase())))throw Error('旧版款项或原受益人未核验');
  const old=new ethers.Contract(oldAddress,artifacts.MinerShares.abi,signer),build=()=>retry?old.retryPayment.populateTransaction(series,account):old.recoverOldVaultBem.populateTransaction(series,vault);
  const recheck=async()=>{const current=await read();if(current.sharesAddress.toLowerCase()!==oldAddress.toLowerCase()||current.wallet.toLowerCase()!==account.toLowerCase()||!(retry?current.debts.some(d=>d.series===series):current.vaults.some(v=>v.series===series&&v.vault.toLowerCase()===vault.toLowerCase())))throw Error('旧款项已变化，请重新查询');};
  return transaction(retry?'重试旧版本人 BEM 债权':'恢复旧金库 BEM',[{build,beforeSign:recheck,after:async(tx,receipt)=>{const events=receipt.logs.filter(l=>l.address.toLowerCase()===oldAddress.toLowerCase()).flatMap(l=>{try{const e=old.interface.parseLog(l);return e?.name==='Payment'?[e]:[];}catch{return [];}});return events.map(e=>'旧系列 #'+e.args.series+'：'+(e.args.success?'原受益人收到 ':'转账未完成，原受益人债权保留 ')+amount(e.args.amount,protocol().bem)+' BEM').join('；')||'旧版恢复操作已确认，请查询原回执核对实际到账或保留债权。';}}],row('旧发行账本',oldAddress)+row('旧系列',series)+row('原受益人',account)+'<div class="note">仅操作已冻结的旧账本和真实旧金库，不会认领不明直转的账本余额。</div>');
}
async function deployExchangeUpgrade(){
  C.assertTransactionChain(chain);await walletContext();if(account.toLowerCase()!==manifest.policy.platform.toLowerCase())throw Error('请用已指定管理钱包部署新版交易合约');
  if(localStorage.getItem('miner-mainnet-pending-deploy')||localStorage.getItem('miner-mainnet-deploy-intent'))throw Error('有已提交或结果不明的部署，请核验既有哈希，不要重复部署');
  const u=await api('/api/prepare-exchange-upgrade',{method:'POST',headers:{'content-type':'application/json','x-local-csrf':session.csrf},body:JSON.stringify({chain})});
  if(u.record)throw Error('新版交易合约已登记，不会重复部署');if(!u.gate.ok||u.args.length!==3||!u.artifact)throw Error(u.gate.reason||'新版部署尚未准备完成');
  const build=async()=>{const fresh=await api('/api/exchange-upgrade?chain='+chain);if(!fresh.gate.ok||fresh.gate.directArtifactHash!==u.gate.directArtifactHash||fresh.record||JSON.stringify(fresh.args)!==JSON.stringify(u.args))throw Error('直接结算版本或参数已变化，请重新预览');return new ethers.ContractFactory(u.artifact.abi,u.artifact.bytecode).getDeployTransaction(...u.args);};
  await transaction('部署成交即到账交易合约',[{deploymentKey:'exchangeV2',directArtifactHash:u.gate.directArtifactHash,build,onBroadcast:async(tx,ctx)=>{localStorage.setItem('miner-mainnet-pending-deploy',JSON.stringify({chain:ctx.chain,key:'exchangeV2',hash:tx.hash,directArtifactHash:u.gate.directArtifactHash}));localStorage.removeItem('miner-mainnet-deploy-intent');},after:async(tx,receipt,ctx)=>{await waitReceipt(tx.hash,ctx.chain,12);await api('/api/register-exchange-upgrade',{method:'POST',headers:{'content-type':'application/json','x-local-csrf':session.csrf},body:JSON.stringify({chain:ctx.chain,hash:tx.hash,directArtifactHash:u.gate.directArtifactHash})});localStorage.removeItem('miner-mainnet-pending-deploy');return '新版交易合约已部署并核验登记；尚未切换，请重新打开更新入口确认启用。';}}],row('继续使用的份额合约',u.args[0])+row('BEM 合约',u.args[1])+row('平台手续费直接收款地址',u.args[2])+row('创建交易付款','0 BNB；仅消耗钱包显示的部署 Gas'));
}
async function sameMiner(id){if(!data?.ready)throw Error('请先读取市场');const s=seriesById(id),identity=s||marketOrders().find(o=>o.series===id),name=identity?V.minerName(identity.collection,protocol())+' #'+identity.tokenId:'矿机份额';const orders=marketOrders().filter(o=>o.series===id&&o.available>0&&o.seller.toLowerCase()!==account?.toLowerCase());const bids=data.bids.filter(b=>b.series===id&&!b.closed&&b.deadline>data.timestamp);
  open('同机在售份额 · '+name,`<div class="same-market-summary">${row('矿机',name)}${s?row('我持有',s.held+' / '+s.total+' 份')+row('凑齐仍差',s.total-s.held+' 份'):''}${V.certificateDetails(id,identity?.tokenId,viewContext())}</div><p class="muted">以下为当前页已读取的同机挂单和出价。${data.index.ordersHasMore?'查询最低价会继续核对其他页。':''}</p><div class="grid">${orders.map(orderMarkup).join('')||empty('本页暂无可购买的同机份额')}</div><div class="section-bar"><h3>同机出价</h3>${btn('提交出价','bid',id,'')}</div>${bids.map(b=>`<section class="card">${row('出价 #'+b.id,amount(b.unitPrice,b.asset)+' '+symbol(b.asset)+' / 份')}${row('剩余求购',b.remaining+' 份')}${row('买家',short(b.buyer))}${b.buyer.toLowerCase()===account?.toLowerCase()?btn('撤销并退回未成交款','cancelBid',b.id):btn('接受出价','acceptBid',b.id)}</section>`).join('')}`);
}
async function handle(action,id){
  lastFormAction={action,id:id||''};
  const connectActions={connectBuy:'buy',connectCreate:'createCampaign',connectFirstoCreate:'firstoCreate',connectFirstoCampaign:'firstoCampaign',connectCampaign:'campaign'};
  if(connectActions[action])return connectFor(connectActions[action],id);
  if(action==='connectMiner'){const [source,target,...extra]=String(id).split(':');if(extra.length||!['official','firsto'].includes(source))throw Error('所选矿机来源无效');return connectFor(source==='official'?'createCampaign':'firstoCreate',target);}
  if(action==='resumeConnectionTarget')return resumeConnectionTarget(await refresh());
  if(action==='cancelConnectionTarget'){connectionTarget=undefined;$('#dialog').close();return;}
  if(action==='operationProgress')return showOperationProgress();if(action==='dismissOperation')return dismissOperation();if(action==='editReview')return editReview();if(action==='resumeDraft')return resumeDraft(id);
  if(action==='customerQuery'){if(!['series','orders','tasks'].includes(id))throw Error('未知查找类型');return loadCustomerQuery(id,customerQuery(id).result?.complete===true);}
  if(action==='customerQueryStop'){if(!['series','orders','tasks'].includes(id))throw Error('未知查找类型');const q=customerQueries[id];q.paused=true;if(!q.running)q.status='partial';paintCustomerQuery(id);return;}
  if(action==='customerOrdersMore'){const q=customerQueries.orders;q.limit=(q.limit||18)+18;paintCustomerQuery('orders');return;}
  if(typeof TapeFlowUI==='object'&&!TapeFlowUI.actionAllowed(action,isManagement()))throw Error('此操作仅在独立本地管理端提供。');
  if(action.startsWith('atomic'))return Atomic.handle(action,id);
  if(action==='marketHome'){location.hash='market';return;}
  if(action==='minerLookup'||action==='firstoLookup')return Search.form();
  if(action==='minerRetry')return Search.retry();
  if(action==='minerChoose')return Search.select(id);
  if(action.startsWith('firsto'))return Firsto.handle(action,id);
  if(action==='focusContent'){$('#content').focus();return;}
  if(action==='marketMine'){marketMine=!marketMine;render();return;}
  if(action==='tradeQuery'){location.hash='trades';return;}
  if(action==='tradeRefresh'||action==='tradeContinue')return loadTrades();
  if(action==='tradePage'){const n=Number(id);if(!Number.isSafeInteger(n)||n<0||n>100000)throw Error('无效交易页码');tradeFilters={...tradeFilters,page:n};return loadTrades();}
  if(action==='officialSort'){if(!['priceAsc','priceDesc','dailyAsc','dailyDesc','recent'].includes(id))throw Error('未知矿机排序');officialSort=id;if(officialPanel){officialPanel.order=[];officialPanel.limit=18;}return paintOfficial(officialPanel);}
  if(action==='officialVerified'){if(officialCurrent(officialPanel)){officialPanel.verifiedOnly=$('#official-verified')?.checked===true;officialPanel.order=[];officialPanel.limit=18;paintOfficial(officialPanel);}return;}
  if(action==='officialMore'){if(officialCurrent(officialPanel)){officialPanel.limit=(officialPanel.limit||18)+18;paintOfficial(officialPanel);}return;}
  if(action==='officialResort'){if(officialCurrent(officialPanel)){officialPanel.order=[];paintOfficial(officialPanel);}return;}
  if(action==='officialPause'){if(officialCurrent(officialPanel)){officialPanel.paused=true;paintOfficial(officialPanel);}return;}
  if(action==='officialReset')return liveMarket(true);if(action==='officialContinue')return continueOfficial(officialPanel);
  if(action==='lowest'||action==='lowestContinue'||action==='lowestRefresh')return showLowest(id,action==='lowestRefresh');
  if(action==='bemHistory'){historyFilters={series:id?String(quantity(id,1000000)):'',days:0,page:0};historyView={status:'idle'};if(view==='earnings')return loadBemHistory();location.hash='earnings';return;}
  if(action==='historyRefresh')return loadBemHistory(true);if(action==='historyContinue')return loadBemHistory();
  if(action==='historyPage'){const n=Number(id);if(!Number.isSafeInteger(n)||n<0||n>100000)throw Error('无效收益页码');historyFilters={...historyFilters,page:n};return loadBemHistory();}
  if(action==='assetTab'){if(!['shares','whole'].includes(id))throw Error('未知资产类型');if(id!=='whole'){++ownedTicket;ownedView=ownedView.result?{...ownedView,status:'ready',autoSearching:false}:{status:'idle'};}assetTab=id;render();if(id==='whole'&&account&&(ownedView.status==='idle'||ownedView.status!=='loading'&&(!ownedView.result?.complete||ownedView.result?.detailsPending)))return loadOwned();return;}
  if(action==='ownedRefresh')return loadOwned(true);if(action==='ownedContinue')return loadOwned();
  if(action==='wholeClaim')return claimWhole(id);if(action==='ownedStop'){++ownedTicket;ownedView={...ownedView,autoSearching:false};render();return;}
  if(action==='marketAsset'){if(!['all','native','bem'].includes(id))throw Error('未知币种筛选');marketAsset=id;render();return;}
  if(action==='campaignFilter'){if(!['all','mine','created','ended'].includes(id))throw Error('未知拼单筛选');campaignFilter=id;render();await Firsto.paintCampaigns();return;}
  if(action==='campaign')return campaignDetail(quantity(id,1000000));if(action==='share')return shareCampaign(quantity(id,1000000));if(action==='same')return sameMiner(quantity(id,1000000));
  if(action==='copyShare'){const input=$('#share-link');try{await navigator.clipboard.writeText(input.value);notice('拼单链接已复制。');}catch{input.select();notice('链接已选中，请按 Ctrl+C 复制。');}return;}
  if(action==='checkReceipt')return checkPendingReceipt();
  if(action==='wallet')return connect(id);if(action==='connect')return connect();if(action==='sign')return signReview();if(action==='refresh'){await refresh({force:true});refreshDerivedData(undefined,{force:true});return;}
  if(action==='gotoDeploy'){location.hash='deploy';return;}if(action==='preflight'){const r=await api('/api/preflight?chain='+chain);$('#preflight-result').innerHTML=`<div class="note">${row('核验区块',r.block)}${row('管理钱包原生币余额',amount(r.managerBalance)+' '+protocol().nativeSymbol)}${row('当前 Gas 价格',C.formatUnits(r.gasPrice,9)+' gwei')}${row('服务器可签名/广播','不能；签名仅在用户钱包')}</div>`;return;}
  if(action==='export'){download('tapeflow-miner-mainnet-deployment.json',manifest);return;}if(action==='deploy')return deployStep(id);
  if(action==='pendingFunds'){if(!data?.ready||!account)throw Error('请先连接钱包并重新读取');const html=creditMarkup();if(!html)return notice('没有待处理款项，无需提取。');return open('待处理款项',html);}
  if(action==='exchangeUpgrade')return exchangeUpgrade();
  if(action==='freshUpgrade')return freshUpgrade();
  if(action==='retiredFunds')return retiredFunds();
  if(action==='recoverRetired')return recoverRetired(id);
  if(action==='retryRetired')return recoverRetired(id,true);
  if(action==='deployFreshStep')return deployFreshStep(id);
  if(action==='activateFreshUpgrade'){await walletContext();if(account.toLowerCase()!==manifest.policy.platform.toLowerCase()||!$('#fresh-confirm')?.checked)throw Error('请用管理钱包核对并勾选新版启用确认');await api('/api/activate-fresh-upgrade',{method:'POST',headers:{'content-type':'application/json','x-local-csrf':session.csrf},body:JSON.stringify({chain,freshArtifactHash:id})});[manifest,artifacts]=await Promise.all([api('/api/manifest'),api('/api/artifacts')]);$('#dialog').close();await refresh();notice('本地已启用正式发行市场；网站未发布。');return;}
  if(action==='legacyExchangeCheck'){const old=await api('/api/exchange-upgrade-legacy?chain='+chain),net=manifest.networks[chain],inactive=net.exchangeUpgrade?.active!==true;return open('旧版挂单 / 出价检查',row('确认区块',old.block)+'<div class="note">以下订单不自动迁移，也不替用户取消。未处理完不允许切换；已过期但仍有锁款的出价也要退回。旧款继续属于原用户。</div>'+old.openOrders.map(i=>row('旧挂单 #'+i,old.owners.orders[i])+btn('撤销本人旧挂单','cancelOrder',i,'secondary',!inactive||old.owners.orders[i].toLowerCase()!==account?.toLowerCase())).join('')+old.openBids.map(i=>row('旧出价 #'+i,old.owners.bids[i])+btn('撤销本人旧出价 / 退回款项','cancelBid',i,'secondary',!inactive||old.owners.bids[i].toLowerCase()!==account?.toLowerCase())).join('')+(!old.openOrders.length&&!old.openBids.length?'<div class="note">本次确认区块没有未结清旧挂单 / 出价。这里只读核对，不代表旧合约被关闭。</div>':''));}
  if(action==='deployExchangeUpgrade')return deployExchangeUpgrade();
  if(action==='activateExchangeUpgrade'){await walletContext();if(account.toLowerCase()!==manifest.policy.platform.toLowerCase())throw Error('请用已指定管理钱包确认本地切换');if(!$('#upgrade-confirm')?.checked)throw Error('请先核对新版地址并勾选切换确认');manifest=await api('/api/activate-exchange-upgrade',{method:'POST',headers:{'content-type':'application/json','x-local-csrf':session.csrf},body:JSON.stringify({chain,hash:id})});artifacts=await api('/api/artifacts');$('#dialog').close();await refresh();notice('本地已启用直接到账交易合约；网站未发布。');return;}
  if(action==='prepareHarvest')return prepareHarvest();
  if(action==='checkBridge'){const result=await api('/api/bridge-status?guid='+encodeURIComponent(id));open('真实跨链消息状态',row('GUID',id)+row('状态',({delivered:'目标协议已执行接收；BEM 分发另查回执',waiting:'等待目标消息', 'verified-awaiting-execution':'消息已到，等待目标执行'})[result.state])+row('目标链',C.assertMainnet(196).name)+'<div class="note">只有实际目标链金库 BEM 可以分发，不把源链成功或消息到达当作用户已收收益。</div>');return;}
  if(action==='recoverDeploy')return recoverDeployment();
  if(action==='verifyDeploy')return verifyDeployment(id||undefined);
  if(action==='nextPage'){page++;return refresh();}if(action==='previousPage'){page=Math.max(0,page-1);return refresh();}
  if(action==='live')return liveMarket();
  if(action==='lookupEmergency')return form('按编号查询应急提案',field('链上提案编号','proposal','','number','min="1" required'),async v=>emergencyReview(quantity(v.proposal,1000000)),'只读查看并核对');
  if(action==='emergencyReview')return emergencyReview(quantity(id,1000000));
  if(action==='executionPlan'){const r=await api('/api/execution-plan?chain='+chain);return open('有限执行钱包待办',row('执行钱包',r.executor||manifest.policy.executor)+`<div class="note warning">无签名计划不等于已经执行。本页面仍须钱包逐笔确认，服务器没有签名或广播能力。</div>`+r.jobs.map(j=>`<section class="card">${row('募集单','#'+j.campaign)}${row('拟执行动作',j.method)}${row('原因',j.reason)}${btn('重新核验 / 准备执行','executeJob',j.campaign+':'+j.method,'',!account)}</section>`).join('')+(r.jobs.length?'':empty('本页暂无可执行待办'))+(r.waiting||[]).map(x=>row('募集单 #'+x.id+' 暂待核验',x.reason)).join(''));}
  await walletContext();if(!data?.ready)throw Error('该链真实合约尚未部署完成');const numeric=Number(id),exchange=contract('exchange',true),shares=contract('shares',true),campaigns=contract('campaigns',true);
  if(action==='lockOwned'){const [collection,tokenId]=id.split(':');return lockMiner({collection,tokenId});}
  if(action==='executeJob'){if(![manifest.policy.executor,manifest.policy.platform].some(a=>a.toLowerCase()===account.toLowerCase()))throw Error('请切到已配置执行钱包或管理钱包');const [campaign,method]=id.split(':'),r=await api('/api/execution-plan?chain='+chain),job=r.jobs.find(j=>j.campaign===Number(campaign)&&j.method===method);if(!job)throw Error('待办状态已变化，未准备交易');return transaction('执行募集单 #'+campaign+' · '+method,[{build:()=>campaigns[method].populateTransaction(...job.args,{gasPrice:BigInt(job.gasPrice),...(job.gasLimit?{gasLimit:BigInt(job.gasLimit)}:{})})}],row('实际目标合约',job.to)+row('仅执行固定订单 / 原地址退款',job.reason));}
  if(action==='same')return sameMiner(numeric);
  if(action==='list'){const s=seriesById(numeric);if(!s)throw Error('此份额尚未核验，请重新查找');return form('出售矿机份额',`${V.certificateDetails(numeric,s.tokenId,{...viewContext(),showChainDetails:false})}${assetField()}${field('出售份数','quantity','1','number',`min="1" max="${s.held}" required`)}${field('每份售价','price','1')}${field('有效期（天）','days','7','number','min="1" max="30"')}`,async v=>{const q=quantity(v.quantity,s.held),price=C.parseUnits(v.price,v.asset===ethers.ZeroAddress?18:8),deadline=expiresDays(v.days);return transaction('挂牌出售',await shareApproval(()=>exchange.list.populateTransaction(numeric,q,v.asset,price,deadline)),V.certificateDetails(numeric,s.tokenId,{...viewContext(),showChainDetails:false})+row('币种',symbol(v.asset))+row('每份售价',v.price+' '+symbol(v.asset))+row('份数',q)+row('到期自动下架时间',new Date(deadline*1000).toLocaleString()));});}
  if(action==='buy'){const purchaseContext=flowContext(),o=await exchange.orders(numeric),available=await exchange.orderAvailable(numeric),info=await shares.seriesInfo(o.series),minerName=info.collection.toLowerCase()===protocol().tapeOut.toLowerCase()?'TapeOut':info.collection.toLowerCase()===protocol().behemoth.toLowerCase()?'Behemoth':'官方';await walletContext(purchaseContext);if(BigInt(available)<=0n||o.cancelled||BigInt(o.unitPrice)<=0n)throw Error('所选挂单已失效、售完或暂不可购买，请重新选择；尚未准备付款。');return form('购买矿机份额',row('矿机',minerName+' #'+info.tokenId)+row('整机共',info.total+' 份')+row('币种',symbol(o.asset))+row('每份价格',amount(o.unitPrice,o.asset)+' '+symbol(o.asset))+field('购买份数','quantity','1','number',`min="1" max="${available}" required`),async v=>{const q=quantity(v.quantity,Number(available)),quote=await exchange.quoteOrder(numeric,q),metadata={kind:'purchase',order:String(numeric),series:String(o.series),tokenId:String(info.tokenId),total:Number(info.total),quantity:q,minerName,buyer:account,seller:o.seller};return transaction('购买份额',await tokenPayment(o.asset,quote.payment,exchange.target,()=>exchange.fill.populateTransaction(numeric,q,o.unitPrice,quote.payment,{value:o.asset===ethers.ZeroAddress?quote.payment:0})),row('购买资产',minerName+' 矿机 #'+info.tokenId)+row('本次购买',q+' 份 / 整机 '+info.total+' 份')+row('成交价款',amount(quote.gross,o.asset)+' '+symbol(o.asset))+row('买家额外服务费',amount(quote.buyerFee,o.asset)+' '+symbol(o.asset))+row('买家实际支付',amount(quote.payment,o.asset)+' '+symbol(o.asset)),metadata);});}
  if(action==='cancelOrder')return transaction('撤销份额挂单',[{build:()=>exchange.cancel.populateTransaction(numeric)}]);
  if(action==='bid'){const info=await shares.seriesInfo(numeric),certificate=V.certificateDetails(numeric,info.tokenId,{...viewContext(),showChainDetails:false});return form('同机份额出价',certificate+assetField()+field('求购份数','quantity','1','number','min="1" max="20" required')+field('每份出价','price','1')+field('有效期（天）','days','3','number','min="1" max="30"')+'<div class="note">出价需锁定对应价款和最多 0.5% 买方费；任何同机持有人可自愿接受。未成交部分可撤销或过期后取回。</div>',async v=>{const q=quantity(v.quantity),price=C.parseUnits(v.price,v.asset===ethers.ZeroAddress?18:8),funding=await exchange.bidFunding(q,price),deadline=expiresDays(v.days);return transaction('锁款并提交出价',await tokenPayment(v.asset,funding,exchange.target,()=>exchange.createBid.populateTransaction(numeric,q,v.asset,price,deadline,{value:v.asset===ethers.ZeroAddress?funding:0})),certificate+row('本次锁款',amount(funding,v.asset)+' '+symbol(v.asset)));});}
  if(action==='acceptBid'){const b=await exchange.bids(numeric),held=await shares.balanceOf(account,b.series),info=await shares.seriesInfo(b.series),certificate=V.certificateDetails(b.series,info.tokenId,{...viewContext(),showChainDetails:false});return form('接受同机出价',certificate+row('出价币种',symbol(b.asset))+row('每份价格',amount(b.unitPrice,b.asset)+' '+symbol(b.asset))+field('出售份数','quantity','1','number',`min="1" max="${held<b.remaining?held:b.remaining}" required`),async v=>{const q=quantity(v.quantity,Number(held<b.remaining?held:b.remaining)),quote=await exchange.saleQuote(b.series,account,q,b.unitPrice);return transaction('接受出价并成交',await shareApproval(()=>exchange.acceptBid.populateTransaction(numeric,q,b.unitPrice)),certificate+row('卖家服务费',amount(quote.sellerFee,b.asset)+' '+symbol(b.asset))+row(proceedsLabel(),amount(quote.sellerReceives,b.asset)+' '+symbol(b.asset)));});}
  if(action==='cancelBid')return transaction('撤销未成交出价',[{build:()=>exchange.cancelBid.populateTransaction(numeric)}],'<div class="note">'+(data.exchangeMode==='direct'?'未成交款直接退回原买家钱包；转账失败才保留为原买家待提取款。':'未成交资金退为原买家可提取款项，之后由本人选择收款地址提取。')+'不退还已消耗 Gas。</div>');
  if(action==='withdraw'||action==='legacyWithdraw'||action==='campaignCredit')return form('提取本人可提取款',field('本人选择的收款地址','recipient',account)+'<div class="note">只能提取当前钱包自己的债权。地址拒收时款项不会被抹掉；可由本人改选兼容地址重试。</div>',async v=>{const recipient=ethers.getAddress(C.assertRealWallet(v.recipient)),target=action==='legacyWithdraw'?new ethers.Contract(manifest.networks[chain].records.exchange.address,artifacts.MinerShareExchange.abi,signer):exchange;return transaction(action==='campaignCredit'?'提取募集结余':(action==='legacyWithdraw'?'提取旧版 ':'提取 ')+symbol(id)+' 成交 / 出价结余',[{build:()=>action==='campaignCredit'?campaigns.withdrawCreditTo.populateTransaction(recipient):target.withdrawCredit.populateTransaction(id,recipient)}],row('实际提取合约',action==='campaignCredit'?campaigns.target:target.target)+row('收款地址',recipient));});
  if(action==='claim'||action==='retry')return transaction(action==='claim'?'收取并向当前持有人分发 BEM':'重试原受益人 BEM 到账',[{build:()=>action==='claim'?shares.claim.populateTransaction(numeric):shares.retryPayment.populateTransaction(numeric,account)}],'<div class="note">这一笔会收取并按份额分发 BEM。无需新增授权，只支付 Gas；确认后显示你实际收到的数量，未到账项会单独提示。</div>',{kind:'harvest',mode:action==='claim'?'claim':'retry',series:[String(numeric)]});
  if(action==='batch')return form('一键收取 BEM',field('低于个人数量时跳过（BEM）','minimum',localStorage.getItem('miner-mainnet-minimum')||'0.01')+'<div class="note">每批最多 4 台，仅比较 BEM 数量。预览与执行间可能变化；失败检查也可能耗 Gas。</div>',async v=>{const min=C.parseUnits(v.minimum,8),ids=[];let total=0n;for(const s of customerSeries().filter(s=>s.held&&!s.redeemed&&!s.quarantined)){const n=await shares.expected(s.id,account);if(n>0n&&n>=min&&ids.length<4){ids.push(s.id);total+=n;}}if(!ids.length)throw Error('没有达到个人 BEM 数量门槛的凭证');localStorage.setItem('miner-mainnet-minimum',v.minimum);return transaction('一键分发实际 BEM',[{build:()=>shares.claimBatch.populateTransaction(ids,min)}],row('本批凭证',ids.map(id=>V.certificateName(seriesById(id)?.tokenId)).join('、'))+row('个人预计分到（非保证）',amount(total,protocol().bem)+' BEM'),{kind:'harvest',mode:'batch',series:ids.map(String)});});
  if(action==='more'){const s=seriesById(numeric);if(!s)throw Error('此份额尚未核验，请重新查找');return open('凭证及份额操作',row('当前链 / 份额合约',protocol().name+' / '+shares.target)+row('底层资产合约',s.collection)+row('底层编号',s.tokenId)+row('固定份数',s.total)+row('当前钱包持有',s.held)+'<div class="actions">'+btn('转赠份额','gift',numeric)+btn('赎回完整资产','redeem',numeric,'danger',s.held!==s.total)+btn('重试已分配 BEM','retry',numeric,'secondary',BigInt(s.debt)===0n)+'</div>');}
  if(action==='gift')return form('免费转赠份额',field('收取方公开地址','recipient','')+field('转赠份数','quantity','1','number','min="1" max="20"')+'<div class="note">只支付 Gas，不收成交服务费。未分发 BEM 随份额转移；收取方以后出售按二级双边费。</div>',async v=>transaction('转赠矿机份额',[{build:()=>shares.safeTransferFrom.populateTransaction(account,ethers.getAddress(C.assertRealWallet(v.recipient)),numeric,quantity(v.quantity),'0x')} ]));
  if(action==='redeemCancel')return cancelRedemptionOrder(id);
  if(action==='redeem')return prepareRedemption(numeric);
  if(action==='lock')return lockMiner();if(action==='campaign')return campaignDetail(numeric);if(action==='share')return shareCampaign(numeric);if(action==='createCampaign')return createCampaign(numeric);
  if(action==='listWhole'){const nft=new ethers.Contract(protocol().voucher,['function ownerOf(uint256) view returns(address)','function getApproved(uint256) view returns(address)','function approve(address,uint256)'],signer),whole=contract('whole',true);return form('出售完整权益供拼单',field('完整权益编号','tokenId','','text','required')+field('整份价格（OKB）','price','1')+field('有效期（天）','days','3','number','min="1" max="30"'),async v=>{const tokenId=BigInt(v.tokenId),price=C.parseUnits(v.price,18),deadline=expiresDays(v.days);if((await nft.ownerOf(tokenId)).toLowerCase()!==account.toLowerCase())throw Error('不是完整权益持有人');const approved=(await nft.getApproved(tokenId)).toLowerCase()===whole.target.toLowerCase();return transaction(approved?'挂牌完整权益':'仅授权完整权益',[{build:()=>approved?whole.list.populateTransaction(tokenId,price,deadline):nft.approve.populateTransaction(whole.target,tokenId)}],row('整份售价',v.price+' OKB')+'<div class="note">完整权益挂牌没有重复收取拼单成功费；存在未清偿份额时不允许挂牌整份资产。</div>');});}
  if(action==='fulfill'||action==='terminate'||action==='exitCampaign')return transaction(({fulfill:'执行原市场采购',terminate:'取消或证明失败后进入退款',exitCampaign:'退出本人募集认购'})[action],[{build:()=>campaigns[({exitCampaign:'withdrawContribution'})[action]||action].populateTransaction(numeric,...(action==='fulfill'?[{gasLimit:manifest.networks[chain].atomicCampaignVersion?8000000n:6000000n}]:[]))}],'<div class="note">'+(action==='exitCampaign'&&['MinerCampaignsV2','AtomicMinerCampaigns'].includes(manifest.networks[chain].records.campaigns.name)?'退出时直接退回原参与账户；拒收 BNB 时退等额 WBNB。正常到账无需提现；只有两种转账都失败才保留原受益人应退款。':'采购真实结果以 Campaign 状态及 NFT 实际入库为准。进入退款不代表已经退回钱包；需执行退款及核验到账回执。')+'</div>');
  if(action==='refund'){
    const people=await campaigns.people(numeric),p=await campaigns.campaigns(numeric),isInitiator=p.initiator.toLowerCase()===account.toLowerCase();
    return form('执行失败拼单退款',field('退款起始序号','start','0','number',`min="0" max="${Math.max(0,people.length-1)}"`)+field('本批人数','count','4','number','min="1" max="20"')+(isInitiator?'<label class="check-row"><input type="checkbox" name="direct"><span>由发起人钱包直接支付 Gas，不从预存预算报销（高 Gas / 预算不足时的兜底）</span></label>':'')+'<div class="note">正常路径由发起人预存预算报销。预算不足保留退款债务，不扣参与者本金；原始发起人可改用直接付 Gas 的退款入口。</div>',async v=>{
      const start=Number(v.start);if(!Number.isSafeInteger(start)||start<0||start>=people.length)throw Error('退款起点无效');const maxGasPrice=await campaigns.MAX_REFUND_GAS_PRICE(),fees=await provider.getFeeData(),direct=v.direct==='on';if(!direct&&(fees.gasPrice||0n)>maxGasPrice)throw Error('Gas 高于报销上限；请原始发起人使用直接付 Gas 的兜底入口');
      return transaction('退回原付款地址',[{build:()=>campaigns[direct?'refundByInitiator':'refund'].populateTransaction(numeric,start,quantity(v.count),{gasPrice:fees.gasPrice||maxGasPrice})}],row('退款 Gas 支付',direct?'原始发起人钱包直接支付':'发起人预存预算报销'));
    });
  }
  if(action==='topup')return form('发起人追加退款预算',field('追加 '+protocol().nativeSymbol,'value','0.003'),async v=>transaction('追加退款 Gas 预算',[{build:()=>campaigns.topUpReserve.populateTransaction(numeric,{value:C.parseUnits(v.value,18)})}]));
  if(action==='pause')return transaction(data.paused?'恢复主网业务':'暂停主网业务',[{build:()=>shares.setPaused.populateTransaction(!data.paused)}]);
  if(action==='emergencyConfirm'){if(account.toLowerCase()!==manifest.policy.emergencyApprover.toLowerCase())throw Error('只有固定核对确认地址能够执行第二笔');const p=await readEmergency(quantity(id,1000000));return transaction('第二地址核对并执行应急转移',[{build:()=>contract('rescue',true).confirm.populateTransaction(p.id,p.digest)}],emergencySummary(p));}
  if(action==='emergencyClose'){const [method,proposal]=id.split(':');if(!['cancel','rejectProposal','expire'].includes(method))throw Error('未知提案关闭操作');const p=await readEmergency(quantity(proposal,1000000));return transaction('关闭应急提案（不转移矿机）',[{build:()=>contract('rescue',true)[method].populateTransaction(p.id)}],emergencySummary(p));}
  if(action==='approveRestoreNft'){const s=quantity($('[name="admin-series"]').value,1000000),rescue=contract('rescue',true),info=await shares.seriesInfo(s),recipient=await rescue.externalOwner(s);if(recipient===ethers.ZeroAddress||recipient.toLowerCase()!==account.toLowerCase())throw Error('请用这台矿机实际撤离接收钱包进行单枚授权');const nft=new ethers.Contract(info.collection,['function getApproved(uint256) view returns(address)','function approve(address,uint256)'],signer);if((await nft.getApproved(info.tokenId)).toLowerCase()===rescue.target.toLowerCase())throw Error('此枚 NFT 已授权；请由发起人提案、核对方确认恢复入库');return transaction('仅授权恢复入库所需的指定 NFT',[{approvalOnly:true,build:()=>nft.approve.populateTransaction(rescue.target,info.tokenId)}],row('实际撤离接收钱包',recipient)+row('NFT 合约 / 编号',info.collection+' / '+info.tokenId)+row('仅授权双地址应急合约',rescue.target));}
  if(['rescue','evacuate','resume','restoreSafe'].includes(action)){
    if(account.toLowerCase()!==manifest.policy.platform.toLowerCase())throw Error('只有固定发起地址能够提交');const s=quantity($('[name="admin-series"]').value,1000000),reason=ethers.encodeBytes32String($('[name="admin-reason"]').value),rescue=contract('rescue',true),info=await shares.seriesInfo(s);
    if(action==='resume')return transaction('核验并恢复业务（不转移矿机）',[{build:()=>rescue.resume.populateTransaction(s)}]);
    const destination=action==='evacuate'?ethers.getAddress(C.assertRealWallet($('[name="admin-destination"]').value.trim())):ethers.ZeroAddress,from=action==='restoreSafe'?await rescue.externalOwner(s):await rescue.custodian(s);
    if(action==='restoreSafe'){if(from===ethers.ZeroAddress)throw Error('此矿机不在撤离接收地址');const nft=new ethers.Contract(info.collection,['function getApproved(uint256) view returns(address)'],provider);if((await nft.getApproved(info.tokenId)).toLowerCase()!==rescue.target.toLowerCase())throw Error('实际接收钱包需先用“单枚 NFT 恢复授权”，授权不是重新入库');}
    const method=({rescue:'proposeRescue',evacuate:'proposeEvacuation',restoreSafe:'proposeRestore'})[action];return transaction('仅发起应急提案（矿机尚不转移）',[{build:()=>rescue[method].populateTransaction(...(action==='evacuate'?[s,destination,reason]:[s,reason]))}],row('矿机合约 / 编号',info.collection+' / '+info.tokenId)+row('当前转出地址',from)+row('接收位置',action==='evacuate'?destination:'固定工厂创建本机兼容金库')+row('固定核对方',manifest.policy.emergencyApprover)+'<div class="note warning">这一笔只提交提案并隔离相关份额，不会转移 NFT。第二地址确认同一提案后才转移，24 小时后不能执行旧提案。</div>');
  }
  if(action==='oldBem'){const s=quantity($('[name="admin-series"]').value,1000000),rescue=contract('rescue'),history=await rescue.history(s);return form('恢复旧金库实际 BEM',row('已记录金库',history.join(' / '))+field('旧金库公开地址','vault',history[0]||'')+'<div class="note">仅从真实记录且属于本凭证的旧金库恢复 BEM，不更改矿机、份数或收益归属；尚未分配的 BEM 仍须按当前持有人分发。</div>',async v=>transaction('恢复旧金库 BEM',[{build:()=>shares.recoverOldVaultBem.populateTransaction(s,ethers.getAddress(v.vault))}]));}
  if(action==='emergencyBem'){const s=quantity($('[name="admin-series"]').value,1000000);if(!await contract('rescue').isRecoveryOwner(s,account))throw Error('只有这台矿机已记录的撤离接收钱包能补回 BEM');return form('补回恢复期间的真实 BEM',field('本次补回 BEM 数量','value','','text','required')+'<div class="note warning">这会从该矿机已记录的撤离接收钱包实际转出 BEM，进入指定矿机的收益账本；不是凭空增加收益。已赎回时归还原赎回受益人。</div>',async v=>{const value=C.parseUnits(v.value,8);if(value===0n)throw Error('请输入实际补回数量');return transaction('补回应急期间 BEM',await tokenPayment(protocol().bem,value,shares.target,()=>shares.creditEmergencyBem.populateTransaction(s,value),'转入指定矿机收益账本'),row('凭证',s)+row('实际转出',v.value+' BEM'));});}
  if(action==='admit')return admitVoucher();if(action==='sourceHarvest')return sourceHarvest(numeric);throw Error('操作尚未接入，未发起交易');
}
function download(name,value){const blob=new Blob([JSON.stringify(value,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();URL.revokeObjectURL(url);}
async function lockMiner(selection){
  const choices=chain===56?[[protocol().tapeOut,'TapeOut 官方'],[protocol().behemoth,'Behemoth 官方']]:[[protocol().voucher,'X Layer 官方完整权益']];
  const context={chain,account};await walletContext();
  form('选择我的矿机并拆分',`<div id="owned-picker"><label class="form-field"><span>我持有的官方矿机</span><select name="miner"><option value="">正在读取钱包矿机…</option></select></label><p class="muted">只读查询，不消耗 Gas。</p></div>${field('拆分凭证份数','total','5','number','min="1" max="20" required')}<details class="note"><summary>未找到？手工输入（备用）</summary><label class="check-row"><input type="checkbox" name="manual"><span>本次使用手工指定矿机</span></label><label class="form-field"><span>官方资产合约</span><select name="collection">${choices.map(([a,name])=>`<option value="${a}">${name}</option>`).join('')}</select></label>${field('矿机 / 权益编号','tokenId')}</details><div class="note warning">授权和入库分开确认。实际进入独立金库后才发行份额，总份数不能修改；应急转移需固定两地址共同确认。</div>`,async v=>{
    if(chain!==context.chain||account!==context.account)throw Error('钱包或链已变化，请重新打开矿机选择');
    if(v.manual!=='on'){if(!v.miner)throw Error('请先选择一台已核验矿机，或使用手工备用入口');[v.collection,v.tokenId]=v.miner.split(':');}
    if(!choices.some(([a])=>a.toLowerCase()===v.collection?.toLowerCase()))throw Error('只允许指定官方资产');
    if(!/^\d{1,30}$/.test(v.tokenId))throw Error('请输入有效资产编号');const id=BigInt(v.tokenId),total=quantity(v.total),nft=new ethers.Contract(v.collection,['function ownerOf(uint256) view returns(address)','function getApproved(uint256) view returns(address)','function isApprovedForAll(address,address) view returns(bool)','function approve(address,uint256)'],signer),shares=contract('shares',true),adapter=contract('adapter');
    if((await nft.ownerOf(id)).toLowerCase()!==account.toLowerCase())throw Error('当前钱包不是整机 / 完整权益的持有人');if(!await adapter.eligible(v.collection,id))throw Error('未满足官方挖矿及来源准入');
    const approved=(await nft.getApproved(id)).toLowerCase()===shares.target.toLowerCase()||await nft.isApprovedForAll(account,shares.target);
    return transaction(approved?'入库并发行固定份额':'仅授权指定 NFT',[{approvalOnly:!approved,label:approved?'真正入库并发份额':'本笔仅授权指定 NFT，确认后自动准备入库预览',continueTitle:'存入矿机并拆分',continueRequests:approved?undefined:()=>[{build:()=>shares.lockMiner.populateTransaction(v.collection,id,total)}],build:()=>approved?shares.lockMiner.populateTransaction(v.collection,id,total):nft.approve.populateTransaction(shares.target,id)}],row('资产合约',v.collection)+row('编号',v.tokenId)+row('固定份数',total)+row(approved?'入库份额合约':'单枚授权对象',shares.target));
  });
  const host=$('#owned-picker');
  const current=()=>host.isConnected&&$('#dialog').open&&$('#owned-picker')===host&&chain===context.chain&&account===context.account;
  let pickerRounds=0,pickerBusy=false,pickerTimer;
  async function read(reset=false){
    if(!current()||pickerBusy)return;
    clearTimeout(pickerTimer);if(reset)pickerRounds=0;pickerBusy=true;
    const previous=host.querySelector('select[name="miner"]')?.value;
    if(reset||!host.querySelector('select[name="miner"]'))host.innerHTML='<label class="form-field"><span>我持有的官方矿机</span><select name="miner"><option value="">正在读取钱包矿机…</option></select></label><p class="muted">只读查询，不消耗 Gas；请稍候。</p>';
    try{
      const result=await api(`/api/owned-miners?chain=${context.chain}&address=${context.account}&reset=${reset?1:0}`);
      if(!current())return;V.ownedResponse(result,{...context,protocol:protocol()});pickerRounds++;
      host.innerHTML=`<label class="form-field"><span>我持有的官方矿机</span><select name="miner"><option value="">请选择矿机</option>${result.rows.map(r=>`<option value="${esc(r.collection+':'+r.tokenId)}" ${r.eligible?'':'disabled'}>${esc(r.name+' #'+r.tokenId+' · '+r.reason)}</option>`).join('')}</select></label><p class="muted">${esc(result.complete?(result.total?'已核验全部 '+result.total+' 台官方资产':'此区块未持有 TapeOut / Behemoth 官方资产'):'已找到 '+result.found+' / '+result.total+' 台，'+(pickerRounds<32?'正在自动继续查找':'可以继续查找更早的矿机'))}${esc(' · 区块 '+result.block)}。签名前重新核验归属及准入。</p><div class="actions"><button type="button" class="btn secondary" data-owned-refresh>刷新我的矿机</button>${!result.complete&&!result.exhausted?'<button type="button" class="btn secondary" data-owned-continue>继续查找更早矿机</button>':''}</div>`;
      const selected=result.rows.find(r=>r.eligible&&r.collection+':'+r.tokenId===previous)||(selection?result.rows.find(r=>r.eligible&&r.collection.toLowerCase()===selection.collection?.toLowerCase()&&r.tokenId===selection.tokenId):result.rows.find(r=>r.eligible));
      if(selected)host.querySelector('select').value=selected.collection+':'+selected.tokenId;
      host.querySelector('[data-owned-refresh]').addEventListener('click',()=>read(true));host.querySelector('[data-owned-continue]')?.addEventListener('click',()=>{pickerRounds=0;read();});
      if(!result.complete&&!result.exhausted&&pickerRounds<32)pickerTimer=setTimeout(()=>{if(current()&&!busy)read();},180);
    }catch(error){if(!current())return;host.innerHTML=`<p class="note warning">读取矿机失败：${esc(V.friendlyError(error))}。这不表示钱包没有矿机。</p><button type="button" class="btn secondary" data-owned-refresh>重试读取</button>`;host.querySelector('[data-owned-refresh]').addEventListener('click',()=>read(true));}
    finally{pickerBusy=false;}
  }
  read(!selection);
}
function officialCurrent(panel){return panel&&panel===officialPanel&&panel.host===$('#official-panel')&&$('#dialog').open&&panel.chain===chain&&panel.account===account;}
function paintOfficial(panel){
  if(!officialCurrent(panel))return;const source=panel.source;
  const progress=V.officialProgress(source,panel.error);if(panel.progressMarkup!==progress){$('#official-progress').innerHTML=progress;panel.progressMarkup=progress;}
  $('#official-error').innerHTML=panel.error?'<div class="note warning">读取暂未完成，已显示的结果会保留。'+esc(panel.error)+'</div>'+btn('继续读取','officialContinue')+btn('重新读取全部','officialReset'):source?.complete?btn('刷新全部矿机','officialReset'):btn(panel.paused?(panel.running?'正在暂停…':'继续核验'):'暂停核验',panel.paused?'officialContinue':'officialPause','','secondary',panel.paused&&panel.running);
  for(const button of document.querySelectorAll('[data-action="officialSort"]'))button.setAttribute('aria-pressed',String(button.dataset.id===officialSort));
  if(!source)return;const grid=$('#official-grid'),rows=source.rows,ctx={...viewContext(),account:panel.account},available=rows.filter(o=>!panel.verifiedOnly||o.eligible===true),windowed=CustomerFlow.windowed(available,{order:panel.order,limit:panel.limit||18,sort:r=>V.sortOfficial(r,officialSort)});panel.order=windowed.order;
  const visible=new Set(windowed.rows.map(o=>o.id));for(const [id,entry]of panel.nodes)if(!visible.has(id)){entry.node.hidden=true;if(panel.nodes.size>36){entry.node.remove();panel.nodes.delete(id);}}
  windowed.rows.forEach((o,i)=>{let entry=panel.nodes.get(o.id);if(!entry){entry={node:document.createElement('div')};entry.node.className='official-item';panel.nodes.set(o.id,entry);}const signature=JSON.stringify(o);if(entry.signature!==signature){const expanded=Array.from(entry.node.querySelectorAll?.('details')||[],d=>d.open);entry.node.innerHTML=V.officialCard(o,ctx);Array.from(entry.node.querySelectorAll?.('details')||[]).forEach((d,i)=>{d.open=expanded[i]===true;});V.decorateCurrencies(entry.node);entry.signature=signature;}entry.node.hidden=false;if(grid.children[i]!==entry.node)grid.insertBefore(entry.node,grid.children[i]||null);});
  const controls=$('#official-window-controls');if(controls)controls.innerHTML='<span>本次显示 '+windowed.rows.length+' / '+windowed.total+' 台'+(!source.complete?' · 核验中':'')+'</span>'+(windowed.more?btn('再显示 18 台','officialMore'):'')+(windowed.dirty?btn('按最新结果更新排序','officialResort'):'');
  const filterEmpty=$('#official-filter-empty');if(filterEmpty)filterEmpty.hidden=!panel.verifiedOnly||available.length>0;
  if(!rows.length)grid.innerHTML=V.emptyState('官网当前快照没有在售的官方矿机','仅限 TapeOut / Behemoth 官方矿机，不包含 Firsto 独立订单。');
}
async function continueOfficial(panel){
  if(!officialCurrent(panel)||panel.running)return;if(!panel.source)return liveMarket(true);panel.running=true;panel.paused=false;panel.error='';paintOfficial(panel);
  try{while(officialCurrent(panel)&&panel.source&&!panel.source.complete&&!panel.paused){
    const source=await api('/api/live?chain=56&cursor='+encodeURIComponent(panel.source.session));if(!officialCurrent(panel))return;V.officialResponse(source,viewContext());if(source.session!==panel.source.session||source.scanned<panel.source.scanned||source.total!==panel.source.total)throw Error('市场读取会话已变化，请刷新全部');panel.source=source;liveRows=source.rows;paintOfficial(panel);
  }}catch(error){if(officialCurrent(panel)){panel.error=V.friendlyError(error);paintOfficial(panel);}}finally{panel.running=false;if(officialCurrent(panel))paintOfficial(panel);}
}
async function liveMarket(reset=false){
  if(chain!==56)throw Error('整机市场当前仅启用 BSC');const previous=!reset&&officialPanel?.chain===chain&&officialPanel?.account===account?officialPanel:null;if(!previous)officialSort='recent';
  open('挑选整机，发起拼单',(typeof Firsto==='undefined'?'':Firsto.sourceTabs('official'))+'<section id="official-panel"><p class="muted">挑选 TapeOut / Behemoth 官方矿机，核验通过后可发起拼单。创建拼单不代表已买到矿机。</p><div class="official-toolbar"><div class="tabs official-sort" role="group" aria-label="价格与预计日产出排序"><span class="official-sort-label" aria-hidden="true">排序方式</span>'+[['priceAsc','价格 ↑'],['priceDesc','价格 ↓'],['dailyDesc','日产出 ↓'],['dailyAsc','日产出 ↑'],['recent','最新挂牌']].map(([id,label])=>(id==='recent'?'<label class="official-verified"><input id="official-verified" type="checkbox" data-action="officialVerified">已核验</label>':'')+'<button type="button" data-action="officialSort" data-id="'+id+'" aria-pressed="'+(id===officialSort)+'">'+label+'</button>').join('')+'</div><div id="official-progress">'+V.officialProgress()+'</div></div><div id="official-error"></div><div id="official-grid" class="grid"></div><div id="official-filter-empty" class="official-filter-empty" hidden>'+V.emptyState('暂无已核验矿机','仅显示核验通过的矿机；可取消勾选查看全部候选。')+'</div>'+V.details('市场范围与数据说明','<p>读取官网市场快照中全部可枚举的官方矿机候选，不只取前 12 条。官网参考价会明确标注“待链上核验”，核验通过前不能发起拼单。</p><p>分批核验可能使用不同的安全确认区块，不保证固定日产或即时成交。采购前继续重新核验报价、归属、授权与准入。</p><p>Firsto 使用独立采购通道，可在上方切换来源。订单编号、签名和费用不会与原市场混用。<a href="https://firsto.ai/circuits" target="_blank" rel="noopener noreferrer">查看 Firsto 市场 ↗</a></p>')+'</section>');
  $('#official-grid').insertAdjacentHTML('afterend','<div id="official-window-controls" class="catalog-window-controls"></div>');
  const panel={host:$('#official-panel'),chain,account,verifiedOnly:previous?.verifiedOnly||false,nodes:new Map(),running:false,paused:previous?.paused||false,order:previous?.order||[],limit:previous?.limit||18,scroll:previous?.scroll||0};officialPanel=panel;$('#official-verified').checked=panel.verifiedOnly;
  if(previous?.source){panel.source=previous.source;paintOfficial(panel);$('#dialog-body').scrollTop=panel.scroll;if(panel.paused)return;return continueOfficial(panel);}
  try{const source=await api('/api/live?chain=56'+(reset?'&reset=1':''));if(!officialCurrent(panel))return;V.officialResponse(source,viewContext());panel.source=source;liveRows=source.rows;paintOfficial(panel);await continueOfficial(panel);}catch(error){if(officialCurrent(panel)){panel.error=V.friendlyError(error);paintOfficial(panel);}}
}
async function createCampaign(listing,expected){
  C.assertTransactionChain(chain);const context={chain,account,walletVersion};await walletContext(context);
  const market=new ethers.Contract(chain===56?protocol().market:manifest.networks[chain].records.whole.address,['function listingView(uint256) view returns(address seller,address collection,uint256 tokenId,uint96 price,uint16 feeBps,bool valid)'],provider),offer=await market.listingView(listing);
  await walletContext(context);if(!offer.valid||offer.price<=0n)throw Error('原市场挂单无效或报价不可用');if(![protocol().tapeOut,protocol().behemoth].some(address=>address.toLowerCase()===offer.collection.toLowerCase()))throw Error('不是当前支持的官方矿机');
  if(expected&&(expected.source!=='official'||String(listing)!==expected.id||offer.collection.toLowerCase()!==expected.collection.toLowerCase()||String(offer.tokenId)!==expected.tokenId||offer.seller.toLowerCase()!==expected.seller.toLowerCase()||String(offer.price)!==expected.minerPrice||Number(offer.feeBps)!==expected.feeBps||String(offer.price+offer.price/100n)!==expected.target))throw Error('搜索时的矿机或报价已变化，请重新查询并选择；未继续交易。');
  const miner=V.minerName(offer.collection,protocol())+' #'+offer.tokenId,atomic=manifest.networks[chain].records.campaigns?.name==='AtomicMinerCampaigns',target=offer.price+offer.price/100n;
  const checkOffer=async()=>{await walletContext(context);const current=await market.listingView(listing);await walletContext(context);if(!current.valid||current.seller.toLowerCase()!==offer.seller.toLowerCase()||current.collection.toLowerCase()!==offer.collection.toLowerCase()||current.tokenId!==offer.tokenId||current.price!==offer.price||current.feeBps!==offer.feeBps)throw Error('原市场报价或矿机挂单已变化，请重新选择矿机并预览；尚未提交本次交易。');};
  form('发起矿机凭单',row('购买矿机',miner)+row('真实原报价',amount(offer.price)+' '+protocol().nativeSymbol)+field('拆分凭证份数','parts','10','number','min="1" max="20"')+(atomic?CampaignStart.fields(target,10):'')+field('募集有效期（天）','days','3','number','min="1" max="30"')+field('发起人退款 Gas 预算（'+protocol().nativeSymbol+'）','reserve','0.003')+V.campaignVisibility('on','off')+'<div class="note">成功拼单服务费 1%。退回本金及预付成功费，退款 Gas 只用发起人独立预算。原报价变化或已售时停止，不自动换成另一台矿机。</div>',async v=>{
    const parts=quantity(v.parts),deadline=expiresDays(v.days),reserve=C.parseUnits(v.reserve,18),listed=v.listed==='on',campaigns=contract('campaigns',true);await checkOffer();
    const initial=atomic?CampaignStart.quantity(v.initialUnits,parts):0,payment=atomic?CampaignStart.amounts(target,parts,initial,reserve):null;
    return transaction(atomic&&initial?'创建并认购矿机拼单':'创建矿机拼单',[{build:()=>atomic?campaigns.createAndContribute.populateTransaction(listing,parts,deadline,listed,initial,reserve,target,{value:payment.total}):campaigns.create.populateTransaction(listing,parts,deadline,listed,{value:reserve}),beforeSign:checkOffer}],row('购买矿机',miner)+row('采购来源','TapeOut 原市场')+row('原价',amount(offer.price)+' '+protocol().nativeSymbol)+row('TapeFlow 成功拼单费 · 矿机价 1%',amount(offer.price/100n)+' BNB')+row('募集总额',amount(target)+' BNB')+row('固定总份数',parts+' 份')+(atomic?row('我先认购',initial+' 份')+row('我的认购款（含分摊服务费）',amount(payment.contribution)+' BNB')+row('认购成功后剩余',payment.remaining+' 份'):'')+row('募集到期',new Date(deadline*1000).toLocaleString('zh-CN'))+row('展示方式',listed?'公开募集':'链接邀请（不代表链上隐私）')+row('发起人独立预算',amount(reserve)+' '+protocol().nativeSymbol)+(atomic?row('本笔合计（不含网络 Gas）',amount(payment.total)+' BNB')+row('链上办理','创建与本人认购一笔完成；矿机待募集完成后另行采购'):''),{kind:'campaign-create',campaignSource:'original',campaignAddress:campaigns.target,initialUnits:initial,parts});
  });
}
async function campaignDetail(id){
  const context={chain,account},p=await api('/api/campaign?chain='+chain+'&id='+id+(account?'&address='+account:''));if(chain!==context.chain||account!==context.account)return;if(p.chainId!==chain||p.contract?.toLowerCase()!==manifest.networks[chain].records.campaigns?.address.toLowerCase()||(account&&p.wallet?.toLowerCase()!==account.toLowerCase()))throw Error('拼单链接与当前合约不匹配，请重新打开');
  const state=V.phase(p,p.timestamp),remaining=p.parts-p.sold,initiator=p.initiator.toLowerCase()===account?.toLowerCase(),operator=!!account&&[p.initiator,manifest.policy.platform,manifest.policy.executor].some(a=>a.toLowerCase()===account.toLowerCase()),join=state.canJoin&&p.checkKnown&&!p.reasonCode&&!p.paused,actions=[];
  if(p.state===0&&remaining===0&&operator&&p.checkKnown&&!p.reasonCode&&!p.paused)actions.push(btn('执行采购','fulfill',id,''));
  if(p.state===0&&operator&&(initiator||p.checkKnown&&p.reasonCode))actions.push(btn(initiator?'取消募集 / 进入退款':'标记失败 / 进入退款','terminate',id,'danger'));
  if(p.state===3&&operator)actions.push(btn('执行退款','refund',id,''));
  if(p.myUnits>0&&p.state===0)actions.push(btn('退出本人认购','exitCampaign',id));
  if(p.state===3&&initiator)actions.push(btn('追加退款 Gas 预算','topup',id));
  const why=!p.checkKnown?'原市场暂时无法核验，本次不能认购或采购；不代表已经购买失败。':p.reasonCode?V.reasonLabel(p.reasonCode):p.paused?'平台业务已暂停，暂不能继续认购或采购。':'';
  const body='<span class="tag '+state.tone+'">'+esc(state.title)+'</span><h3>'+esc(V.minerName(p.collection,protocol()))+' #'+esc(p.tokenId)+'</h3>'+row('已认购',p.sold+' / '+p.parts+' 份')+(Number.isSafeInteger(p.initiatorUnits)&&p.initiatorUnits>0?row('发起人已认购',p.initiatorUnits+' 份'):'')+row('剩余可认购',remaining+' 份')+(account?row('我已认购',p.myUnits+' 份'):'')+row('采购价格',amount(p.price)+' '+protocol().nativeSymbol)+row('成功服务费（失败退回）',amount(p.fee)+' '+protocol().nativeSymbol)+'<p class="muted">'+esc(state.help)+'</p>'+(why?'<div class="note warning">'+esc(why)+'</div>':'')+(join?(account?'<form>'+field('本次认购份数','quantity','1','number','min="1" max="'+remaining+'" required')+buttons('查看本次付款报价',btn('分享链接','share',id))+'</form>':btn('连接钱包，查看认购报价','connectCampaign',id,'')):'') +(!(join&&account)?'<div class="actions campaign-detail-share">'+btn('分享链接','share',id)+'</div>':'')+(actions.length?V.details('本人 / 执行钱包操作','<div class="actions">'+actions.join('')+'</div>'):'')+V.details('拼单规则与链上详情',row('发起人',p.initiator)+row('固定总份数',p.parts)+row('募集到期',new Date(p.deadline*1000).toLocaleString('zh-CN'))+row('发起人退款预算',amount(p.reserve)+' '+protocol().nativeSymbol)+row('募集展示',p.listed?'公开募集':'仅通过链接进入；链上记录不隐藏')+'<p>每个人最多买当前剩余份数。付款报价按实际空余槽位精确计算，下一步核对后才打开钱包。</p><p>买不到原矿机则进入退款；实际执行后按到账回执核验。拒收 BNB 时可能以等额 WBNB 退原地址。退款 Gas 由发起人承担，不扣参与者本金。</p><p>主动退出认购时直接退回原参与账户，拒收 BNB 时尝试等额 WBNB；两种转账都失败才保留原受益人待恢复款。独立执行服务按既有策略处理采购与退款；网页不代签，等待处理不等于已经到账。</p>');
  open('拼单 #'+id,body,()=>{const f=$('#dialog-body form');if(!f)return;let preparing=false;f.addEventListener('submit',async e=>{e.preventDefault();if(preparing||busy)return;preparing=true;const b=f.querySelector('[type="submit"]');b.disabled=true;try{await walletContext();if(chain!==context.chain||account!==context.account)throw Error('钱包状态已变化，请重新打开拼单');const c=contract('campaigns',true),q=quantity(f.elements.quantity.value,remaining),cost=await c.quote(id,q);await transaction('参与拼单',[{build:()=>c.contribute.populateTransaction(id,q,{value:cost})}],row('购买矿机',V.minerName(p.collection,protocol())+' #'+p.tokenId)+row('本次认购',q+' / '+p.parts+' 份')+row('本次实际支付',amount(cost)+' '+protocol().nativeSymbol));}catch(error){notice(V.friendlyError(error),true);}finally{preparing=false;if(b.isConnected)b.disabled=false;}});});
}
function shareCampaign(id){const url=MinerRelease.link();url.search='?chain='+chain+'&campaign='+id+'&campaignContract='+manifest.networks[chain].records.campaigns.address;url.hash='campaigns';open('分享拼单',`<label class="form-field"><span>拼单邀请链接</span><input id="share-link" class="share-url" readonly value="${esc(url.href)}"></label>${btn('复制链接','copyShare','','')}<div class="note warning">${MinerRelease.shareNote}</div><p class="muted">任何收到有效链接的人都能参与，不需要预先指定钱包；查看链接不消耗 Gas。</p>`);}
async function admitVoucher(){form('X Layer 来源核验 / 认证',field('完整权益编号','id','','text','required')+'<div class="note">只有指定认证钱包能提交。先同时核验 X Layer 权益与 BSC 原机；认证不是无信任跨链证明，过期需要重新核验。</div>',async v=>{if(account.toLowerCase()!==manifest.policy.attestor.toLowerCase())throw Error('当前钱包不是来源认证钱包');const proof=await api('/api/voucher-proof?id='+encodeURIComponent(v.id));if(proof.eligible!==true)throw Error('来源资格未通过，未准备认证');const latest=await provider.getBlock('latest'),until=latest.timestamp+600;await transaction('提交已核验来源认证',[{build:()=>contract('adapter',true).admit.populateTransaction(BigInt(v.id),proof.sourceBlock,until)}],row('BSC 原矿机','#'+proof.sourceTokenId)+row('已核验源区块',proof.sourceBlock)+row('认证到期',new Date(until*1000).toLocaleString()));});}
async function sourceHarvest(seriesId){
  const s=seriesById(seriesId);if(!s||s.held===0)throw Error('当前钱包没有此矿机份额');const targetChain=chain,originalAccount=account,proof=await api('/api/voucher-proof?id='+s.tokenId);if(proof.eligible!==true||proof.owner.toLowerCase()!==s.vault.toLowerCase())throw Error('完整权益未在当前金库或来源未核验');
  open('真实 BSC 源链收取',row('对应 BSC 原机','#'+proof.sourceTokenId)+row('源链待领取（估计，非到账）',amount(proof.pendingSourceBem,protocol().bem)+' BEM')+'<div class="note warning">源链签名需要切到 BSC，支付真实 BNB 跨链费用。小金额收取可能需要官方 BEM 保证金；先读取官方 BOND 和报价，必要时明确授权。跨链等待不表示 X Layer 已到账，不自动分发。</div>'+btn('切到 BSC 并读取准确报价','prepareHarvest',seriesId,''));
  window.pendingHarvest={seriesId,targetChain,originalAccount,voucherId:s.tokenId,vault:s.vault};
}
async function prepareHarvest(){
  const context=window.pendingHarvest;if(!context)throw Error('源链收取预览已失效');const quote=await api('/api/source-harvest-quote?series='+context.seriesId+'&address='+context.originalAccount+'&minimum='+encodeURIComponent(localStorage.getItem('miner-mainnet-minimum')||'0.01'));
  await switchWallet(56);const accounts=await selectedWallet.request({method:'eth_accounts'});if(accounts[0]?.toLowerCase()!==context.originalAccount.toLowerCase())throw Error('源链钱包必须与当前持有人相同');chain=56;account=ethers.getAddress(context.originalAccount);$('#network').value='56';provider=new ethers.BrowserProvider(selectedWallet,'any');signer=await provider.getSigner(account);
  const vault=new ethers.Contract(quote.sourceVault,['function harvest(uint256[]) payable returns(uint256)','function quoteHarvest(uint256) view returns(uint256)','event Harvested(bytes32 indexed guid,uint256[] ids,uint256[] packed)'],signer),fee=BigInt(quote.nativeFee),bond=BigInt(quote.bond),steps=[];
  if(bond>0n){const token=new ethers.Contract(quote.sourceBem,['function allowance(address,address) view returns(uint256)','function approve(address,uint256) returns(bool)'],signer);if(await token.allowance(account,quote.sourceVault)<bond)steps.push({label:'本笔仅授权官方 BEM 保证金；收取前须重新预览',build:()=>token.approve.populateTransaction(quote.sourceVault,bond)});}
  if(!steps.length)steps.push({build:async()=>{const fresh=await api('/api/source-harvest-quote?series='+context.seriesId+'&address='+context.originalAccount+'&minimum='+encodeURIComponent(localStorage.getItem('miner-mainnet-minimum')||'0.01'));if(fresh.nativeFee!==quote.nativeFee||fresh.bond!==quote.bond||fresh.targetVault.toLowerCase()!==context.vault.toLowerCase())throw Error('官方跨链报价或金库已变化，请重新预览');return vault.harvest.populateTransaction([BigInt(quote.voucherId)],{value:fee});},after:async(tx,receipt)=>{const ev=receipt.logs.map(log=>{try{return log.address.toLowerCase()===quote.sourceVault.toLowerCase()?vault.interface.parseLog(log):null;}catch{return null;}}).find(ev=>ev?.name==='Harvested');if(ev){const list=JSON.parse(localStorage.getItem('miner-mainnet-bridge')||'[]');list.unshift({guid:ev.args.guid,hash:tx.hash,series:context.seriesId,vault:context.vault,time:new Date().toISOString()});localStorage.setItem('miner-mainnet-bridge',JSON.stringify(list.slice(0,50)));notice('BSC 收取已确认，等待 X Layer 官方消息；尚未当作用户收益到账。');}}});
  await transaction('BSC 真实收取并跨链到 X Layer',steps,row('X Layer 目标金库',quote.targetVault)+row('源链个人待分份额（估计）',C.formatUnits(quote.personalPending,8,8)+' BEM')+row('官方协议 BEM 费率',quote.protocolFeeBps/100+'%')+row('官方保证金（如需要）',C.formatUnits(bond,8,8)+' BEM')+row('真实 BNB 消息费',C.formatUnits(fee,18,18)+' BNB')+'<div class="note warning">协议桥费/保证金按官方协议处理，不属于 TapeFlow 额外挖矿收益费。源链成功后需等待目标执行；实际 BEM 金库余额为分发依据，不保证即时或固定数量到账。</div>');
}
$('#dialog').addEventListener('cancel',e=>{connectionTarget=undefined;if(busy&&!operationJob)e.preventDefault();else if(operationJob){e.preventDefault();dismissOperation();}});
document.addEventListener('click',e=>{if(e.target.closest('[data-close]')){connectionTarget=undefined;if(operationJob)dismissOperation();else if(!busy)$('#dialog').close();}const b=e.target.closest('[data-action]'),readAction=b&&['operationProgress','dismissOperation','customerQuery','customerQueryStop','customerOrdersMore','marketAsset','marketMine','tradeQuery','assetTab'].includes(b.dataset.action);if(b&&(!busy||readAction)&&!b.disabled)handle(b.dataset.action,b.dataset.id).catch(e=>notice(V.friendlyError(e),true));});
document.addEventListener('change',e=>{if(view==='trades'&&['trade-scope','trade-asset','trade-days'].includes(e.target.id)){const field={'trade-scope':'scope','trade-asset':'asset','trade-days':'days'}[e.target.id],value=field==='days'?Number(e.target.value):e.target.value;if(field==='scope'&&!['all','mine','buy','sell'].includes(value)||field==='asset'&&!['all','bem','native'].includes(value)||field==='days'&&![0,7,30,90].includes(value))return;tradeFilters={...tradeFilters,[field]:value,page:0};if(tradeFilters.scope!=='all'&&!account){render();return;}void loadTrades();return;}if(view!=='earnings'||!['history-series','history-days'].includes(e.target.id))return;if(e.target.id==='history-series'){const series=e.target.value;if(series&&!/^[1-9]\d{0,77}$/.test(series))return;historyFilters={...historyFilters,series,page:0};}else{const days=Number(e.target.value);if(![0,7,30,90].includes(days))return;historyFilters={...historyFilters,days,page:0};}loadBemHistory().catch(error=>notice(V.friendlyError(error),true));});
document.addEventListener('submit',e=>{if(view!=='trades'||e.target.id!=='trade-miner-form')return;e.preventDefault();const miner=String(new FormData(e.target).get('miner')||'').trim().replace(/^#/,'');if(miner&&!/^\d{1,20}$/.test(miner))return notice('矿机号请填写数字，例如 15169',true);tradeFilters={...tradeFilters,miner,page:0};void loadTrades();});
document.addEventListener('input',e=>{if(e.target.id==='market-query'&&view==='market'&&data?.ready){marketQuery=e.target.value;clearTimeout(marketSearchTimer);if(isManagement())$('#market-list').innerHTML=marketCards();else{paintCustomerQuery('orders');marketSearchTimer=setTimeout(()=>{if(view==='market')void loadCustomerQuery('orders');},300);}}});
$('#dialog-body').addEventListener('scroll',()=>{if(officialCurrent(officialPanel))officialPanel.scroll=$('#dialog-body').scrollTop;Firsto.remember?.();},{passive:true});
$('#dialog-close').addEventListener('click',()=>{connectionTarget=undefined;if(operationJob)dismissOperation();else if(!busy)$('#dialog').close();});$('#connect').addEventListener('click',()=>connect().catch(e=>notice(V.friendlyError(e),true)));
$('#network').addEventListener('change',async e=>{if(busy){e.target.value=String(chain);return;}const next=Number(e.target.value);try{C.assertTransactionChain(next);if(selectedWallet)await switchWallet(next);chain=next;page=0;await walletConnection.resume();await refresh();}catch(error){e.target.value=String(chain);notice(error.message,true);}});
function navigate(){
  if(busy&&!operationJob)return;connectionTarget=undefined;if(operationJob?.phase==='checking')operationJob.stopped=true;const previous=view;view=TapeFlowUI.route(location.hash.slice(1),isManagement());
  if(previous==='my'&&view!=='my'){++ownedTicket;ownedView=ownedView.result?{...ownedView,status:'ready',autoSearching:false}:{status:'idle'};}
  if(previous==='trades'&&view!=='trades'){++tradeTicket;tradeView=tradeView.result?{...tradeView,status:'ready'}:{status:'idle'};}if(previous==='earnings'&&view!=='earnings'){++historyTicket;historyView=historyView.result?{...historyView,status:'ready'}:{status:'idle'};}
  page=0;if(data?.index?.page!==undefined&&data.index.page!==page)data=undefined;
  if(!manifest)return;render(); // Navigation never waits for an RPC or wallet request.
  if(view==='activity'||view==='trades'||view==='hashpool'||view==='p2p'||view==='my'&&myWorkspaceSection!=='assets')return;
  if(!data||loadFailure||Date.now()-stateReceivedAt>15000)void refresh();
  else if(view==='market')void loadLowestForPage();
  else if(view==='campaigns')void Firsto.paintCampaigns();
  if(view==='my'&&myWorkspaceSection==='assets'&&assetTab==='whole'&&account&&ownedView.status==='idle')void loadOwned();
}
window.addEventListener('hashchange',navigate);
function resumeWallet(){if(walletStarted&&!walletConnecting&&!busy)void walletConnection.resume();if(syncStatus.targetBlock||Date.now()-stateReceivedAt>15000)dataSync.wake();}
window.addEventListener('focus',resumeWallet);window.addEventListener('pageshow',resumeWallet);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')resumeWallet();});
TapeFlowUI.enhance(document.body);TapeFlowUI.watch(document);
(async()=>{try{
  const params=new URL(location.href).searchParams;chain=params.has('chain')?Number(params.get('chain')):56;C.assertTransactionChain(chain);$('#network').value=String(chain);
  walletStarted=true;const restoring=walletConnection.restore();
  [session,manifest,artifacts]=await Promise.all([api('/api/session'),api('/api/manifest'),api('/api/artifacts')]);if(session.workspace&&session.workspace!==(isManagement()?'management':'customer'))throw Error('入口与服务类型不匹配，请重新打开正确的本地入口');C.validatePolicy(manifest.policy);await restoring;walletReady=true;
  const loaded=await refresh();if(loaded&&chain===56)try{await Firsto.status();if(view==='campaigns')void Firsto.paintCampaigns();}catch{}dataSync.start();if(isManagement()&&localStorage.getItem('miner-mainnet-pending-deploy'))$('#content').insertAdjacentHTML('afterbegin',`<div class="note warning">有已提交但未登记的部署交易。请恢复核验，不要再次部署。${btn('恢复登记','recoverDeploy')}</div>`);
  if(loaded&&params.has('campaign')&&params.get('source')==='firsto'){const u=await api('/api/firsto/status');if(params.get('campaignContract')?.toLowerCase()!==u.records.campaigns?.address.toLowerCase())throw Error('Firsto 邀请链接与采购通道不匹配');await Firsto.detail(Number(params.get('campaign')));}
  else if(loaded&&params.has('campaign')){if(params.get('campaignContract')?.toLowerCase()!==manifest.networks[chain].records.campaigns?.address.toLowerCase())throw Error('邀请链接合约不匹配，未打开同编号的新订单');await campaignDetail(Number(params.get('campaign')));}
}catch(e){$('#content').innerHTML=`<section class="card"><h2>页面暂时无法加载</h2><p class="muted">${esc(e.message)}</p><p>请稍后重试或核对邀请链接；这不表示交易失败，不要重复付款。</p></section>`;}})();
