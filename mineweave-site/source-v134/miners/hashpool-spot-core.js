(function(global){
 'use strict';
 const P=Object.freeze({chainId:56,H:'0x4260bA447d00107d543492Fa99640c001Da83Bb6',BEM:'0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a',treasury:'0x382e86E61b8C3aD6c32b8EEfdF81C5E9819703e6',oldMarket:'0x64A4FB9B95752aaCa013E0F1f033d199C64BCEC8',hCodeHash:'0xff09314b393220087f06461a5f63fe5e955cbcfa017d53a6650e732f52b0f789',bemCodeHash:'0x982ba79538b51e54ee1382f57522098af0635b0f67f2574d393b29ed0958b344',artifactHash:'6dcaa99e6d62d11650b3fe5d520b58cb73ee2c2e995162b29e4f576d7b65db5c',maximumMatches:4,confirmations:13});
 const KEY='pinhaokuang-h-spot-operation-v1',erc20=['function balanceOf(address) view returns(uint256)','function allowance(address,address) view returns(uint256)','function approve(address,uint256) returns(bool)','event Approval(address indexed owner,address indexed spender,uint256 value)','event Transfer(address indexed from,address indexed to,uint256 value)'],hAbi=[...erc20,'function paused() view returns(bool)','function lossEpoch() view returns(uint256)','function bem() view returns(address)','function decimals() view returns(uint8)'];
 const same=(a,b)=>String(a||'').toLowerCase()===String(b||'').toLowerCase(),check=(ok,code)=>{if(!ok)throw Error(code);},plain=v=>JSON.parse(JSON.stringify(v,(_,x)=>typeof x==='bigint'?String(x):x));
 const uint=(v,positive=false)=>{check(typeof v==='string'&&/^(0|[1-9]\d{0,77})$/.test(v),'SPOT_INTEGER');const n=BigInt(v);check(n<2n**256n&&(!positive||n>0n),'SPOT_INTEGER');return n;};
 const symbol=a=>same(a,P.BEM)?'BEM':same(a,'0x0000000000000000000000000000000000000000')?'BNB':'UNKNOWN';
 const asset=(s,E)=>{check(['BEM','BNB'].includes(s),'SPOT_ASSET');return s==='BEM'?P.BEM:E.ZeroAddress;};
 function normalize(v){
  check(v&&typeof v==='object'&&!Array.isArray(v),'SPOT_INPUT');let q;
  if(v.action==='place'){check(['buy','sell'].includes(v.side)&&['limit','market'].includes(v.kind)&&['BEM','BNB'].includes(v.asset),'SPOT_CHOICES');uint(v.quantity,true);uint(v.price,true);uint(v.expiry,true);uint(v.epoch);check(BigInt(v.quantity)<=10n**30n&&BigInt(v.price)<2n**128n,'SPOT_SIZE');q={action:v.action,side:v.side,kind:v.kind,asset:v.asset,quantity:v.quantity,price:v.price,expiry:v.expiry,epoch:v.epoch};}
  else if(v.action==='cancel'){uint(v.id,true);q={action:v.action,id:v.id};}
  else if(v.action==='withdraw'){check(['BEM','BNB'].includes(v.asset),'SPOT_ASSET');q={action:v.action,asset:v.asset,...(v.recipient?{recipient:v.recipient}:{})};}
  else if(v.action==='match'){check(['BEM','BNB'].includes(v.asset),'SPOT_ASSET');uint(v.epoch);q={action:v.action,asset:v.asset,epoch:v.epoch};}
  else throw Error('SPOT_ACTION');
  check(JSON.stringify(v)===JSON.stringify(q),'SPOT_UNEXPECTED_FIELD');return q;
 }
 function runtime(artifact,E){let body=artifact.runtimeBytecode.slice(2);for(const[id,refs]of Object.entries(artifact.immutableReferences)){const n=artifact.immutableBindings[id]?.name,value={h:P.H,bem:P.BEM,treasury:P.treasury}[n];check(value,'SPOT_IMMUTABLE');const word=E.toBeHex(BigInt(value),32).slice(2);for(const r of refs){check(r.length===32&&r.start>=0&&(r.start+r.length)*2<=body.length,'SPOT_IMMUTABLE_RANGE');body=body.slice(0,r.start*2)+word+body.slice((r.start+r.length)*2);}}return'0x'+body;}
 async function artifacts(bytes,E,crypto=global.crypto){const data=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);check(data.length>0&&data.length<350000&&crypto?.subtle,'SPOT_ARTIFACT_BYTES');const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data))).map(n=>n.toString(16).padStart(2,'0')).join('');check(hash===P.artifactHash,'SPOT_ARTIFACT_HASH');const a=JSON.parse(new TextDecoder().decode(data));check(Object.keys(a).length===1&&a.HSpotMarket?.runtimeBytes<=24576,'SPOT_PRODUCTION_ONLY');runtime(a.HSpotMarket,E);return a.HSpotMarket;}
 async function bindings(c){
  const{provider,E,artifact,address,blockTag}=c;check(E.isAddress(address)&&!same(address,E.ZeroAddress),'SPOT_DEPLOYMENT_REQUIRED');
  const[code,hcode,bcode]=await Promise.all([provider.getCode(address,blockTag),provider.getCode(P.H,blockTag),provider.getCode(P.BEM,blockTag)]);check(same(code,runtime(artifact,E))&&E.keccak256(hcode)===P.hCodeHash&&E.keccak256(bcode)===P.bemCodeHash,'SPOT_RUNTIME_CHANGED');
 }
 async function validateCreation(reg,c){
  const{E,provider,artifact}=c;
  check(reg?.schema==='h-spot-registration-v1'&&reg.artifactHash===P.artifactHash&&Number.isSafeInteger(reg.nonce)&&reg.nonce>=0&&Number.isSafeInteger(reg.block)&&reg.block>=0&&/^0x[0-9a-f]{64}$/i.test(reg.hash||'')&&same(reg.address,E.getCreateAddress({from:P.treasury,nonce:reg.nonce}))&&same(reg.address,c.address),'SPOT_CREATION_IDENTITY');
  const[tx,r,head,b]=await Promise.all([provider.getTransaction(reg.hash),provider.getTransactionReceipt(reg.hash),provider.getBlockNumber(),provider.getBlock(reg.block)]);
  const request=await new E.ContractFactory(artifact.abi,artifact.bytecode).getDeployTransaction(P.H,P.treasury);
  check(tx&&r&&tx.chainId===56n&&same(tx.from,P.treasury)&&tx.to===null&&tx.nonce===reg.nonce&&tx.value===0n&&tx.data===request.data,'SPOT_CREATION_CONSTRUCTOR');
  check(r.status===1&&same(r.hash,reg.hash)&&same(r.contractAddress,reg.address)&&r.blockNumber===reg.block&&r.blockHash===reg.blockHash&&b?.hash===reg.blockHash&&head-r.blockNumber+1>=P.confirmations,'SPOT_CREATION_RECEIPT');
  await bindings({...c,blockTag:'latest'});return{address:reg.address,hash:reg.hash,block:reg.block,blockHash:reg.blockHash};
 }
 async function validateDeployment(q,c){
  const{E,provider,artifact,account}=c;check(same(account,P.treasury)&&q?.schema==='h-spot-deployment-plan-v1'&&q.chainId===56&&q.artifactHash===P.artifactHash&&same(q.h,P.H)&&same(q.treasury,P.treasury)&&q.hCodeHash===P.hCodeHash&&q.reviewOnly===true&&q.oldHUnchanged===true&&q.serverCanSign===false&&q.serverCanBroadcast===false,'SPOT_DEPLOY_IDENTITY');
  const{planHash,...body}=q;check(E.keccak256(E.toUtf8Bytes(JSON.stringify(body)))===planHash,'SPOT_DEPLOY_PLAN_HASH');const r=q.request;
  check(r.chainId===56&&same(r.from,account)&&r.to===null&&r.value==='0'&&Number.isSafeInteger(r.nonce)&&r.nonce>=0&&same(q.address,E.getCreateAddress({from:P.treasury,nonce:r.nonce})),'SPOT_DEPLOY_REQUEST');
  const deploy=await new E.ContractFactory(artifact.abi,artifact.bytecode).getDeployTransaction(P.H,P.treasury);check(r.data===deploy.data&&uint(r.gasLimit,true)<=8000000n&&uint(r.gasPrice,true)<=100000000000n,'SPOT_DEPLOY_BYTECODE_OR_GAS');
  const[b,head,hcode,bcode,nonce,pending,balance,gas]=await Promise.all([provider.getBlock(q.block),provider.getBlock('latest'),provider.getCode(P.H),provider.getCode(P.BEM),provider.getTransactionCount(account,'latest'),provider.getTransactionCount(account,'pending'),provider.getBalance(account),provider.estimateGas({...r,value:0n})]);
  check(b?.hash===q.blockHash&&q.expiresAt>=head.timestamp&&q.expiresAt<=head.timestamp+180&&Math.abs(head.timestamp-b.timestamp)<=120,'SPOT_DEPLOY_REVIEW_EXPIRED');check(E.keccak256(hcode)===P.hCodeHash&&E.keccak256(bcode)===P.bemCodeHash,'SPOT_DEPLOY_SOURCE_CHANGED');
  check(nonce===pending&&nonce===r.nonce&&balance>=BigInt(r.gasLimit)*BigInt(r.gasPrice)&&BigInt(r.gasLimit)>=gas&&BigInt(r.gasLimit)<=gas*150n/100n+50000n,'SPOT_DEPLOY_NONCE_OR_FUNDS');return{address:q.address,maximumFee:String(BigInt(r.gasLimit)*BigInt(r.gasPrice))};
 }
 function historicalRequest(q,c){
  const{E,address,artifact}=c,input=normalize(q.input),iface=new E.Interface(artifact.abi);let method,data,value='0',to=address;
  if(q.stage==='approval'){
   check(input.action==='place'&&!(input.side==='buy'&&input.asset==='BNB'),'SPOT_APPROVAL_ACTION');to=input.side==='sell'?P.H:P.BEM;
   const n=uint(q.resolved.approvalAmount),gross=BigInt(input.quantity)*BigInt(input.price)/10n**18n,cap=input.side==='sell'?10n**30n:gross+gross/200n;
   check(n<=cap&&(n===0n||(input.side==='sell'?n>=BigInt(input.quantity):n===gross+gross/200n)),'SPOT_APPROVAL_LIMIT');check(same(q.resolved.approvalToken,to),'SPOT_APPROVAL_TOKEN');method='approve';data=new E.Interface(erc20).encodeFunctionData(method,[address,n]);
  }else{
   check(q.stage==='execute','SPOT_STAGE');
   if(input.action==='place'){method='place';const bid=input.side==='buy',gross=BigInt(input.quantity)*BigInt(input.price)/10n**18n;data=iface.encodeFunctionData(method,[asset(input.asset,E),bid,input.kind==='market',input.quantity,input.price,input.expiry,input.epoch,uint(q.resolved.hint),P.maximumMatches]);if(bid&&input.asset==='BNB')value=String(gross+gross/200n);}
   else if(input.action==='cancel'){method='cancel';data=iface.encodeFunctionData(method,[input.id]);}
   else if(input.action==='withdraw'){method='withdrawCredit';const recipient=input.recipient||q.account;check(E.isAddress(recipient)&&!same(recipient,E.ZeroAddress)&&!same(recipient,address),'SPOT_RECIPIENT');data=iface.encodeFunctionData(method,[asset(input.asset,E),recipient]);}
   else{method='matchPair';data=iface.encodeFunctionData(method,[asset(input.asset,E),input.epoch,P.maximumMatches]);}
  }
  check(q.method===method,'SPOT_METHOD_OR_AUTHORIZATION');return{chainId:56,from:q.account,to,value,data};
 }
 function contracts(c){const{E,provider,artifact,address}=c;return{market:new E.Contract(address,artifact.abi,provider),h:new E.Contract(P.H,hAbi,provider)};}
 async function design(raw,c,{hint}={}){
  const input=normalize(raw),{E,account,address,artifact,provider,now,blockTag}=c;check(E.isAddress(account)&&!same(account,E.ZeroAddress),'SPOT_WALLET');
  const{market,h}=contracts(c),tag={blockTag},iface=new E.Interface(artifact.abi);let stage='execute',method,data,value=0n,rows=[],required=null,token=null,resolved={};
  const fmt=(v,a)=>E.formatUnits(v,a==='BEM'?8:18),row=(label,value)=>({label,value:String(value)});
  if(input.action==='place'){
   const bid=input.side==='buy',quote=asset(input.asset,E),quantity=uint(input.quantity,true),price=uint(input.price,true),expiry=uint(input.expiry,true),epoch=uint(input.epoch),gross=quantity*price/10n**18n,fee=gross/200n;
   check(expiry>BigInt(now)&&expiry<=BigInt(now+90*86400)&&gross>=200n,'SPOT_ORDER_EXPIRED_OR_DUST');
   const[paused,currentEpoch,reserved]=await Promise.all([h.paused(tag),h.lossEpoch(tag),bid?0n:market.reservedH(account,tag)]);check(!paused,'SPOT_POOL_PAUSED');check(currentEpoch===epoch,'SPOT_EPOCH_CHANGED');
   if(bid){required=gross+fee;token=quote;if(quote===E.ZeroAddress){check(await provider.getBalance(account,blockTag)>=required,'SPOT_BALANCE_LOW');value=required;}}
   else{required=reserved+quantity;token=P.H;}
   if(token!==E.ZeroAddress){const erc=new E.Contract(token,erc20,provider),[balance,allowance]=await Promise.all([erc.balanceOf(account,tag),erc.allowance(account,address,tag)]);check(balance>=required,'SPOT_BALANCE_LOW');if(allowance<required){stage='approval';method='approve';const amount=allowance>0n&&!same(token,P.H)?0n:required;data=new E.Interface(erc20).encodeFunctionData('approve',[address,amount]);value=0n;resolved.approvalAmount=String(amount);resolved.approvalToken=token;}}
   rows=[row('交易',input.side==='buy'?'买入 H':'卖出 H'),row('交易对','H / '+input.asset),row('订单类型',input.kind==='market'?'保护市价，余量自动挂单':'限价，余量保留原价'),row('H 数量',fmt(quantity,'H')+' H'),row(bid?'最高买入单价':'最低卖出单价',fmt(price,input.asset)+' '+input.asset),row('本单'+(bid?'最高锁定金额':'限价名义金额'),fmt(bid?gross+fee:gross,input.asset)+' '+input.asset),row('交易费','买卖双方各 0.5%，按实际成交累计计算'),row('未成交部分','按本单限价继续挂单；卖单 H 及收益留在原钱包'),row('自成交保护','保留较早订单，撤回较新的相交订单及剩余预算'),row('有效期',new Date(Number(expiry)*1000).toLocaleString())];
   if(stage==='approval'){rows.push(row('本笔仅授权',resolved.approvalAmount==='0'?'先清零已有不足授权，不发布订单':fmt(resolved.approvalAmount,same(token,P.H)?'H':input.asset)+' '+(same(token,P.H)?'H':input.asset)),row('授权对象',address));}
   else{
    let found=hint;if(found==null){let start=0n;for(let i=0;i<8;i++){const r=await market.findHint(quote,bid,price,start,256,tag);if(r[2]){found=String(r[0]);break;}start=r[0];}check(found!=null,'SPOT_BOOK_HINT_BUSY');}
    const id=uint(String(found));if(id>0n){const p=await market.orders(id,tag);check(p.status===1n&&same(p.asset,quote)&&p.bid===bid&&(bid?p.price>=price:p.price<=price),'SPOT_HINT_CHANGED');}
    resolved.hint=String(id);method='place';data=iface.encodeFunctionData(method,[quote,bid,input.kind==='market',quantity,price,expiry,epoch,id,P.maximumMatches]);
   }
  }else if(input.action==='cancel'){
   const id=uint(input.id,true),o=await market.orders(id,tag);check(o.status===1n&&same(o.maker,account),'SPOT_ORDER_OWNER_ONLY');method='cancel';data=iface.encodeFunctionData(method,[id]);rows=[row('操作','撤回未成交部分'),row('订单','#'+id),row('尚未成交 H',fmt(o.quantity-o.filled,'H')+' H'),row('剩余锁定金额',fmt(o.escrow,symbol(o.asset))+' '+symbol(o.asset)),row('到账方式','正常直接退回原钱包；仅收款异常时保留待领兜底')];
  }else if(input.action==='withdraw'){
   const quote=asset(input.asset,E),recipient=input.recipient||account;check(E.isAddress(recipient)&&!same(recipient,E.ZeroAddress)&&!same(recipient,address),'SPOT_RECIPIENT');const amount=await market.credits(account,quote,tag);check(amount>0n,'SPOT_NO_CREDIT');method='withdrawCredit';data=iface.encodeFunctionData(method,[quote,recipient]);rows=[row('操作','领取异常未到账款'),row('金额',fmt(amount,input.asset)+' '+input.asset),row('收款地址',recipient)];
  }else{
   const quote=asset(input.asset,E),epoch=uint(input.epoch),[paused,currentEpoch]=await Promise.all([h.paused(tag),h.lossEpoch(tag)]);check(!paused&&currentEpoch===epoch,'SPOT_POOL_PAUSED_OR_EPOCH_CHANGED');method='matchPair';data=iface.encodeFunctionData(method,[quote,epoch,P.maximumMatches]);rows=[row('操作','按已有订单条件继续撮合'),row('交易对','H / '+input.asset),row('权限','不能修改任何人的限价、数量、接收人；本钱包仅支付本次网络费')];
  }
  return{input,stage,method,resolved,rows,request:{chainId:56,from:account,to:stage==='approval'?token:address,value:String(value),data}};
 }
 async function validate(q,c,{historical=false}={}){
  const{E,account,artifact,provider}=c;check(q?.schema==='h-spot-prepared-v1'&&q.artifactHash===P.artifactHash&&q.chainId===56&&same(q.account,account)&&same(q.address,c.address),'SPOT_PREPARED_IDENTITY');
  check(q.serverCanSign===false&&q.serverCanBroadcast===false&&typeof q.operationHash==='string','SPOT_UNSIGNED_ONLY');
  const{operationHash,...body}=q;check(E.keccak256(E.toUtf8Bytes(JSON.stringify(body)))===operationHash,'SPOT_PREPARED_HASH');
  check(Number.isSafeInteger(q.block)&&q.block>=0&&/^0x[0-9a-f]{64}$/i.test(q.blockHash),'SPOT_BLOCK');
  if(c.creation)await validateCreation(c.creation,c);else check(c.trustedServerContext===true,'SPOT_CREATION_PROOF_REQUIRED');
  if(historical){const request=historicalRequest(q,c);for(const n of['chainId','from','to','value','data'])check(n==='from'||n==='to'?same(q.request[n],request[n]):q.request[n]===request[n],'SPOT_CALLDATA_SUBSTITUTION '+n);await bindings({...c,blockTag:c.proofBlockTag??'latest'});return{rows:[],expected:{request}};}
  const b=await provider.getBlock(q.block);check(b?.hash===q.blockHash,'SPOT_REVIEW_REORG');
  check(historical||q.expiresAt>=c.now&&q.expiresAt<=c.now+180&&Math.abs(c.now-b.timestamp)<=120,'SPOT_REVIEW_EXPIRED');
  await bindings({...c,blockTag:q.block});
  const expected=await design(q.input,{...c,blockTag:q.block,now:b.timestamp},{hint:q.resolved.hint});
  check(expected.stage===q.stage&&expected.method===q.method&&JSON.stringify(expected.resolved)===JSON.stringify(q.resolved),'SPOT_METHOD_OR_AUTHORIZATION');
  for(const n of['chainId','from','to','value','data'])check(n==='from'||n==='to'?same(q.request[n],expected.request[n]):q.request[n]===expected.request[n],'SPOT_CALLDATA_SUBSTITUTION '+n);
  const r=q.request;check(Number.isSafeInteger(r.nonce)&&r.nonce>=0&&uint(r.gasLimit,true)<=8000000n&&uint(r.gasPrice,true)<=100000000000n,'SPOT_GAS_OR_NONCE');
  if(!historical){
   await bindings({...c,blockTag:'latest'});
   const[latest,pending,balance,gas]=await Promise.all([provider.getTransactionCount(account,'latest'),provider.getTransactionCount(account,'pending'),provider.getBalance(account),provider.estimateGas({...r,value:BigInt(r.value)})]);
   check(latest===pending&&latest===r.nonce,'SPOT_PENDING_OR_NONCE_CHANGED');check(balance>=BigInt(r.value)+BigInt(r.gasLimit)*BigInt(r.gasPrice),'SPOT_GAS_BALANCE');check(BigInt(r.gasLimit)>=gas&&BigInt(r.gasLimit)<=gas*150n/100n+50000n,'SPOT_GAS_ESTIMATE_DRIFT');await provider.call({...r,value:BigInt(r.value)});
  }
  return{rows:expected.rows,expected};
 }

 function events(receipt,address,iface,name){return receipt.logs.filter(l=>same(l.address,address)).flatMap(l=>{try{const e=iface.parseLog(l);return e?.name===name?[e.args]:[];}catch{return[];}});}
 async function discoverOriginal(raw,c){
  const{provider,E}=c,q=raw.prepared;check(q?.schema==='h-spot-prepared-v1'&&same(q.account,c.account||q.account)&&Number.isSafeInteger(q.request.nonce)&&Number.isSafeInteger(q.block),'SPOT_ORIGINAL_RECORD');await validate(q,{...c,account:q.account},{historical:true});
  const head=await provider.getBlockNumber(),safe=head-P.confirmations+1;check(safe>=0,'SPOT_SAFE_HEAD');const count=n=>provider.getTransactionCount(q.account,n),nonce=q.request.nonce;
  if(await count(safe)<=nonce)return{schema:'h-spot-discovery-v1',found:false,phase:'pending-or-unknown',safeHead:safe};
  let left=Math.max(0,q.block-1),right=safe;if(await count(left)>nonce)left=0;
  if(raw.cursor){const x=raw.cursor;check(Number.isSafeInteger(x.left)&&Number.isSafeInteger(x.right)&&x.left>=left&&x.right<=right&&x.left<x.right,'SPOT_DISCOVERY_CURSOR');check(await count(x.left)<=nonce&&await count(x.right)>nonce,'SPOT_DISCOVERY_CURSOR');left=x.left;right=x.right;}
  for(let i=0;i<4&&right-left>1;i++){const mid=Math.floor((left+right)/2);if(await count(mid)>nonce)right=mid;else left=mid;}
  if(right-left>1)return{schema:'h-spot-discovery-v1',found:false,phase:'searching-original',cursor:{left,right},safeHead:safe};
  const b=await provider.send('eth_getBlockByNumber',[E.toQuantity(right),true]);check(b&&Array.isArray(b.transactions),'SPOT_DISCOVERY_BLOCK');const tx=b.transactions.find(t=>typeof t==='object'&&same(t.from,q.account)&&BigInt(t.nonce)===BigInt(nonce));check(tx&&/^0x[0-9a-f]{64}$/i.test(tx.hash),'SPOT_DISCOVERY_ORIGINAL_NOT_FOUND');return{schema:'h-spot-discovery-v1',found:true,hash:tx.hash,block:right,blockHash:b.hash,safeHead:safe};
 }
 async function verifyReceipt(raw,c){
  const{E,provider,artifact,address}=c,q=raw.prepared;check(q&&(!c.account||same(q.account,c.account))&&/^0x[0-9a-f]{64}$/i.test(raw.hash||''),'SPOT_ORIGINAL_RECORD');
  const[tx,r,head]=await Promise.all([provider.getTransaction(raw.hash),provider.getTransactionReceipt(raw.hash),provider.getBlockNumber()]);
  if(!tx||!r)return{schema:'h-spot-pending-v1',confirmed:false,hash:raw.hash,phase:'pending-or-unknown',required:P.confirmations};
  const request=q.request;check(tx.chainId===56n&&same(tx.hash,raw.hash)&&same(tx.from,q.account)&&tx.nonce===request.nonce,'SPOT_ORIGINAL_TRANSACTION_MISMATCH');const replaced=!same(tx.to,request.to)||tx.data!==request.data||tx.value!==BigInt(request.value);
  check(same(r.hash,raw.hash)&&same(r.from,tx.from)&&same(r.to,tx.to),'SPOT_RECEIPT_IDENTITY');const block=await provider.getBlock(r.blockNumber);check(block?.hash===r.blockHash,'SPOT_RECEIPT_REORG');
  const confirmations=head-r.blockNumber+1;if(confirmations<P.confirmations)return{schema:'h-spot-pending-v1',confirmed:false,hash:raw.hash,phase:'confirming',confirmations,required:P.confirmations};
  await validate(q,{...c,account:q.account,proofBlockTag:r.blockNumber},{historical:true});check(r.status===0||r.status===1,'SPOT_RECEIPT_STATUS');
  if(replaced){check(await provider.getTransactionCount(q.account,r.blockNumber)>request.nonce,'SPOT_REPLACEMENT_NONCE_PROOF');const again=await provider.getBlock(r.blockNumber);check(again?.hash===r.blockHash,'SPOT_RECEIPT_REORG');return plain({schema:'h-spot-confirmed-v1',confirmed:true,hash:raw.hash,account:q.account,nonce:tx.nonce,operationHash:q.operationHash,artifactHash:P.artifactHash,stage:q.stage,action:q.input.action,status:r.status,businessSuccess:false,noProgress:false,outcome:'nonce-consumed',createdOrder:null,filled:'0',remaining:'0',block:r.blockNumber,blockHash:r.blockHash,gasUsed:r.gasUsed,feeChanged:tx.gasLimit!==BigInt(request.gasLimit)||tx.gasPrice!==BigInt(request.gasPrice)});}
  const iface=new E.Interface(artifact.abi),token=new E.Interface(erc20);let businessSuccess=false,createdOrder=null,outcome='reverted',filled=0n,remaining=0n;
  if(r.status===1){
   if(q.stage==='approval'){
    const d=token.parseTransaction({data:tx.data});businessSuccess=events(r,tx.to,token,'Approval').some(e=>same(e.owner,q.account)&&same(e.spender,address)&&e.value===d.args[1]);outcome=businessSuccess?'approval':'no-progress';
   }else if(q.input.action==='place'){
    const found=events(r,address,iface,'Placed').find(e=>same(e.maker,q.account)&&same(e.asset,asset(q.input.asset,E))&&e.bid===(q.input.side==='buy')&&e.protectedMarket===(q.input.kind==='market')&&e.quantity===BigInt(q.input.quantity)&&e.price===BigInt(q.input.price)&&e.expiry===BigInt(q.input.expiry)&&e.epoch===BigInt(q.input.epoch));
    if(found){createdOrder=String(found.id);const fills=events(r,address,iface,'Traded').filter(e=>e.bid===found.id||e.ask===found.id);filled=fills.reduce((n,e)=>n+e.quantity,0n);check(filled<=found.quantity,'SPOT_OVERFILL_RECEIPT');const closed=events(r,address,iface,'Closed').find(e=>e.id===found.id);remaining=closed?0n:found.quantity-filled;outcome=closed?.status===8n?'self-trade-prevented':filled===found.quantity?'filled':filled>0n?'partial-resting':closed?'closed-dust':'resting';businessSuccess=true;}
   }else if(q.input.action==='cancel'){
    businessSuccess=events(r,address,iface,'Closed').some(e=>e.id===BigInt(q.input.id)&&e.status===3n);outcome=businessSuccess?'cancelled':'no-progress';
   }else if(q.input.action==='withdraw'){
    businessSuccess=events(r,address,iface,'CreditWithdrawn').some(e=>same(e.user,q.account)&&same(e.asset,asset(q.input.asset,E))&&same(e.recipient,q.input.recipient||q.account)&&e.amount>0n);outcome=businessSuccess?'credit-paid':'no-progress';
   }else{businessSuccess=events(r,address,iface,'Traded').length>0||events(r,address,iface,'Closed').length>0;outcome=businessSuccess?'matched':'no-progress';}
  }
  const again=await provider.getTransactionReceipt(raw.hash);check(again?.blockHash===r.blockHash&&again.status===r.status,'SPOT_RECEIPT_REORG');
  return plain({schema:'h-spot-confirmed-v1',confirmed:true,hash:raw.hash,account:q.account,nonce:tx.nonce,operationHash:q.operationHash,artifactHash:P.artifactHash,stage:q.stage,action:q.input.action,status:r.status,businessSuccess,noProgress:r.status===1&&!businessSuccess,outcome,createdOrder,filled,remaining,block:r.blockNumber,blockHash:r.blockHash,gasUsed:r.gasUsed,feeChanged:tx.gasLimit!==BigInt(request.gasLimit)||tx.gasPrice!==BigInt(request.gasPrice)});
 }

 const key=account=>KEY+':'+String(account||'visitor').toLowerCase();
 function pending(storage,account){try{const raw=storage.getItem(key(account));return raw?JSON.parse(raw):null;}catch{return{phase:'invalid-record',account};}}
 const api={P,KEY,erc20,hAbi,same,check,plain,uint,symbol,asset,normalize,runtime,artifacts,bindings,validateCreation,validateDeployment,historicalRequest,contracts,design,validate,events,discoverOriginal,verifyReceipt,key,pending};if(typeof module==='object'&&module.exports)module.exports=api;else global.HashpoolSpotCore=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
