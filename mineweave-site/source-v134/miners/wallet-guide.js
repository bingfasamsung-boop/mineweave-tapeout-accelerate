/* Wallet handoff, dismissible notices and unsent-draft UX. No signing/broadcasting. */
(function(root,factory){
  const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.MinerWalletGuide=api;
  if(typeof document!=='object')return;
  document.addEventListener('DOMContentLoaded',()=>{
    if(typeof connect!=='function'||typeof MinerRelease!=='object')return;
    const previousNotice=notice;
    notice=api.wrapNotice(previousNotice,{
      showClose(close){const toast=document.querySelector('#toast');toast.removeAttribute('aria-hidden');const button=document.createElement('button');button.type='button';button.className='toast-dismiss';button.setAttribute('aria-label','关闭提示');button.textContent='×';button.addEventListener('click',close);toast.append(button);},
      hide(){const toast=document.querySelector('#toast');toast.classList.remove('visible');toast.setAttribute('aria-hidden','true');},
      visible(){return document.querySelector('#toast').classList.contains('visible');},
      schedule:callback=>setTimeout(callback,8000),cancel:timer=>clearTimeout(timer)
    });
    const hiddenDrafts=new Set(),previousPaint=paintOperationStatus,previousResume=resumeDraft;
    const draftFor=key=>account&&workflow.drafts(flowContext()).find(d=>d.key===key&&d.sharesAddress===flowContext().sharesAddress);
    const canEditDraft=()=>!busy&&!operationJob&&!pendingOperation();
    function discardDraft(key){
      if(!canEditDraft())return notice('原操作仍在核验中，不能通过放弃草稿取消交易。',true);
      const draft=draftFor(key),context=flowContext();if(!draft)return notice('这份草稿已不存在或钱包已变化。',true);
      open('放弃这份未提交草稿？','<p class="note">'+esc(draft.title)+'</p><p class="wallet-guide-caption">仅删除本设备、当前钱包的这份未提交填写。不会撤销订单、取消认购，也不会删除已提交交易的核验记录。</p><div class="wallet-guide-draft-actions"><button type="button" class="btn" data-draft-confirm>确认放弃草稿</button><button type="button" class="btn secondary" data-close>保留草稿</button></div>',()=>{
        document.querySelector('[data-draft-confirm]').addEventListener('click',()=>{
          try{if(!flowCurrent(context)||!canEditDraft())throw Error('钱包或原操作状态已变化，草稿未删除。');api.dropDraft(workflow,context,key);$('#dialog').close();paintOperationStatus();notice('已放弃这份未提交草稿；其他草稿和交易记录保留。');}catch(error){notice(V.friendlyError(error),true);}
        });
      });
    }
    paintOperationStatus=function(){
      previousPaint();const host=$('#operation-status'),resume=host.querySelector('[data-action="resumeDraft"]');
      if(!resume||!canEditDraft())return;const draft=draftFor(resume.dataset.id);if(!draft)return;
      const identity=[chain,account.toLowerCase(),draft.key,draft.updatedAt].join(':');if(hiddenDrafts.has(identity)){host.hidden=true;return;}
      const actions=document.createElement('div');actions.className='wallet-guide-draft-actions';resume.replaceWith(actions);actions.append(resume);
      const discard=document.createElement('button');discard.type='button';discard.className='btn secondary';discard.textContent='放弃草稿';discard.addEventListener('click',()=>discardDraft(draft.key));actions.append(discard);
      const hide=document.createElement('button');hide.type='button';hide.className='draft-banner-dismiss';hide.setAttribute('aria-label','暂时收起草稿提示，保留填写');hide.textContent='×';hide.addEventListener('click',()=>{hiddenDrafts.add(identity);host.hidden=true;});host.append(hide);
    };
    resumeDraft=async function(key){
      if(!canEditDraft())return notice('请先核验原钱包操作，再继续填写。',true);
      const draft=draftFor(key),context=flowContext();if(!draft)return notice('这份草稿已不存在，请重新选择。',true);
      const button=$('#operation-status').querySelector('[data-action="resumeDraft"]');if(button?.disabled)return;
      if(button){button.disabled=true;button.textContent='正在核验…';button.setAttribute('aria-busy','true');}
      try{return await previousResume(key);}catch(error){
        if(!flowCurrent(context))return notice('钱包已变化，请在当前钱包重新选择草稿。',true);
        open('草稿暂时无法恢复','<p class="note warning">'+esc(V.friendlyError(error))+'</p><p class="wallet-guide-caption">草稿仍然保留。恢复前必须重新读取矿机、报价和钱包状态；暂时读不到或原挂单已失效时，不会使用旧报价继续付款。</p><div class="wallet-guide-draft-actions"><button type="button" class="btn" data-draft-retry>重试恢复</button><button type="button" class="btn secondary" data-draft-discard>放弃这份草稿</button></div>',()=>{
          document.querySelector('[data-draft-retry]').addEventListener('click',()=>{if(flowCurrent(context)){ $('#dialog').close();return resumeDraft(key);}notice('钱包已变化，请重新选择。',true);});
          document.querySelector('[data-draft-discard]').addEventListener('click',()=>{if(flowCurrent(context))discardDraft(key);else notice('钱包已变化，草稿未删除。',true);});
        });
      }finally{if(button?.isConnected){button.disabled=false;button.textContent='继续填写';button.removeAttribute('aria-busy');}}
    };
    paintOperationStatus();
    const original=connect;
    connect=api.wrap(original,()=>announced.size>0||!!window.ethereum?.request,()=>{
      const model=api.model(location.href,navigator.userAgent);
      open('连接钱包 · 安全访问',api.markup(model),()=>{
        const button=document.querySelector('[data-wallet-copy]'),input=document.querySelector('#wallet-guide-link');
        button?.addEventListener('click',async()=>{
          try{await navigator.clipboard.writeText(model.url);notice('官方页面链接已复制，请粘贴到钱包的 DApp 浏览器。');}
          catch{input.focus();input.select();input.setSelectionRange(0,input.value.length);notice('链接已选中；请长按复制，或使用键盘复制。');}
        });
      });
    },()=>busy||walletConnecting);
  });
})(globalThis,function(){
  'use strict';
  const esc=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function model(href,agent=''){
    const source=new URL(href),trusted=source.protocol==='https:'&&!source.username&&!source.password&&!source.port&&['tapeflow.world','bsc.tapeflow.world','x.tapeflow.world'].includes(source.hostname)&&source.pathname==='/miners/';
    // Carry only supported public navigation fields, never arbitrary URL data.
    const url=new URL('https://tapeflow.world/miners/?chain=56');
    if(trusted){
      const p=source.searchParams;
      if(p.has('chain')&&p.get('chain')!=='56')throw Error('当前入口不是 BSC，请返回 BSC 拼好矿页面。');
      for(const key of ['chain','campaign','campaignContract','source'])if(p.getAll(key).length>1)throw Error('邀请参数重复，请重新打开原始链接。');
      if(p.has('campaign')){
        if(!/^[1-9][0-9]{0,6}$/.test(p.get('campaign'))||!/^0x[0-9a-f]{40}$/i.test(p.get('campaignContract')||'')||(p.has('source')&&p.get('source')!=='firsto'))throw Error('邀请参数不完整，请核对原始拼单链接。');
        if(p.has('source'))url.searchParams.set('source','firsto');
        url.searchParams.set('campaign',p.get('campaign'));url.searchParams.set('campaignContract',p.get('campaignContract'));url.hash='campaigns';
      }else url.hash=['#market','#campaigns','#my'].includes(source.hash)?source.hash:'#market';
    }else url.hash='market';
    const mobile=/Android|iPhone|iPad|iPod|Mobile/i.test(agent);
    return Object.freeze({url:url.href,mobile,trusted,metamask:'https://metamask.app.link/dapp/'+url.href.slice('https://'.length)});
  }
  function markup(m){
    return '<section class="wallet-guide"><div class="wallet-guide-intro"><span data-icon="wallet" aria-hidden="true"></span><div><h3>'+(m.mobile?'在钱包里继续，更安心':'选择你的钱包访问方式')+'</h3><p>当前浏览器未检测到可用钱包。浏览无需连接；交易时才需你确认。</p></div></div>'+
      (!m.trusted?'<p class="note warning">当前不是正式网站地址。下面提供的是 BSC 官方入口，不会把本机地址发送到手机。</p>':'')+
      '<ol class="wallet-guide-steps"><li><b>01</b><span>打开 MetaMask、OKX 等钱包的 <strong>DApp / 浏览器</strong>。</span></li><li><b>02</b><span>粘贴下方链接，核对域名 <strong>tapeflow.world</strong>，使用 <strong>BSC</strong>。</span></li><li><b>03</b><span>进入后再点“连接钱包”，核对订单和最新报价。</span></li></ol>'+
      (m.mobile?'<a class="btn wallet-guide-launch" href="'+esc(m.metamask)+'" rel="noreferrer">在 MetaMask 中打开 <span aria-hidden="true">↗</span></a><p class="wallet-guide-caption">仅打开页面，不会自动连接或付款。未能唤起时，请用下方复制方式。</p>':'<p class="note">电脑端可启用已安装的钱包扩展后重试；没有扩展时，也可以把此链接发到自己的手机，在钱包内打开。</p>')+
      '<label class="form-field"><span>官方页面链接 · 保留有效拼单邀请</span><input id="wallet-guide-link" readonly spellcheck="false" autocomplete="off" value="'+esc(m.url)+'"></label><button type="button" class="btn secondary wallet-guide-copy" data-wallet-copy>复制链接，在钱包内打开</button>'+
      '<p class="wallet-guide-caption">使用 OKX：打开钱包的“发现 / DApp”并粘贴链接。微信内无法打开时，可先用系统浏览器访问。</p><details class="wallet-guide-help"><summary>已经装了钱包，还是连不上？</summary><p>检查扩展是否启用、钱包是否解锁，再关闭此窗口重试连接。手机 Safari / Chrome 通常不提供注入式钱包；请改用钱包内置浏览器。</p><a href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer">MetaMask 官方下载 ↗</a> · <a href="https://web3.okx.com/download" target="_blank" rel="noopener noreferrer">OKX Wallet 官方下载 ↗</a></details>'+
      '<p class="note wallet-guide-safety">任何页面都不应索取助记词或私钥。换到钱包后仍需重新核对；未保存的矿机选择可能需要重新选择。</p></section>';
  }
  function wrap(original,available,show,blocked=()=>false){return async function(...args){if(blocked())return;if(available())return original.apply(this,args);return show();};}
  function wrapNotice(original,ui){
    let timer,lastMessage,lastError;
    return function(message,error=false){
      if(error===lastError&&message===lastMessage&&ui.visible())return;
      if(timer!==undefined)ui.cancel(timer);timer=undefined;lastMessage=message;lastError=error;
      original(message,error);
      const close=()=>{if(timer!==undefined)ui.cancel(timer);timer=undefined;ui.hide();};
      ui.showClose(close);if(error)timer=ui.schedule(close);
    };
  }
  function dropDraft(flow,context,key){
    if(flow.read(context))throw Error('原操作尚未核验，不允许清除草稿。');
    const draft=flow.drafts(context).find(d=>d.key===key&&d.sharesAddress===context.sharesAddress);
    if(!draft)throw Error('草稿与当前钱包或份额通道不符。');
    flow.dropDraft(context,key);if(flow.drafts(context).some(d=>d.key===key))throw Error('浏览器未能保存修改，草稿仍保留。');
  }
  return Object.freeze({model,markup,wrap,wrapNotice,dropDraft});
});
