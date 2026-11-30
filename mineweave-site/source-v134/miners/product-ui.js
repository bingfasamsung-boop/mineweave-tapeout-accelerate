'use strict';
// TapeFlow visual system. Fixed SVG geometry only; no provider, signing or amount conversion.
(function(root){
  const paths={
    market:'<path d="m3 9 9-6 9 6-9 6-9-6Z"/><path d="m3 14 9 6 9-6M3 19l9 6 9-6" transform="translate(0 -2)"/>',
    campaign:'<rect x="8" y="3" width="8" height="8" rx="2"/><path d="M12 11v4M5 15h14M5 15v3m14-3v3"/><rect x="2" y="18" width="6" height="4" rx="1.5"/><rect x="16" y="18" width="6" height="4" rx="1.5"/>',
    miner:'<rect x="6" y="6" width="12" height="12" rx="3"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4"/>',
    shares:'<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><path d="M14 14h7v7h-7z"/>',
    receipt:'<path d="M6 3h12v19l-3-2-3 2-3-2-3 2V3Z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
    income:'<circle cx="9" cy="8" r="5"/><path d="M4 14v3c0 2 3 4 7 4s8-2 8-4v-4M4 14c0 2 3 4 7 4s8-2 8-4-3-4-6-4M9 6v4M7 8h4"/>',
    wallet:'<path d="M4 7V5a2 2 0 0 1 2-2h12v4M4 7h16v14H6a2 2 0 0 1-2-2V7Z"/><path d="M20 11h-5v6h5M17 14h.01"/>',
    search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
    arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>',
    external:'<path d="M14 3h7v7m0-7L10 14M10 4H4v16h16v-6"/>',
    refresh:'<path d="M20 8a8.5 8.5 0 0 0-15-3L2 8m0-6v6h6M4 16a8.5 8.5 0 0 0 15 3l3-3m0 6v-6h-6"/>',
    check:'<path d="m5 12 4 4L19 6"/>',
    close:'<path d="m6 6 12 12M18 6 6 18"/>',
    info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>',
    warning:'<path d="m10.3 3.8-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3.2l-8-14a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4m0 4h.01"/>',
    clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    shield:'<path d="m12 2 8 4v6c0 5-8 10-8 10S4 17 4 12V6l8-4Z"/><path d="m8 12 3 3 5-6"/>',
    settings:'<path d="M4 7h16M4 17h16"/><circle cx="8" cy="7" r="3"/><circle cx="16" cy="17" r="3"/>',
    sell:'<path d="M3 3h9l9 9-9 9-9-9V3Z"/><circle cx="8" cy="8" r="1.5"/>',
    buy:'<path d="M3 4h2l3 12h11l3-9H6M10 21h.01M18 21h.01"/>',
    share:'<circle cx="18" cy="4" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="20" r="3"/><path d="m9 10 6-4M9 14l6 4"/>',
    more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    copy:'<rect x="8" y="8" width="13" height="13" rx="3"/><path d="M16 8V3H3v13h5"/>',
    lock:'<rect x="5" y="10" width="14" height="12" rx="3"/><path d="M8 10V6a4 4 0 0 1 8 0v4M12 14v4"/>',
    gift:'<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v9h14v-9M12 8v13M12 8H8a3 3 0 1 1 3-3l1 3Zm0 0h4a3 3 0 1 0-3-3l-1 3Z"/>',
    network:'<path d="m12 2 8 5v10l-8 5-8-5V7l8-5Z"/><path d="m4 7 8 5 8-5m-8 5v10"/>',
    download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>'
  };
  function icon(name,extra=''){
    const safe=Object.hasOwn(paths,name)?name:'info';
    return '<svg class="tf-icon'+(extra==='large'?' tf-icon-large':'')+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false" data-glyph="'+safe+'">'+paths[safe]+'</svg>';
  }
  function illustration(kind='miner'){
    const safe=['miner','market','wallet','receipt','income','search','campaign'].includes(kind)?kind:'miner';
    return '<svg class="tf-illustration" viewBox="0 0 168 120" fill="none" aria-hidden="true" focusable="false"><ellipse cx="84" cy="104" rx="55" ry="8" fill="currentColor" opacity=".05"/><circle cx="84" cy="56" r="44" fill="currentColor" opacity=".05"/><path d="M25 57h19m80 0h19M84 2v12m0 85v10M42 21l8 8m68-8-8 8" stroke="currentColor" stroke-width="1.5" stroke-dasharray="3 4" opacity=".22"/><rect x="54" y="28" width="60" height="60" rx="17" fill="white" stroke="currentColor" stroke-opacity=".18" stroke-width="1.5"/><svg x="66" y="40" width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">'+paths[safe]+'</svg><rect x="112" y="73" width="24" height="24" rx="8" fill="#eef5ff" stroke="currentColor" stroke-opacity=".16"/><path d="M119 85h10m-5-5v10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="35" cy="82" r="4" fill="currentColor" opacity=".14"/><circle cx="130" cy="28" r="3" fill="currentColor" opacity=".3"/></svg>';
  }
  function emptyKind(text){return /连接|钱包/.test(text)?'wallet':/收益|BEM|到账/.test(text)?'income':/记录|交易/.test(text)?'receipt':/拼单|募集/.test(text)?'campaign':/搜索|筛选|符合/.test(text)?'search':/挂单|在售/.test(text)?'market':'miner';}
  const managementActions=new Set(['gotoDeploy','preflight','export','deploy','exchangeUpgrade','freshUpgrade','deployFreshStep','activateFreshUpgrade','legacyExchangeCheck','deployExchangeUpgrade','activateExchangeUpgrade','recoverDeploy','verifyDeploy','verifyDeployHash','lookupEmergency','emergencyReview','emergencyConfirm','emergencyClose','rescue','evacuate','restoreSafe','approveRestoreNft','resume','pause','oldBem','emergencyBem','executionPlan','executeJob','firstoDeploy','firstoDeployStep','firstoActivate','atomicDeploy','atomicDeployStep','atomicActivate','admit']);
  function route(name,management=false){return (management?['deploy','admin','market','campaigns','my','activity','earnings','trades']:['market','campaigns','my','earnings','trades','hashpool','p2p']).includes(name)?name:management?'deploy':'market';}
  function actionAllowed(name,management=false){return management||!managementActions.has(name);}
  const actionIcons={live:'miner',firstoMarket:'market',connect:'wallet',connectBuy:'wallet',connectMiner:'wallet',connectCreate:'wallet',connectFirstoCreate:'wallet',connectFirstoCampaign:'wallet',connectCampaign:'wallet',resumeConnectionTarget:'refresh',wallet:'wallet',tradeQuery:'receipt',marketMine:'sell',refresh:'refresh',ownedRefresh:'refresh',historyRefresh:'refresh',tradeRefresh:'refresh',officialReset:'refresh',officialContinue:'refresh',firstoPage:'refresh',bemHistory:'income',list:'sell',buy:'buy',claim:'income',wholeClaim:'income',more:'more',same:'market',bid:'buy',share:'share',firstoShare:'share',copyShare:'copy',campaign:'arrow',firstoCampaign:'arrow',createCampaign:'campaign',firstoCreate:'campaign',sign:'wallet',lock:'shares',lockOwned:'shares',pendingFunds:'wallet',export:'download',freshUpgrade:'settings',rescue:'shield',evacuate:'shield',restoreSafe:'miner',resume:'check'};
  function dialogGlyph(title){
    return /核对|付款确认|领取确认/.test(title)?'shield':/转赠/.test(title)?'gift':/出售/.test(title)?'sell':/购买/.test(title)?'buy':/退款/.test(title)?'refresh':/分享/.test(title)?'share':/查找|挑选/.test(title)?'search':/拆分/.test(title)?'shares':/收取|收益/.test(title)?'income':/拼单|募集/.test(title)?'campaign':'receipt';
  }
  // Presentation-only grouping: move the existing fields, never clone inputs,
  // replace their listeners, change values, or take over a form's submission.
  function dialogLayout(host){
    const doc=host.ownerDocument;if(doc.body?.dataset?.workspace!=='customer'||!host.children)return;
    const dialog=doc.querySelector('#dialog'),form=host.querySelector('form');
    dialog?.classList.toggle('tf-form-dialog',!!form);
    const title=doc.querySelector('#dialog-title');if(title?.textContent==='发起矿机凭单')title.textContent='发起矿机拼单';
    // A fixed, decorative badge. Keep the original heading and close button intact.
    if(title&&dialog){
      const glyph=host.querySelector('.harvest-symbol .tf-icon')?.dataset.glyph||dialogGlyph(title.textContent);
      let badge=dialog.querySelector('.tf-dialog-emblem');
      if(!badge){badge=doc.createElement('span');badge.className='tf-dialog-emblem';badge.setAttribute('aria-hidden','true');title.before(badge);}
      if(badge.dataset.glyph!==glyph){badge.dataset.glyph=glyph;badge.innerHTML=icon(glyph);}
      const close=doc.querySelector('#dialog-close');if(close&&!close.querySelector('svg'))close.insertAdjacentHTML('afterbegin',icon('close'));
    }
    // Decorate native controls, including a picker replaced by incremental reads.
    // Move the SAME element: name, value, constraints and event listeners survive.
    const fieldGlyphs={miner:'miner',collection:'miner',tokenId:'search',recipient:'wallet',quantity:'shares',total:'shares',parts:'shares',initialUnits:'shares',days:'clock',hours:'clock',reserve:'wallet'};
    for(const input of host.querySelectorAll('.form-field>input,.form-field>select')){
      const glyph=fieldGlyphs[input.name];if(!glyph||input.type==='hidden')continue;
      const control=doc.createElement('div');control.className='tf-field-control';input.before(control);control.innerHTML=icon(glyph);control.append(input);
    }
    // Progressive native rich options: same select, option nodes, text and values.
    // Unsupported engines keep their working OS picker; no custom combobox logic.
    if(root.CSS?.supports?.('appearance','base-select'))for(const select of host.querySelectorAll('.tf-field-control>select')){
      const glyph=fieldGlyphs[select.name];if(!glyph||select.multiple||select.size>1)continue;
      select.classList.add('tf-icon-select');
      for(const option of select.options)if(!option.querySelector('.tf-icon'))option.insertAdjacentHTML('afterbegin',icon(glyph));
    }
    for(const row of host.querySelectorAll('.data-row'))row.classList.toggle('tf-address-row',/^0x[0-9a-f]{40,64}$/i.test(row.querySelector('strong')?.textContent.trim()||''));
    if(form&&!form.classList.contains('tf-structured-form')){
      form.classList.add('tf-structured-form');
      const fields=[...form.querySelectorAll('.form-field')];
      if(fields.length>1)form.classList.add('tf-multi-field');
      for(const field of fields)if(field.querySelector('input[name="recipient"],input[name="collection"],input[name="vault"]'))field.classList.add('tf-full-field');
      const move=(names,title,glyph)=>{
        const nodes=names.map(n=>form.querySelector('[name="'+n+'"]')?.closest('.form-field')).filter(Boolean);
        if(!nodes.length)return;
        const section=doc.createElement('section');section.className='tf-form-section';
        const h=doc.createElement('h3');h.innerHTML=icon(glyph);h.append(doc.createTextNode(title));
        nodes[0].before(section);section.append(h);const grid=doc.createElement('div');grid.className='tf-form-fields';section.append(grid);grid.append(...nodes);return section;
      };
      if(form.querySelector('[name="parts"]')&&form.querySelector('[name="listed"]')){
        const shares=move(['parts','initialUnits'],'份额与本人认购','shares');
        const help=form.querySelector('#campaign-initial-help'),preview=form.querySelector('[data-initial-target]');
        if(shares){if(help)shares.append(help);if(preview)shares.append(preview);}
        move(['days','hours','reserve'],'募集安排','clock');
      }
    }
    // Context / fee rows are a single quiet panel, separate from editable fields.
    for(const parent of [host,form].filter(Boolean)){
      const rows=[...parent.children].filter(n=>n.matches('.data-row'));
      for(let i=0;i<rows.length;i++){
        const first=rows[i];if(first.parentElement!==parent)continue;
        const box=doc.createElement('div');box.className='tf-context-panel';first.before(box);
        let next=first;while(next?.matches('.data-row')){const following=next.nextElementSibling;box.append(next);next=following;}
      }
    }
  }
    Object.assign(actionIcons,{minerLookup:'search',firstoLookup:'search',minerRetry:'refresh',minerChoose:'campaign'});
    function enhance(host){
    if(!host?.ownerDocument)return;const doc=host.ownerDocument;
    for(const node of host.querySelectorAll('[data-icon]'))if(!node.querySelector('svg'))node.innerHTML=icon(node.dataset.icon);
    for(const button of host.querySelectorAll('button[data-action]')){
      const name=actionIcons[button.dataset.action];if(!name||button.querySelector('.tf-icon')||button.closest('.official-sort,.tabs'))continue;
      button.insertAdjacentHTML('afterbegin',icon(name));
    }
    for(const node of host.querySelectorAll('.ux-empty:not(.ux-loading),.mainnet-empty')){
      if(node.querySelector('.tf-illustration,.loading-spinner'))continue;
      const old=node.querySelector('.empty-symbol');if(old)old.remove();node.insertAdjacentHTML('afterbegin',illustration(emptyKind(node.querySelector('strong')?.textContent||'')));
    }
    for(const node of host.querySelectorAll('.page-intro'))if(!node.querySelector('.intro-art'))node.insertAdjacentHTML('beforeend','<div class="intro-art" aria-hidden="true">'+illustration(node.classList.contains('campaign-intro')?'campaign':'market')+'</div>');
    for(const label of host.querySelectorAll('.market-search'))if(!label.querySelector('.tf-icon'))label.insertAdjacentHTML('afterbegin',icon('search'));
    for(const node of host.querySelectorAll('.harvest-symbol'))if(!node.querySelector('svg'))node.innerHTML=icon(node.textContent.includes('✓')?'check':node.textContent.includes('!')?'warning':'clock','large');
    for(const node of host.querySelectorAll('.tag')){
      if(node.querySelector('svg')||node.classList.contains('miner-certificate'))continue;
      const text=node.textContent,name=/等待|待确认|待到账|应急|到期/.test(text)?'clock':/已到账|已核验|成功|托管/.test(text)?'check':null;
      if(name)node.insertAdjacentHTML('afterbegin',icon(name));
    }
    if(typeof root.MinerView==='object')root.MinerView.decorateCurrencies(host);
    // Only choose a layout from the text length; never round or rewrite prices.
    for(const value of host.querySelectorAll('.campaign-price-grid strong,.market-price-grid strong')){
      const digits=(value.textContent||'').replace(/\D/g,'').length;
      value.classList.toggle('is-long-amount',digits>8);value.classList.toggle('is-very-long-amount',digits>11);
    }
    // Keep the SAME reconnect button reachable in the balance disclosure when
    // connected; one mobile header row, no duplicate controls or new handlers.
    if(doc.body?.dataset?.workspace==='customer'){
      // Start native dialog reading at its static heading, not a highlighted X.
      // Tab still reaches the original close button first. No focus stealing on updates.
      const heading=doc.querySelector('#dialog-title');
      if(heading&&!heading.hasAttribute('autofocus')){heading.tabIndex=-1;heading.setAttribute('autofocus','');}
      const wallet=doc.querySelector('.wallet'),connect=doc.querySelector('#connect'),controls=doc.querySelector('.header-controls'),balances=wallet?.querySelector('.wallet-balances');
      const connected=/^0x[0-9a-f]/i.test(doc.querySelector('#wallet-address')?.textContent||'');
      doc.body.classList?.toggle('wallet-is-connected',connected);
      if(wallet&&connect&&controls&&balances){
        if(connected&&connect.parentElement===controls)balances.append(connect);
        else if(!connected&&connect.parentElement===balances)wallet.before(connect);
      }
    }
    // Re-compose the same dashboard nodes; keep delegated actions and state.
    const overview=host.querySelector('.portfolio-overview'),tabs=host.querySelector('.asset-tabs');
    if(doc.body?.dataset?.workspace==='customer'&&overview&&tabs?.parentElement===overview.parentElement){
      const batch=host.querySelector('.assets-heading [data-action="batch"]');
      if(batch)overview.append(batch);
      if(tabs.previousElementSibling!==overview)tabs.before(overview);
      const controls=host.querySelector('.assets-heading>.actions');
      if(controls&&tabs.parentElement===overview.parentElement){
        const toolbar=doc.createElement('div');toolbar.className='asset-toolbar';
        tabs.before(toolbar);toolbar.append(tabs,controls);
      }
    }
    const form=host.querySelector('form');
    if(form){for(const input of form.querySelectorAll('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]),select'))if(!input.id&&input.name)input.id='tf-field-'+input.name;}
    const dialogBody=doc.querySelector('#dialog-body');
    if(host===dialogBody){
      // Only sorting stays sticky. Move the SAME progress node below it so
      // incremental updates keep their IDs and never consume most of a phone.
      for(const toolbar of host.querySelectorAll('.official-toolbar')){
        const progress=toolbar.querySelector('#official-progress,#firsto-progress');
        if(progress?.parentElement===toolbar)toolbar.after(progress);
      }
      const last=host.lastElementChild,formActions=host.querySelector('form>.dialog-buttons');
      const check=host.querySelector('#real-confirm'),consent=check?.closest('.check-row');
      if(consent?.parentElement===host&&last?.matches('button.btn,.review-actions')){
        // Keep the existing consent and button together. Never cover the consent
        // with a floating sign button; neither control is cloned or re-created.
        const bar=doc.createElement('div');bar.className='dialog-action-bar transaction-action-bar';
        consent.before(bar);last.classList.remove('dialog-action-bar');bar.append(consent,last);
      }else if(formActions){
        // A sticky footer only belongs at the END of a dialog. A nested form
        // followed by sharing/details must not float over those later controls.
        formActions.classList.toggle('dialog-action-bar',formActions.parentElement===last);
      }
      else if(last?.matches('button.btn,.actions'))last.classList.add('dialog-action-bar');
      if(consent)consent.classList.add('transaction-consent');
      dialogLayout(host);
    }
  }
  function watch(doc){
    const win=doc.defaultView;if(!win?.MutationObserver)return;
    const hosts=[doc.querySelector('#content'),doc.querySelector('#dialog-body'),doc.querySelector('#wallet-address')].filter(Boolean);let frame;
    const observer=new win.MutationObserver(records=>{
      if(frame||!records.some(record=>Array.from(record.addedNodes).some(n=>n.nodeType===3||n.nodeType===1&&!n.matches('.tf-icon,.tf-illustration,.token-symbol'))))return;
      frame=win.requestAnimationFrame(()=>{frame=null;for(const host of hosts)enhance(host);});
    });
    for(const host of hosts)observer.observe(host,{subtree:true,childList:true});
    return ()=>{observer.disconnect();if(frame)win.cancelAnimationFrame(frame);};
  }
  const api={icon,illustration,emptyKind,dialogGlyph,route,actionAllowed,enhance,watch,iconNames:Object.freeze(Object.keys(paths))};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.TapeFlowUI=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
