'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const api = window.MineWeaveBusiness;
  const wallet = window.MineWeaveWallet;
  const manifestUrl = '/xlayer/business/markets.json';
  const address=new URL(location.href);
  if(address.searchParams.has('legacyH')){address.searchParams.delete('legacyH');history.replaceState(history.state,'',address);}
  let markets,registryFailed=false;
  const pages = {
    my: ['我的矿机', '查询持仓，管理整机、份额和收益。', '矿机管理', ['whole', 'hash','shares']],
    market: ['份额交易', '按矿机系列买卖份额。', '交易份额', ['shares']],
    campaigns: ['拼单广场', '与其他参与者共同购入一台矿机。', '拼单', ['campaigns']],
    hashpool: ['算力交易', '买卖由本系列矿机支持的 H。', 'H 交易', ['spot']],
    p2p: ['P2P 借贷', '选择抵押物，核对本金、到期金额与期限。', '借贷操作', ['p2p']]
  };
  const aliases = {earnings:'my', trades:'market'};
  const create = (tag, text) => {
    const el = document.createElement(tag);
    el.textContent = display(text);
    return el;
  };
  let page, family='fab', selected, preferredAction, group, session, walletEpoch=0, editEpoch=0;
  const display=text=>window.MineWeaveHashrateLabels.copy(text,family);
  let entries=[], reviewed, busy=false, timer, lastHash, singleAction, fieldSeed, loanCollateral;
  const form=$('business-form'), output=$('business-output'), dialog=$('business-review');
  const editor=$('desk-dialog'), feedback=$('transaction-feedback');
  const collateralField=$('collateral-field');
  let limitJob, limitTimer;
  function cancelLimit(){
    clearTimeout(limitTimer);limitJob?.abort();limitJob=null;
  }
  function attachLoanLimit(){
    const quantity=form.elements.namedItem('quantity'),principal=form.elements.namedItem('principal'),asset=form.elements.namedItem('asset');
    const note=create('p','输入抵押数量，可查看最高可借金额。'),use=create('button','使用最高额度');
    const panel=document.createElement('div');panel.className='xl-loan-limit';
    note.setAttribute('role','status');use.type='button';use.className='btn secondary';use.hidden=true;
    panel.append(note,use);quantity.parentElement.after(panel);
    let maximum=null;
    const check=()=>{
      let over=false;
      if(maximum&&/^\d+(\.\d{1,6})?$/.test(principal.value)){
        over=window.ethers.parseUnits(principal.value,6)>window.ethers.parseUnits(maximum,6);
      }
      principal.setCustomValidity(over?'借款本金超过本次最高可借金额。':'');
    };
    const refresh=()=>{
      cancelLimit();maximum=null;use.hidden=true;check();
      if(!quantity.value.trim()){note.textContent='输入抵押数量，可查看最高可借金额。';return;}
      const job=limitJob=new AbortController();note.textContent='正在核对抵押估价…';
      limitTimer=setTimeout(async()=>{
        try{
          const result=await session.loanLimit(family,asset.value,quantity.value.trim(),job.signal);
          if(job!==limitJob)return;
          maximum=result.maximum;
          const zero=window.ethers.parseUnits(maximum,6)===0n;
          note.textContent=result.marketFull?'当前市场的可借额度已用完，请稍后再试。':zero?'抵押数量不足以借入 0.000001 USD₮0。':'最高可借 '+maximum+' USD₮0（按抵押估价的 60% 与市场剩余额度取较低值）';
          use.hidden=zero;check();
        }catch(error){if(job===limitJob)note.textContent=/[\u3400-\u9fff]/u.test(error.message)?error.message:'抵押估价暂未更新，请稍后再试。';}
      },300);
    };
    use.onclick=()=>{if(maximum){principal.value=maximum;principal.dispatchEvent(new Event('input',{bubbles:true}));}};
    quantity.oninput=refresh;asset.onchange=refresh;principal.addEventListener('input',check);
    refresh();
  }
  document.querySelector('.skip-link').onclick=e=>{e.preventDefault();$('content').focus();};
  function cancelReview() {
    ++editEpoch;
    reviewed=null;
    if (dialog.open) dialog.close();
  }
  function buttonsLocked(value) {
    busy=value;
    $('business-next').disabled=value;
    $('review-submit').disabled=value;
    $('loan-collateral').disabled=value;
  }
  function makeField(f) {
    const field=document.createElement('div'), label=create('label',f.label);
    const el=document.createElement(f.type==='select'?'select':'input');
    el.name=f.key;
    el.id='trade-'+f.key;
    label.htmlFor=el.id;
    el.required=f.optional!==true && f.required!==false;
    if(f.type==='select'){
      for(const item of f.options || []){
        const option=create('option',item.label ?? item.value ?? item);
        option.value=String(item.value ?? item);
        el.append(option);
      }
    }else{
      el.autocomplete='off';
      el.spellcheck=false;
      if(f.type==='uint'){el.inputMode='numeric';el.pattern='[0-9]+';}
      if(f.type==='amount')el.inputMode='decimal';
      if(f.placeholder)el.placeholder=f.placeholder;
    }
    if(f.default!=null)el.value=String(f.default);
    field.append(label,el);
    return field;
  }
  function actionReady(action) {
    return wallet?.snapshot().status==='connected' && !!session && action?.status==='ready' && action.availableFamilies.includes(family);
  }
  function groupOf(a,p) {
    const op=a.id.split('.').at(-1);
    if(p==='p2p')return op==='request'?'借入':(['offer','fund','take'].includes(op)?'出借与接单':'我的借贷');
    if(p==='my')return a.tab==='hash'?'算力管理':'整机与份额';
    if(p==='market')return ['fill','bid'].includes(op)?'买入份额':['list','acceptBid'].includes(op)?'卖出份额':'我的委托';
    if(p==='campaigns')return ['create','join'].includes(op)?'发起与参与':'管理拼单';
    return ['cancel','withdraw'].includes(op)?'我的委托':'买卖 H';
  }
  function showEditor() {
    document.querySelector('.actions-pane').hidden=!!singleAction;
    editor.dataset.single=String(!!singleAction);
    $('editor-feedback').append(feedback);
    if(!editor.open)editor.showModal();
  }
  function openAction(id,params={},destination) {
    if(id==='campaign.create'&&!params.id&&!params.localSource&&!busy&&window.MineWeaveFirsto){
      window.MineWeaveFirsto.open({family,manifest:markets,choose:input=>openAction('firsto.create',input,'campaigns'),native:()=>openAction('campaign.create',{localSource:true},'campaigns')});return;
    }
    if(busy||!entries.some(a=>a.id===id && a.families.includes(family)))return;
    if(destination&&Object.hasOwn(pages,destination)&&page!==destination)history.pushState(null,'','#'+destination);
    singleAction=id;fieldSeed=params;loanCollateral=null;preferredAction=id;render();showEditor();
  }
  function openMenu(nextGroup) {
    if(busy)return;
    singleAction=null;fieldSeed=null;loanCollateral=null;preferredAction=null;group=nextGroup;render();showEditor();
  }
  function syncCollateral(action) {
    const field=$('collateral-field'),select=$('loan-collateral');
    const publishing=singleAction && /^(rights|hloan|loan)\.(request|offer)$/.test(action?.id||'');
    field.hidden=!publishing;
    if(!publishing)return false;
    const op=action.id.split('.')[1],tokenMarkets=window.MineWeaveBusinessOperations.collateralMarkets;
    const choices=[['whole','矿机整机','rights'],['shares','矿机份额','rights'],['H','H 算力','hloan']];
    for(const coin of family==='fab'?['FAB','FMM']:['BEM'])choices.push([coin,coin==='BEM'?'X-BEM':coin,'loan']);
    if(!loanCollateral)loanCollateral=action.id.startsWith('rights.')?(fieldSeed?.kind||'whole'):action.id.startsWith('hloan.')?'H':(fieldSeed?.asset||(family==='fab'?'FAB':'BEM'));
    select.replaceChildren(...choices.map(([key,label,prefix])=>{
      const entry=entries.find(a=>a.id===prefix+'.'+op);
      const active=entry?.availableFamilies.includes(family) && (prefix!=='loan'||markets?.families?.[family]?.contracts?.[tokenMarkets[key]]?.runtimeHash);
      const option=new Option(display(label+(session&&!active?' · 暂未开放':'')),key);
      option.disabled=!!session&&!active;
      return option;
    }));
    select.value=loanCollateral;
    return true;
  }
  $('loan-collateral').onchange=()=>{
    const value=$('loan-collateral').value,op=singleAction?.split('.')[1];
    if(busy||!op)return;
    const data=bundle(),rights=['whole','shares'].includes(value);
    const id=(rights?'rights':value==='H'?'hloan':'loan')+'.'+op;
    const seed={};
    for(const key of ['principal','repayment','period','days','renewal'])if(key in data)seed[key]=data[key];
    if(id.startsWith('loan.'))seed.asset=value;
    else if(!singleAction.startsWith('loan.') && data.asset)seed.asset=data.asset;
    if(rights)seed.kind=value;
    loanCollateral=value;singleAction=id;preferredAction=id;fieldSeed=seed;render();
  };
  function actionView() {
    cancelLimit();
    cancelReview();
    $('desk-work').insertBefore(collateralField,$('release-state'));
    const action=entries.find(a=>a.id===selected);
    const ready=actionReady(action);
    const publishing=syncCollateral(action);
    $('action-title').textContent=display(action?.title || '当前系列');
    $('desk-title').textContent=display(publishing?(action.id.endsWith('.request')?'发布借入单':'发布出借单'):singleAction&&action?action.title:pages[page][2]);
    const note=action?.notesByFamily?.[family]??action?.notes;
    $('action-note').textContent=display(Array.isArray(note)?note.join(' '):(note || ''));
    if(family==='fab'&&['hash.deposit','hash.depositShares'].includes(action?.id))$('action-note').append(' 按矿机基础算力折算，个人加成不增加 FAB-H 兑换数量。');
    const state=$('release-state');
    if(!action)state.textContent='当前系列暂无可用操作。';
    else if(ready)state.textContent='';
    else if(registryFailed){
      state.textContent='市场状态暂未读取。';
      const retry=create('button','重新读取');retry.type='button';retry.onclick=refreshWallet;state.append(retry);
    }
    else if(!session)state.textContent='正在读取市场状态…';
    else if(action.unavailableReasons?.[family])state.textContent=action.unavailableReasons[family];
    else if(action.required==='loanMarket')state.textContent='代币抵押借款等待估价合约启用，可先选择矿权抵押借款。';
    else state.textContent='此项业务待主网启用。';
    if(!ready && action?.availableFamilies.includes(family) && wallet?.snapshot().status!=='connected'){
      state.textContent='';const b=create('button','连接钱包继续');b.type='button';b.onclick=()=>wallet.connect();state.append(b);
    }
    const fields=(action?.fields || []).map(field=>{
      if(field.type!=='select'||field.key!=='asset')return field;
      const supported=family==='fab'?['FAB','FMM','OKB','USD₮0','H']:['BEM','OKB','USD₮0','H'];
      const currencyReady=o=>action.required!=='loanMarket'||!ready||markets?.families?.[family]?.contracts?.[window.MineWeaveBusinessOperations.collateralMarkets[o.value]]?.runtimeHash;
      return {...field,options:field.options.filter(o=>supported.includes(o.value)&&(!o.families||o.families.includes(family))&&currencyReady(o))};
    });
    const controls=ready?fields.map(f=>{
      const holder=makeField(f);
      if(action.id==='firsto.create'&&f.key==='askHash')holder.hidden=true;
      if(action.id==='firsto.create'&&f.key==='id')holder.querySelector('input').readOnly=true;
      if(publishing&&(f.key==='kind'||(action.id.startsWith('loan.')&&f.key==='asset'))){
        holder.hidden=true;holder.querySelector('select').value=loanCollateral;
      }
      if(publishing&&f.key==='units'){
        holder.querySelector('label').textContent=loanCollateral==='whole'?'抵押整机数量':'抵押份额数量';
        if(loanCollateral==='whole')holder.querySelector('input').readOnly=true;
      }
      return holder;
    }):[];
    const pane=$('business-fields');
    pane.replaceChildren(...controls);
    if(publishing&&ready){
      const currency=form.elements.namedItem('asset'), principal=form.elements.namedItem('principal');
      const amounts=document.createElement('div');
      amounts.className='xl-loan-amounts';
      if(principal)amounts.append(principal.parentElement);
      if(currency && !action.id.startsWith('loan.'))amounts.append(currency.parentElement);
      else amounts.append(create('strong','USD₮0'));
      const terms=create('h3','抵押与借款条款');terms.className='xl-loan-title';
      pane.prepend(amounts,terms,collateralField);
    }
    form.hidden=!ready;
    $('desk-footer').hidden=!ready;
    if(ready&&fieldSeed){
      for(const [key,value] of Object.entries(fieldSeed)){
        const input=form.elements.namedItem(key);
        if(input)input.value=String(value);
      }
      fieldSeed=null;
    }
    if(ready&&['loan.request','loan.offer'].includes(action?.id))attachLoanLimit();
    const enabledActions=new Set(entries.filter(a=>a.availableFamilies.includes(family)).map(a=>a.id));
    const view={page,family,selected,group,account:wallet?.snapshot().address,manifest:markets,enabledActions,entries,choose:openAction,openAction,openMenu,portfolio:$('portfolio'),feed:$('market-feed')};
    if(page==='campaigns')window.MineWeaveFirsto?.preload({family});
    if(page!=='my')window.MineWeaveMarketFeed?.setView(page==='hashpool'?{...view,manifest:null}:view);
    window.MineWeaveDesks?.setView(view);
    window.MineWeaveSpotView?.setView({...view,review:reviewSpot,getH:()=>window.MineWeaveDesks.getH()});
  }
  function render() {
    document.querySelector('[data-phk-initial]')?.remove();
    const hash=location.hash.slice(1);
    page=Object.hasOwn(pages,hash)?hash:(Object.hasOwn(aliases,hash)?aliases[hash]:'market');
    const [heading,description,section,tabs]=pages[page];
    $('heading-label').textContent=heading;
    $('page-title').textContent=heading;
    document.querySelector('.heading').hidden=page!=='hashpool';
    document.documentElement.dataset.phkRoute=page;
    document.body.classList.toggle('hashpool-page',['hashpool','p2p'].includes(page));
    $('page-description').textContent=display(description);
    $('desk-title').textContent=display(section);
    document.querySelectorAll('.main-nav a').forEach(a=>{
      a.classList.toggle('active',a.hash==='#'+page);
      if(a.hash==='#'+page)a.setAttribute('aria-current','page');
      else a.removeAttribute('aria-current');
    });
    document.querySelectorAll('[data-family]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.family===family)));
    $('business-desk').hidden=false;
    const sharesPersonal=['shares.lock','shares.redeem','shares.transfer','shares.claim'];
    const displayed=entries.filter(a=>a.families?.includes(family)&&tabs.includes(a.tab)&&
      (a.tab!=='shares'||(page==='my')===sharesPersonal.includes(a.id)));
    const groups=[...new Set(displayed.map(a=>groupOf(a,page)))];
    if(!groups.includes(group))group=groups[0];
    $('action-group').replaceChildren(...groups.map(value=>{const o=create('option',value);o.value=value;return o;}));
    $('action-group').value=group??'';$('action-group').hidden=groups.length<2;
    const actions=displayed.filter(a=>groupOf(a,page)===group);
    selected=singleAction||(actions.find(a=>a.id===preferredAction)||actions.find(a=>a.availableFamilies.includes(family))||actions[0])?.id;
    $('action-list').replaceChildren(...actions.map(a=>{
      const b=create('button',a.title);b.type='button';
      b.setAttribute('aria-pressed',String(a.id===selected));
      b.onclick=()=>{if(busy)return;preferredAction=a.id;render();};
      return b;
    }));
    actionView();
  }
  const bundle=()=>Object.fromEntries(new FormData(form).entries());
  form.oninput=cancelReview;
  function reviewSpot(id,params) {
    if(wallet?.snapshot().status!=='connected'){wallet?.connect();return;}
    return preview(id,params);
  }
  async function preview(id,params) {
    if(busy||!actionReady(entries.find(a=>a.id===id)))return;
    const ticket=editEpoch;
    const current=session;
    buttonsLocked(true);
    output.textContent='正在核对条款及钱包网络…';
    try {
      const review=await current.preview(id,{...params,family});
      if(ticket!==editEpoch||current!==session)return;
      reviewed=review;
      $('review-title').textContent=display(review.title);
      $('review-lines').replaceChildren(...(review.summary || []).map(row=>{
        const div=document.createElement('div');div.append(create('dt',row.label),create('dd',String(row.value)));return div;
      }));
      $('review-approval').textContent=display(review.approval?.text || '');
      $('review-submit').textContent=display(review.buttonLabel || '去钱包确认');
      output.textContent='';
      dialog.showModal();
    }catch(e){if(ticket===editEpoch)output.textContent=userError(e);}
    finally{buttonsLocked(false);}
  }
  form.onsubmit=event=>{event.preventDefault();void preview(selected,bundle());};
  $('spot-view').addEventListener('input',cancelReview);
  $('spot-view').addEventListener('change',cancelReview);
  $('spot-view').addEventListener('click',cancelReview,true);
  function userError(e) {
    if(Number(e?.code)===4001||e?.code==='ACTION_REJECTED')return '已在钱包取消。';
    return /[\u3400-\u9fff]/u.test(e?.message || '')?display(String(e.message).slice(0,240)):'操作暂时无法核验，请检查钱包网络后重试。';
  }
  function showReceipt(state) {
    output.replaceChildren();
    $('recover-operation').hidden=state.status!=='unknown';
    const labels={confirmed:'交易已确认。',failed:'交易已撤销或执行失败。',replaced:'原交易已被钱包中的另一笔交易替换。',unknown:'交易状态待核对，可从钱包复制原交易哈希。',pending:'交易已提交，正在等待链上确认。'};
    output.append(create('span',labels[state.status] || ''));
    if(/^0x[0-9a-f]{64}$/i.test(state.hash||'')) {
      const a=create('a','查看交易');a.href='https://www.okx.com/web3/explorer/xlayer/tx/'+state.hash;
      a.target='_blank';a.rel='noopener noreferrer';output.append(' ',a);
    }
    if(state.status==='confirmed'&&(state.kind==='approval'||lastHash?.kind==='approval')) output.append(' 授权已完成，可继续核对本次操作。');
    if(state.status==='unknown'&&state.canRetryOriginal){
      const b=create('button','核对原操作并重试');b.type='button';
      b.onclick=()=>{
        if(busy||!session)return;
        reviewed={recovery:true};
        $('review-title').textContent='重试原操作';
        $('review-lines').replaceChildren(...(state.summary||[]).map(row=>{const div=document.createElement('div');div.append(create('dt',row.label),create('dd',String(row.value)));return div;}));
        $('review-approval').textContent='请先检查钱包记录。重试会使用原交易编号、原条款与费用上限。';
        $('review-submit').textContent='在钱包重试原操作';dialog.showModal();
      };
      output.append(' ',b);
    }
  }
  $('recover-operation').onsubmit=async e=>{
    e.preventDefault();if(!session||busy)return;
    const current=session,epoch=walletEpoch;
    try {
      const result=await current.resume($('wallet-hash').value.trim());
      if(epoch!==walletEpoch)return;
      showReceipt(result);
      if(result.status==='pending')timer=setTimeout(()=>resume(current,epoch),5000);
    }catch(err){if(epoch===walletEpoch)output.textContent=userError(err);}
  };
  async function resume(receiptSession, epoch) {
    clearTimeout(timer);
    if(!receiptSession || epoch!==walletEpoch)return;
    try {
      const recovered=await receiptSession.resume();
      if(epoch!==walletEpoch)return;
      if(recovered && recovered.status!=='none'){
        showReceipt(recovered);
        if(recovered.status==='pending')timer=setTimeout(()=>resume(receiptSession,epoch),5000);
        else if(recovered.status==='confirmed'||recovered.status==='failed')lastHash=null;
      }
    }catch{if(epoch===walletEpoch&&lastHash?.hash){showReceipt({status:'unknown',hash:lastHash.hash});}}
  }
  $('review-submit').onclick=async()=>{
    if(busy||!reviewed||!session)return;
    const review=reviewed, current=session,epoch=walletEpoch;
    buttonsLocked(true);
    try{
      const sent=review.recovery?await current.retryOriginal():await current.submit(review);
      if(epoch!==walletEpoch)return;
      lastHash={hash:sent.hash,kind:review.kind};
      if(editor.open&&review.kind!=='approval')editor.close();
      cancelReview();showReceipt(sent);
      timer=setTimeout(()=>resume(current,epoch),1500);
    }catch(e){
      if(epoch===walletEpoch){cancelReview();output.textContent=userError(e);void resume(current,epoch);}
    }finally{buttonsLocked(false);}
  };
  $('review-close').onclick=$('review-back').onclick=cancelReview;
  $('desk-close').onclick=$('desk-back').onclick=()=>editor.close();
  editor.addEventListener('close',()=>{
    cancelLimit();
    singleAction=null;fieldSeed=null;loanCollateral=null;$('feedback-home').append(feedback);cancelReview();
  });
  dialog.addEventListener('cancel',()=>{reviewed=null;});
  document.querySelectorAll('[data-family]').forEach(b=>{b.onclick=()=>{if(!busy && family!==b.dataset.family){
    family=b.dataset.family;preferredAction=null;singleAction=null;fieldSeed=null;
    window.dispatchEvent(new CustomEvent('mineweave-family-change',{detail:family}));render();
  }};});
  async function refreshWallet() {
    const epoch=++walletEpoch;registryFailed=false;
    clearTimeout(timer);cancelReview();session?.disconnect();session=null;lastHash=null;
    output.textContent='';$('recover-operation').hidden=true;
    entries=api?.catalog() || [];render();
    const state=wallet?.snapshot();
    try {
      const next=await api.start({provider:state?.provider,manifestUrl});
      if(epoch!==walletEpoch){next.disconnect();return;}
      const active=await next.catalog();
      if(epoch!==walletEpoch){next.disconnect();return;}
      markets=next.marketRegistry();session=next;entries=active;render();
      if(state?.status==='connected'&&state.chainId===196){
        void resume(next,epoch);
      }
    }catch(e){if(epoch===walletEpoch){registryFailed=true;render();output.textContent=userError(e);}}
  }
  window.addEventListener('mineweave-wallet-change',refreshWallet);
  window.addEventListener('hashchange',()=>{if(editor.open)editor.close();singleAction=null;preferredAction=null;group=null;render();});
  $('action-group').onchange=()=>{group=$('action-group').value;preferredAction=null;render();};
  window.addEventListener('pageshow',()=>{if(session)void resume(session,walletEpoch);});
  void refreshWallet();
})();
