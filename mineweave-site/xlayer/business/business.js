(function (root) {
  'use strict';
  const E=root.ethers, operations=root.MineWeaveBusinessOperations;
  const interfaces=Object.fromEntries(Object.entries(root.MineWeaveBusinessAbi).map(([k,v])=>[k,new E.Interface(v)]));
  interfaces.erc20=new E.Interface(['function decimals() view returns(uint8)','function balanceOf(address) view returns(uint256)','function allowance(address,address) view returns(uint256)','function approve(address,uint256) returns(bool)']);
  interfaces.nft=new E.Interface(['function ownerOf(uint256) view returns(address)','function getApproved(uint256) view returns(address)','function isApprovedForAll(address,address) view returns(bool)','function approve(address,uint256)']);
  interfaces.token=new E.Interface(['function symbol() view returns(string)','function decimals() view returns(uint8)']);
  interfaces.RigHashrateSource=new E.Interface(['function inspect(address,uint256) view returns(uint256,bool,bool)','function admission() view returns(address)','function voucher() view returns(address)']);
  interfaces.RigAdmission=new E.Interface(['function voucher() view returns(address)','function admissions(uint256) view returns(address,uint256,uint256,uint64)','function eligible(address,uint256) view returns(bool)']);
  interfaces.RigSpot=new E.Interface([...root.MineWeaveBusinessAbi.FabHSpotMarket,'function bem() view returns(address)']);
  const loans=root.MineWeaveLoanOperations;
  for(const [key,v] of Object.entries(loans?.abi||{}))interfaces[key]=new E.Interface(v);
  for(const [key,v] of Object.entries(root.MineWeaveFirstoAbi||{}))interfaces[key]=new E.Interface(v);
  const names={whole:'NativeRigMarket',shares:'FabMinerShares',exchange:'FabShareExchange',campaigns:'MinerCampaignsV2',hashpool:'FabHashratePool',bridge:'LegacyShareBridge',spot:'FabHSpotMarket',adapter:'FabHashrateSource',lendingFab:'FabPolicyP2PLending',lendingFmm:'FabPolicyP2PLending',...loans?.names};
  names.hashSource='RigHashrateSource';
  names.lendingBem='FabPolicyP2PLending';
  names.firstoBook='XLayerFirstoOrderBook';names.firstoCampaigns='XLayerFirstoCampaigns';
  const rows=[...root.MineWeaveBusinessCatalog,...(root.MineWeaveLoanOperations?.rows||[]),...(root.MineWeaveFirsto?.rows||[])], byId=new Map(rows.map(row=>[row.id,row]));
  const blank={version:1,chainId:196,families:{fab:{status:'pending',contracts:{}},rig:{status:'pending',contracts:{}}}};
  const storagePrefix='mineweave:196:operations:v1:';
  const equal=(a,b)=>String(a).toLowerCase()===String(b).toLowerCase();
  const fail=message=>{throw Error(message);};
  const ensure=(condition,message)=>{if(!condition)fail(message);};
  const hexHash=s=>typeof s==='string'&&/^0x[\da-f]{64}$/i.test(s);
  const addr=s=>typeof s==='string'&&E.isAddress(s)&&!equal(s,E.ZeroAddress);
  function bounded(promise,ms,message){
    if(typeof setTimeout!=='function')return promise;
    let timer;
    return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(message)),ms);})]).finally(()=>clearTimeout(timer));
  }
  const checkRigAdmission=new Set(['whole.list','shares.lock']);
  const needsOngoingPower=new Set(['hash.deposit','hash.depositShares','hloan.request','hloan.offer','hloan.fund','hloan.take','hloan.renew']);
  function need(row,symbol,family){
    const keys=row.required.split(' ').map(key=>key==='loanMarket'?operations.collateralMarkets[symbol]:key==='adapter'&&row.tab==='hash'&&family==='rig'?'hashSource':key);
    if(family==='rig'&&checkRigAdmission.has(row.id))keys.push('adapter');
    return keys;
  }
  function perAsset(data,family){return family==='rig'&&data?.status==='deployed'&&data.trading==='perAsset';}
  function reason(data,family,row){
    if(perAsset(data,family)&&needsOngoingPower.has(row.id))return 'RIG 算力证明需要持续更新，新存入和延长 H 抵押将在续验服务就绪后开放。';
    return '';
  }
  function ready(data,keys,family,row){
    return (data?.status==='verified'||perAsset(data,family))&&!reason(data,family,row)&&
      keys.every(k=>{const c=data.contracts?.[k];return addr(c?.address)&&hexHash(c?.runtimeHash);});
  }
  function catalog(manifest=blank){
    return rows.map(row=>{
      const availableFamilies=row.families.filter(f=>{
        const assets=row.required==='loanMarket'?row.fields.find(k=>k.key==='asset').options.filter(o=>o.families.includes(f)).map(o=>o.value):f==='rig'?['BEM']:['FAB','FMM'];
        return assets.some(asset=>ready(manifest.families[f],need(row,asset,f),f,row));
      });
      const unavailableReasons=Object.fromEntries(row.families.map(f=>[f,reason(manifest.families[f],f,row)]).filter(([,message])=>message));
      return {...row,fields:row.fields.map(field=>({...field,options:field.options?.map(o=>({...o}))})),status:availableFamilies.length?'ready':'pending',availableFamilies,unavailableReasons};
    });
  }
  function validate(row,input){
    const copy={family:input?.family};ensure(row.families.includes(copy.family),'请选择支持的矿机系列。');
    for(const f of row.fields){
      const raw=String(input[f.key]??f.default??'').trim();ensure(raw.length>0&&raw.length<=88,'请填写'+f.label+'。');
      if(f.type==='uint'){
        ensure(/^\d{1,78}$/.test(raw)&&BigInt(raw)<=E.MaxUint256&&(BigInt(raw)>0n||f.key==='initial'||(f.key==='id'&&row.id.startsWith('hash.redeem'))),'请核对'+f.label+'。');
        if(f.key==='parts')ensure(BigInt(raw)<=20n,'总份数最多为 20。');
        if(f.key==='days')ensure(BigInt(raw)<=(row.tab==='whole'||row.tab==='shares'||row.tab==='campaigns'?30n:90n),'有效期超出范围。');
        if(f.key==='period')ensure(BigInt(raw)<=365n,'借款期限最多为 365 天。');
      }else if(f.type==='amount'){
        ensure(/^\d{1,77}(\.\d{1,18})?$/.test(raw),'请填写有效的'+f.label+'。');
        const decimals=f.decimals==='asset'?operations.fixed[copy.asset]?.[1]:f.decimals;
        ensure(Number.isInteger(decimals),'计价币未核验。');let n;
        try{n=E.parseUnits(raw,decimals);}catch{fail(f.label+'最多支持 '+decimals+' 位小数。');}
        ensure(n>0n&&n<=E.MaxUint256,'请核对'+f.label+'。');
      }else if(f.type==='select'){
        ensure(f.options.some(o=>o.value===raw&&(!o.families||o.families.includes(copy.family))),'请选择有效的'+f.label+'。');
        if(f.key==='asset'&&(row.tab==='shares'||row.tab==='spot'))ensure((copy.family==='fab'?(row.tab==='spot'?['FAB','FMM']:['FAB','FMM','OKB']):['BEM','OKB']).includes(raw),'该系列不支持所选币种。');
      }else if(f.type==='address'){ensure(addr(raw),'请填写有效的接收钱包地址。');}
      else if(f.type==='hash'){ensure(hexHash(raw),'卖单已变化，请重新选择矿机。');}
      copy[f.key]=raw;
    }
    return copy;
  }
  async function getManifest(url){
    const path=new URL(url||'/xlayer/business/markets.json',root.location.href);
    ensure(path.origin===root.location.origin&&path.pathname==='/xlayer/business/markets.json'&&!path.search&&!path.hash,'业务清单地址无效。');
    const response=await bounded(fetch(path.href,{cache:'no-store',credentials:'same-origin',redirect:'error'}),10000,'业务清单读取超时，请稍后重试。');
    ensure(response.ok,'暂时无法读取业务状态。');const manifest=await response.json();
    ensure(manifest.version===1&&manifest.chainId===196&&manifest.families?.fab&&manifest.families?.rig,'业务清单版本不匹配。');
    return manifest;
  }
  function start({provider,manifestUrl}={}){
    let manifest=blank, validReview=null, closed=false, busy=false, generation=0, reads=new AbortController();
    const wallet=provider||root.MineWeaveWallet?.snapshot()?.provider;
    const rpc=(method,params=[])=>{
      ensure(wallet?.request&&!closed,'请连接钱包后继续。');
      const result=wallet.request({method,params});
      return method==='eth_sendTransaction'?result:bounded(result,10000,'钱包网络读取未完成，请稍后核验。');
    };
    const invalidate=()=>{generation++;validReview=null;reads.abort();reads=new AbortController();};
    root.addEventListener?.('mineweave-wallet-change',invalidate);
    wallet?.on?.('accountsChanged',invalidate);wallet?.on?.('chainChanged',invalidate);
    async function identity(){
      const [chain,accounts]=await Promise.all([rpc('eth_chainId'),rpc('eth_accounts')]);
      ensure(BigInt(chain)===196n,'请在钱包选择 X Layer 主网。');ensure(addr(accounts?.[0]),'请先连接钱包。');return E.getAddress(accounts[0]);
    }
    const storage=()=>{const s=root.localStorage;ensure(s,'请允许本站保存待确认交易记录。');return s;};
    const keyFor=account=>storagePrefix+account.toLowerCase();
    const record=account=>{const v=storage().getItem(keyFor(account));return v?JSON.parse(v):null;};
    const save=(account,value)=>value?storage().setItem(keyFor(account),JSON.stringify(value)):storage().removeItem(keyFor(account));
    async function loanLimit(family,asset,quantity,signal=reads.signal){
      const key=operations.collateralMarkets[asset], data=manifest.families[family],row=byId.get('loan.request');
      ensure((family==='fab'?['FAB','FMM']:family==='rig'?['BEM']:[]).includes(asset)&&ready(data,[key],family,row),'该抵押市场尚未开放。');
      const places=operations.fixed[asset][1];
      ensure(typeof quantity==='string'&&/^\d{1,77}(\.\d{1,18})?$/.test(quantity)&&(quantity.split('.')[1]||'').length<=places,'请核对抵押数量与小数位数。');
      const n=E.parseUnits(quantity,places);ensure(n>0n&&n<=E.MaxUint256,'请核对抵押数量。');
      ensure(typeof root.MineWeaveXReader==='function','暂时无法读取抵押估价。');
      const reader=await root.MineWeaveXReader(signal), ref=data.contracts[key], iface=interfaces.FabPolicyP2PLending;
      ensure(equal(E.keccak256(await reader.call('eth_getCode',[ref.address])),ref.runtimeHash),'抵押市场版本与已核验地址不符。');
      async function rawRead(address,abi,fn,args=[]){
        const bytes=await reader.call('eth_call',[{to:address,data:abi.encodeFunctionData(fn,args)}]);
        const result=abi.decodeFunctionResult(fn,bytes);return result.length===1?result[0]:result;
      }
      const read=(_market,fn,args=[])=>rawRead(ref.address,iface,fn,args);
      const [base,stable,h]=await Promise.all(['bem','usdt','h'].map(fn=>read(key,fn)));
      ensure(equal(base,operations.fixed[asset][0])&&equal(stable,operations.fixed['USD₮0'][0])&&equal(h,E.ZeroAddress),'抵押市场与所选币种不符。');
      const {maximum,valuation,remaining}=await operations.tokenLoanLimit({E,read,rawRead,now:reader.timestamp},asset,n);
      signal.throwIfAborted();
      return {maximum:E.formatUnits(maximum,6),valuation:valuation===null?null:E.formatUnits(valuation,6),marketFull:remaining===0n,block:reader.block};
    }
    async function load(){manifest=await getManifest(manifestUrl);return catalog(manifest);}
    async function prepare(id,input,anchor,recovery){
      const row=byId.get(id);ensure(row,'未知操作。');const clean=validate(row,input), stamp=generation;
      const [account,network,source]=await Promise.all([identity(),getManifest(manifestUrl),root.MineWeaveXReader?root.MineWeaveXReader(reads.signal):rpc('eth_getBlockByNumber',['latest',false])]);
      const shared=typeof source?.call==='function',block=shared?{hash:source.hash,number:E.toQuantity(source.block),timestamp:source.timestamp}:source;
      const readBlock=(method,params,anchored=true)=>shared?source.call(method,params,anchored):rpc(method,anchored?[...params,block.number]:params);
      ensure(block?.hash&&block.number&&block.timestamp,'无法核对链上时间。');manifest=network;
      const open=record(account);
      ensure(!open||(recovery&&open.nonce===recovery.nonce&&open.dataHash===recovery.dataHash),'钱包有一笔待核验操作，请先查看结果。');
      const family=clean.family, familyData=network.families[family], required=need(row,clean.asset,family);
      ensure(ready(familyData,required,family,row),reason(familyData,family,row)||'本项业务正在等待合约部署和核验。');
      const contract=k=>{const v=familyData.contracts[k];ensure(addr(v?.address)&&hexHash(v.runtimeHash),'该业务合约尚未核验。');return E.getAddress(v.address);};
      const tag=block.number, now=Number(BigInt(block.timestamp));anchor=anchor??now;
      ensure(now>=anchor-10&&(recovery||now-anchor<=240),'本次报价已过期，请重新查看。');
      async function rawRead(address,iface,fn,args=[]){
        const data=iface.encodeFunctionData(fn,args);
        const value=await readBlock('eth_call',[{from:account,to:address,data}]);
        const res=iface.decodeFunctionResult(fn,value);return res.length===1?res[0]:res;
      }
      const rigInterfaces={spot:'RigSpot',adapter:'RigAdmission'};
      const ifaceFor=k=>interfaces[(family==='rig'&&rigInterfaces[k])||names[k]];
      const read=(key,fn,args=[])=>rawRead(contract(key),ifaceFor(key),fn,args);
      await Promise.all(required.map(async k=>{
        const code=await readBlock('eth_getCode',[contract(k)]);
        ensure(code!=='0x'&&equal(E.keccak256(code),familyData.contracts[k].runtimeHash),'业务合约代码与已核验版本不符。');
      }));
      const reward=operations.fixed[family==='fab'?'FAB':'BEM'][0], collection=operations.collections[family];
      const bindings={whole:[['voucher',collection],['shares','@shares'],['mining','@adapter']],shares:[['bem',reward],['mining','@adapter'],['market','@exchange']],
        exchange:[['shares','@shares']],campaigns:[['shares','@shares'],['market','@whole']],
        hashpool:[['bem',reward],['source',family==='rig'?'@hashSource':'@adapter'],['shareBridge','@bridge']],bridge:[['pool','@hashpool'],['legacy','@shares'],['source',family==='rig'?'@hashSource':'@adapter']],
        spot:[['h','@hashpool'],family==='fab'?['quoteToken',operations.fixed.FMM[0]]:['bem',reward]],adapter:family==='fab'?[['COLLECTION',collection],['REWARD',reward]]:[['voucher',collection]],
        hashSource:[['admission','@adapter'],['voucher',collection]],
        lendingFab:[['bem',operations.fixed.FAB[0]],['usdt',operations.fixed['USD₮0'][0]],['h',E.ZeroAddress]],
        lendingFmm:[['bem',operations.fixed.FMM[0]],['usdt',operations.fixed['USD₮0'][0]],['h',E.ZeroAddress]],
        lendingBem:[['bem',operations.fixed.BEM[0]],['usdt',operations.fixed['USD₮0'][0]],['h',E.ZeroAddress]],
        firstoBook:[['collection',collection],['mining','@adapter']],
        firstoCampaigns:[['market','@firstoBook'],['mining','@adapter'],['shares','@shares'],['factory','@factory']],
        ...loans?.bindings?.(family,operations.fixed,operations.collections)};
      await Promise.all(required.flatMap(k=>(bindings[k]||[]).map(async([fn,expected])=>{
        const want=String(expected).startsWith('@')?contract(expected.slice(1)):expected;
        ensure(equal(await read(k,fn),want),'合约关联关系需要重新核验。');
      })));
      if(family==='rig'&&checkRigAdmission.has(id)){
        const tokenId=BigInt(clean.id),admission=await read('adapter','admissions',[tokenId]);
        ensure(admission[3]>=BigInt(now)&&admission[2]>0n,'这台 RIG 凭证的矿权尚未通过本次核验，请在矿权核验更新后再试。');
        ensure(await read('adapter','eligible',[collection,tokenId]),'这台 RIG 凭证暂不符合交易条件，请核对持有人和收益权。');
      }
      const builder=id.startsWith('firsto.')?root.MineWeaveFirsto:/^(rights|hloan)\./.test(id)?loans:operations;
      const plan=await builder.build({E,read,rawRead,contract,account,family,familyData,now,chainRead:readBlock},row,clean,anchor);
      const request=plan.vault ? await loans.resolveVault(plan,{E,read,rawRead,codeAt:a=>readBlock('eth_getCode',[a]),contract}) :
        {to:contract(plan.target),data:ifaceFor(plan.target).encodeFunctionData(plan.method,plan.args)};
      const mainTx={from:account,...request,value:E.toQuantity(plan.vault?0:plan.value)};
      let tx=mainTx,approval=null;
      for(const a of plan.checks){
        if(a.type==='erc20'){
          const iface=interfaces.erc20;
          const [balance,allowance,decimals]=await Promise.all([rawRead(a.token,iface,'balanceOf',[account]),rawRead(a.token,iface,'allowance',[account,a.spender]),rawRead(a.token,iface,'decimals')]);
          const places=a.symbol==='H'?18:operations.fixed[a.symbol][1];
          ensure(decimals===BigInt(places),'币种精度与登记不符。');ensure(balance>=a.amount,a.symbol+' 可用余额不足。');
          if(allowance>=a.amount)continue;
          const amount=E.formatUnits(a.amount,places)+' '+a.symbol;
          approval={text:'授权本市场最多使用 '+amount+'。',amount,spender:a.spender};
          tx={from:account,to:a.token,data:iface.encodeFunctionData('approve',[a.spender,a.amount]),value:'0x0'};
        }else if(a.type==='erc721'){
          const iface=interfaces.nft;
          const [owner,approved,all]=await Promise.all([rawRead(a.token,iface,'ownerOf',[a.id]),rawRead(a.token,iface,'getApproved',[a.id]),rawRead(a.token,iface,'isApprovedForAll',[account,a.spender])]);
          ensure(equal(owner,account),'此矿机不在当前钱包。');if(equal(approved,a.spender)||all)continue;
          approval={text:'仅授权使用这台矿机 #'+a.id+'。',spender:a.spender};
          tx={from:account,to:a.token,data:iface.encodeFunctionData('approve',[a.spender,a.id]),value:'0x0'};
        }else{
          const iface=interfaces.FabMinerShares;
          const [balance,all]=await Promise.all([rawRead(a.token,iface,'balanceOf',[account,a.id]),rawRead(a.token,iface,'isApprovedForAll',[account,a.spender])]);
          ensure(balance>=a.amount,'当前钱包的可用份额不足。');if(all)continue;
          approval={text:'该授权允许指定合约操作此份额合约内的全部系列，之后可在钱包撤销。',spender:a.spender};
          tx={from:account,to:a.token,data:iface.encodeFunctionData('setApprovalForAll',[a.spender,true]),value:'0x0'};
        }
        break;
      }
      const [gas,price,balance]=await Promise.all([readBlock('eth_estimateGas',[tx],false),readBlock('eth_gasPrice',[],false),readBlock('eth_getBalance',[account])]);
      const estimatedGas=BigInt(gas),marketPrice=BigInt(price),gasLimit=(estimatedGas*120n+99n)/100n,priceCap=(marketPrice*115n+99n)/100n,fee=gasLimit*priceCap;
      ensure(BigInt(balance)>=fee+BigInt(tx.value),'钱包 OKB 不足以支付本次金额和网络费。');
      ensure(stamp===generation&&!closed,'钱包已切换，请重新核对。');
      const kind=approval?'approval':'action';
      const hash=E.keccak256(E.toUtf8Bytes(JSON.stringify([family,id,tx,mainTx,approval,clean])));
      return {row,clean,account,anchor,stamp,hash,kind,tx,fee,estimatedGas,marketPrice,gasLimit,priceCap,approval,
        public:{id,title:row.title,kind,approval,buttonLabel:approval?'授权并继续':'在钱包确认',summary:[...plan.summary,{label:'本笔网络费上限',value:E.formatEther(fee)+' OKB'}]}};
    }
    async function preview(id,input){validReview=null;const p=await prepare(id,input);validReview=p;return p.public;}
    async function resume(hash){
      const account=await identity(),r=record(account);if(!r)return {status:'none'};
      if(hash)ensure(hexHash(hash),'交易哈希格式不正确。');
      const candidate=hash||r.hash;
      if(!candidate){
        const [latest,pending]=await Promise.all([rpc('eth_getTransactionCount',[account,'latest']),rpc('eth_getTransactionCount',[account,'pending'])]);
        const canRetryOriginal=r.data&&BigInt(latest)===BigInt(r.nonce)&&BigInt(pending)===BigInt(r.nonce)&&Date.now()-r.createdAt>=120000;
        return {status:'unknown',canRetryOriginal:Boolean(canRetryOriginal),next:'可输入钱包中的交易哈希核验；若钱包始终没有记录，可按原编号重试同一笔。',summary:r.summary,kind:r.kind};
      }
      let tx,receipt,reader;
      try{[tx,receipt]=await Promise.all([rpc('eth_getTransactionByHash',[candidate]),rpc('eth_getTransactionReceipt',[candidate])]);}
      catch{
        if(!root.MineWeaveXReader)return {status:'pending',hash:candidate};
        try{reader=await root.MineWeaveXReader(reads.signal);[tx,receipt]=await Promise.all([reader.call('eth_getTransactionByHash',[candidate],false),reader.call('eth_getTransactionReceipt',[candidate],false)]);}
        catch{return {status:'pending',hash:candidate};}
      }
      if(!tx)return {status:'pending',hash:candidate};
      ensure(equal(tx.from,account)&&BigInt(tx.nonce)===BigInt(r.nonce),'交易与当前钱包或原操作编号不匹配。');
      const matches=equal(tx.to,r.to)&&equal(E.keccak256(tx.input||tx.data),r.dataHash)&&BigInt(tx.value)===BigInt(r.value);
      if(!r.hash&&matches){r.hash=candidate;save(account,r);}
      if(!receipt)return {status:'pending',hash:candidate};
      const readReceipt=(m,p=[])=>reader?reader.call(m,p,false):rpc(m,p);
      const [canonical,head]=await Promise.all([readReceipt('eth_getBlockByNumber',[receipt.blockNumber,false]),readReceipt('eth_blockNumber')]);
      if(!equal(canonical?.hash,receipt.blockHash)||BigInt(head)-BigInt(receipt.blockNumber)<11n)return {status:'pending',hash:candidate};
      const current=record(account);if(current?.dataHash===r.dataHash&&current.nonce===r.nonce)save(account,null);
      return {status:!matches?'replaced':BigInt(receipt.status)===1n?'confirmed':'failed',hash:candidate,kind:r.kind,next:matches&&r.kind==='approval'?'请核对并提交业务交易。':undefined};
    }
    async function retryOriginal(){
      ensure(!busy,'钱包请求处理中。');busy=true;
      try{
        const account=await identity();
        async function retry(){
          const state=await resume(),r=record(account);ensure(state.canRetryOriginal&&r&&!r.hash,'请先核验钱包交易记录。');
          const rebuilt=await prepare(r.action,r.input,r.anchor,r);
          ensure(rebuilt.kind===r.kind&&equal(rebuilt.tx.to,r.to)&&equal(E.keccak256(rebuilt.tx.data),r.dataHash)&&BigInt(rebuilt.tx.value)===BigInt(r.value),'原操作条款已变化，请先在钱包核验原操作。');
          const tx={from:account,to:r.to,data:r.data,value:r.value,chainId:'0xc4',nonce:r.nonce};
          ensure(equal(E.keccak256(tx.data),r.dataHash),'原交易记录无效。');
          const [gas,price]=await Promise.all([rpc('eth_estimateGas',[tx]),rpc('eth_gasPrice')]);
          ensure(BigInt(gas)<=BigInt(r.gas)&&BigInt(price)<=BigInt(r.priceCap),'原网络费上限不足，请核验钱包记录。');
          ensure(account===await identity(),'钱包已切换。');const hash=await rpc('eth_sendTransaction',[{...tx,gas:r.gas,gasPrice:price}]);
          ensure(hexHash(hash),'请从钱包记录核验该笔操作。');r.hash=hash;save(account,r);return {status:'pending',hash,kind:r.kind};
        }
        return root.navigator?.locks?await root.navigator.locks.request(storagePrefix+account,retry):await retry();
      }finally{busy=false;}
    }
    async function submit(review){
      ensure(!busy,'钱包请求处理中。');const old=validReview;ensure(old&&old.public===review,'请先核对本次操作。');busy=true;
      try{
        async function sign(){
          const p=await prepare(old.row.id,old.clean,old.anchor);
          ensure(p.hash===old.hash&&p.account===old.account&&p.stamp===old.stamp,'条款或钱包已变，请重新核对。');
          // The wallet receives fixed caps no higher than those shown on the review.
          ensure(p.estimatedGas<=old.gasLimit&&p.marketPrice<=old.priceCap,'网络费已超过原上限，请重新核对。');
          const nonce=await rpc('eth_getTransactionCount',[p.account,'pending']);
          ensure(p.stamp===generation&&p.account===await identity()&&!record(p.account),'钱包或待确认记录已变化。');
          const entry={to:p.tx.to,data:p.tx.data,dataHash:E.keccak256(p.tx.data),value:p.tx.value,nonce,kind:p.kind,hash:null,
            gas:E.toQuantity(old.gasLimit),priceCap:E.toQuantity(old.priceCap),createdAt:Date.now(),summary:old.public.summary,action:old.row.id,input:old.clean,anchor:old.anchor};
          save(p.account,entry);validReview=null;
          const signing=rpc('eth_sendTransaction',[{...p.tx,chainId:'0xc4',nonce,gas:E.toQuantity(old.gasLimit),gasPrice:E.toQuantity(p.marketPrice)}]).then(hash=>{
            ensure(hexHash(hash),'请从钱包记录核验该笔操作。');
            const latest=record(p.account);
            if(latest&&latest.nonce===nonce&&latest.dataHash===entry.dataHash){entry.hash=hash;save(p.account,entry);}
            return hash;
          }).catch(error=>{
            const latest=record(p.account);
            if([4001,4100,4200,-32601,-32602].includes(Number(error.code))&&latest&&!latest.hash&&latest.nonce===nonce&&latest.dataHash===entry.dataHash)save(p.account,null);
            throw error;
          });
          const hash=await bounded(signing,90000,'钱包结果待核验。请查看原交易记录。');
          return {status:'pending',hash,kind:p.kind};
        }
        return root.navigator?.locks ? await root.navigator.locks.request(storagePrefix+old.account,sign) : await sign();
      }finally{busy=false;}
    }
    function disconnect(){
      invalidate();closed=true;root.removeEventListener?.('mineweave-wallet-change',invalidate);wallet?.removeListener?.('accountsChanged',invalidate);wallet?.removeListener?.('chainChanged',invalidate);
    }
    return {catalog:()=>catalog(manifest),marketRegistry:()=>JSON.parse(JSON.stringify(manifest)),describe:id=>catalog(manifest).find(r=>r.id===id),refresh:load,loanLimit,preview,submit,resume,retryOriginal,disconnect};
  }
  root.MineWeaveBusiness={catalog:()=>catalog(),describe:id=>catalog().find(r=>r.id===id),start:async opts=>{const s=start(opts);try{await s.refresh();return s;}catch(e){s.disconnect();throw e;}}};
})(globalThis);
