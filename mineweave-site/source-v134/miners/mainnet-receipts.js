'use strict';
(function(root){
  function problem(code,message){const e=Error(message);e.code=code;return e;}
  function validate(r,hash){
    if(!r||typeof r.pending!=='boolean')throw problem('RECEIPT_UNKNOWN','回执内容未核验，保留原哈希，不要重签');
    if(r.pending)return false;
    if(r.hash?.toLowerCase()!==hash.toLowerCase()||![0,1].includes(r.status)||!Number.isSafeInteger(r.confirmations)||r.confirmations<1)throw problem('RECEIPT_UNKNOWN','回执哈希或状态不符，保留原哈希，不要重签');
    if(r.status===0){const error=problem('TRANSACTION_REVERTED','这笔链上交易已回滚；不能当作授权或挂牌成功');error.receipt=r;throw error;}
    return true;
  }
  async function wait(hash,chain,minimum,{read,now=Date.now,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),timeoutMs=180000,intervalMs=2000,onProgress=()=>{}}){
    if(!/^0x[0-9a-f]{64}$/i.test(hash)||![56,196].includes(chain)||!Number.isSafeInteger(minimum)||minimum<1||typeof read!=='function'||timeoutMs<1||intervalMs<1)throw problem('INVALID_RECEIPT_REQUEST','无效回执查询');
    const deadline=now()+timeoutMs;let attempt=0;
    while(now()<deadline){
      let receipt;
      try{receipt=await read(hash,chain);if(validate(receipt,hash)&&receipt.confirmations>=minimum)return receipt;}
      catch(error){if(error.code==='TRANSACTION_REVERTED')throw error;onProgress({phase:'unavailable',attempt:++attempt,message:'读取暂不可用；正在核验原交易，不会重新签名'});await sleep(Math.min(intervalMs,Math.max(0,deadline-now())));continue;}
      onProgress({phase:receipt.pending?'pending':'confirming',attempt:++attempt,confirmations:receipt.confirmations||0,minimum});
      await sleep(Math.min(intervalMs,Math.max(0,deadline-now())));
    }
    throw problem('RECEIPT_UNKNOWN','原交易结果暂未核验。请稍后只读核验这笔哈希，不要重复签名或重新提交');
  }
  function approvalFact(label='',continuous=false){
    if(continuous)return (label.includes('撤销旧')?'旧交易合约授权已撤销。':'授权设置已完成。')+'已保留填写参数，将自动准备下一步预览，仍由你确认钱包；本笔尚未付款、挂牌或成交。';
    if(label.includes('撤销旧'))return '旧交易合约授权已撤销。请重新打开出售，继续准备新版授权 / 挂牌；本笔没有挂牌或付款。';
    if(label.includes('ERC-1155'))return '份额交易授权已完成。请重新打开出售，提交正式挂牌；本笔尚未挂牌、未收成交服务费。';
    if(label.includes('指定 NFT'))return '这台矿机的授权已完成。请重新打开存入矿机，预览真正入库；本笔没有转入矿机。';
    return '代币授权设置已完成。请重新打开原操作并预览下一步；本笔没有付款或成交。';
  }
  function unresolved(pending,chain,account){const context=pending?.context||pending;return !!(context&&account&&context.chain===chain&&context.account?.toLowerCase()===account.toLowerCase());}
  // Read-only scheduling. A receipt is not reflected until the safe snapshot reaches its block.
  function createDataSync({context,read,canRun=()=>true,onChange=()=>{},onSynced=()=>{},setTimer=setTimeout,clearTimer=clearTimeout,intervalMs=20000,retryMs=2000,maxRetryMs=12000}){
    const key=c=>c?JSON.stringify([c.chain,String(c.account||'').toLowerCase(),c.walletVersion,String(c.sharesAddress||'').toLowerCase(),String(c.exchangeAddress||'').toLowerCase()]):'';
    let running=false,timer,flight,revision=0,identity='',target=0,attempt=0,status={phase:'idle',targetBlock:0};
    const publish=(phase,extra={})=>{status={phase,targetBlock:target,...extra};onChange({...status});};
    function schedule(ms){if(timer!==undefined)clearTimer(timer);timer=undefined;if(!running)return;timer=setTimer(()=>{timer=undefined;void tick();},ms);timer?.unref?.();}
    function scope(){const c=context(),next=key(c);if(next!==identity){identity=next;revision++;target=0;attempt=0;publish('idle');}return c;}
    const active=(job)=>flight===job&&job.revision===revision&&job.identity===key(context());
    async function tick(){
      if(flight)return;const c=scope();if(!c||!canRun(target>0)){schedule(target?1000:intervalMs);return;}
      const job={revision,identity};flight=job;let delay=intervalMs;publish('reading');
      try{
        const block=await read(c,{targetBlock:target});if(!active(job))return;
        if(block===null){delay=target?1000:intervalMs;publish(target?'waiting':'idle');return;}
        if(!Number.isSafeInteger(block)||block<0)throw Error('安全区块尚未读到');
        if(target&&block<target){delay=Math.min(maxRetryMs,retryMs*++attempt);publish('waiting',{block});return;}
        await onSynced(c,{block,targetBlock:target});if(!active(job))return;
        if(target&&block<target){delay=retryMs;publish('waiting',{block});return;}
        target=0;attempt=0;publish('synced',{block});
      }catch(error){if(active(job)){delay=Math.min(maxRetryMs,retryMs*++attempt);publish(target?'retrying':'stale',{message:String(error.shortMessage||error.message)});}}
      finally{if(flight===job){flight=undefined;schedule(activeContext(job)?delay:0);}}
    }
    const activeContext=job=>job.revision===revision&&job.identity===key(context());
    function confirmed(c,block){
      const current=scope();if(!current||c?.chain!==current.chain||!c.account||String(c.account).toLowerCase()!==String(current.account).toLowerCase())return false;
      for(const field of ['sharesAddress','exchangeAddress'])if(c[field]&&String(c[field]).toLowerCase()!==String(current[field]||'').toLowerCase())return false;
      if(Number.isSafeInteger(block)&&block>=0)target=Math.max(target,block);
      revision++;flight=undefined;attempt=0;publish('waiting');schedule(0);return true;
    }
    return {start(){running=true;scope();schedule(intervalMs);},confirmed,wake(){scope();schedule(0);},reset(){revision++;flight=undefined;target=0;attempt=0;identity=key(context());publish('idle');schedule(intervalMs);},state:()=>({...status}),destroy(){running=false;revision++;flight=undefined;if(timer!==undefined)clearTimer(timer);timer=undefined;}};
  }
  const api={wait,validate,approvalFact,unresolved,createDataSync};if(typeof module==='object'&&module.exports)module.exports=api;else root.MinerReceiptFlow=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
