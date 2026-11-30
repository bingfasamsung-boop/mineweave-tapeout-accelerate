/* Shared presentation layer. It never changes business inputs, operation keys or wallet data. */
(function(root){
  'use strict';
  const dictionary=/* MINEWEAVE_ENGLISH */;
  const storageKey='mineweave.language',doc=root.document,hasHan=text=>/[\u3400-\u9fff]/u.test(text);
  const escape=text=>text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const phrases=new RegExp(Object.keys(dictionary).filter(key=>!/[A-Za-z]/.test(key)).sort((a,b)=>b.length-a.length).map(escape).join('|'),'gu');
  const originals=new WeakMap(),attributes=new WeakMap(),missing=new Set();
  const ignored='script,style,code,pre,textarea,[contenteditable]:not([contenteditable="false"]),[translate="no"],[data-mw-language]';
  const attributeNames=['aria-label','aria-description','title','placeholder','alt'];
  const unit='(FAB-H|X-BEM-H|H)';
  const patterns=[
    [new RegExp('^每 '+unit+' (限价|价格|成交价|最高买入价|最低卖出价)$'),m=>({限价:'Limit price',价格:'Price',成交价:'Trade price',最高买入价:'Maximum buy price',最低卖出价:'Minimum sell price'}[m[2]])+' per '+m[1]],
    [new RegExp('^选择交易对，买卖 '+unit+' 算力。$'),m=>'Choose a pair to trade '+m[1]+'.'],
    [new RegExp('^整机转 '+unit+'$'),m=>'Miner to '+m[1]],
    [new RegExp('^矿机份额转 '+unit+'$'),m=>'Shares to '+m[1]],
    [new RegExp('^'+unit+' 转账$'),m=>'Transfer '+m[1]],
    [new RegExp('^买卖 '+unit+'$'),m=>'Trade '+m[1]],
    [new RegExp('^'+unit+' 可兑换池内合格整机或可用份额，取回的资产由所选库存决定。$'),m=>m[1]+' can redeem eligible miners or available shares from the pool. The inventory you select determines the asset you receive.'],
    [/^同价按挂单顺序成交，未成交部分可撤单。买卖双方各按实际成交支付 ([\d.]+%) 交易费，网络费用使用 ([A-Z0-9-]+)。$/,m=>'Orders at the same price fill in order. Unfilled amounts can be cancelled. Each side pays a '+m[1]+' fee on executed amounts. Network fees are paid in '+m[2]+'.'],
    [/^已加载 (\d+) 台可拼矿机(，完成合约部署后开放发起。)?$/,m=>m[1]+' miners loaded'+(m[2]?'. Available after contract deployment.':'')],
    [/^第 (\d+) 页 · 已核验至区块 ([\d,]+)（(\d+) 个确认），(.*?)未显示不表示全部资产为零。交易确认后自动同步；刚完成的操作可能稍后出现在列表。$/,m=>{
      const standard=m[4].match(/^每页最多读取 (\d+) 条记录。$/),groups=m[4].match(/^拼单每页合并原市场最多 (\d+) 条及 Firsto 最多 (\d+) 条。$/);
      return 'Page '+m[1]+' · Verified through block '+m[2]+' ('+m[3]+' confirmations). '+(standard?'Up to '+standard[1]+' records per page. ':groups?'Up to '+groups[1]+' original-market and '+groups[2]+' Firsto group buys per page. ':'')+'Missing records do not mean all assets are zero. Confirmed transactions sync automatically; recent operations may take time to appear.';
    }]
  ];
  let lang='zh',observer,scheduled=false,dirty=new Set(),visits=0;
  try{if(root.localStorage.getItem(storageKey)==='en')lang='en';}catch{}
  function english(value){
    const text=String(value??'');if(!hasHan(text))return text;
    const trimmed=text.trim(),exact=dictionary[trimmed];
    let template;
    if(!exact)for(const [pattern,render] of patterns){const match=trimmed.match(pattern);if(match){template=render(match);break;}}
    const sentences=trimmed.split(/(?<=[。！？])/u).filter(value=>value.trim());
    let result=exact||template?text.replace(trimmed,exact||template):sentences.length>1?sentences.map(english).join(' '):text.replace(phrases,key=>' '+dictionary[key]+' ');
    result=result.replace(/(\d+(?:\.\d+)?)\s*份(?!额)/g,'$1 shares').replace(/(\d+)\s*台/g,'$1 miners')
      .replace(/(\d+)\s*天/g,'$1 days').replace(/(\d+)\s*笔/g,'$1 transactions').replace(/(\d+)\s*条/g,'$1 records')
      .replace(/(\d+)\s*年/g,'$1/').replace(/(\d+)\s*月/g,'$1/').replace(/(\d+)\s*日/g,'$1')
      .replace(/，/g,', ').replace(/。/g,'. ').replace(/：/g,': ').replace(/；/g,'; ').replace(/（/g,' (').replace(/）/g,')')
      .replace(/【/g,'[').replace(/】/g,']').replace(/、/g,', ').replace(/“|”/g,'"').replace(/！/g,'!').replace(/？/g,'?')
      .replace(/[ ]{2,}/g,' ');
    // Addresses, hashes and token identifiers are never passed through spacing rules.
    if(hasHan(result)){missing.add(trimmed);return text;}
    return text.match(/^\s*/)[0]+result.trim()+text.match(/\s*$/)[0];
  }
  function textNode(node){
    const parent=node.parentElement;if(!parent||parent.closest(ignored))return;
    visits++;const value=node.data,old=originals.get(node);
    const source=old&&value===old.shown?old.source:value;
    const shown=lang==='en'?english(source):source;
    if(shown===value&&(!old||old.source===source))return;
    const option=parent.closest('option');
    if(option&&!option.hasAttribute('value'))option.setAttribute('value',option.value);
    originals.set(node,{source,shown});if(shown!==value)node.data=shown;
  }
  function element(el){
    if(el.closest(ignored))return;
    let records=attributes.get(el);if(!records){records={};attributes.set(el,records);}
    for(const name of attributeNames){
      if(!el.hasAttribute(name))continue;
      const value=el.getAttribute(name),old=records[name],source=old&&value===old.shown?old.source:value;
      const shown=lang==='en'?english(source):source;records[name]={source,shown};if(shown!==value)el.setAttribute(name,shown);
    }
    if(el.tagName==='META'&&['description','og:description','og:title','og:site_name'].includes(el.name||el.getAttribute('property'))){
      const value=el.content,old=records.content,source=old&&value===old.shown?old.source:value;
      const shown=lang==='en'?english(source):source;records.content={source,shown};if(shown!==value)el.content=shown;
    }
  }
  function apply(host){
    if(!host?.isConnected&&host!==doc)return;
    if(host.nodeType===3){textNode(host);return;}
    if(host.nodeType===1){if(host.closest(ignored))return;element(host);}
    if(!host.querySelectorAll)return;
    const walker=doc.createTreeWalker(host,4);while(walker.nextNode())textNode(walker.currentNode);
    for(const el of host.querySelectorAll('[aria-label],[aria-description],[title],[placeholder],[alt],meta[name="description"],meta[property^="og:"]'))element(el);
  }
  function mount(){
    for(const link of doc.querySelectorAll('.main-nav>a,.sidebar>nav>a')){
      const texts=[...link.childNodes].filter(node=>node.nodeType===3&&node.data.trim());
      if(texts.length){const label=doc.createElement('span');label.className='mw-nav-label';for(const text of texts)label.append(text);link.append(label);}
    }
    for(const controls of doc.querySelectorAll('.header-controls,dialog .dialog-top')){
      let button=controls.querySelector(':scope > [data-mw-language]');
      if(!button){
        button=doc.createElement('button');button.type='button';button.className='mw-language';button.dataset.mwLanguage='';button.setAttribute('translate','no');
        button.addEventListener('click',()=>setLanguage(lang==='zh'?'en':'zh'));
        if(controls.classList.contains('header-controls'))controls.prepend(button);else controls.append(button);
      }
      const label=lang==='en'?'中文':'EN',description=lang==='en'?'Switch to Chinese':'切换到英文';
      if(button.textContent!==label)button.textContent=label;
      if(button.getAttribute('aria-label')!==description)button.setAttribute('aria-label',description);
      if(button.title!==description)button.title=description;
    }
  }
  function observe(){observer?.observe(doc.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:[...attributeNames,'content']});}
  function flush(){
    scheduled=false;observer?.disconnect();
    try{mount();const work=dirty;dirty=new Set();for(const node of work){let ancestor=node.parentNode,covered=false;while(ancestor){if(work.has(ancestor)){covered=true;break;}ancestor=ancestor.parentNode;}if(!covered)apply(node);}}
    finally{observe();}
  }
  function setLanguage(next,persist=true){
    if(next!=='zh'&&next!=='en')return;
    lang=next;if(persist)try{root.localStorage.setItem(storageKey,lang);}catch{}
    doc.documentElement.lang=lang==='en'?'en':'zh-CN';doc.documentElement.dataset.mwLocale=lang;
    observer?.disconnect();try{mount();apply(doc);}finally{observe();}
    root.dispatchEvent(new CustomEvent('mineweave-language-change',{detail:{language:lang}}));
  }
  doc.documentElement.lang=lang==='en'?'en':'zh-CN';doc.documentElement.dataset.mwLocale=lang;
  observer=new MutationObserver(records=>{
    for(const record of records){if(record.type==='childList'){for(const node of record.addedNodes)dirty.add(node);}else dirty.add(record.target);}
    if(dirty.size&&!scheduled){scheduled=true;queueMicrotask(flush);}
  });
  observe();apply(doc);
  doc.addEventListener('DOMContentLoaded',()=>{mount();apply(doc);},{once:true});
  root.addEventListener('storage',event=>{if(event.key===storageKey)setLanguage(event.newValue==='en'?'en':'zh',false);});
  root.MineWeaveLanguage=Object.freeze({t:value=>lang==='en'?english(value):String(value??''),setLanguage,
    get language(){return lang;},get missing(){return [...missing];},get visits(){return visits;}});
})(globalThis);
