'use strict';
// Restores existing wallet permission only. Interactive connection stays in the app.
(function(root){
  const key='miner-mainnet-wallet-v1';
  function preference(wallet){
    const info=wallet?.info;
    if(typeof info?.rdns==='string'&&/^[a-z0-9._-]{1,200}$/i.test(info.rdns))return {version:1,kind:'announced',rdns:info.rdns,name:String(info.name||'').slice(0,120)};
    return {version:1,kind:'injected',name:wallet?.provider?.isOkxWallet?'okx':wallet?.provider?.isMetaMask?'metamask':'injected'};
  }
  function create({storage,getWallets,getInjected,getChain,checkAddress,onChange=()=>{},setTimer=setTimeout,clearTimer=clearTimeout,timeoutMs=3500,retryDelays=[300,1000,2500,5000]}){
    let saved;try{saved=JSON.parse(storage?.getItem(key)||'null');}catch{}
    if(saved?.version!==1||!['announced','injected'].includes(saved.kind))saved=null;
    let state={status:'idle'},chosen,epoch=0,job,retryTimer,retries=0,disposed=false;
    const handlers={};
    function emit(next){const old=state;state=next;if(old.status!==next.status||old.wallet?.provider!==next.wallet?.provider||old.address!==next.address||old.chainId!==next.chainId)onChange(next,old);return state;}
    function cancelRetry(){if(retryTimer!==undefined)clearTimer(retryTimer);retryTimer=undefined;}
    function retry(){if(disposed||retryTimer!==undefined||retries>=retryDelays.length)return;retryTimer=setTimer(()=>{retryTimer=undefined;void restore();},retryDelays[retries++]);}
    function pick(){
      const list=(getWallets()||[]).filter(w=>typeof w?.provider?.request==='function'),injected=getInjected();
      if(saved?.kind==='announced'){const matches=list.filter(w=>w.info?.rdns===saved.rdns&&String(w.info?.name||'').slice(0,120)===saved.name);return matches.length===1?matches[0]:undefined;}
      if(saved?.kind==='injected')return injected&&preference({provider:injected}).name===saved.name?{provider:injected}:undefined;
      return list.length===1?list[0]:list.length===0&&injected?{provider:injected}:undefined;
    }
    function detach(){if(chosen)for(const [event,handler] of Object.entries(handlers))chosen.provider.removeListener?.(event,handler);for(const event of Object.keys(handlers))delete handlers[event];}
    function bind(wallet){
      detach();chosen=wallet;++epoch;job=undefined;
      const active=()=>!disposed&&chosen===wallet;
      const changed=()=>{if(!active())return;++epoch;job=undefined;retries=0;cancelRetry();emit({status:'restoring',wallet:chosen});void restore();};
      handlers.accountsChanged=accounts=>{if(!active()||state.status==='connected'&&Array.isArray(accounts)&&accounts[0]?.toLowerCase()===state.address.toLowerCase())return;changed();};
      handlers.chainChanged=id=>{if(!active())return;try{if(state.status==='connected'&&Number(BigInt(id))===state.chainId)return;}catch{}changed();};
      handlers.disconnect=()=>{if(!active())return;++epoch;job=undefined;retries=0;emit({status:'unavailable',wallet:chosen});retry();};
      handlers.connect=()=>{if(!active())return;retries=0;cancelRetry();void restore();};
      for(const [event,handler] of Object.entries(handlers))chosen.provider.on?.(event,handler);
    }
    async function boundedRead(wallet){let timer;try{return await Promise.race([Promise.all([wallet.request({method:'eth_accounts'}),wallet.request({method:'eth_chainId'})]),new Promise((_,reject)=>{timer=setTimer(()=>reject(Error('WALLET_READ_TIMEOUT')),timeoutMs);})]);}finally{clearTimer(timer);}}
    function restore(){
      if(disposed)return Promise.resolve(state);if(job)return job;
      if(!chosen){const wallet=pick();if(!wallet){emit({status:'unavailable'});retry();return Promise.resolve(state);}bind(wallet);emit({status:'restoring',wallet:chosen});}
      const ticket=epoch,wallet=chosen;
      const task=(async()=>{
        try{
          const [accounts,rawChain]=await boundedRead(wallet.provider);if(disposed||ticket!==epoch)return state;
          if(!Array.isArray(accounts))throw Error('INVALID_WALLET_ACCOUNTS');
          if(!accounts.length){emit({status:'locked',wallet});retry();return state;}
          const address=checkAddress(accounts[0]),chainId=Number(BigInt(rawChain));if(!Number.isSafeInteger(chainId)||chainId<1)throw Error('INVALID_WALLET_CHAIN');
          saved=preference(wallet);try{storage?.setItem(key,JSON.stringify(saved));}catch{}
          retries=0;cancelRetry();return emit({status:chainId===getChain()?'connected':'wrong-chain',wallet,address,chainId});
        }catch(error){if(!disposed&&ticket===epoch){emit({status:'unavailable',wallet});retry();}return state;}
      })();job=task;task.finally(()=>{if(job===task)job=undefined;});return task;
    }
    function select(wallet){if(typeof wallet?.provider?.request!=='function')throw Error('INVALID_WALLET_PROVIDER');cancelRetry();retries=0;bind(wallet);emit({status:'restoring',wallet});return restore();}
    function resume(){retries=0;cancelRetry();return restore();}
    function destroy(){disposed=true;++epoch;cancelRetry();detach();job=undefined;}
    return {restore,resume,select,destroy,snapshot:()=>state};
  }
  const api={create,preference,key};if(typeof module==='object'&&module.exports)module.exports=api;else root.MinerWalletSession=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
