'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {ethers:E,solc,projectRequire,root}=require('../../../../tapeflow-site-source/dev/miner-coop/scripts/runtime.cjs');
const cfg=require('../../assets.json');
function mocks(){
  const sources=Object.fromEntries([
    ['Fixtures.sol','../test/Fixtures.sol'],['TestMinerRights.sol','../miner-lending/TestMinerRights.sol'],
    ['TestFabSources.sol','../hashrate/TestFabSources.sol'],['FabMiningSource.sol','../contracts/FabMiningSource.sol']
  ].map(([name,file])=>[name,{content:fs.readFileSync(path.join(__dirname,file),'utf8')}]));
  sources['contracts/MinerCustody.sol']={content:fs.readFileSync(path.join(root,'contracts/MinerCustody.sol'),'utf8')};
  const oz=path.dirname(projectRequire.resolve('@openzeppelin/contracts/package.json'));
  const output=JSON.parse(solc.compile(JSON.stringify({language:'Solidity',sources,settings:{optimizer:{enabled:true,runs:100},evmVersion:'paris',outputSelection:{'*':{'*':['abi','evm.bytecode.object']}}}}),
    {import:name=>name.startsWith('@openzeppelin/contracts/')?{contents:fs.readFileSync(path.join(oz,name.slice('@openzeppelin/contracts/'.length)),'utf8')}:{error:name}}));
  for(const error of output.errors||[])if(error.severity==='error')throw Error(error.formattedMessage);
  return Object.fromEntries(Object.values(output.contracts).flatMap(contracts=>Object.entries(contracts).filter(([,c])=>c.evm.bytecode.object).map(([name,c])=>[name,{abi:c.abi,bytecode:'0x'+c.evm.bytecode.object}])));
}
async function main(){
  const fixtures=mocks();process.env.HARDHAT_CONFIG=path.join(__dirname,'../test/hardhat.cjs');
  const hre=projectRequire('hardhat'),rpc=hre.network.provider,p=new E.BrowserProvider(rpc,undefined,{cacheTimeout:-1});p.pollingInterval=10;
  assert.equal(hre.network.name,'hardhat');assert.equal((await p.getNetwork()).chainId,196n);
  const [admin,holder,buyer,attestor]=await Promise.all([0,1,2,3].map(i=>p.getSigner(i))),done=async tx=>(await tx).wait();
  const rows=[];
  try{for(const family of ['fab','rig']){
    const named=require('./'+family+'-artifacts.json').artifacts;
    const a={...require(family==='fab'?'../build/contracts.json':'../build/rig-contracts.json').artifacts,...(family==='rig'?require('../rig-h/artifacts.json').artifacts:{}),...fixtures,...named};
    const deploy=async(name,...args)=>(await new E.ContractFactory(a[name].abi,a[name].bytecode,admin).deploy(...args)).waitForDeployment();
    const install=async(name,address,...args)=>{const c=await deploy(name,...args);await rpc.send('hardhat_setCode',[address,await p.getCode(c.target)]);return c.attach(address);};
    const rewardAddress=cfg.assets[family==='fab'?'fab':'bem'].address,reward=await install('FixtureToken',rewardAddress,8,rewardAddress);
    await install('FixtureToken',cfg.assets.fmm.address,18,cfg.assets.fab.address);
    const stable=await install('FixtureToken','0x779Ded0c9e1022225f8E0630b35a9b54bE713736',6,rewardAddress);
    let nft,source,admission,pod;
    if(family==='fab'){
      nft=await install('TestFabNFT',cfg.assets.fabMiner.address);pod=await install('TestFabPod',cfg.contracts.podMining);await install('TestFabLens',cfg.contracts.podLens);
      // Use the exact production inspector: the named pool still enforces its code hash.
      a.FabHashrateSource=require('../build/contracts.json').artifacts.FabHashrateSource;source=await deploy('FabHashrateSource');admission=source;
    }else{
      nft=await install('TestRigVoucher',cfg.assets.rigVoucher.address,cfg.sourceChain.tapeOut);
      admission=await deploy('XLayerRigAdapter',nft.target,cfg.sourceChain.tapeOut,cfg.sourceChain.behemoth,attestor.address,false);
      source=await deploy('RigHashrateSource',admission.target);
    }
    const factory=await deploy('VaultFactory',admin.address,reward.target,admission.target),rescue=await deploy('DualMinerRescueController',admin.address,factory.target,attestor.address);
    const ledger=await deploy(family==='fab'?'FabMinerShares':'MinerSharesV2',admin.address,reward.target,admission.target,factory.target,rescue.target);
    await done(factory.configure(ledger.target,rescue.target,admin.address));
    const pool=await deploy(family==='fab'?'NamedFabHashratePool':'NamedRigHashratePool',ledger.target,source.target,admin.address,attestor.address);
    const symbol=family==='fab'?'FAB-H':'X-BEM-H';assert.equal(await pool.symbol(),symbol);assert.equal(await pool.decimals(),18n);
    const bridge=await pool[family==='fab'?'fabShareBridge':'rigShareBridge']();
    await assert.rejects(pool.connect(buyer).configureShareBridge(bridge));await done(pool.configureShareBridge(bridge));
    const now=async()=>Number(BigInt((await p.send('eth_getBlockByNumber',['latest',false])).timestamp)),power=E.parseEther(family==='fab'?'18':'9');
    for(const id of [11,12]){
      await done(nft.mint(holder.address,id));
      if(family==='fab')await done(pod.register(id,11500));
      else{const until=await now()+850;await done(admission.connect(attestor).admit(id,300,until));await done(source.connect(attestor).confirmPower(id,9,300,until));}
    }
    await done(nft.connect(holder).approve(pool.target,11));await done(pool.connect(holder).deposit(nft.target,11,power));
    await done(nft.connect(holder).approve(ledger.target,12));await done(ledger.connect(holder).lockMiner(nft.target,12,4));
    await done(ledger.connect(holder).setApprovalForAll(bridge,true));await done(pool.connect(holder).depositShares(1,2,power/2n));
    assert.equal(await pool.balanceOf(holder.address),power*3n/2n);
    const donation=power*3n/2n*10n**8n/10n**18n;await done(reward.mint(pool.target,donation));
    await done(pool.connect(holder).transfer(buyer.address,E.parseEther('1')));
    assert.equal(await pool.fundedClaim(holder.address),donation);assert.equal(await pool.fundedClaim(buyer.address),0n);
    const spot=await deploy(family==='fab'?'FabHSpotMarket':'HSpotMarket',pool.target,admin.address);
    await done(pool.connect(holder).approve(spot.target,E.parseEther('1')));
    await done(spot.connect(holder).place(reward.target,false,false,E.parseEther('1'),100000000,await now()+600,0,0,1));
    await done(reward.mint(buyer.address,100500000));await done(reward.connect(buyer).approve(spot.target,100500000));
    await done(spot.connect(buyer).place(reward.target,true,false,E.parseEther('1'),100000000,await now()+600,0,0,1));
    assert.equal(await pool.balanceOf(buyer.address),E.parseEther('2'));
    const lending=await deploy('XLayerHOnlyLending',pool.target,reward.target),collateral=E.parseEther('1');
    assert.equal(await lending.h(),pool.target);
    const terms={collateralToken:pool.target,loanToken:stable.target,collateralAmount:collateral,principal:1000000,repayment:1100000,duration:86400,offerExpiry:await now()+600,expectedLossEpoch:0,allowRenewal:false,deliveryMode:0,slippageBps:0};
    await done(pool.connect(buyer).approve(lending.target,collateral));await done(lending.connect(buyer).request(terms));
    const loan=await lending.loan(1);await done(stable.mint(admin.address,1000000));await done(stable.approve(lending.target,1000000));
    await done(lending.fund(1,loan.termsHash,collateral));assert.equal(await stable.balanceOf(buyer.address),1000000n);
    await done(stable.mint(buyer.address,100000));await done(stable.connect(buyer).approve(lending.target,1100000));await done(lending.connect(buyer).repay(1,1100000));
    assert.equal(await pool.balanceOf(buyer.address),E.parseEther('2'));
    await done(pool.connect(buyer).transfer(holder.address,E.parseEther('2')));await done(pool.connect(holder).redeemShares(1,2));await done(pool.connect(holder).redeem(0));
    assert.equal(await pool.totalSupply(),0n);assert.equal(await nft.ownerOf(11),holder.address);assert.equal(await ledger.balanceOf(holder.address,1),4n);
    const before=await reward.balanceOf(holder.address);await done(pool.connect(holder).claim());assert.equal(await reward.balanceOf(holder.address)-before,donation);
    rows.push({family,symbol,wholeAndShares:true,rewardPreserved:true,spotFilled:true,loanFundedAndRepaid:true,redeemed:true,finalSupply:'0'});
  }}finally{p.destroy();}
  const evidence={checkedAt:new Date().toISOString(),mode:'isolated-hardhat-196',publicTransactions:0,rows};
  fs.writeFileSync(path.join(__dirname,'local-verification.json'),JSON.stringify(evidence,null,2)+'\n');console.log(JSON.stringify(evidence));
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
