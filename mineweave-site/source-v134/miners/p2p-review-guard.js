(function(g){
 'use strict';
 // A fresh padded estimate is not a higher spending permission. Only the
 // originally reviewed, exact transaction can pass the original gas cap.
 const same=(a,b)=>String(a||'').toLowerCase()===String(b||'').toLowerCase(),uint=x=>typeof x==='string'&&/^[1-9]\d*$/.test(x),hex=x=>typeof x==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(x);
 function sameIntent(q,f){return!!(q&&f&&q.schema===f.schema&&['h-production-prepared-v1','miner-collateral-prepared-v1'].includes(q.schema)&&q.action===f.action&&q.planHash===f.planHash&&q.artifactHash===f.artifactHash&&same(q.account,f.account)&&JSON.stringify(q.input)===JSON.stringify(f.input));}
 function sameCall(q,f){if(!sameIntent(q,f)||q.stage!==f.stage||q.method!==f.method)return false;const a=q.request,b=f.request;if(!a||!b)return false;return['chainId','from','to','data','value','nonce'].every(k=>String(a[k]).toLowerCase()===String(b[k]).toLowerCase());}
 function canCheck(q,f){return!!(sameCall(q,f)&&[q.request.gasLimit,q.request.gasPrice,f.request.gasLimit,f.request.gasPrice].every(uint)&&BigInt(f.request.gasLimit)>BigInt(q.request.gasLimit)&&BigInt(f.request.gasPrice)<=BigInt(q.request.gasPrice));}
 async function fitsOriginalCap({q,f,reader,E,assertCurrent=()=>{}}){
  if(!canCheck(q,f))return false;assertCurrent();const r=q.request,cap=BigInt(r.gasLimit),max=q.schema==='miner-collateral-prepared-v1'?20000000n:8000000n;if(cap>max||BigInt(r.value)!==0n)return false;
  const tx={chainId:'0x38',from:r.from,to:r.to,data:r.data,value:E.toQuantity(r.value),nonce:E.toQuantity(r.nonce),gas:E.toQuantity(r.gasLimit),gasPrice:E.toQuantity(r.gasPrice)};
  const [estimate,balance]=await Promise.all([reader.request({method:'eth_estimateGas',params:[tx]}),reader.request({method:'eth_getBalance',params:[r.from,'latest']})]);assertCurrent();if(!hex(estimate)||!hex(balance)||BigInt(estimate)<=0n||BigInt(estimate)>cap||BigInt(balance)<BigInt(r.value)+cap*BigInt(r.gasPrice))return false;
  const result=await reader.request({method:'eth_call',params:[tx,'latest']});assertCurrent();return typeof result==='string'&&/^0x(?:[0-9a-f]{2})*$/i.test(result);
 }
 const api=Object.freeze({sameIntent,sameCall,canCheck,fitsOriginalCap});if(typeof module==='object'&&module.exports)module.exports=api;else g.HashpoolP2PReview=api;
})(typeof globalThis==='object'?globalThis:this);
