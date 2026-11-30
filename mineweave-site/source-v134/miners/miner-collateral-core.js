(function(g){
 'use strict';
 // Shared unsigned intent builder. The browser repeats the reads through its own wallet.
 const P=Object.freeze({chain:56,artifactHash:'bfe5ac370a1bb73f564a705e239122c19cf56918b1027c962b6002dbd8730280',planHash:'0x5df62e9f955ce6f5ad4021dd81189ccde61165adc679006432246da48b547c70',adapter:'0x27FAA351164Ea2BE5Ee1c3124C4EFdBb995c5875',root:'0x9F58375CE8Cc3C16bB941238113ffcf5176c9b14',rootHash:'0x9c9ce9e7e498a8c0237f16999a0994515d0f241632a2db9075fb1370c5c03234',adapterHash:'0x28aa11d06aa429c075f511abd3fa0f8d37649673f2a0f1af567a7088eed84b86',source:'0x2FE39379441B5856870e7CCb7624415dcE5f838B',sourceHash:'0xec1fe469fbc9dff58bae2d7a902e8b9b3bbb3f1fb222d8b366570444ffbf08b7',ledger:'0xc52b3180EE65190B1A887C3E7dc1b7ee8087804f',tapeOut:'0xb1024b89886B9a34Aa4ff5F31C411D708b20a14C',behemoth:'0x1F5Cb4aeaE1807Bf60c3b9C0D8aDBCC14e91f12C',BEM:'0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a',USDT:'0x55d398326f99059fF775485246999027B3197955',mining:'0x7E2E0DC66a3bD9103E69b766afA62d9f7b697b46',implementation:'0xa3DBe873DA37cD4e4a13c7cEf23a7dB6Ca60f898',implementationHash:'0x63b1124d3448fdeb28b163c52142e15a7a464d7ae7d817e51f6c242b62424479',slot:'0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc'});
 const erc20=['function balanceOf(address) view returns(uint256)','function allowance(address,address) view returns(uint256)','function approve(address,uint256) returns(bool)','event Approval(address indexed owner,address indexed spender,uint256 value)','event Transfer(address indexed from,address indexed to,uint256 value)'];
 const nft=['function ownerOf(uint256) view returns(address)','function getApproved(uint256) view returns(address)','function isApprovedForAll(address,address) view returns(bool)','function approve(address,uint256)','event Approval(address indexed owner,address indexed approved,uint256 indexed tokenId)','event Transfer(address indexed from,address indexed to,uint256 indexed tokenId)'];
 const shares=['function balanceOf(address,uint256) view returns(uint256)','function isApprovedForAll(address,address) view returns(bool)','function setApprovalForAll(address,bool)','event ApprovalForAll(address indexed account,address indexed operator,bool approved)','event TransferSingle(address indexed operator,address indexed from,address indexed to,uint256 id,uint256 value)'];
 const methods=Object.freeze({requestLoan:'request',createOffer:'createLendOffer',fundLoan:'fund',takeOffer:'takeOffer',cancelRequest:'cancelRequest',cancelOffer:'cancelOffer',repay:'repay',renew:'renew',withdrawCollateral:'withdrawCollateral',foreclose:'foreclose',claimCollateralIncome:'claimIncome',withdrawFundingExcess:'withdrawFundingExcess',withdrawLending:'withdrawProceeds'});
 const same=(a,b)=>String(a).toLowerCase()===String(b).toLowerCase(),ok=(v,m)=>{if(!v)throw Error(m);},uint=(v,positive=false)=>{ok(typeof v==='string'&&/^(0|[1-9][0-9]*)$/.test(v)&&v.length<=78,'MC_INTEGER_REQUIRED');const n=BigInt(v);ok(n<(1n<<256n)&&(!positive||n>0n),'MC_INTEGER_RANGE');return n;};
 const plain=v=>JSON.parse(JSON.stringify(v,(_,x)=>typeof x==='bigint'?String(x):x));
 // Optional identity display only: quantity always comes from the signed terms.
 // A slow name lookup must not block the underlying verified collateral action.
 const seriesAbi=['function seriesInfo(uint256) view returns(address collection,uint256 tokenId,uint256 total,address creator,bool redeemed)'];
 async function shareRows(t,c,set=setTimeout,clear=clearTimeout){
  const fallback=[{label:'抵押物',value:'矿机份额 '+t.quantity+' 份（底层矿机暂未读到）'},{label:'份额明细',value:'本次 '+t.quantity+' 份，矿机名称与整机总份数待核验'}];if(!same(t.collection,P.ledger))return fallback;let timer;
  try{return await Promise.race([(async()=>{const s=await new c.E.Contract(P.ledger,seriesAbi,c.provider).seriesInfo(t.tokenId,c.blockTag==null?{}:{blockTag:c.blockTag}),name=same(s.collection,P.tapeOut)?'TapeOut':same(s.collection,P.behemoth)?'Behemoth':null;ok(name&&BigInt(s.tokenId)>0n&&BigInt(s.total)>=BigInt(t.quantity)&&BigInt(t.quantity)>0n,'MC_SHARE_LABEL_UNAVAILABLE');return[{label:'抵押物',value:name+' #'+s.tokenId+' · 矿机份额 '+t.quantity+' 份'},{label:'份额明细',value:name+' #'+s.tokenId+' · 本次 '+t.quantity+' 份 / 整机共 '+s.total+' 份'}];})(),new Promise(resolve=>{timer=set(()=>resolve(fallback),2500);})]);}catch{return fallback;}finally{clear(timer);}
 }
 function runtime(a,values,E){let s=a.runtimeBytecode.slice(2);for(const[id,refs]of Object.entries(a.immutableReferences)){const name=a.immutableBindings[id]?.name;ok(Object.hasOwn(values,name),'MC_UNKNOWN_IMMUTABLE');const word=E.zeroPadValue(values[name],32).slice(2);for(const r of refs){ok(r.length===32,'MC_IMMUTABLE_LENGTH');s=s.slice(0,r.start*2)+word+s.slice((r.start+r.length)*2);}}return'0x'+s;}
 async function artifacts(bytes,E){const b=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes),hash=Array.from(new Uint8Array(await g.crypto.subtle.digest('SHA-256',b))).map(x=>x.toString(16).padStart(2,'0')).join('');ok(hash===P.artifactHash,'MC_ARTIFACT_CHANGED');return JSON.parse(new TextDecoder().decode(b));}
 async function bindings(c){const{provider:p,E,artifacts:a}=c;ok(BigInt(await p.send('eth_chainId',[]))===56n,'MC_BSC_ONLY');for(const[address,hash]of[[P.root,P.rootHash],[P.adapter,P.adapterHash],[P.source,P.sourceHash]])ok(E.keccak256(await p.getCode(address))===hash,'MC_RUNTIME_CHANGED');const word=await p.getStorage(P.mining,P.slot);ok(same('0x'+word.slice(-40),P.implementation)&&E.keccak256(await p.getCode(P.implementation))===P.implementationHash,'MC_MINING_IMPLEMENTATION_CHANGED');for(const[name,nonce,values]of[['MinerLoanVault',1,{parent:P.root,adapter:P.adapter,bem:P.BEM}],['MinerLoanFundingVault',2,{parent:P.root}]])ok(await p.getCode(E.getCreateAddress({from:P.root,nonce}))===runtime(a[name],values,E),'MC_CHILD_RUNTIME_CHANGED');}
 function contracts(c){const{E,provider:p,artifacts:a}=c;return{root:new E.Contract(P.root,a.MinerCollateralLending.abi,p),adapter:new E.Contract(P.adapter,a.BscMinerCollateralAdapter.abi,p)};}
 async function design(input,c,{guards=true,approvals=true}={}){
  ok(input&&input.module==='miner'&&Object.hasOwn(methods,input.action),'MC_ACTION_REQUIRED');ok(!['to','data','spender','recipient','chainId','value','nonce','gasPrice'].some(k=>Object.hasOwn(input,k)),'MC_ARBITRARY_TRANSACTION_DENIED');
  const{E,provider:p,artifacts:a}=c,account=E.getAddress(input.account),{root,adapter}=contracts(c),tag=c.blockTag==null?{}:{blockTag:c.blockTag},now=BigInt(c.now),act=input.action,rows=[];
  let target=root,method=methods[act],args=[],approval=null,need20=null,assetTerms=null,related=null;
  const row=(label,value)=>rows.push({label,value:String(value)}),guard=(x,m)=>{if(guards)ok(x,m);},mine=x=>guard(same(x,account),'MC_ORDER_OWNER_ONLY');
  const getId=()=>uint(input.id,true),token=key=>{ok(['USDT','BEM'].includes(key),'MC_LOAN_CURRENCY');return P[key];};
  if(act==='requestLoan'||act==='createOffer'){
   const kind=input.collateral==='MINER'?0:input.collateral==='SHARES'?1:-1;ok(kind>=0,'MC_COLLATERAL_REQUIRED');const collection=kind===1?P.ledger:input.collection==='tapeOut'?P.tapeOut:input.collection==='behemoth'?P.behemoth:null;ok(collection,'MC_OFFICIAL_COLLECTION_ONLY');
   const tokenId=uint(input.tokenId,true),quantity=uint(input.quantity,true),principal=uint(input.principal,true),repayment=uint(input.repayment,true),duration=uint(input.duration,true),offerExpiry=uint(input.expiry,true);
   ok((kind===1?quantity<=20n:quantity===1n)&&repayment>=principal&&duration<=31536000n&&typeof input.renewal==='boolean','MC_TERMS_INVALID');guard(offerExpiry>now&&offerExpiry<=now+7776000n,'MC_OFFER_EXPIRY');ok(!input.renewal||repayment<=((1n<<256n)-1n)-(repayment-principal),'MC_RENEWAL_OVERFLOW');
   const assetHash=await adapter.inspect(kind,collection,tokenId,quantity,tag);ok(assetHash!==E.ZeroHash,'MC_ASSET_UNAVAILABLE');assetTerms={kind,collection,tokenId,quantity,assetHash,loanToken:token(input.asset),principal,repayment,duration,offerExpiry,allowRenewal:input.renewal};args=[assetTerms];
   if(act==='createOffer')need20={address:assetTerms.loanToken,amount:principal};
   row('借款本金',E.formatUnits(principal,input.asset==='BEM'?8:18)+' '+input.asset);row('一期到期应还（提前还款相同）',E.formatUnits(repayment,input.asset==='BEM'?8:18)+' '+input.asset);row('周期',duration+' 秒');row('续期',input.renewal?'借款人可按原周期续一次，另加一期原利息，不利滚利':'不允许');
  }else if(act==='withdrawLending'){
   const address=token(input.asset),amount=await root.proceeds(account,address,tag);guard(amount>0n,'MC_NO_PROCEEDS');args=[address];row('提取本人借贷到账款',E.formatUnits(amount,input.asset==='BEM'?8:18)+' '+input.asset);
  }else if(['takeOffer','cancelOffer','withdrawFundingExcess'].includes(act)){
   const id=getId(),o=await root.offer(id,tag);ok(o.status>0n,'MC_UNKNOWN_OFFER');related=o;args=[id];
   if(act==='takeOffer'){guard(o.status===1n&&!same(o.lender,account)&&o.terms.offerExpiry>=now,'MC_OFFER_UNAVAILABLE');assetTerms=o.terms;args.push(o.termsHash);}
   else{mine(o.lender);guard(act==='cancelOffer'?o.status===1n:o.status!==1n,'MC_OFFER_STATUS');}
  }else{
   const id=getId(),l=await root.loan(id,tag);ok(l.status>0n,'MC_UNKNOWN_LOAN');related=l;const t=l.terms;args=[id];
   if(act==='fundLoan'){guard(l.status===1n&&!same(l.borrower,account)&&t.offerExpiry>=now,'MC_REQUEST_UNAVAILABLE');args.push(l.termsHash);need20={address:t.loanToken,amount:t.principal};}
   else if(act==='foreclose'){mine(l.lender);guard(l.status===2n&&now>=l.dueAt+259200n,'MC_GRACE_NOT_FINISHED');}
   else{mine(l.borrower);
    if(act==='cancelRequest')guard(l.status===1n,'MC_REQUEST_STATUS');
    else if(act==='repay'){guard(l.status===2n&&now<l.dueAt+259200n,'MC_NOT_REPAYABLE');args.push(l.repayment);need20={address:t.loanToken,amount:l.repayment};}
    else if(act==='renew'){guard(l.status===2n&&t.allowRenewal&&!l.renewed,'MC_RENEWAL_UNAVAILABLE');args.push(l.originalDueAt+t.duration,t.repayment+(t.repayment-t.principal));row('新到期日',new Date(Number(args[1])*1000).toISOString());row('续期后应还',E.formatUnits(args[2],same(t.loanToken,P.BEM)?8:18)+(same(t.loanToken,P.BEM)?' BEM':' USDT'));}
    else if(act==='withdrawCollateral')guard(l.status===3n,'MC_REPAY_FIRST');
    else if(act==='claimCollateralIncome'){
     const impl=E.getCreateAddress({from:P.root,nonce:1}),clone='0x363d3d373d3d3d363d73'+impl.slice(2).toLowerCase()+'5af43d82803e903d91602b57fd5bf3';ok((await p.getCode(l.vault)).toLowerCase()===clone,'MC_UNKNOWN_VAULT');target=new E.Contract(l.vault,a.MinerLoanVault.abi,p);args=[];row('BEM 收益接收人',l.borrower);row('收益口径','仅实际归集到抵押金库、归属于借款人的 BEM；零到账不记为收益成功');
    }
   }
   row('订单完整应还',E.formatUnits(l.repayment,same(t.loanToken,P.BEM)?8:18)+(same(t.loanToken,P.BEM)?' BEM':' USDT'));
  }
  const t=assetTerms||related?.terms;if(t){if(Number(t.kind)===1)rows.push(...await shareRows(t,c));else row('抵押物',(same(t.collection,P.behemoth)?'Behemoth':'TapeOut')+' #'+t.tokenId);row('资产核验摘要',t.assetHash);row('本金 / 一期应还',E.formatUnits(t.principal,same(t.loanToken,P.BEM)?8:18)+' / '+E.formatUnits(t.repayment,same(t.loanToken,P.BEM)?8:18)+(same(t.loanToken,P.BEM)?' BEM':' USDT'));row('原周期 / 续期',t.duration+' 秒 / '+(t.allowRenewal?'仅预授权续原周期一次，增加一期原利息':'不允许'));row('挂单截止',new Date(Number(t.offerExpiry)*1000).toISOString());}if(related){if(related.borrower)row('借款人',related.borrower);row('出借人',related.lender);if(related.dueAt>0n)row('当前到期日',new Date(Number(related.dueAt)*1000).toISOString());}
  if(approvals&&assetTerms&&(act==='requestLoan'||act==='takeOffer')){
   const t=assetTerms;ok(await adapter.inspect(t.kind,t.collection,t.tokenId,t.quantity,tag)===t.assetHash,'MC_ASSET_CHANGED');
   if(Number(t.kind)===0){const n=new E.Contract(t.collection,nft,p);guard(same(await n.ownerOf(t.tokenId,tag),account),'MC_NFT_OWNER_ONLY');if(!same(await n.getApproved(t.tokenId,tag),P.root)&&!await n.isApprovedForAll(account,P.root,tag))approval={target:n,method:'approve',args:[P.root,t.tokenId],description:'仅授权这一台矿机 NFT 给固定矿机借贷合约。'};}
   else{const n=new E.Contract(P.ledger,shares,p);guard(await n.balanceOf(account,t.tokenId,tag)>=t.quantity,'MC_SHARE_BALANCE_LOW');if(!await n.isApprovedForAll(account,P.root,tag))approval={target:n,method:'setApprovalForAll',args:[P.root,true],description:'旧 ERC1155 只能授予固定借贷合约全系列操作权限，不是只授权本次份数；可在钱包随时撤销。'};}
  }
  if(need20&&approvals){ok([P.BEM,P.USDT].some(x=>same(x,need20.address)),'MC_UNKNOWN_TOKEN');const n=new E.Contract(need20.address,erc20,p),balance=await n.balanceOf(account,tag),allowance=await n.allowance(account,P.root,tag);guard(balance>=need20.amount,'MC_TOKEN_BALANCE_LOW');if(allowance<need20.amount)approval={target:n,method:'approve',args:[P.root,allowance>0n?0n:need20.amount],description:allowance>0n?'先归零原非零额度，核验后另行核对本次有限授权。':'只授权本笔所需额度，不使用无限授权。'};}
  const execute={to:target.target,data:target.interface.encodeFunctionData(method,args),value:'0',method};
  if(approval){target=approval.target;method=approval.method;args=approval.args;row('本笔只授权',approval.description);row('授权给固定合约',P.root);row('本笔授权范围',method==='setApprovalForAll'?'矿机份额全系列操作权限':need20?E.formatUnits(args[1],same(target.target,P.BEM)?8:18)+(same(target.target,P.BEM)?' BEM':' USDT'):'NFT #'+args[1]);}
  row('规则','不按价格爆仓；提前还款付完整当期本息；逾期满 3 天交割；抵押期间实际 BEM 收益归借款人。');row('平台借贷费','0，网络 Gas 另计');
  return plain({stage:approval?'approval':'execute',method,request:{from:account,to:target.target,data:target.interface.encodeFunctionData(method,args),value:'0',chainId:56},rows,execute,terms:t||null,related:related||null,need20,account});
 }
 async function validate(q,c,{historical=false}={}){
  ok(q?.schema==='miner-collateral-prepared-v1'&&q.planHash===P.planHash&&q.artifactHash===P.artifactHash,'MC_PREPARED_IDENTITY');ok(q.input?.module==='miner'&&q.action===q.input.action&&same(q.account,q.input.account),'MC_INPUT_IDENTITY');ok(same(q.account,c.account||q.account),'MC_ACCOUNT_CHANGED');
  if(!historical)ok(Number.isSafeInteger(q.expiresAt)&&q.expiresAt>c.now&&q.expiresAt<=c.now+300,'MC_REVIEW_EXPIRED');
  const r=q.request;ok(r?.chainId===56&&same(r.from,q.account)&&r.value==='0'&&Number.isSafeInteger(r.nonce)&&r.nonce>=0,'MC_REQUEST_INVALID');ok(uint(r.gasLimit,true)<=20000000n&&uint(r.gasPrice,true)<100000000000n,'MC_GAS_INVALID');
  await bindings(c);
  if(!historical){const expected=await design(q.input,c);ok(expected.stage===q.stage&&expected.method===q.method&&same(expected.request.to,r.to)&&expected.request.data===r.data,'MC_CALLDATA_CHANGED');return[...expected.rows,{label:'网络 / 签名钱包',value:'BSC 主网 / '+q.account},{label:'调用合约',value:r.to},{label:'真实方法',value:expected.method},{label:'钱包 nonce',value:String(r.nonce)},{label:'最大网络费（预留上限）',value:c.E.formatEther(BigInt(r.gasLimit)*BigInt(r.gasPrice))+' BNB'},{label:'参数 · 完整调用数据',value:r.data}];}
  // Receipt verification is state-tolerant, but never caller-selected target/method/amount.
  const expected=await design(q.input,c,{guards:false,approvals:false});
  if(q.stage==='execute')ok(q.method===methods[q.action]&&same(expected.request.to,r.to)&&expected.request.data===r.data,'MC_ORIGINAL_CALL_CHANGED');
  else{
   ok(q.stage==='approval','MC_STAGE');let iface,amount,method;
   if(expected.need20){iface=new c.E.Interface(erc20);amount=BigInt(expected.need20.amount);method='approve';ok(same(r.to,expected.need20.address),'MC_APPROVAL_TOKEN');}
   else{const t=expected.terms;ok(t&&['requestLoan','takeOffer'].includes(q.action),'MC_APPROVAL_SCOPE');method=Number(t.kind)===0?'approve':'setApprovalForAll';iface=new c.E.Interface(Number(t.kind)===0?nft:shares);amount=Number(t.kind)===0?BigInt(t.tokenId):true;ok(same(r.to,t.collection),'MC_APPROVAL_TOKEN');}
   const d=iface.parseTransaction({data:r.data});ok(d?.name===method&&same(d.args[0],P.root)&&iface.encodeFunctionData(method,[...d.args])===r.data,'MC_APPROVAL_CHANGED');ok(d.args[1]===amount||(expected.need20&&d.args[1]===0n),'MC_APPROVAL_AMOUNT');
  }
  return expected.rows;
 }
 const api={P,erc20,nft,shares,methods,same,ok,uint,plain,artifacts,bindings,contracts,design,validate,runtime,shareRows,seriesAbi};if(typeof module==='object'&&module.exports)module.exports=api;else g.MinerCollateralCore=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
