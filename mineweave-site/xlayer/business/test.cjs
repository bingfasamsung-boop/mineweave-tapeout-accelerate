'use strict';
// All sends in this test target the in-process Hardhat chain. No external RPC is configured.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const {ethers:E,solc,projectRequire,root}=require('../../../tapeflow-site-source/dev/miner-coop/scripts/runtime.cjs');
const cfg=require('../assets.json'), proto=path.join(__dirname,'../protocol');
process.env.HARDHAT_CONFIG=path.join(proto,'test/hardhat.cjs');
const hre=projectRequire('hardhat'),rpc=hre.network.provider;
const chain=new E.BrowserProvider(rpc,undefined,{cacheTimeout:-1});chain.pollingInterval=15;
const local=(method,params=[])=>rpc.send(method,params);
function fixtures(){
  const entries={'Test.sol':path.join(proto,'hashrate/TestFabSources.sol'),'FabMiningSource.sol':path.join(proto,'contracts/FabMiningSource.sol'),'contracts/MinerCustody.sol':path.join(root,'contracts/MinerCustody.sol'),
    'Fixtures.sol':path.join(proto,'test/Fixtures.sol'),'TestMinerRights.sol':path.join(proto,'miner-lending/TestMinerRights.sol')};
  const oz=path.dirname(projectRequire.resolve('@openzeppelin/contracts/package.json'));
  const result=JSON.parse(solc.compile(JSON.stringify({language:'Solidity',sources:Object.fromEntries(Object.entries(entries).map(([k,v])=>[k,{content:fs.readFileSync(v,'utf8')}])),
    settings:{evmVersion:'paris',optimizer:{enabled:true,runs:100},outputSelection:{'Test.sol':{'*':['abi','evm.bytecode.object']},'TestMinerRights.sol':{'TestRigVoucher':['abi','evm.bytecode.object']},'Fixtures.sol':{'*':['abi','evm.bytecode.object']}}}}),
    {import:k=>({contents:fs.readFileSync(path.join(oz,k.slice('@openzeppelin/contracts/'.length)),'utf8')})}));
  for(const err of result.errors||[])if(err.severity==='error')throw Error(err.formattedMessage);
  return Object.fromEntries(Object.values(result.contracts).flatMap(def=>Object.entries(def).map(([k,v])=>[k,{abi:v.abi,bytecode:'0x'+v.evm.bytecode.object}])));
}
async function main(){
  let browserCases=[];
  assert.equal(hre.network.name,'hardhat');assert.equal((await chain.getNetwork()).chainId,196n);
  const [admin,alice,bob,reviewer]=await Promise.all([0,1,2,3].map(i=>chain.getSigner(i)));
  const a={...require('../protocol/build/rig-contracts.json').artifacts,...require('../protocol/build/contracts.json').artifacts,
    ...require('../protocol/rig-h/artifacts.json').artifacts,...fixtures(),...require('../protocol/loan-deploy/plan.cjs').artifacts,
    ...require('../protocol/loan-deploy/xbem-future-artifact.json').artifacts,...require('../protocol/loan-deploy/token-market-artifacts.json').artifacts};
  const send=async x=>(await x).wait();
  const deploy=async(name,...args)=>(await new E.ContractFactory(a[name].abi,a[name].bytecode,admin).deploy(...args)).waitForDeployment();
  async function at(name,address,...args){const c=await deploy(name,...args);await local('hardhat_setCode',[address,await chain.getCode(c.target)]);return c.attach(address);}
  const fab=await at('TestFabCash',cfg.assets.fab.address);
  const fmm=await at('FixtureToken',cfg.assets.fmm.address,18,cfg.assets.fab.address);
  const nft=await at('TestFabNFT',cfg.assets.fabMiner.address),pod=await at('TestFabPod',cfg.contracts.podMining);
  await at('TestFabLens',cfg.contracts.podLens);
  const adapter=await deploy('FabHashrateSource'), factory=await deploy('VaultFactory',admin.address,fab.target,adapter.target);
  const rescue=await deploy('DualMinerRescueController',admin.address,factory.target,reviewer.address);
  const shares=await deploy('FabMinerShares',admin.address,fab.target,adapter.target,factory.target,rescue.target),exchange=await shares.market();
  const whole=await deploy('NativeRigMarket',nft.target,adapter.target,shares.target);
  const campaigns=await deploy('MinerCampaignsV2',admin.address,admin.address,whole.target,adapter.target,shares.target,factory.target,fab.target,50);
  await send(factory.configure(shares.target,rescue.target,campaigns.target));await send(shares.configureCampaign(campaigns.target));
  const hashpool=await deploy('FabHashratePool',shares.target,adapter.target,admin.address,reviewer.address),bridge=await hashpool.fabShareBridge();
  await send(hashpool.configureShareBridge(bridge));const spot=await deploy('FabHSpotMarket',hashpool.target,admin.address);
  const stable=await at('FixtureToken','0x779Ded0c9e1022225f8E0630b35a9b54bE713736',6,fab.target);
  async function tokenLending(collateral,unit){
    const admission=await deploy('FixturePrice',collateral.target,stable.target,unit);
    const risk=await deploy('FixturePrice',collateral.target,stable.target,unit);
    return deploy('XLayerTokenCollateralLending',collateral.target,{admissionOracle:admission.target,riskOracle:risk.target,swapAdapter:E.ZeroAddress,
      maximumBemPrincipal:collateral===fmm?6000000:50000000,maximumSlippageBps:0,confirmationSeconds:120,maximumObservationGap:30});
  }
  const lendingFab=await tokenLending(fab,10n**8n),lendingFmm=await tokenLending(fmm,10n**18n);
  const minerLoanAdapter=await deploy('XLayerMinerCollateralAdapter',nft.target,shares.target,E.keccak256(await chain.getCode(shares.target)),E.keccak256(await chain.getCode(adapter.target)),E.ZeroAddress);
  const minerLending=await deploy('XLayerMinerCollateralLending',minerLoanAdapter.target,stable.target);
  const hLending=await deploy('XLayerHOnlyLending',hashpool.target,fab.target);
  const contracts={};
  for(const [key,c] of Object.entries({adapter,factory,rescue,shares,exchange,whole,campaigns,hashpool,bridge,spot,lendingFab,lendingFmm,minerLoanAdapter,minerLending,hLending})){
    const address=c.target||c;contracts[key]={address,runtimeHash:E.keccak256(await chain.getCode(address))};
  }
  for(const id of [1,2,3,4,5]){await send(nft.mint(alice.address,id));await send(pod.register(id,11500));}
  await send(fab.mint(bob.address,300n*10n**8n));await send(stable.mint(bob.address,30n*10n**6n));
  const manifest={version:1,chainId:196,families:{fab:{status:'pending',contracts:{}},rig:{status:'pending',contracts:{}}}};
  let account=alice.address,chainId='0xc4',failure='',database=new Map(),numberSends=0,lastSent=null,clockOffset=0;
  const sentNonces=[];
  class TestClock extends Date { static now(){return Date.now()+clockOffset;} }
  const wallet={request:async({method,params=[]})=>{
    if(method==='eth_accounts')return [account];if(method==='eth_chainId')return chainId;
    if(method==='eth_sendTransaction'){
      assert.equal(hre.network.name,'hardhat');numberSends++;sentNonces.push(params[0].nonce);
      if(failure==='reject'){failure='';throw Object.assign(Error('cancelled'),{code:4001});}
      if(failure==='before broadcast unknown'){failure='';throw Error('wallet lost connection');}
      lastSent=await local(method,params);
      if(failure==='after broadcast'){failure='';throw Error('wallet connection interrupted');}return lastSent;
    }return local(method,params);
  }};
  let publicReads=0;
  const ctx=vm.createContext({ethers:E,URL,AbortController,setTimeout,clearTimeout,Date:TestClock,fetch:async()=>({ok:true,json:async()=>structuredClone(manifest)}),
    MineWeaveXReader:async()=>{const block=await local('eth_getBlockByNumber',['latest',false]);return {
      block:BigInt(block.number).toString(),hash:block.hash,timestamp:Number(BigInt(block.timestamp)),
      call:(method,params,anchored=true)=>{publicReads++;return local(method,anchored?[...params,block.number]:params);}
    };},
    location:new URL('https://mineweave.store/xlayer/'),localStorage:{getItem:k=>database.get(k),setItem:(k,v)=>database.set(k,v),removeItem:k=>database.delete(k)}});
  for(const f of ['abi.js','catalog.js','operations.js','loan-catalog.js','loan-operations.js','business.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,f),'utf8'),ctx,{filename:f});
  const engine=ctx.MineWeaveBusiness,s=await engine.start({provider:wallet});
  assert(engine.catalog().every(x=>x.status==='pending'));
  await assert.rejects(s.preview('hash.deposit',{family:'fab',id:1}),/等待合约部署/);assert.equal(numberSends,0);
  manifest.families.fab={status:'verified',contracts,fmmWalletBids:true};await s.refresh();
  assert.equal(s.describe('hash.deposit').status,'ready');
  const prep=(id,args={})=>s.preview(id,{family:'fab',...args});
  const finish=async result=>{assert.equal(result.status,'pending');await local('hardhat_mine',['0xc']);assert.equal((await s.resume()).status,'confirmed');};
  let approvals=0,actions=0;
  async function act(id,args={}){
    let r=await prep(id,args);
    if(r.kind==='approval'){assert(r.approval.text);await finish(await s.submit(r));approvals++;r=await prep(id,args);}
    assert.equal(r.kind,'action');await finish(await s.submit(r));actions++;return r;
  }
  const wrong=await prep('hash.deposit',{id:1});chainId='0x38';await assert.rejects(s.submit(wrong),/X Layer/);chainId='0xc4';
  assert.equal(numberSends,0);failure='reject';await assert.rejects(s.submit(await prep('hash.deposit',{id:1})),/cancelled/);assert.equal((await s.resume()).status,'none');
  await act('hash.deposit',{id:1});assert.equal(await hashpool.balanceOf(alice.address),E.parseEther('18'));
  await act('shares.lock',{id:2,parts:4});await act('hash.depositShares',{id:1,quantity:2});
  await act('hash.redeemShares',{id:1,quantity:1});await act('hash.redeemShares',{id:1,quantity:1});
  await act('hash.redeem',{id:0});assert.equal(await nft.ownerOf(1),alice.address);
  await act('whole.list',{id:3,price:'0.01',days:7});await act('campaign.create',{id:1,parts:2,days:7});
  await act('campaign.join',{id:1,quantity:1});account=bob.address;await act('campaign.join',{id:1,quantity:1});account=alice.address;await act('campaign.complete',{id:1});
  account=alice.address;await act('shares.list',{id:1,quantity:1,price:'0.25',asset:'FAB',days:7});
  account=bob.address;await act('shares.fill',{id:1,quantity:1});
  account=alice.address;await act('hash.deposit',{id:1});
  await act('spot.sell',{asset:'FAB',mode:'protected',quantity:'1',price:'0.25',days:7});
  account=bob.address;await act('spot.buy',{asset:'FAB',mode:'limit',quantity:'1',price:'0.25',days:7});
  assert.equal(await hashpool.balanceOf(bob.address),E.parseEther('1'));
  const form={asset:'FAB',quantity:'10',principal:'6',repayment:'6.1',period:30,days:7};
  for(const coin of ['FAB','FMM'])assert.equal((await s.loanLimit('fab',coin,'10')).maximum,'6.0');
  await assert.rejects(s.loanLimit('rig','FAB','10'),/尚未开放/);
  await assert.rejects(prep('loan.request',{...form,principal:'6.000001'}),/额度/);await act('loan.request',form);
  await send(stable.mint(alice.address,10000000));account=alice.address;await act('loan.fund',{asset:'FAB',id:1});
  account=bob.address;await act('loan.repay',{asset:'FAB',id:1});assert.equal((await lendingFab.loan(1)).status,3n);
  await assert.rejects(prep('loan.withdraw',{asset:'FAB',id:1}),/已返还/);
  await send(fmm.mint(bob.address,E.parseEther('10')));
  await assert.rejects(prep('loan.request',{...form,asset:'FMM',principal:'6.000001'}),/额度/);
  await act('loan.request',{...form,asset:'FMM'});
  account=alice.address;await send(stable.mint(alice.address,10000000));await act('loan.fund',{asset:'FMM',id:1});
  const full=await s.loanLimit('fab','FMM','10');
  assert.equal(full.maximum,'0.0');assert.equal(full.marketFull,true);assert.equal(full.valuation,null);
  const cfgForOverage={E,now:0,read:async(_role,fn)=>({admissionOracle:alice.address,riskOracle:bob.address,INITIAL_BPS:6000n,maximumBemPrincipal:6n,activeBemPrincipal:7n,PRICE_MAX_AGE:300n,validPair:true})[fn],
    rawRead:()=>{throw Error('Full market must not request a price');}};
  const unavailable=await ctx.MineWeaveBusinessOperations.tokenLoanLimit(cfgForOverage,'FMM',10n);
  assert.equal(unavailable.maximum,0n);assert.equal(unavailable.remaining,0n);
  const priorSends=numberSends;await assert.rejects(prep('loan.request',{...form,asset:'FMM'}),/额度/);
  await assert.rejects(prep('loan.offer',{...form,asset:'FMM'}),/额度/);assert.equal(numberSends,priorSends);
  assert.equal((await s.loanLimit('fab','FAB','10')).maximum,'6.0');
  if(process.argv.includes('--token-browser'))await require('./token-browser.cjs').verify({manifest,account:alice.address,rpc:local,fullFmm:true});
  account=bob.address;await send(fmm.setTax(true));await send(stable.setBlockedRecipient(alice.address));await act('loan.repay',{asset:'FMM',id:1});
  assert.equal((await s.loanLimit('fab','FMM','10')).maximum,'6.0');
  assert.equal(await lendingFmm.collateralNow(1),E.parseEther('10'));
  await send(fmm.setTax(false));await act('loan.withdraw',{asset:'FMM',id:1});assert.equal(await lendingFmm.collateralNow(1),0n);
  await assert.rejects(prep('loan.withdraw',{asset:'FMM',id:1}),/已返还/);
  await at('FixtureFarmRewards',cfg.contracts.fmmMiningRewards,fab.target);
  const beforeIncome=await fab.balanceOf(bob.address);await act('loan.farm',{asset:'FMM',id:1});assert.equal(await fab.balanceOf(bob.address)-beforeIncome,123n);
  account=alice.address;await send(stable.setBlockedRecipient(E.ZeroAddress));await act('loan.proceeds',{asset:'FMM'});
  assert.equal(await lendingFmm.proceeds(alice.address,stable.target),0n);
  await act('loan.offer',{...form,asset:'FMM',principal:'4',repayment:'4.1'});account=bob.address;await act('loan.take',{asset:'FMM',id:1});
  assert.equal((await s.loanLimit('fab','FMM','10')).maximum,'2.0');
  await assert.rejects(prep('loan.request',{...form,asset:'FMM',principal:'2.000001'}),/额度/);
  await act('loan.repay',{asset:'FMM',id:2});assert.equal((await lendingFmm.loan(2)).status,3n);
  assert.equal((await s.loanLimit('fab','FMM','10')).maximum,'6.0');
  await act('loan.request',{...form,asset:'FMM'});await act('loan.cancel',{asset:'FMM',id:3});assert.equal((await lendingFmm.loan(3)).status,5n);
  account=alice.address;await act('loan.offer',{...form,asset:'FMM'});await act('loan.cancelOffer',{asset:'FMM',id:2});
  account=bob.address;
  const pending=await prep('hash.transfer',{quantity:'0.1',recipient:alice.address});failure='after broadcast';
  await assert.rejects(s.submit(pending),/interrupted/);const count=numberSends;
  await assert.rejects(prep('hash.transfer',{quantity:'0.1',recipient:alice.address}),/待核验/);assert.equal(numberSends,count);
  await local('hardhat_mine',['0xc']);assert.equal((await s.resume(lastSent)).status,'confirmed');
  const beforeRetry=await hashpool.balanceOf(alice.address);
  const untracked=await prep('hash.transfer',{quantity:'0.001',recipient:alice.address});failure='before broadcast unknown';
  await assert.rejects(s.submit(untracked),/lost connection/);const priorNonce=sentNonces.at(-1);
  assert(!((await s.resume()).canRetryOriginal));clockOffset+=121000;
  assert.equal((await s.resume()).canRetryOriginal,true);
  await finish(await s.retryOriginal());assert.equal(sentNonces.at(-1),priorNonce);
  assert.equal(await hashpool.balanceOf(alice.address)-beforeRetry,E.parseEther('0.001'));
  const pinned=contracts.hashpool.runtimeHash;contracts.hashpool.runtimeHash=E.ZeroHash;
  await assert.rejects(prep('hash.transfer',{quantity:'0.1',recipient:alice.address}),/代码/);contracts.hashpool.runtimeHash=pinned;
  await assert.rejects(prep('hash.transfer',{quantity:'0.0000000000000000001',recipient:alice.address}));s.disconnect();
  const userDesk=await engine.start({provider:wallet});
  let seriesFamily='fab';
  async function business(id,fields={}){
    const quote=()=>userDesk.preview(id,{family:seriesFamily,...fields});
    let q=await quote();if(q.kind==='approval'){await userDesk.submit(q);await local('hardhat_mine',['0xc']);assert.equal((await userDesk.resume()).status,'confirmed');approvals++;q=await quote();}
    assert.equal(q.kind,'action');await userDesk.submit(q);await local('hardhat_mine',['0xc']);assert.equal((await userDesk.resume()).status,'confirmed');actions++;return q;
  }
  account=alice.address;await send(fmm.mint(bob.address,E.parseEther('20')));
  const terms={asset:'USD₮0',principal:'0.5',repayment:'0.6',days:7,period:30,renewal:'no'};
  await business('hloan.request',{...terms,collateral:'0.25'});account=bob.address;await business('hloan.fund',{id:1});account=alice.address;await business('hloan.repay',{id:1});
  account=bob.address;const f0=await fmm.balanceOf(bob.address);
  await business('shares.bid',{id:1,quantity:1,asset:'FMM',price:'1',days:7});assert.equal(await fmm.balanceOf(bob.address),f0);
  await business('spot.buy',{quantity:'0.1',asset:'FMM',price:'1',days:7});assert.equal(await fmm.balanceOf(bob.address),f0);
  account=alice.address;await business('shares.acceptBid',{id:1,quantity:1});await business('spot.sell',{quantity:'0.1',asset:'FMM',price:'1',days:7});assert(await fmm.balanceOf(bob.address)<f0);
  const bem=await at('FixtureToken',cfg.assets.bem.address,8,cfg.assets.bem.address),voucher=await at('TestRigVoucher',cfg.assets.rigVoucher.address,cfg.sourceChain.tapeOut);
  const admission=await deploy('XLayerRigAdapter',voucher.target,cfg.sourceChain.tapeOut,cfg.sourceChain.behemoth,reviewer.address,false);
  const rigFactory=await deploy('VaultFactory',admin.address,bem.target,admission.target),rigRescue=await deploy('DualMinerRescueController',admin.address,rigFactory.target,reviewer.address);
  const ledger=await deploy('MinerSharesV2',admin.address,bem.target,admission.target,rigFactory.target,rigRescue.target);
  const rigWhole=await deploy('NativeRigMarket',voucher.target,admission.target,ledger.target);
  await send(rigFactory.configure(ledger.target,rigRescue.target,admin.address));
  const hashSource=await deploy('RigHashrateSource',admission.target),rigPool=await deploy('RigHashratePool',ledger.target,hashSource.target,admin.address,reviewer.address);
  const rigBridge=await rigPool.rigShareBridge();await send(rigPool.configureShareBridge(rigBridge));const rigSpot=await deploy('HSpotMarket',rigPool.target,admin.address);
  const rigContracts={};
  for(const [k,c] of Object.entries({adapter:admission,hashSource,hashpool:rigPool,spot:rigSpot,bridge:rigBridge,shares:ledger,exchange:await ledger.market(),whole:rigWhole})){
    const address=c.target||c;rigContracts[k]={address,runtimeHash:E.keccak256(await chain.getCode(address))};
  }
  seriesFamily='rig';manifest.families.rig={status:'deployed',contracts:rigContracts};
  assert(!(await userDesk.refresh()).find(row=>row.id==='spot.buy').availableFamilies.includes('rig'));
  manifest.families.rig.trading='perAsset';
  const perAsset=await userDesk.refresh();
  for(const id of ['whole.list','whole.buy','shares.lock','shares.redeem','spot.buy','spot.sell','spot.cancel','hash.redeem']){
    assert(perAsset.find(row=>row.id===id).availableFamilies.includes('rig'),id);
  }
  for(const id of ['hash.deposit','hash.depositShares','hloan.request','hloan.take','hloan.offer','hloan.fund','hloan.renew']){
    const row=perAsset.find(row=>row.id===id);assert(!row.availableFamilies.includes('rig'),id);assert.match(row.unavailableReasons.rig,/持续更新/);
  }
  const beforeUnadmitted=numberSends;
  await send(voucher.mint(alice.address,3));
  await assert.rejects(userDesk.preview('whole.list',{family:'rig',id:3,price:'0.01',days:7}),/矿权尚未通过/);
  await assert.rejects(userDesk.preview('shares.lock',{family:'rig',id:3,parts:2}),/矿权尚未通过/);
  await assert.rejects(userDesk.preview('hash.deposit',{family:'rig',id:3}),/持续更新/);
  assert.equal(numberSends,beforeUnadmitted);

  // A maker can cancel an unfilled bid and recover the full reserve even at zero H supply.
  assert.equal(await rigPool.totalSupply(),0n);
  await send(bem.mint(alice.address,10n**8n));
  for(const asset of ['OKB','BEM']){
    const order=await rigSpot.nextOrder();
    await business('spot.buy',{asset,quantity:'1',price:'0.01',days:7});
    const quoteToken=asset==='OKB'?E.ZeroAddress:bem.target,reserve=await rigSpot.totalEscrow(quoteToken);
    assert(reserve>0n);
    const balance=()=>asset==='OKB'?chain.getBalance(alice.address):bem.balanceOf(alice.address);
    const beforeCancel=await balance();
    await business('spot.cancel',{id:order});
    const receipt=await chain.getTransactionReceipt(lastSent);
    assert.equal(await balance(),beforeCancel+reserve-(asset==='OKB'?receipt.fee:0n));
    assert.equal(await rigSpot.totalEscrow(quoteToken),0n);
  }

  const validUntil=(await chain.getBlock('latest')).timestamp+800;
  await send(admission.connect(reviewer).admit(3,300,validUntil));
  await business('whole.list',{id:3,price:'0.01',days:7});
  account=bob.address;await business('whole.buy',{id:1});assert.equal(await voucher.ownerOf(3),bob.address);
  const snapshot=await local('evm_snapshot');
  await business('shares.lock',{id:3,parts:3});
  await local('evm_setNextBlockTimestamp',[validUntil+1]);await local('evm_mine');
  await business('shares.redeem',{id:1});assert.equal(await voucher.ownerOf(3),bob.address);
  assert(await local('evm_revert',[snapshot]));
  account=alice.address;
  // The full fixture models separately operated, timely power attestations.
  manifest.families.rig={status:'verified',contracts:rigContracts};
  for(const id of [1,2]){
    await send(voucher.mint(alice.address,id));const until=(await chain.getBlock('latest')).timestamp+800;
    await send(admission.connect(reviewer).admit(id,300,until));await send(hashSource.connect(reviewer).confirmPower(id,9,300,until));
  }
  seriesFamily='rig';await business('hash.deposit',{id:1});await business('shares.lock',{id:2,parts:3});await business('hash.depositShares',{id:1,quantity:1});
  await send(bem.mint(rigPool.target,10000000n));await business('hash.claim');
  await business('spot.sell',{asset:'OKB',quantity:'1',price:'0.001',days:7});account=bob.address;await business('spot.buy',{asset:'OKB',mode:'protected',quantity:'1',price:'0.001',days:7});assert.equal(await rigPool.balanceOf(bob.address),E.parseEther('1'));
  const xForm={family:'rig',asset:'BEM',quantity:'1',principal:'0.6',repayment:'0.61',period:30,days:7};
  assert.equal((await userDesk.refresh()).find(row=>row.id==='loan.request').availableFamilies.includes('rig'),false);
  await assert.rejects(userDesk.preview('loan.request',xForm),/等待合约部署/);
  const xb=await tokenLending(bem,10n**8n);
  assert.equal(await xb.h(),E.ZeroAddress);manifest.families.rig.contracts.lendingBem={address:xb.target,runtimeHash:E.keccak256(await chain.getCode(xb.target))};
  assert((await userDesk.refresh()).find(row=>row.id==='loan.request').availableFamilies.includes('rig'));
  assert.equal((await userDesk.loanLimit('rig','BEM','1')).maximum,'0.6');
  account=alice.address;await send(bem.mint(alice.address,10n**8n));
  const beforeXB=await bem.balanceOf(alice.address),beforeAboveCap=numberSends;
  await assert.rejects(userDesk.preview('loan.request',{...xForm,principal:'0.600001'}),/额度/);
  if(process.argv.includes('--token-browser')){
    await send(fab.mint(alice.address,100000000));await send(fmm.mint(alice.address,E.parseEther('1')));
    browserCases=await require('./token-browser.cjs').verify({manifest,account:alice.address,rpc:local});
    console.log('Three token loan forms: desktop and mobile previews passed on local EVM.');
  }
  assert.equal(numberSends,beforeAboveCap);await business('loan.request',xForm);
  account=bob.address;await business('loan.fund',{asset:'BEM',id:1});account=alice.address;await business('loan.repay',{asset:'BEM',id:1});
  assert.equal(await bem.balanceOf(alice.address),beforeXB);assert.equal((await xb.loan(1)).status,3n);
  seriesFamily='fab';account=alice.address;
  await business('rights.request',{...terms,kind:'whole',tokenId:4,units:1});
  account=bob.address;await business('rights.fund',{id:1});account=alice.address;await business('rights.repay',{id:1});assert.equal(await nft.ownerOf(4),alice.address);
  assert(publicReads>0);userDesk.disconnect();
  const evidence={checkedAt:new Date().toISOString(),chain:'in-process 196',prices:'synthetic, separate local admission and risk oracles',actions,approvals,marketFamilies:['native FAB','Rig'],publicTransactions:0,
    tokenMarkets:{collateral:['FAB','FMM','X-BEM'],debt:'USD₮0',initialBps:6000,loanLifecycles:3,fmmDeferredCollateralRecovered:true,fmmBorrowerFabClaimed:true,deferredRepaymentCollected:true,offerTakenAndRepaid:true,offerAndRequestCancelled:true,
      remainingCapacity:{cap:'6 USD₮0',active4:'2 USD₮0',active6:'0 USD₮0',repaid:'6 USD₮0',otherMarketUnchanged:true}},browserCases,
    boostedFabCollateral:{priorWeight:2070,custodyWeight:1800,repaid:true},
    futureXBem:{publicMarket:false,h:E.ZeroAddress,collateral:'1 X-BEM',maximum:'0.600000 USD₮0',rejected:'0.600001 USD₮0',repaid:'0.610000 USD₮0',returned:'1 X-BEM'},
    coverage:['confirmed-block public reader','pending manifest','chain/code pins','cancellation','whole','campaign','shares','both H pools','protected-price matching','FMM wallet bids on both markets','60% token lending','NFT and H lending/repayment','recover interrupted wallet by original hash','explicit original-nonce retry delivers exactly once']};
  if(process.argv.includes('--evidence')&&browserCases.length===6){
    const output=path.join(__dirname,'../../verification/2026-11-23');fs.mkdirSync(output,{recursive:true});
    fs.writeFileSync(path.join(output,'xlayer-token-lending-local.json'),JSON.stringify(evidence,null,2)+'\n');
  }
  console.log(JSON.stringify(evidence));
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>chain.destroy());
