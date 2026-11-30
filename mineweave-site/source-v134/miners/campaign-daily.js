'use strict';
// Optional display-only reads. Never uses the connected wallet or prepares a transaction.
(function(root){
  const SLOT='0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
  const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
  function identity(collection,tokenId,protocol){
    if(![protocol.tapeOut,protocol.behemoth].some(a=>same(a,collection))||typeof tokenId!=='string'||!/^(0|[1-9][0-9]{0,19})$/.test(tokenId)||BigInt(tokenId)>=(1n<<64n))throw Error('矿机身份待核验');
    return {collection:collection.toLowerCase(),tokenId};
  }
  function createReader({protocol,whole,ethers:E,now=Date.now,makeProvider,ttl=60000}){
    if(protocol.chainId!==56||!Array.isArray(protocol.rpcs)||!protocol.rpcs.length)throw Error('仅支持 BSC 矿机估算');
    const nodes=new Map(),cache=new Map();
    function node(url){
      if(!nodes.has(url)){
        const request=new E.FetchRequest(url);request.timeout=6000;
        const provider=makeProvider?makeProvider(url):new E.JsonRpcProvider(request,56,{staticNetwork:true,cacheTimeout:-1,batchMaxCount:1});
        nodes.set(url,{provider,anchor:null});
      }
      return nodes.get(url);
    }
    function anchor(url){
      const n=node(url);if(n.anchor&&now()-n.anchor.at>=0&&now()-n.anchor.at<ttl)return n.anchor.promise;
      const job={at:now()};
      job.promise=(async()=>{
        const p=n.provider;if(BigInt(await p.send('eth_chainId',[]))!==56n)throw Error('读取网络不匹配');
        const height=await p.getBlockNumber();if(!Number.isSafeInteger(height)||height<12)throw Error('安全区块待核验');
        const block=await p.getBlock(height-12);if(!block||block.number!==height-12||!/^0x[0-9a-f]{64}$/i.test(block.hash))throw Error('安全区块待核验');
        const [code,storage]=await Promise.all([p.getCode(protocol.mining,block.number),p.getStorage(protocol.mining,SLOT,block.number)]);
        const pin=whole.pins.mining;
        if(E.keccak256(code)!==pin.codeHash||!/^0x0{24}[0-9a-f]{40}$/i.test(storage)||!same('0x'+storage.slice(-40),pin.implementation))throw Error('官方矿机实现待核验');
        if(E.keccak256(await p.getCode(pin.implementation,block.number))!==pin.implementationCodeHash)throw Error('官方矿机实现待核验');
        const mining=new E.Contract(protocol.mining,whole.abi,p),tag={blockTag:block.number};
        const [rate,tv,tu,paused]=await Promise.all([mining.currentRate(tag),mining.totalVerifWeight(tag),mining.totalUnverWeight(tag),mining.paused(tag)]);
        return {mining,block,tag,stats:{rate:String(rate),tv:String(tv),tu:String(tu),paused}};
      })().catch(error=>{if(n.anchor===job)n.anchor=null;throw error;});
      n.anchor=job;return job.promise;
    }
    async function readUncached(id){
      let error;
      for(const url of protocol.rpcs){try{
        const a=await anchor(url),key=E.solidityPackedKeccak256(['address','uint256'],[id.collection,id.tokenId]),miner=await a.mining.getMiner(key,a.tag);
        if(!same(miner.circuits,id.collection)||String(miner.circuitId)!==id.tokenId)throw Error('矿机身份与读取结果不一致');
        const dailyBem=whole.daily({status:Number(miner.status),verifWeight:String(miner.verifWeight),unverWeight:String(miner.unverWeight)},a.stats);
        return {dailyBem,block:a.block.number,blockHash:a.block.hash};
      }catch(e){error=e;}}
      throw error||Error('矿机日产出暂不可读');
    }
    function read(collection,tokenId){
      const id=identity(collection,tokenId,protocol),key=id.collection+':'+id.tokenId,old=cache.get(key);
      if(old&&now()>=old.at&&now()-old.at<ttl)return old.promise;
      if(cache.size>=200)cache.delete(cache.keys().next().value);
      const entry={at:now()};entry.promise=readUncached(id).catch(error=>{if(cache.get(key)===entry)cache.delete(key);throw error;});cache.set(key,entry);return entry.promise;
    }
    function destroy(){for(const n of nodes.values())n.provider.destroy?.();nodes.clear();cache.clear();}
    return {read,destroy};
  }
  function mount({document:doc,reader,view:V}){
    const bindings=new WeakMap(),queue=[];let running=0,stopped=false,scheduled=false;
    const signature=slot=>[slot.dataset.dailyChain,slot.dataset.collection,slot.dataset.tokenId,slot.dataset.parts].join(':');
    const current=entry=>!stopped&&entry.slot.isConnected&&bindings.get(entry.slot)===entry&&signature(entry.slot)===entry.key;
    function write(slot,text){const value=slot.querySelector('[data-campaign-daily-value]');if(!value||!slot.isConnected)return;value.innerHTML=text;V.decorateCurrencies?.(slot);}
    async function drain(){
      if(stopped)return;
      while(running<2&&queue.length){const entry=queue.shift(),slot=entry.slot;if(!current(entry))continue;running++;
        void (async()=>{try{
          const result=await reader.read(entry.collection,entry.tokenId);
          if(current(entry)){write(slot,V.dailyPortionText(result.dailyBem,entry.parts));slot.title='按当前矿机参数估算，不保证未来产出 · 核验区块 '+result.block;}
        }catch{if(current(entry))write(slot,'暂不可估算');}finally{running--;void drain();}})();
      }
    }
    function scan(){
      if(stopped)return;
      for(const slot of doc.querySelectorAll('[data-campaign-daily]')){
        const key=signature(slot);if(bindings.get(slot)?.key===key)continue;
        const entry={slot,key,collection:slot.dataset.collection,tokenId:slot.dataset.tokenId,parts:Number(slot.dataset.parts)};bindings.set(slot,entry);
        if(slot.dataset.dailyChain!=='56'||!Number.isSafeInteger(entry.parts)||entry.parts<1){write(slot,'暂不可估算');continue;}
        write(slot,'正在读取…');queue.push(entry);
      }
      void drain();
    }
    const observer=new doc.defaultView.MutationObserver(records=>{
      if(scheduled||!records.some(r=>r.type==='attributes'||r.addedNodes.length))return;scheduled=true;
      Promise.resolve().then(()=>{scheduled=false;scan();});
    });
    for(const host of [doc.querySelector('#content'),doc.querySelector('#dialog-body')].filter(Boolean))observer.observe(host,{childList:true,subtree:true,attributes:true,attributeFilter:['data-daily-chain','data-collection','data-token-id','data-parts']});
    scan();return ()=>{stopped=true;queue.length=0;observer.disconnect();reader.destroy?.();};
  }
  const api={identity,createReader,mount};
  if(typeof module==='object'&&module.exports)module.exports=api;
  else{root.CampaignDaily=Object.freeze(api);if(typeof document==='object')document.addEventListener('DOMContentLoaded',()=>{
    if(!root.MainnetCore||!root.WholeMiner||!root.MinerView||!root.ethers)return;
    const reader=createReader({protocol:root.MainnetCore.protocols[56],whole:root.WholeMiner,ethers:root.ethers});
    const stop=mount({document,reader,view:root.MinerView});root.addEventListener('pagehide',event=>{if(!event.persisted)stop();});
  },{once:true});}
})(typeof globalThis==='object'?globalThis:this);
