'use strict';

// The deployed v134 snapshot remains immutable. Scope changes to the standalone customer app.
module.exports = function customerReads(app, once) {
  app = once(app, 'async function api(url,options){', `const pendingCatalogReads=new Map();
function catalogRead(url){
  const pending=pendingCatalogReads.get(url);
  if(pending)return pending;
  const reading=api(url).finally(()=>pendingCatalogReads.delete(url));
  pendingCatalogReads.set(url,reading);
  return reading;
}
async function api(url,options){`);
  app = once(app, 'try{return await fetch(MinerRelease.api(url),request);}catch(error){if(!isGet||request?.signal?.aborted)throw error;return fetch(MinerRelease.api(url),request);}', `const address=MinerRelease.api(url);
 let response;
 try{response=await fetch(address,request);}
 catch(error){if(!isGet||request?.signal?.aborted)throw error;return fetch(address,request);}
 if(!isGet||response.status!==429)return response;
 const retryAfter=response.headers.get('retry-after');
 const seconds=retryAfter==null?0.8:/^\\d+$/.test(retryAfter)?Number(retryAfter):(Date.parse(retryAfter)-Date.now())/1000;
 if(!Number.isFinite(seconds)||seconds>5||request?.signal?.aborted)return response;
 await new Promise(resolve=>setTimeout(resolve,Math.max(0,seconds)*1000+Math.random()*350));
 request?.signal?.throwIfAborted();
 return fetch(address,request);`);
  app = once(app, "const j=await r.json();if(!r.ok){const error=Error(j.error||'服务读取失败');", `let j;
  try{j=await r.json();}catch(cause){
    if(r.ok)throw cause;
    j={};
  }
  if(!r.ok){const error=Error(r.status===429?'当前访问较多，请稍后重新读取。':j.error||'服务暂时不可用，请稍后重试。');`);
  app = once(app, 'async function refresh({force=false,background=false}={}){', 'async function refresh({force=false,background=false,initialCatalog}={}){');
  app = once(app, 'const job=readFreshState({background});', 'const job=readFreshState({background,initialCatalog});');
  app = once(app, 'async function readFreshState({background=false}={}){', 'async function readFreshState({background=false,initialCatalog}={}){');
  app = once(app, "api('/api/build-status'),api('/api/manifest'),api('/api/artifacts')]);if(ticket", "catalogRead('/api/build-status'),initialCatalog?.manifest??catalogRead('/api/manifest'),initialCatalog?.artifacts??catalogRead('/api/artifacts')]);if(ticket");
  app = once(app, "[api('/api/session'),api('/api/manifest'),api('/api/artifacts')]", "[api('/api/session'),catalogRead('/api/manifest'),catalogRead('/api/artifacts')]");
  app = once(app, 'C.validatePolicy(manifest.policy);await restoring;walletReady=true;', 'C.validatePolicy(manifest.policy);const catalog={manifest,artifacts},catalogAt=Date.now();await restoring;walletReady=true;');
  app = once(app, 'const loaded=await refresh();if(loaded&&chain===56)', 'const loaded=await refresh({initialCatalog:Date.now()-catalogAt<3000?catalog:undefined});if(loaded&&chain===56)');
  app = once(app, "const message=C.loadFailureMessage(error,manifest,chain);", `const message=isManagement()?C.loadFailureMessage(error,manifest,chain):{
    title:error?.status===429?'访问较多，请稍后重试':'暂时无法更新链上数据',
    summary:'重新读取即可查看最新余额、矿机和挂单。',
    detail:String(error?.message||'读取服务暂不可用'),
    warning:'如有已提交的交易，可在钱包查看进度。'
  };`);
  app = once(app, '<p>请稍后重试或核对邀请链接；这不表示交易失败，不要重复付款。</p></section>\x60;}})();', '<div class="actions"><button type="button" class="btn" data-reload-customer>重新打开页面</button></div></section>\x60;$(\'[data-reload-customer]\').addEventListener(\'click\',()=>location.reload(),{once:true});}})();');
  // The income index advances up to 100k blocks per request. Large histories can
  // span dozens of batches. Continue only while this wallet and page are active.
  app = once(app, '    for(let round=0;round<4;round++){\n      const result=await api(\'/api/bem-history',
    `    const deadline=Date.now()+240000;
    let previousBlock=-1;
    for(let round=0;round<80;round++){
      if(round&&(ticket!==historyTicket||chain!==context.chain||account!==context.account||view!=='earnings'||document.hidden||Date.now()>=deadline))break;
      const result=await api('/api/bem-history`);
  app = once(app, "historyView={status:result.complete?'ready':'indexing',result};render();\n      if(result.complete)break;\n      await new Promise(resolve=>setTimeout(resolve,150));",
    `historyView={status:result.complete?'ready':'indexing',result};render();
      if(result.complete||result.confirmedBlock<=previousBlock)break;
      previousBlock=result.confirmedBlock;
      await new Promise(resolve=>setTimeout(resolve,750));`);
  // Filtering is local UI. Show the real market controls while its verified
  // chain snapshot is loading; create/split and order cards still need that snapshot.
  app = once(app, "function marketMarkup(){return '<section", "function marketMarkup(loading=false){const intro='<section");
  app = once(app, "btn('发起拼单','live','','')+btn('已有矿机拆分份额','lock','','secondary',!account)",
    "btn('发起拼单','live','','',loading)+btn('已有矿机拆分份额','lock','','secondary',loading||!account)");
  app = once(app, "autocomplete=\"off\"></label></div>'+(marketMine?", "autocomplete=\"off\"></label></div>';if(loading)return intro+V.loadingState('正在读取在售份额…');return intro+(marketMine?");
  app = once(app, "if(!data){$('#content').innerHTML=V.loadingState(", "if(!data){$('#content').innerHTML=view==='market'&&!isManagement()?marketMarkup(true):V.loadingState(");
  app = once(app, 'stateUpdating=true;paintReadStatus();paintPrices();', "stateUpdating=true;paintReadStatus();paintPrices();if(!data&&view==='market'&&!isManagement())render();");
  app = once(app, "if(e.target.id==='market-query'&&view==='market'&&data?.ready){marketQuery=e.target.value;",
    "if(e.target.id==='market-query'&&view==='market'){marketQuery=e.target.value;if(!data?.ready)return;");
  return app;
};
