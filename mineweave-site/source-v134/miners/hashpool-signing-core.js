(function(global){
 'use strict';
 const PLATFORM='0x382e86E61b8C3aD6c32b8EEfdF81C5E9819703e6',APPROVER='0x16d2869103597df844f3704a32c6600658de1b59';
 const ARTIFACT_SHA256='f1d3d23b6c579021000000f9541b610d85bda3b7f1014afbbb69c91be7b42ffc';
 const BEM='0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a',USDT='0x55d398326f99059fF775485246999027B3197955';
 const LIBRARIES=['NativeIncomeModule','LegacyIncomeModule','PoolCustodyModule','EmergencyIncomeModule','PoolLifecycleModule','PoolNativeRescueModule','PoolEmergencySourceModule','NativeSettlementModule'];
 const TARGETS=['BscOfficialClock','BscLegacyWindowReader','BscPooledH','HashrateMarket','BscBemRiskPrices','BscBemSwapAdapter','PolicyP2PLending','TopUpMinerRouter','ProductionIncomeLens','PolicyP2PRiskLens'];
 const same=(a,b)=>String(a).toLowerCase()===String(b).toLowerCase();
 function check(ok,message){if(!ok)throw Error(message);}
 async function artifactsFromBytes(bytes,webCrypto=global.crypto){
  const data=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);check(data.byteLength>0&&data.byteLength<=12000000&&webCrypto?.subtle,'编译归档或本地校验不可用');
  const digest=Array.from(new Uint8Array(await webCrypto.subtle.digest('SHA-256',data))).map(x=>x.toString(16).padStart(2,'0')).join('');
  check(digest===ARTIFACT_SHA256,'编译归档不是本次冻结版本，禁止打开钱包');return JSON.parse(new TextDecoder().decode(data));
 }
 function libraryOrder(artifacts){const result=[],visited=new Set(),visiting=new Set();function visit(name){if(visited.has(name))return;check(LIBRARIES.includes(name)&&!visiting.has(name),'依赖库名称或顺序不符');visiting.add(name);for(const[source,items]of Object.entries(artifacts[name].linkReferences||{}))for(const child of Object.keys(items)){check(source==='hashpool-next/'+child+'.sol','不是已审阅的固定依赖库');visit(child);}visiting.delete(name);visited.add(name);result.push(name);}for(const name of LIBRARIES)visit(name);return result;}
 function linked(artifact,addresses){let body=artifact.bytecode.slice(2);for(const[source,items]of Object.entries(artifact.linkReferences||{}))for(const[name,refs]of Object.entries(items)){check(LIBRARIES.includes(name)&&source==='hashpool-next/'+name+'.sol','依赖库来源不符');const address=addresses[name].slice(2).toLowerCase();for(const ref of refs){check(ref.length===20&&ref.start>=0&&(ref.start+20)*2<=body.length,'依赖库位置不符');body=body.slice(0,ref.start*2)+address+body.slice((ref.start+20)*2);}}check(/^[0-9a-f]+$/i.test(body),'存在未解析的创建代码');return'0x'+body;}
 async function validatePlan(plan,artifacts,E){
  check(plan&&plan.schema==='pinhaokuang-full-h-unsigned-review-v1'&&plan.chainId===56&&same(plan.deployer,PLATFORM)&&same(plan.approver,APPROVER)&&same(plan.treasury,PLATFORM),'部署身份、网络或收款地址不符');
  check(plan.reviewOnly===true&&plan.active===false&&plan.canSign===false&&plan.canBroadcast===false&&plan.oldBusinessUnchanged===true,'部署核对单状态不符');
  check(plan.artifactHash===ARTIFACT_SHA256,'不是本次自审冻结的编译版本');
  check(Number.isSafeInteger(plan.nonce)&&plan.nonce>=0&&Array.isArray(plan.steps)&&plan.steps.length===18,'创建次数或 nonce 不符');
  check(plan.sourceSnapshot?.checked===true&&plan.sourceSnapshot.chainId===56&&!plan.sourceSnapshot.synthetic&&!plan.sourceSnapshot.localForkPlanOnly,'不是正式链只读核验结果');
  const {planHash,...body}=plan;check(planHash===E.keccak256(E.toUtf8Bytes(JSON.stringify(body))),'完整核对单摘要不符');
  const names=[...libraryOrder(artifacts),...TARGETS],addresses={};for(let i=0;i<names.length;i++)addresses[names[i]]=E.getCreateAddress({from:PLATFORM,nonce:plan.nonce+i});
  check(JSON.stringify(plan.addresses)===JSON.stringify(addresses),'预计部署地址发生变化');
  const inspector=E.getCreateAddress({from:addresses.BscLegacyWindowReader,nonce:1});
  const config={admissionOracle:addresses.BscBemRiskPrices,riskOracle:addresses.BscBemRiskPrices,swapAdapter:addresses.BscBemSwapAdapter,confirmationSeconds:600,maximumObservationGap:120,maximumSlippageBps:300,maximumBemPrincipal:'1000000000000000000000'};
  check(JSON.stringify(plan.configuration)===JSON.stringify(config),'风控、滑点或全平台本金上限不符');
  const args={BscOfficialClock:[],BscLegacyWindowReader:[],BscPooledH:[addresses.BscOfficialClock,inspector,addresses.BscLegacyWindowReader],HashrateMarket:[addresses.BscPooledH,PLATFORM],BscBemRiskPrices:[],BscBemSwapAdapter:[100],PolicyP2PLending:[addresses.BscPooledH,USDT,config],TopUpMinerRouter:[addresses.BscPooledH,addresses.HashrateMarket],ProductionIncomeLens:[],PolicyP2PRiskLens:[]};
  const children={inspector,lossModule:E.getCreateAddress({from:addresses.BscPooledH,nonce:1}),safetyController:E.getCreateAddress({from:addresses.BscPooledH,nonce:2}),emergencyController:E.getCreateAddress({from:addresses.BscPooledH,nonce:3}),collateralImplementation:E.getCreateAddress({from:addresses.PolicyP2PLending,nonce:1}),fundingImplementation:E.getCreateAddress({from:addresses.PolicyP2PLending,nonce:2})};
  check(JSON.stringify(plan.children)===JSON.stringify(children),'内部创建合约地址不符');
  for(let i=0;i<names.length;i++){
   const name=names[i],s=plan.steps[i],a=artifacts[name];check(a&&a.runtimeBytes>0&&a.runtimeBytes<=24576&&a.initBytes<=49152,'创建代码或 EVM 容量限制不符');
   const fixedArgs=args[name]||[],q=await new E.ContractFactory(a.abi,linked(a,addresses)).getDeployTransaction(...fixedArgs);
   check(s.name===name&&s.index===i&&s.address===addresses[name]&&s.nonce===plan.nonce+i&&JSON.stringify(s.args)===JSON.stringify(fixedArgs),'步骤、参数或角色发生变化');
   check(s.request.chainId===56&&same(s.request.from,PLATFORM)&&s.request.to===null&&s.request.value==='0'&&s.request.nonce===s.nonce&&same(s.request.data,q.data)&&s.dataHash===E.keccak256(q.data),'创建代码、付款或 nonce 发生变化');
  }
  return true;
 }
 function validatePrepared(prepared,plan,index,account,E){
  const s=plan.steps[index],q=prepared?.request;
  check(s&&prepared.planHash===plan.planHash&&prepared.artifactHash===ARTIFACT_SHA256&&prepared.index===index&&prepared.name===s.name&&prepared.address===s.address,'预览不是原部署步骤');
  check(same(account,PLATFORM)&&q&&q.chainId===56&&same(q.from,account)&&q.to===null&&q.value==='0'&&q.nonce===s.nonce&&same(q.data,s.request.data),'钱包、网络、创建数据或付款发生变化');
  check(/^\d+$/.test(q.gasLimit)&&/^\d+$/.test(q.gasPrice)&&BigInt(q.gasLimit)>0n&&BigInt(q.gasLimit)<=30000000n&&BigInt(q.gasPrice)>0n,'网络费用不可用');
  check(E.getCreateAddress({from:account,nonce:q.nonce})===s.address,'本次 nonce 不对应预计合约地址');return true;
 }
 const api={PLATFORM,APPROVER,BEM,USDT,ARTIFACT_SHA256,LIBRARIES,TARGETS,artifactsFromBytes,validatePlan,validatePrepared};
 if(typeof module==='object'&&module.exports)module.exports=api;else global.HashpoolSigningCore=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
