'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {ethers:E,projectRequire,root}=require('../../../../tapeflow-site-source/dev/miner-coop/scripts/runtime.cjs');
process.env.HARDHAT_CONFIG=path.join(__dirname,'../test/hardhat.cjs');
const hre=projectRequire('hardhat'),core=require('../../firsto-core.js'),{build}=require('./build.cjs');
const mocked=fs.readFileSync(path.join(root,'test/firsto.mock.sol'),'utf8');
const extra={
  'test/firsto.mock.sol':{content:mocked},
  'Fixtures.sol':{content:fs.readFileSync(path.join(__dirname,'../test/Fixtures.sol'),'utf8')},
  'BatchFixture.sol':{content:'pragma solidity ^0.8.26; import "test/firsto.mock.sol"; contract BatchFixture is MockFirstoBatch {function initialize() external {defaultTakerFeeBps=100;feeEpoch=1;} function isAskLeafInvalidated(address,uint256,uint256) external pure returns(bool){return false;}}'}
};
async function verify(){
  assert.equal(hre.network.name,'hardhat');const rpc=hre.network.provider,p=new E.BrowserProvider(rpc,undefined,{cacheTimeout:-1});p.pollingInterval=10;
  try{
    const [admin,seller,alice,bob]=await Promise.all([0,1,2,3].map(i=>p.getSigner(i)));
    const a={...require('../build/rig-contracts.json').artifacts,...build(extra).artifacts};
    const deploy=async(name,...args)=>(await new E.ContractFactory(a[name].abi,a[name].bytecode,admin).deploy(...args)).waitForDeployment();
    const sent=async tx=>(await tx).wait();
    async function at(name,address,...args){const c=await deploy(name,...args);await rpc.send('hardhat_setCode',[address,await p.getCode(c.target)]);return c.attach(address);}
    const nft=await at('FixtureMiner',core.config.fab),reward=await deploy('FixtureToken',8,E.ZeroAddress),source=await deploy('FixtureSource',reward.target);
    const wrapped=await deploy('FixtureWrappedNative'),factory=await deploy('VaultFactory',admin.address,reward.target,source.target);
    const rescue=await deploy('DualMinerRescueController',admin.address,factory.target,bob.address);
    const shares=await deploy('MinerSharesV2',admin.address,reward.target,source.target,factory.target,rescue.target);
    await sent(factory.configure(shares.target,rescue.target,admin.address));await sent(shares.configureCampaign(admin.address));
    const signed=await at('MockFirstoSigned',core.config.signed,2);await sent(signed.setFee(100));
    const batch=await at('BatchFixture',core.config.batch);await sent(batch.initialize());
    const previous=await at('BatchFixture',core.config.previousBatch);await sent(previous.initialize());
    const book=await deploy('XLayerFirstoOrderBook',nft.target,source.target);
    const campaigns=await deploy('XLayerFirstoCampaigns',admin.address,admin.address,book.target,source.target,shares.target,factory.target,wrapped.target);
    const now=Number((await p.getBlock('latest')).timestamp),reserve=E.parseEther('0.001');
    async function order(id,venue=core.config.signed){
      await sent(nft.mint(seller.address,id));await sent(nft.connect(seller).approve(venue,id));
      const isBatch=!core.same(venue,core.config.signed);
      const ask={maker:seller.address,collection:nft.target,tokenId:String(id),nonce:String(id),price:String(E.parseEther('0.01')),expiry:String(now+86400),payoutRecipient:seller.address,feeBps:100,feeEpoch:'1',schemaVersion:isBatch?1:2};
      const b=isBatch?{merkleRoot:core.leafHash(ask,0),leafIndex:'0',proof:[]}:null;
      const t=core.typed(ask,b,venue),sig=await seller.signTypedData(t.domain,t.types,t.value);
      const x={...ask,priceWei:ask.price,chainId:196,exchange:venue,signature:sig,kind:isBatch?'circuit_batch_ask':'signed_ask',
        ...(b?{batchHash:E.TypedDataEncoder.hash(t.domain,t.types,t.value),leafHash:b.merkleRoot,batchNonce:ask.nonce,merkleRoot:b.merkleRoot,leafIndex:'0',merkleProof:[]}: {askHash:E.TypedDataEncoder.hash(t.domain,t.types,t.value)})};
      return core.normalize(x,'fab',now);
    }
    async function create(n,units=1,wrongTarget=false,extraValue=0n){
      const args=[core.askArgs(n.ask),...(n.batch?[core.batchArgs(n.batch)]:[]),n.signature,...(n.batch?[n.venue]:[]),2,now+3600,true,units,reserve,n.target+(wrongTarget?1n:0n)];
      return campaigns.connect(alice)[n.batch?'createFirstoBatchAndContribute':'createFirstoAndContribute'](...args,{value:reserve+n.target*BigInt(units)/2n+extraValue});
    }
    const completed=[];
    for(const venue of [core.config.signed,core.config.batch,core.config.previousBatch]){
      const id=completed.length+1,n=await order(id,venue),index=await campaigns.nextCampaign();
      const previousSeries=await shares.nextSeries();await sent(create(n));
      const c=await campaigns.campaigns(index);assert.equal(c.price,n.buyerCost);assert.equal(c.fee,n.principal/100n);
      const cost=await campaigns.quote(index,1);await sent(campaigns.connect(bob).contribute(index,1,{value:cost}));
      await sent(campaigns.connect(alice).fulfill(index,{gasLimit:7800000}));
      assert.equal((await campaigns.campaigns(index)).state,2n);
      assert.equal(await shares.balanceOf(alice.address,previousSeries),1n);assert.equal(await shares.balanceOf(bob.address,previousSeries),1n);
      assert.equal(await shares.balanceOf(campaigns.target,previousSeries),0n);
      const vault=await rescue.custodian(previousSeries);assert.equal(await nft.ownerOf(id),vault);assert(await factory.created(vault));
      await assert.rejects(create(n));completed.push(venue);
    }
    const n=await order(10);await assert.rejects(create(n,1,true));await assert.rejects(create(n,1,false,1n));assert.equal(await book.nextListing(),4n);
    await sent(create(n,2));const failedId=(await campaigns.nextCampaign())-1n;
    await sent(signed.connect(seller).cancel(10));await sent(campaigns.connect(alice).fulfill(failedId,{gasLimit:7800000}));
    assert.equal((await campaigns.campaigns(failedId)).state,3n);
    const paid=await campaigns.paidIn(failedId,alice.address);assert.equal(paid,n.target);
    await sent(campaigns.refund(failedId,0,20));assert.equal(await campaigns.paidIn(failedId,alice.address),0n);assert.equal(await nft.ownerOf(10),seller.address);
    const n2=await order(11);await sent(create(n2));const leaveId=(await campaigns.nextCampaign())-1n;
    await sent(campaigns.connect(alice).withdrawContribution(leaveId));assert.equal((await campaigns.campaigns(leaveId)).sold,0n);
    await sent(campaigns.connect(alice).terminate(leaveId));
    assert.equal((await campaigns.campaigns(leaveId)).state,4n);
    const n3=await order(12,core.config.batch),bad={...n3.ask,price:String(BigInt(n3.ask.price)+1n)};
    await assert.rejects(book.registerBatch(core.askArgs(bad),core.batchArgs(n3.batch),n3.signature,n3.venue));
    return {checkedAt:new Date().toISOString(),chain:'isolated 196',completedVenueTypes:completed,existingLedgerSharesDistributed:true,existingVaultOwnershipChecked:true,
      overpaymentAndTargetMismatchRejected:true,cancelledAskRefunded:true,voluntaryExitRefunded:true,duplicatePurchaseRejected:true,merkleTamperingRejected:true,platformFeeBps:100,publicTransactions:0};
  }finally{p.destroy();}
}
if(require.main===module)verify().then(data=>{fs.writeFileSync(path.join(__dirname,'local-observed.json'),JSON.stringify(data,null,2)+'\n');console.log(JSON.stringify(data));}).catch(e=>{console.error(e);process.exitCode=1;});
module.exports={verify};
