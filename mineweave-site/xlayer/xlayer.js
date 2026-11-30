'use strict';
(() => {
  const endpoints = ['https://rpc.xlayer.tech', 'https://xlayerrpc.okx.com'];
  const explorer = 'https://www.okx.com/web3/explorer/xlayer';
  const chain = 196;
  const $ = id => document.getElementById(id);
  const nftKinds = ['fabMiner','rigVoucher'];
  const assets = [
    {key:'native',name:'OKB',caption:'网络币',decimals:18},
    {key:'fab',name:'FAB',caption:'FAB 矿机收益代币'}, {key:'fmm',name:'FMM',caption:'IGNIX 矿场分红代币'},
    {key:'bem',name:'X-BEM',caption:'X Layer 上的 BEM'}, {key:'fabMiner',name:'FAB 原生矿机',caption:'ERC-721'},
    {key:'rigVoucher',name:'RigVoucher',caption:'矿机凭证 · ERC-721'}
  ];
  const tabs = {market:'份额交易',campaigns:'拼单广场',my:'我的矿机',hashpool:'算力交易',p2p:'P2P 借贷',earnings:'BEM 收益记录',trades:'份额成交记录'};
  const bscLink = () => '/?chain=56' + (Object.hasOwn(tabs, location.hash.slice(1)) ? location.hash : '#market');
  const bscAnchor = document.querySelector('.bsc a');
  bscAnchor.href = bscLink();
  window.addEventListener('hashchange',()=>{bscAnchor.href=bscLink();});
  const text = (tag, value, cls) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    el.textContent = value;
    return el;
  };
  const external = (href, label) => {
    const link = text('a', label);
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  };
  const address = value => ethers.getAddress(String(value || '').trim());
  const nonzeroAddress = value => {
    const acc = address(value);
    if (acc === ethers.ZeroAddress) throw Error('ZERO_ADDRESS');
    return acc;
  };
  const parseWord = raw => {
    if (!/^0x[0-9a-f]{64}$/i.test(raw)) throw Error('INVALID_RESULT');
    return BigInt(raw);
  };
  const fmt = (raw, decimals) => ethers.formatUnits(raw,decimals).replace(/\.0$/,'');
  let rpcId = 0;
  let portfolioJob, nftJob, fetchingManual = false, lastAccount;
  let selectedFamily='fab',walletBalances=null;
  function paintWalletBalances(){
    const reward=selectedFamily==='fab'?'fab':'bem';
    $('native-balance').textContent=(walletBalances?.native??'—')+' OKB';
    $('reward-balance').textContent=(walletBalances?.[reward]??'—')+' '+(reward==='fab'?'FAB':'X-BEM');
  }
  window.addEventListener('mineweave-family-change',event=>{selectedFamily=event.detail;paintWalletBalances();});
  const values = new Map();
  const farmIncome = text('small', '', 'asset-caption');
  farmIncome.setAttribute('aria-live', 'polite');
  for (const asset of assets) {
    const row = document.createElement('tr'), name = document.createElement('td'), contract = document.createElement('td');
    name.append(text('span', asset.name, 'asset-label'), text('small', asset.caption, 'asset-caption'));
    if (asset.key === 'fmm') name.append(farmIncome);
    const amount = text('td', '—');
    row.append(name, amount, contract);
    $('balances').append(row);
    values.set(asset.key, {amount,contract});
  }
  function resetBalances(message) {
    portfolioJob?.abort();
    portfolioJob = null;
    farmIncome.textContent = '';
    for (const value of values.values()) value.amount.textContent = '—';
    $('result-status').textContent = message;
  }
  class EndpointError extends Error {}
  async function rpc(url, method, params, signal) {
    const controller = new AbortController();
    const stop = () => controller.abort();
    signal.throwIfAborted();
    signal.addEventListener('abort', stop, {once:true});
    const timeout = setTimeout(stop, 6500);
    const id = ++rpcId;
    try {
      let res, msg;
      try {
        res = await fetch(url, {method:'POST',headers:{'content-type':'application/json'},
          credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',signal:controller.signal,
          body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
        if (!res.ok) throw new EndpointError();
        msg = await res.json();
      } catch { signal.throwIfAborted(); throw new EndpointError(); }
      if (msg?.id!==id || msg.jsonrpc!=='2.0') throw new EndpointError();
      if (msg.error) {
        if (msg.error.code===3 || /execution reverted/i.test(String(msg.error.message))) throw Error('CONTRACT_REVERT');
        throw new EndpointError();
      }
      if (msg.result==null) throw new EndpointError();
      return msg.result;
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', stop);
    }
  }
  async function rpcBatch(url, calls, signal) {
    const controller=new AbortController(),stop=()=>controller.abort();
    signal.throwIfAborted();signal.addEventListener('abort',stop,{once:true});
    const timeout=setTimeout(stop,4500),requests=calls.map(c=>({jsonrpc:'2.0',id:++rpcId,method:c.method,params:c.params}));
    try{
      let messages;
      try{
        const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',signal:controller.signal,body:JSON.stringify(requests)});
        if(!response.ok)throw new EndpointError();messages=await response.json();
      }catch{signal.throwIfAborted();throw new EndpointError();}
      if(!Array.isArray(messages)||messages.length!==requests.length)throw new EndpointError();
      const wanted=new Set(requests.map(r=>r.id)),byId=new Map();
      for(const m of messages){
        if(m?.jsonrpc!=='2.0'||!wanted.has(m.id)||byId.has(m.id))throw new EndpointError();
        if(m.error){
          if(m.error.code===3||/execution reverted/i.test(String(m.error.message)))byId.set(m.id,{error:Error('CONTRACT_REVERT')});
          else throw new EndpointError();
        }else{if(m.result==null)throw new EndpointError();byId.set(m.id,{value:m.result});}
      }
      return requests.map(r=>byId.get(r.id));
    }finally{clearTimeout(timeout);signal.removeEventListener('abort',stop);}
  }
  async function batchBlockReader(signal){
    async function verify(index,tag){
      const rows=await rpcBatch(endpoints[index],[{method:'eth_chainId',params:[]},{method:'eth_getBlockByNumber',params:[tag,false]}],signal);
      const block=rows[1].value;
      if(rows[0].value!=='0xc4'||!/^0x[0-9a-f]+$/i.test(block?.number)||!/^0x[0-9a-f]{64}$/i.test(block?.hash)||!/^0x[0-9a-f]+$/i.test(block?.timestamp))throw Error('UNVERIFIED_CHAIN');
      return block;
    }
    const first=await Promise.any(endpoints.map((_,index)=>verify(index,'latest').then(anchor=>({index,anchor}))));
    let node=first.index,queue=[],timer;const anchor=first.anchor,checked=new Map();
    const abort=()=>{clearTimeout(timer);for(const item of queue)item.reject(signal.reason||Error('READ_CANCELLED'));queue=[];};
    signal.addEventListener('abort',abort,{once:true});
    async function execute(calls){
      const start=node;
      try{return await rpcBatch(endpoints[start],calls,signal);}
      catch(error){
        if(!(error instanceof EndpointError))throw error;
        const other=1-start;
        if(!checked.has(other))checked.set(other,verify(other,anchor.number).then(block=>{
          if(block.number!==anchor.number||block.hash!==anchor.hash)throw Error('BLOCK_CHANGED');
        }));
        await checked.get(other);node=other;return rpcBatch(endpoints[other],calls,signal);
      }
    }
    function flush(){
      timer=null;const pending=queue;queue=[];
      // Both official X Layer endpoints accept at most ten calls per batch.
      for(let i=0;i<pending.length;i+=10){
        const group=pending.slice(i,i+10);
        execute(group).then(rows=>{for(let j=0;j<group.length;j++)rows[j].error?group[j].reject(rows[j].error):group[j].resolve(rows[j].value);},error=>{for(const item of group)item.reject(error);});
      }
    }
    return {block:BigInt(anchor.number).toString(),hash:anchor.hash,timestamp:Number(BigInt(anchor.timestamp)),call(method,params,atBlock=true){
      if(!['eth_call','eth_getCode','eth_getBalance','eth_getStorageAt','eth_gasPrice','eth_estimateGas','eth_getBlockByNumber','eth_blockNumber','eth_getTransactionByHash','eth_getTransactionReceipt','eth_getTransactionCount'].includes(method))return Promise.reject(Error('READ_ONLY_RPC'));
      signal.throwIfAborted();return new Promise((resolve,reject)=>{queue.push({method,params:atBlock?[...params,anchor.number]:params,resolve,reject});if(timer==null)timer=setTimeout(flush,0);});
    }};
  }
  async function blockReader(signal, options={}) {
    if(options.batch)return batchBlockReader(signal);
    let node=0, anchor, fallback;
    async function verify(index, tag) {
      const [id,block]=await Promise.all([rpc(endpoints[index],'eth_chainId',[],signal),rpc(endpoints[index],'eth_getBlockByNumber',[tag,false],signal)]);
      if (id!=='0xc4' || !/^0x[0-9a-f]+$/i.test(block?.number) || !/^0x[0-9a-f]{64}$/i.test(block?.hash)) throw Error('UNVERIFIED_CHAIN');
      if (anchor && (anchor.hash!==block.hash || anchor.number!==block.number)) throw Error('BLOCK_CHANGED');
      return block;
    }
    try { anchor=await verify(0,'latest'); }
    catch(e) { if (!(e instanceof EndpointError)) throw e; node=1;anchor=await verify(1,'latest'); }
    return {
      block:BigInt(anchor.number).toString(),hash:anchor.hash, timestamp:Number(BigInt(anchor.timestamp)),
      async call(method, params, atBlock=true) {
        if(!['eth_call','eth_getCode','eth_getBalance','eth_getStorageAt','eth_gasPrice','eth_estimateGas','eth_getBlockByNumber','eth_blockNumber','eth_getTransactionByHash','eth_getTransactionReceipt','eth_getTransactionCount'].includes(method))throw Error('READ_ONLY_RPC');
        const start=node;
        const args=atBlock?[...params,anchor.number]:params;
        try {return await rpc(endpoints[start],method,args,signal);}
        catch(e) {
          if (!(e instanceof EndpointError)||start===1) throw e;
          fallback ||= verify(1,anchor.number).then(()=>{node=1;});
          await fallback;
          return rpc(endpoints[1],method,args,signal);
        }
      }
    };
  }
  async function lookup(acc) {
    resetBalances('正在读取 X Layer 主网余额…');
    const job=portfolioJob=new AbortController();
    try {
      const config=await configReady;
      const reader=await blockReader(job.signal);
      const balanceOf='0x70a08231'+acc.slice(2).toLowerCase().padStart(64,'0');
      const rows = await Promise.allSettled(assets.map(async a=>{
        if (a.key==='native') {
          const raw=await reader.call('eth_getBalance',[acc]);
          if (!/^0x[0-9a-f]+$/i.test(raw)) throw Error('INVALID_BALANCE');
          return fmt(BigInt(raw),18);
        }
        const item=config.assets[a.key];
        const raw=await reader.call('eth_call',[{to:item.address,data:balanceOf}]);
        return fmt(parseWord(raw),nftKinds.includes(a.key)?0:item.decimals);
      }));
      if (job.signal.aborted) return;
      rows.forEach((r,i)=>{values.get(assets[i].key).amount.textContent=r.status==='fulfilled'?r.value:'读取失败';});
      if(session.snapshot().address?.toLowerCase()===acc.toLowerCase()){
        walletBalances=Object.fromEntries(assets.map((a,i)=>[a.key,rows[i].status==='fulfilled'?rows[i].value:null]));
        paintWalletBalances();
      }
      const verified=rows.filter(r=>r.status==='fulfilled').length;
      $('result-status').textContent=verified===rows.length?'已核对至区块 '+reader.block:'区块 '+reader.block+' 已读取 '+verified+' / '+rows.length+' 项，可重新查询。';
      try {
        const iface = new ethers.Interface(['function claimable(address) view returns(uint256)']);
        const data = iface.encodeFunctionData('claimable', [acc]);
        const raw = await reader.call('eth_call', [{to:config.contracts.fmmMiningRewards, data}]);
        if (!job.signal.aborted) farmIncome.textContent = '矿场可领 ' + fmt(parseWord(raw), config.assets.fab.decimals) + ' FAB';
      } catch {
        if (!job.signal.aborted) farmIncome.textContent = '矿场可领金额暂未读到';
      }
    } catch {
      if (!job.signal.aborted) $('result-status').textContent='暂时无法读取 X Layer 资产，请稍后重新查询。';
    }
  }
  $('lookup').addEventListener('submit', e=>{
    e.preventDefault();
    let acc;
    try {acc=nonzeroAddress($('address').value);} catch {resetBalances('请输入有效的 0x 钱包地址。');return;}
    fetchingManual=true;
    $('address').value=acc;
    void lookup(acc);
  });
  $('address').addEventListener('input', () => {
    fetchingManual=true;
    resetBalances('输入完整地址后点击查询。');
  });
  const resetToken = () => {nftJob?.abort();nftJob=null;$('nft-result').replaceChildren();};
  const miningAbi=new ethers.Interface([
    'function minerKey(address circuits,uint256 tokenId) view returns(bytes32)',
    'function getMiner(bytes32) view returns(tuple(address circuits,uint64 circuitId,uint32 taskId,uint32 gateCount,uint32 stateCount,uint32 depth,uint64 area,uint32 mult,uint64 since,uint8 status,address registrant,uint32 nandBurn,uint32 latchBurn,uint64 bstar,uint64 bonus,bool optimal,uint64 commitBlock,uint64 firstUnusedId,uint64 stopBlock,uint128 verifWeight,uint128 unverWeight,uint256 debt,uint32 boostBps))',
    'function pendingLive(bytes32) view returns(uint256)'
  ]);
  async function fabPending(config, reader, tokenId) {
    const call = async (to,method,args) => {
      const data=miningAbi.encodeFunctionData(method,args);
      return miningAbi.decodeFunctionResult(method,await reader.call('eth_call',[{to,data}]))[0];
    };
    const nft=config.assets.fabMiner.address;
    const {podMining,podLens}=config.contracts;
    const key=await call(podMining,'minerKey',[nft,tokenId]);
    const miner=await call(podMining,'getMiner',[key]);
    if (miner.circuits.toLowerCase()!==nft.toLowerCase()||miner.circuitId!==tokenId||miner.status!==1n) return '当前无已核验的活跃挖矿记录。';
    const amount=await call(podLens,'pendingLive',[key]);
    return amount===ethers.MaxUint256?'当前待结算金额暂不可用。':'此矿机待结算 '+fmt(amount,config.assets.fab.decimals)+' FAB';
  }
  const voucherAbi=new ethers.Interface(['function rigs(uint256) view returns(address circuits,uint64 syncedAt,uint256 circuitId,uint256 power)']);
  async function sourceMiner(config,reader,tokenId) {
    const data=voucherAbi.encodeFunctionData('rigs',[tokenId]);
    const raw=await reader.call('eth_call',[{to:config.assets.rigVoucher.address,data}]);
    const row=voucherAbi.decodeFunctionResult('rigs',raw);
    const known=[['TapeOut',config.sourceChain.tapeOut],['Behemoth',config.sourceChain.behemoth]];
    const collection=known.find(([,addr])=>addr.toLowerCase()===row.circuits.toLowerCase());
    if(!collection)return text('span','此凭证的源链矿机暂未核验。');
    return external('https://bscscan.com/token/'+collection[1]+'?a='+row.circuitId,'来源映射 · BSC '+collection[0]+' #'+row.circuitId);
  }
  $('token-id').addEventListener('input',resetToken);
  $('collection').addEventListener('change',resetToken);
  $('nft-form').addEventListener('submit', async e=>{
    e.preventDefault();
    resetToken();
    const raw=$('token-id').value.trim(),kind=$('collection').value;
    if (!/^\d{1,78}$/.test(raw)||BigInt(raw)>=2n**256n||!nftKinds.includes(kind)) {
      $('nft-result').textContent='请输入有效的矿机编号。';return;
    }
    const job=nftJob=new AbortController();
    $('nft-result').textContent='正在查询持有人…';
    try {
      const config=await configReady, reader=await blockReader(job.signal);
      const word=parseWord(await reader.call('eth_call',[{to:config.assets[kind].address,data:'0x6352211e'+BigInt(raw).toString(16).padStart(64,'0')}]));
      if(word<=0n||word>=2n**160n)throw Error('OWNER');
      const owner=address('0x'+word.toString(16).padStart(40,'0'));
      if(job.signal.aborted)return;
      $('nft-result').replaceChildren(text('span','持有人 · 区块 '+reader.block),external(explorer+'/address/'+owner,owner));
      if(kind==='fabMiner'){
        let detail;
        try {detail=await fabPending(config,reader,BigInt(raw));} catch {detail='暂时无法核对矿机的待结算 FAB。';}
        if(!job.signal.aborted)$('nft-result').append(text('strong',detail));
      }else{
        let source;
        try {source=await sourceMiner(config,reader,BigInt(raw));}catch{source=text('span','暂时无法读取凭证的源链映射。');}
        if(!job.signal.aborted)$('nft-result').append(source);
      }
    } catch(e) {
      if(!job.signal.aborted) $('nft-result').textContent=e.message==='CONTRACT_REVERT'?'此编号暂未查到持有人，请核对编号。':'暂时无法读取矿机资料，请重试。';
    }
  });
  const links=$('official');
  const projectLink = (url,label) => {
    const a=external(url,label);a.append(text('span','↗'));links.append(a);
  };
  projectLink('https://fabx.tech/en/pod','管理 FAB 矿机与领取收益');
  projectLink('https://tapeout.net/app/','打开 TapeOut 应用');
  projectLink('https://ignix.bot/launch?token=0x5fdcd2c722df3e42702a2de13384fe02c32ceeee','查看 IGNIX 上的 FMM');
  const configReady=fetch('/xlayer/assets.json',{credentials:'omit',cache:'no-cache'}).then(async res=>{
    if(!res.ok)throw Error('CONFIG');
    const config=await res.json();
    if(config.chainId!==chain)throw Error('CHAIN');
    for(const asset of assets.slice(1)){
      const item=config.assets[asset.key];
      nonzeroAddress(item.address);
      if(!nftKinds.includes(asset.key)&&(!Number.isInteger(item.decimals)||item.decimals<0||item.decimals>36))throw Error('DECIMALS');
      const link=external(explorer+'/address/'+item.address,'↗');
      link.setAttribute('aria-label','查看 '+asset.name+' 合约');
      values.get(asset.key).contract.replaceChildren(link);
    }
    return config;
  });
  configReady.catch(()=>{$('result-status').textContent='资产清单暂时无法读取，请刷新页面重试。';});
  const announced = new Map();
  window.MineWeaveRead=Object.freeze({blockReader});
  window.MineWeaveXReader=blockReader;
  let session,connecting=false;
  const wallet = () => window.ethereum?.request ? window.ethereum : window.okxwallet?.request ? window.okxwallet : undefined;
  const showMine = () => { const state=session.snapshot();if(state.status==='connected'){fetchingManual=false;$('address').value=state.address;void lookup(state.address);} };
  $('use-wallet').addEventListener('click',showMine);
  session=MinerWalletSession.create({
    storage:{getItem:k=>localStorage.getItem(k),setItem:(k,v)=>localStorage.setItem(k,v)},
    getWallets:()=>[...announced.values()],getInjected:wallet,getChain:()=>chain,checkAddress:nonzeroAddress,
    onChange(state) {
      window.dispatchEvent(new Event('mineweave-wallet-change'));
      const connected=state.status==='connected';
      const connectButton=$('connect'),walletMenu=document.querySelector('.wallet'),balances=walletMenu.querySelector('.wallet-balances');
      document.body.classList.toggle('wallet-is-connected',connected);
      $('wallet-address').textContent=connected?state.address.slice(0,6)+'…'+state.address.slice(-4):'未连接';
      if(connected&&connectButton.parentElement!==balances)balances.append(connectButton);
      else if(!connected&&connectButton.parentElement===balances)walletMenu.before(connectButton);
      connectButton.textContent=connected?'查看我的持仓':state.status==='wrong-chain'?'切换到 X Layer':'连接钱包';
      if(!connected||lastAccount!==state.address){walletBalances=null;paintWalletBalances();}
      $('use-wallet').hidden=state.status!=='connected';
      if (fetchingManual) return;
      if(state.status==='connected') {
        if(lastAccount!==state.address){lastAccount=state.address;$('address').value=state.address;void lookup(state.address);}
      } else if(lastAccount) {
        lastAccount=undefined;$('address').value='';
        resetBalances('连接 X Layer 钱包或输入地址查看持仓。');
      }
    }
  });
  window.addEventListener('eip6963:announceProvider',e=>{
    const d=e.detail;
    if (d?.info?.uuid&&d.provider?.request) {announced.set(d.info.uuid,d);if(!connecting)void session.restore();}
  });
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  void session.restore();
  async function connect(choice) {
    if(connecting)return;
    connecting=true;
    $('connect').disabled=true;
    try{
      await choice.provider.request({method:'eth_requestAccounts'});
      if(BigInt(await choice.provider.request({method:'eth_chainId'}))!==196n){
        try{await choice.provider.request({method:'wallet_switchEthereumChain',params:[{chainId:'0xc4'}]});}
        catch(e){if(Number(e.code)!==4902)throw e;await choice.provider.request({method:'wallet_addEthereumChain',params:[{chainId:'0xc4',chainName:'X Layer',nativeCurrency:{name:'OKB',symbol:'OKB',decimals:18},rpcUrls:endpoints,blockExplorerUrls:[explorer]}]});}
      }
      fetchingManual=false;
      const result=await session.select(choice);
      if(result.status!=='connected')throw Error('CHAIN');
      $('wallet-dialog').close();
      if(lastAccount!==result.address||$('address').value!==result.address)showMine();
    }catch(e){
      const message=Number(e.code)===4001?'已取消连接。':'请解锁钱包并切换到 X Layer 后重试。';
      const options=$('wallet-options'), notice=text('p',message);
      notice.setAttribute('role','status');
      options.querySelector('[role="status"]')?.remove();
      if(!options.querySelector('button')){
        const retry=text('button','重新连接');retry.type='button';retry.onclick=()=>connect(choice);options.append(retry);
      }
      options.prepend(notice);
      if(!$('wallet-dialog').open)$('wallet-dialog').showModal();
    }
    finally{connecting=false;$('connect').disabled=false;}
  }
  $('connect').addEventListener('click',()=>{
    if(session.snapshot().status==='connected'){document.querySelector('.wallet').open=false;location.hash='my';showMine();return;}
    const options=$('wallet-options');options.replaceChildren();
    const list=[...announced.values()];if(!list.length&&wallet())list.push({provider:wallet()});
    if(list.length===1){void connect(list[0]);return;}
    if(list.length){for(const v of list){const b=text('button',v.info?.name||'浏览器钱包');b.type='button';b.onclick=()=>{void connect(v);};options.append(b);}}
    else {
      options.append(text('p','请使用钱包内置浏览器打开本页，或输入地址直接查询。'));
      if(location.hostname==='mineweave.store'||location.hostname==='www.mineweave.store')options.append(external('https://metamask.app.link/dapp/mineweave.store/xlayer/','在 MetaMask 中打开'));
    }
    $('wallet-dialog').showModal();
  });
  $('close-wallet').onclick=()=>$('wallet-dialog').close();
  window.MineWeaveWallet=Object.freeze({
    snapshot() {
      const state=session.snapshot();
      return {provider:state.wallet?.provider,address:state.address,chainId:state.chainId,status:state.status};
    },
    connect() { $('connect').click(); }
  });
  $('network').addEventListener('change',()=>{if($('network').value==='56')location.assign(bscLink());});
})();
