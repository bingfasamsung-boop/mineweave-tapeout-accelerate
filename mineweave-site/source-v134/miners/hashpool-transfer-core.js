(function(root){
 'use strict';
 // A fixed-token transfer. No allowance, swap, custody or automatic transaction retry.
 const P=Object.freeze({chainId:56,H:'0x4260bA447d00107d543492Fa99640c001Da83Bb6',codeHash:'0xff09314b393220087f06461a5f63fe5e955cbcfa017d53a6650e732f52b0f789',confirmations:13,maxGas:2000000n,maxGasPrice:25000000000n});
 const KEY='pinhaokuang-h-transfer-v1',ABI=['function balanceOf(address) view returns(uint256)','function decimals() view returns(uint8)','function paused() view returns(bool)','function transfer(address,uint256) returns(bool)','event Transfer(address indexed from,address indexed to,uint256 value)'];
 const same=(a,b)=>String(a||'').toLowerCase()===String(b||'').toLowerCase(),need=(v,m)=>{if(!v)throw Error(m);},hex=v=>'0x'+BigInt(v).toString(16),hash=v=>/^0x[0-9a-f]{64}$/i.test(v||'');
 const key=a=>KEY+':'+String(a||'visitor').toLowerCase();
 function read(storage,k){const s=storage.getItem(k);if(!s)return null;try{return JSON.parse(s);}catch{throw Error('原操作记录损坏，请保留记录并核对原钱包，不要重发。');}}
 function save(storage,k,v){const s=JSON.stringify(v);storage.setItem(k,s);need(storage.getItem(k)===s,'无法保存原转账记录，未请求钱包。');return v;}
 const pending=(storage,a)=>read(storage,key(a));
 function active(storage,a){try{const p=pending(storage,a);return!!p&&p.phase!=='wallet-rejected';}catch{return true;}}
 function outstanding(storage,a){return[KEY,'pinhaokuang-h-user-operation-v1','pinhaokuang-h-spot-operation-v1'].some(k=>{const p=read(storage,k+':'+String(a).toLowerCase());return p&&p.phase!=='wallet-rejected';});}
 function amount(v,E){need(typeof v==='string'&&/^(?:0|[1-9]\d{0,12})(?:\.\d{1,18})?$/.test(v),'数量请填写大于零的普通数字，最多 18 位小数。');const n=E.parseUnits(v,18);need(n>0n&&n<=10n**30n,'H 数量超出允许范围。');return n.toString();}
 function normalize(input,account,E){
  need(input&&Object.keys(input).sort().join(',')==='quantity,recipient','转账参数不完整。');
  need(E.isAddress(account)&&!same(account,E.ZeroAddress),'请先连接钱包。');
  need(typeof input.recipient==='string'&&E.isAddress(input.recipient),'请填写完整、有效的 BSC 收款地址。');const recipient=E.getAddress(input.recipient);
  need(![E.ZeroAddress,P.H,account].some(a=>same(a,recipient)),'不能转给零地址、H 合约或当前钱包自身。');
  need(typeof input.quantity==='string'&&/^[1-9]\d{0,30}$/.test(input.quantity)&&BigInt(input.quantity)<=10n**30n,'H 转账数量无效。');return{recipient,quantity:input.quantity};
 }
 function fraction(balance,percent){need(/^(0|[1-9]\d*)$/.test(String(balance))&&[25,50,75,100].includes(percent),'余额比例无效。');return String(BigInt(balance)*BigInt(percent)/100n);}
 async function rpc(wallet,method,params){let timer;try{return await Promise.race([wallet.request({method,params}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('链上读取超时，未重发交易；请重试核验。')),12000);})]);}finally{clearTimeout(timer);}}
 async function identity(c){const[chain,accounts]=await Promise.all([rpc(c.wallet,'eth_chainId',[]),rpc(c.wallet,'eth_accounts',[])]);need(BigInt(chain)===56n,'请切换到 BSC 主网。');need(same(accounts?.[0],c.account),'钱包账户已变化，请重新填写。');}
 async function snapshot(c){
  const{wallet,account,E,clock=Date.now}=c;await identity(c);const b=await rpc(wallet,'eth_getBlockByNumber',['latest',false]);need(hash(b?.hash)&&Number.isSafeInteger(Number(BigInt(b.number)))&&Math.abs(clock()/1000-Number(BigInt(b.timestamp)))<=120,'最新区块暂未核验，请稍后重试。');
  const i=new E.Interface(ABI),call=async(method,args=[])=>i.decodeFunctionResult(method,await rpc(wallet,'eth_call',[{to:P.H,data:i.encodeFunctionData(method,args)},b.number]))[0];
  const[code,balance,decimals,paused,bnb]=await Promise.all([rpc(wallet,'eth_getCode',[P.H,b.number]),call('balanceOf',[account]),call('decimals'),call('paused'),rpc(wallet,'eth_getBalance',[account,b.number])]);
  need(E.keccak256(code)===P.codeHash&&decimals===18n,'H 合约或精度与已核验版本不一致。');
  need(same((await rpc(wallet,'eth_getBlockByNumber',[b.number,false]))?.hash,b.hash),'区块已变化，请重新读取。');
  return{account:E.getAddress(account),balance:String(balance),bnb:String(BigInt(bnb)),paused,block:b.number,blockHash:b.hash,timestamp:Number(BigInt(b.timestamp))};
 }
 async function prepare(raw,c){
  const{E,wallet,account,clock=Date.now}=c,input=normalize(raw,account,E),s=await snapshot(c);need(!s.paused,'算力池暂停 H 流转，请稍后重试；资产仍在钱包。');need(BigInt(s.balance)>=BigInt(input.quantity),'H 余额不足，请减少转账数量。');
  const i=new E.Interface(ABI),tx={from:s.account,to:P.H,value:'0x0',data:i.encodeFunctionData('transfer',[input.recipient,input.quantity])};
  const[estimate,price,latest,pending,result]=await Promise.all([rpc(wallet,'eth_estimateGas',[tx]),rpc(wallet,'eth_gasPrice',[]),rpc(wallet,'eth_getTransactionCount',[account,'latest']),rpc(wallet,'eth_getTransactionCount',[account,'pending']),rpc(wallet,'eth_call',[tx,'latest'])]);
  need(i.decodeFunctionResult('transfer',result)[0]===true,'转账模拟未通过，未请求钱包。');need(BigInt(latest)===BigInt(pending),'钱包还有未确认交易，请先等待原交易完成。');
  const gasLimit=BigInt(estimate)*125n/100n+10000n,gasPrice=BigInt(price),nonce=Number(BigInt(latest));need(Number.isSafeInteger(nonce)&&nonce>=0&&gasLimit>21000n&&gasLimit<=P.maxGas&&gasPrice>0n&&gasPrice<=P.maxGasPrice,'网络费暂未通过保护检查，请稍后重试。');
  need(BigInt(s.bnb)>=gasLimit*gasPrice,'钱包 BNB 不足支付本笔网络费。');await identity(c);
  return{schema:'h-direct-transfer-prepared-v1',account:s.account,input,block:s.block,blockHash:s.blockHash,createdAt:clock(),expiresAt:clock()+90000,balance:s.balance,request:{chainId:56,from:s.account,to:P.H,value:'0',data:tx.data,nonce,gasLimit:String(gasLimit),gasPrice:String(gasPrice)}};
 }
 function request(q,E){
  need(q?.schema==='h-direct-transfer-prepared-v1','原转账记录无效，请保留并核对原钱包。');const input=normalize(q.input,q.account,E),r=q.request;
  need(r?.chainId===56&&same(r.from,q.account)&&same(r.to,P.H)&&r.value==='0'&&r.data===new E.Interface(ABI).encodeFunctionData('transfer',[input.recipient,input.quantity]),'原转账调用与收款地址或数量不一致。');
  need(Number.isSafeInteger(r.nonce)&&r.nonce>=0&&/^[1-9]\d*$/.test(r.gasLimit)&&/^[1-9]\d*$/.test(r.gasPrice)&&BigInt(r.gasLimit)<=P.maxGas&&BigInt(r.gasPrice)<=P.maxGasPrice,'原转账网络费或 nonce 无效。');return{chainId:'0x38',from:r.from,to:r.to,value:'0x0',data:r.data,nonce:hex(r.nonce),gas:hex(r.gasLimit),gasPrice:hex(r.gasPrice)};
 }
 function consent(q,fresh,now=Date.now()){
  need(q.expiresAt>now&&q.createdAt<=now&&q.expiresAt-q.createdAt<=90000,'转账核验已过期，请重新核验网络费。');
  need(same(q.account,fresh.account)&&JSON.stringify(q.input)===JSON.stringify(fresh.input)&&q.request.nonce===fresh.request.nonce,'收款地址、数量或钱包交易序号已变化，请重新核验。');
  need(BigInt(fresh.request.gasLimit)*BigInt(fresh.request.gasPrice)<=BigInt(q.request.gasLimit)*BigInt(q.request.gasPrice),'网络费已上涨，请重新核验后确认。');
 }
 function current(a,b){need(a.wallet===b.wallet&&same(a.account,b.account)&&a.walletVersion===b.walletVersion&&a.chain===56&&b.chain===56,'钱包或网络已变化，请重新核对转账。');}
 async function submit(q,c){
  const{storage,lock,clock=Date.now}=c;need(typeof lock==='function','浏览器缺少并发钱包保护，请使用已更新的浏览器。');request(q,c.E);current(c,c.current());
  return lock('pinhaokuang-h-wallet-'+c.account.toLowerCase(),async()=>{
   current(c,c.current());need(!c.current().hasOldPending&&!outstanding(storage,c.account),'本钱包有原操作待核验，请先查看原交易；不会重复转账。');
   const fresh=await prepare(q.input,c);consent(q,fresh,clock());current(c,c.current());need(!c.current().hasOldPending&&!outstanding(storage,c.account),'本钱包有原操作待核验。');const k=key(c.account),record={schema:'h-direct-transfer-operation-v1',account:q.account,prepared:fresh,phase:'wallet-intent',createdAt:clock()};save(storage,k,record);
   let txHash;try{txHash=await c.wallet.request({method:'eth_sendTransaction',params:[request(fresh,c.E)]});}catch(e){record.phase=Number(e.code)===4001?'wallet-rejected':'unknown';save(storage,k,record);throw Error(record.phase==='wallet-rejected'?'已取消钱包确认，没有继续转账。':'钱包返回结果不明，原记录已保留；正在只读核验，不会重发。');}
   record.phase=hash(txHash)?'pending':'unknown';if(hash(txHash))record.hash=txHash;save(storage,k,record);return record;
  });
 }
 async function verify(record,txHash,c){
  request(record.prepared,c.E);need(same(record.account,c.account)&&same(record.account,record.prepared.account)&&hash(txHash),'原交易身份或哈希无效。');await identity(c);
  const[tx,r,head]=await Promise.all([rpc(c.wallet,'eth_getTransactionByHash',[txHash]),rpc(c.wallet,'eth_getTransactionReceipt',[txHash]),rpc(c.wallet,'eth_blockNumber',[])]);
  if(!tx)return{confirmed:false,confirmations:0,hash:txHash,located:false};const q=record.prepared,want=q.request;
  need(same(tx.hash,txHash)&&BigInt(tx.chainId)===56n&&same(tx.from,record.account)&&Number(BigInt(tx.nonce))===want.nonce,'交易不属于本钱包的原转账序号。');
  if(!r)return{confirmed:false,confirmations:0,hash:txHash,located:true};need(same(r.transactionHash,txHash),'原交易回执不一致。');
  need(same(tx.blockHash,r.blockHash)&&BigInt(tx.blockNumber)===BigInt(r.blockNumber)&&hash(r.blockHash),'原交易区块身份不一致。');const b=await rpc(c.wallet,'eth_getBlockByNumber',[r.blockNumber,false]);need(same(b?.hash,r.blockHash),'原交易回执发生区块变化，继续保留记录。');
  const confirmations=Number(BigInt(head)-BigInt(r.blockNumber)+1n);if(confirmations<P.confirmations)return{confirmed:false,confirmations:Math.max(0,confirmations),hash:txHash,located:true};
  need(['0x0','0x1'].includes(r.status),'原交易状态未知。');const matched=same(tx.to,P.H)&&BigInt(tx.value)===0n&&same(tx.input||tx.data,want.data);let delivered=false;
  if(matched&&r.status==='0x1'){
   const i=new c.E.Interface(ABI),logs=r.logs.filter(l=>same(l.address,P.H)&&!l.removed).map(l=>{try{return i.parseLog(l);}catch{return null;}});
   delivered=logs.filter(l=>l?.name==='Transfer'&&same(l.args[0],record.account)&&same(l.args[1],q.input.recipient)&&l.args[2]===BigInt(q.input.quantity)).length===1;
  }
  await identity(c);return{confirmed:true,confirmations,hash:txHash,account:record.account,nonce:want.nonce,blockHash:r.blockHash,status:Number(BigInt(r.status)),success:delivered,outcome:!matched?'replaced':r.status==='0x0'?'reverted':delivered?'transferred':'unproved',recipient:q.input.recipient,quantity:q.input.quantity};
 }
 function complete(storage,original,proof){
  const record=JSON.parse(original),k=key(record.account);need(storage.getItem(k)===original,'原转账记录已变化，请重新核验。');need(proof.confirmed&&same(proof.account,record.account)&&proof.nonce===record.prepared.request.nonce&&hash(proof.hash),'原转账尚未完成核验。');
  save(storage,k+':last',{...record,hash:proof.hash,proof});storage.removeItem(k);
 }
 async function discover(record,c){
  request(record.prepared,c.E);await identity(c);const end=BigInt(await rpc(c.wallet,'eth_blockNumber',[])),start=BigInt(record.prepared.block),lower=end-15n>start?end-15n:start;
  for(let n=end;n>=lower;n--){const b=await rpc(c.wallet,'eth_getBlockByNumber',[hex(n),true]);for(const tx of b?.transactions||[])if(typeof tx==='object'&&same(tx.from,record.account)&&Number(BigInt(tx.nonce))===record.prepared.request.nonce&&hash(tx.hash))return tx.hash;}
  return null;
 }
 const api={P,KEY,ABI,key,pending,active,outstanding,read,save,amount,normalize,fraction,snapshot,prepare,request,consent,current,submit,verify,complete,discover,same,hash};if(typeof module==='object'&&module.exports)module.exports=api;else root.HashpoolTransferCore=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
