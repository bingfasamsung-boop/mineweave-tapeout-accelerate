'use strict';
// Local recovery metadata and editor drafts only. Never signs, broadcasts or retries writes.
(function(root){
 const address=x=>typeof x==='string'&&/^0x[0-9a-f]{40}$/i.test(x),hash=x=>typeof x==='string'&&/^0x[0-9a-f]{64}$/i.test(x),same=(a,b)=>String(a||'').toLowerCase()===String(b||'').toLowerCase();
 const scope=c=>{if(!c||c.chain!==56||!address(c.account))throw Error('交易恢复身份无效');return c.chain+':'+c.account.toLowerCase();};
 const pending=new Set(['checking','wallet','unknown','pending','confirming']);
 function valid(r,c){return r&&r.schema===1&&r.scope===scope(c)&&typeof r.id==='string'&&r.id.length<100&&address(r.account)&&r.chain===56&&r.account.toLowerCase()===c.account.toLowerCase()&&Number.isSafeInteger(r.nonce)&&r.nonce>=0&&(r.to===null||address(r.to))&&hash(r.dataHash)&&/^\d+$/.test(r.value)&&Number.isSafeInteger(r.createdBlock)&&r.createdBlock>=0&&(!r.hash||hash(r.hash))&&pending.has(r.phase);}
 function create({storage,now=Date.now,id=()=>String(now())+'-'+Math.random().toString(36).slice(2)}){
  const key=c=>'tapeflow-operation-v1:'+scope(c),draftKey=c=>'tapeflow-drafts-v1:'+scope(c);
  function read(c){const raw=storage.getItem(key(c));if(!raw)return null;let r;try{r=JSON.parse(raw);}catch{throw Error('交易恢复记录不可读，请保留浏览器数据并核对原钱包，不要重复提交');}if(!valid(r,c))throw Error('交易恢复记录身份异常，暂不允许新签名；请核对原钱包交易');return r;}
  function write(c,r){storage.setItem(key(c),JSON.stringify(r));const saved=read(c);if(saved?.id!==r.id)throw Error('无法保存原交易恢复记录，尚未请求钱包');return saved;}
  function begin(c,request){if(read(c))throw Error('有原操作结果尚待核验，请先恢复原交易');const r={schema:1,scope:scope(c),id:id(),chain:c.chain,account:c.account,createdAt:now(),phase:'wallet',...request};if(!valid(r,c))throw Error('提交意图不完整，尚未请求钱包');return write(c,r);}
  function update(c,entry,patch){const r=read(c);if(!r||r.id!==entry.id)throw Error('原交易恢复记录已变化，请核验原操作');if(Object.keys(patch).some(k=>!['phase','hash','item'].includes(k))||r.hash&&patch.hash&&!same(r.hash,patch.hash))throw Error('原请求身份不可覆盖');return write(c,{...r,...patch});}
  function finish(c,entry,proof){const r=read(c);if(!r||r.id!==entry.id)return false;const rejected=proof?.rejected===true&&!r.hash,confirmed=hash(proof?.hash)&&same(proof.hash,r.hash)&&[0,1].includes(proof.status),replaced=proof?.replaced===true&&proof.nonce===r.nonce&&proof.confirmations>=13&&hash(proof.hash);if(!rejected&&!confirmed&&!replaced)throw Error('缺少明确原交易结果，保留恢复记录');storage.removeItem(key(c));return true;}
  function drafts(c){try{const rows=JSON.parse(storage.getItem(draftKey(c))||'[]');return Array.isArray(rows)?rows.filter(x=>x&&x.scope===scope(c)&&typeof x.key==='string'&&typeof x.title==='string'&&typeof x.action==='string'&&typeof x.id==='string'&&x.values&&typeof x.values==='object'&&now()-x.updatedAt<7*86400000):[];}catch{return [];}}
  function saveDraft(c,d){try{const values=Object.fromEntries(Object.entries(d.values||{}).filter(([k,v])=>/^[a-zA-Z][a-zA-Z0-9_-]{0,40}$/.test(k)&&!/(password|secret|private|seed|mnemonic|confirm)/i.test(k)&&typeof v==='string'&&v.length<=300));const row={key:String(d.key).slice(0,200),scope:scope(c),title:String(d.title).slice(0,120),action:String(d.action).slice(0,60),id:String(d.id||'').slice(0,160),sharesAddress:c.sharesAddress||'',values,updatedAt:now()};storage.setItem(draftKey(c),JSON.stringify([row,...drafts(c).filter(x=>x.key!==row.key)].slice(0,12)));return row;}catch{return null;}}
  function dropDraft(c,k){try{storage.setItem(draftKey(c),JSON.stringify(drafts(c).filter(x=>x.key!==k)));}catch{}}
  return {read,begin,update,finish,drafts,saveDraft,dropDraft};
 }
 function windowed(rows,{order=[],limit=18,sort,filter=()=>true,key=x=>String(x.id),resort=false}={}){
  const map=new Map(rows.map(x=>[key(x),x])),sorted=sort?sort([...rows]):rows,desired=sorted.map(key),seen=new Set();
  const stable=(resort?desired:[...order,...desired]).filter(k=>map.has(k)&&!seen.has(k)&&seen.add(k));const eligible=stable.filter(k=>filter(map.get(k))),desiredFiltered=desired.filter(k=>filter(map.get(k)));
  return {order:stable,rows:eligible.slice(0,limit).map(k=>map.get(k)),total:eligible.length,more:eligible.length>limit,dirty:eligible.join('|')!==desiredFiltered.join('|')};
 }
 const api={create,valid,scope,same,windowed};if(typeof module==='object'&&module.exports)module.exports=api;else root.CustomerFlow=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
