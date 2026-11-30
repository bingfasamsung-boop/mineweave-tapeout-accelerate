(function(global){
 'use strict';
 // Read-only order presentation.
 const same=(a,b)=>!!a&&!!b&&String(a).toLowerCase()===String(b).toLowerCase();
 function select(state={},account,choice={}){
  const mode=choice.mode==='lend'?'lend':'borrow',scope=['mine','history','collateral'].includes(choice.scope)?choice.scope:'market',asset=choice.asset==='BEM'?'BEM':'USDT',now=BigInt(state.timestamp||0);
  const loans=state.loans||[],offers=state.offers||[],mine=r=>same(mode==='borrow'?r.value?.borrower:r.value?.lender,account);
  const open=r=>Number(r.value?.status)===1&&BigInt(r.value?.terms?.offerExpiry||0)>=now;
  const eligible=(r,kind)=>{
   if(r.unavailable)return scope==='market';
   if(!['USDT','BEM'].includes(r.loanAsset))return false;
   const status=Number(r.value.status);
   if(scope==='market')return open(r)&&(kind==='offer'?mode==='borrow'||same(r.value.lender,account):mode==='lend'||same(r.value.borrower,account));
   if(!account)return false;
   if(scope==='collateral')return kind==='loan'&&same(r.value.borrower,account)&&(status===2||status===3&&!r.released);
   if(kind==='offer')return mode==='lend'&&same(r.value.lender,account)&&(scope==='history'?status!==1:status===1);
   return mine(r)&&(scope==='history'?status>=3:status===1||status===2);
  };
  const active=loans.filter(r=>!r.unavailable&&r.loanAsset===asset&&Number(r.value.status)===2&&mine(r));
  const total=field=>active.reduce((s,r)=>s+BigInt(r.value.terms[field]),0n);
  const due=active.map(r=>Number(r.value.dueAt)).filter(x=>Number.isSafeInteger(x)&&x>0).sort((a,b)=>a-b)[0]||null;
  const partial=loans.some(r=>r.unavailable)||offers.some(r=>r.unavailable)||state.collateralExtension?.available===false;
  const interest=active.reduce((s,r)=>s+BigInt(r.value.repayment||r.value.terms.repayment)-BigInt(r.value.terms.principal),0n);
  return {mode,scope,asset,loans:loans.filter(r=>eligible(r,'loan')),offers:offers.filter(r=>eligible(r,'offer')),principal:account&&!partial?total('principal').toString():null,interest:account&&!partial?interest.toString():null,due:partial?null:due,wallet:account?(asset==='BEM'?state.myBem:state.myUsdt):null,partial,batchOnly:true};
 }
 function review(rows){const primary=[],detail=[];for(const r of rows)(/^参数|核验摘要|^真实方法$|^钱包 nonce$|^网络 \/ 签名钱包$|^本金 \/ 一期应还$|^原周期 \/ 续期$/.test(r.label)?detail:primary).push(r);return{primary,detail};}
 function preferences(storage,account,value){if(!/^0x[0-9a-f]{40}$/i.test(account||''))return null;const key='pinhaokuang-p2p-view-v1:'+account.toLowerCase(),clean=v=>v&&['borrow','lend'].includes(v.mode)&&['market','mine','history','collateral'].includes(v.scope)&&['USDT','BEM'].includes(v.asset)&&/^[1-9]\d{0,77}$/.test(v.cursor)?{mode:v.mode,scope:v.scope,asset:v.asset,cursor:v.cursor}:null;try{if(value){const v=clean(value),raw=JSON.stringify(v);if(v&&storage.getItem(key)!==raw)storage.setItem(key,raw);return v;}return clean(JSON.parse(storage.getItem(key)||'null'));}catch{return null;}}
 const exported={select,review,preferences};if(typeof module==='object'&&module.exports)module.exports=exported;else global.P2PView=Object.freeze(exported);
})(typeof globalThis==='object'?globalThis:this);
