(function(root){
 'use strict';
 const BEM='0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a',USDT='0x55d398326f99059fF775485246999027B3197955',LEDGER='0xc52b3180EE65190B1A887C3E7dc1b7ee8087804f',TAPE='0xb1024b89886B9a34Aa4ff5F31C411D708b20a14C',BEHEMOTH='0x1F5Cb4aeaE1807Bf60c3b9C0D8aDBCC14e91f12C';
 const same=(a,b)=>String(a).toLowerCase()===String(b).toLowerCase(),need=(x,s)=>{if(!x)throw Error(s);};
 const methods={depositNative:'depositNative',depositShares:'depositShares',redeemNative:'redeemNative',redeemShares:'redeemShares',list:'list',fill:'fill',cancelOrder:'cancel',withdrawMarket:'withdraw',claimEpochs:'claimEpochs',claimPrior:'claimPreEntryIncome',requestLoan:'request',createOffer:'createLendOffer',takeOffer:'takeOffer',fundLoan:'fund',cancelOffer:'cancelOffer',cancelRequest:'cancelRequest',repay:'repay',renew:'renew',addCollateral:'addCollateral',withdrawPartial:'withdrawPartialCollateral',withdrawCollateral:'withdrawCollateral',observeRisk:'observeRisk',priceDelivery:'executePriceDelivery',foreclose:'foreclose',withdrawLending:'withdrawProceeds',claimCollateralIncome:'claimHistoricalRewards',withdrawFundingExcess:'withdrawFundingExcess',topupRedeem:'buyAndRedeem'};
 const allowed={BscPooledH:['depositNative','depositShares','redeemNative','redeemShares','claimEpochs','claimPreEntryIncome'],HashrateMarket:['list','fill','cancel','withdraw'],PolicyP2PLending:['request','createLendOffer','takeOffer','fund','cancelOffer','cancelRequest','repay','renew','addCollateral','withdrawPartialCollateral','withdrawCollateral','observeRisk','executePriceDelivery','foreclose','withdrawProceeds','withdrawFundingExcess'],TopUpMinerRouter:['buyAndRedeem']};
 const erc20=['function approve(address spender,uint256 amount) returns(bool)'],nft=['function approve(address approved,uint256 tokenId)'],shares=['function setApprovalForAll(address operator,bool approved)'];
 function symbol(plan,a){return same(a,plan.addresses.BscPooledH)?'H':same(a,BEM)?'BEM':same(a,USDT)?'USDT':same(a,'0x0000000000000000000000000000000000000000')?'BNB':null;}
 function describe(plan,d,E,request,approval){
  const rows=[{label:'钱包',value:request.from},{label:'网络',value:'BSC 主网'},{label:'目标合约',value:request.to},{label:'调用',value:d.name},{label:'本笔 BNB 付款',value:E.formatEther(request.value)+' BNB（不含 Gas）'}];
  const add=(label,value)=>rows.push({label,value:String(value)}),amount=(key,v)=>E.formatUnits(v,key==='BEM'?8:18)+' '+key;
  if(approval){add('授权对象',d.args[0]);add('授权范围',approval==='ERC1155'?'ERC1155 全系列权限，非仅本次份数；仅授予固定 H 池':approval==='NFT'?'仅这一台 NFT：#'+d.args[1]:amount(approval,d.args[1]));add('本笔作用','仅授权，不自动继续交易');}
  else if(['request','createLendOffer'].includes(d.name)){const t=d.args[0],a=symbol(plan,t.loanToken),c=symbol(plan,t.collateralToken);add('抵押物',amount(c,t.collateralAmount));add('本金',amount(a,t.principal));add('一期到期总额',amount(a,t.repayment));add('一期完整利息',amount(a,t.repayment-t.principal));add('原周期',String(t.duration/86400n)+' 天');add('挂单截止',new Date(Number(t.offerExpiry)*1000).toLocaleString());add('续期',t.allowRenewal?'借款人可原周期续一次，再增加一期原利息，不利滚利':'不允许续期');add('交割',t.deliveryMode===0n?'全部剩余抵押物归出借人，债务结清':'实际卖出 BEM 换 USDT；全周期本息优先，余款至少 5 USDT 才全额返借款人');add('最大卖出滑点',Number(t.slippageBps)/100+'%');add('平台借贷费','0；网络 Gas 另计');}
  else if(d.name==='list'){const a=symbol(plan,d.args[0]);add('方向',d.args[1]?'挂买单（托管付款）':'挂卖单（H 留钱包至成交）');add('H 数量',amount('H',d.args[2]));add('每 H 单价',amount(a,d.args[3]));add('成交费','买方 0.5% + 卖方 0.5%；普通转账不收税');}
  else if(d.name==='fill')add('本次成交数量',amount('H',d.args[1]));
  else if(d.name==='depositNative'){add('整机 NFT',d.args[0]+' #'+d.args[1]);add('最低接收',amount('H',d.args[2]));add('入池前收益','归原持有人，不归之后买入者');}
  else if(d.name==='depositShares'){add('本次转换矿机份额',d.args[1]+' 份');add('最低接收',amount('H',d.args[2]));}
  else if(d.name==='redeemNative'){add('池内库存',d.args[0]);add('最多销毁',amount('H',d.args[2]));}
  else if(d.name==='redeemShares'){add('本次取回矿机份额',d.args[1]+' 份');add('最多销毁',amount('H',d.args[3]));}
  else if(d.name==='addCollateral'||d.name==='withdrawPartialCollateral'){add(d.name==='addCollateral'?'补充抵押 BEM':'取回抵押 BEM',amount('BEM',d.args[1]));if(d.name==='withdrawPartialCollateral')add('最低保留抵押价值',amount('USDT',d.args[2]));}
  else if(d.name==='buyAndRedeem'){const t=d.args[0];add('使用本人 H',amount('H',t.ownedH));add('整机所需 H 上限',amount('H',t.maxRequiredH));add('总付款最高限价',amount(symbol(plan,t.quoteAsset),t.maxQuote));add('原子交付','一笔完成：买齐并销毁 H、领取整机；失败全回滚');}
  // Decode calldata, not server summaries.
  const format=(v,p)=>p.baseType==='array'?'['+[...v].map(x=>format(x,p.arrayChildren)).join(', ')+']':p.baseType==='tuple'?p.components.map((x,i)=>x.name+': '+format(v[i],x)).join(' | '):String(v);
  for(let i=0;i<d.fragment.inputs.length;i++)add('参数 · '+(d.fragment.inputs[i].name||i),format(d.args[i],d.fragment.inputs[i]));
  add('nonce',request.nonce);add('最高网络费',E.formatEther(BigInt(request.gasLimit)*BigInt(request.gasPrice))+' BNB');return rows;
 }
 function validatePrepared(q,{plan,artifacts,account,input,E,now=Math.floor(Date.now()/1000)}){
  need(q?.schema==='h-production-prepared-v1'&&q.chainId===56&&q.planHash===plan.planHash&&q.artifactHash===plan.artifactHash,'H 冻结版本不一致');
  need(q.account&&same(q.account,account)&&same(q.request?.from,account)&&Number(q.request?.chainId)===56,'H 钱包或网络已变化');
  need(input&&q.action===input.action&&q.input?.action===input.action&&same(q.input.account,input.account),'H 原操作已变化');
  for(const [k,v]of Object.entries(input))if(k!=='deadline')need(JSON.stringify(q.input[k])===JSON.stringify(v),'H 填写参数已变化：'+k);
  need(Object.hasOwn(methods,q.action)&&['approval','execute'].includes(q.stage),'H 未知操作');
  need(Number.isSafeInteger(q.expiresAt)&&q.expiresAt>now&&q.expiresAt<=now+300,'H 报价已过期');
  const r=q.request;need(E.isAddress(r.to)&&Number.isSafeInteger(r.nonce)&&r.nonce>=0&&/^(0|[1-9]\d*)$/.test(r.value)&&BigInt(r.value)<(1n<<128n),'H 请求数量无效');
  for(const k of ['gasLimit','gasPrice'])need(/^[1-9]\d*$/.test(r[k]),'H 网络费未核验');need(BigInt(r.gasLimit)<=8000000n&&BigInt(r.gasPrice)<=25000000000n,'H 网络费超出网页保护上限');
  let iface,d,approval,dynamicVault=false;
  if(q.stage==='approval'){
   const approvalTarget={depositNative:'BscPooledH',depositShares:'BscPooledH',list:'HashrateMarket',fill:'HashrateMarket',requestLoan:'PolicyP2PLending',createOffer:'PolicyP2PLending',takeOffer:'PolicyP2PLending',fundLoan:'PolicyP2PLending',repay:'PolicyP2PLending',addCollateral:'PolicyP2PLending',topupRedeem:'TopUpMinerRouter'};
   need(Object.hasOwn(approvalTarget,q.action),'H 此操作不应请求代币授权');
   const spenders=['BscPooledH','HashrateMarket','PolicyP2PLending','TopUpMinerRouter'].map(n=>plan.addresses[n]);
   if([plan.addresses.BscPooledH,BEM,USDT].some(a=>same(a,r.to))){iface=new E.Interface(erc20);approval=symbol(plan,r.to);}
   else if([TAPE,BEHEMOTH].some(a=>same(a,r.to))){iface=new E.Interface(nft);approval='NFT';}
   else if(same(r.to,LEDGER)){iface=new E.Interface(shares);approval='ERC1155';}else need(false,'H 授权代币不在白名单');
   d=iface.parseTransaction({data:r.data});need(d&&spenders.some(a=>same(a,d.args[0]))&&BigInt(r.value)===0n,'H 授权对象错误');
   need(same(d.args[0],plan.addresses[approvalTarget[q.action]]),'H 授权对象与本次操作不一致');
   if(approval==='ERC1155')need(same(d.args[0],plan.addresses.BscPooledH)&&d.args[1]===true&&q.action==='depositShares','H 全系列授权范围错误');
   else if(approval==='NFT')need(q.action==='depositNative'&&same(r.to,input.collection==='tapeOut'?TAPE:input.collection==='behemoth'?BEHEMOTH:'')&&same(d.args[0],plan.addresses.BscPooledH)&&d.args[1]===BigInt(input.id),'H 整机授权范围错误');
   else need(d.args[1]<(1n<<128n),'H 禁止无限或异常大额度授权');
   if(!['NFT','ERC1155'].includes(approval)){
    const choices={list:input.side==='sell'?['H']:[input.asset],fill:['H','BEM'],requestLoan:[input.collateral],createOffer:[input.asset],takeOffer:['H','BEM'],fundLoan:['BEM','USDT'],repay:['BEM','USDT'],addCollateral:['BEM'],topupRedeem:['H','BEM']};need(choices[q.action]?.includes(approval),'H 授权币种与操作不一致');
    let maximum;
    if(q.action==='list')maximum=input.side==='sell'?BigInt(input.quantity):BigInt(input.quantity)*BigInt(input.price)/10n**18n+(BigInt(input.quantity)*BigInt(input.price)/10n**18n)/200n;
    if(['requestLoan','addCollateral'].includes(q.action))maximum=BigInt(input.quantity);
    if(q.action==='createOffer')maximum=BigInt(input.principal);
    if(q.action==='topupRedeem'&&approval==='BEM')maximum=BigInt(input.maximumQuote);
    if(maximum!==undefined)need(d.args[1]===0n||d.args[1]===maximum||q.action==='topupRedeem'&&d.args[1]<=maximum,'H 授权额度超过本次明确填写范围');
   }
  }else{
   const name=Object.keys(allowed).find(n=>same(plan.addresses[n],r.to));
   if(name){iface=new E.Interface(artifacts[name].abi);d=iface.parseTransaction({data:r.data});need(d&&allowed[name].includes(d.name)&&d.name===methods[q.action],'H 合约调用不在白名单');}
   else{need(q.action==='claimCollateralIncome','H 未知执行目标');iface=new E.Interface(artifacts.PolicyCollateralVault.abi);d=iface.parseTransaction({data:r.data});need(d?.name==='claimHistoricalRewards','H 未知抵押金库方法');dynamicVault=true;}
   need(BigInt(r.value)===0n||['list','fill','buyAndRedeem'].includes(d.name),'H 此操作不允许支付 BNB');
   for(const name of ['recipient']){const i=d.fragment.inputs.findIndex(p=>p.name===name);if(i>=0)need(same(d.args[i],account),'H 收款地址不是当前钱包');}
   const eq=(v,w)=>need(String(v)===String(w),'H 实际调用与填写数量或条款不一致');
   if(input.id&&d.fragment.inputs[0]?.type==='uint256')eq(d.args[0],input.id);
   if(d.name==='depositNative'){need(same(d.args[0],input.collection==='tapeOut'?TAPE:input.collection==='behemoth'?BEHEMOTH:''),'H 矿机来源已变化');eq(d.args[1],input.id);need(d.args[2]>0n,'H 最低接收量必须有效');}
   if(['depositShares','redeemShares','fill','addCollateral','withdrawPartialCollateral'].includes(d.name))eq(d.args[1],input.quantity);
   if(d.name==='list'){eq(symbol(plan,d.args[0]),input.asset);eq(d.args[1],input.side==='buy');eq(d.args[2],input.quantity);eq(d.args[3],input.price);eq(d.args[4],input.expiry);if(input.asset==='BNB'&&input.side==='buy'){const gross=BigInt(input.quantity)*BigInt(input.price)/10n**18n;eq(r.value,gross+gross/200n);}else eq(r.value,0);}
   if(['withdraw','withdrawProceeds'].includes(d.name))eq(symbol(plan,d.args[0]),input.asset);
   if(['claimEpochs','claimHistoricalRewards'].includes(d.name))eq([...d.args[0]].map(String).join(','),input.ids.join(','));
   if(['request','createLendOffer'].includes(d.name)){const t=d.args[0];eq(symbol(plan,t.collateralToken),input.collateral);eq(symbol(plan,t.loanToken),input.asset);for(const[k,v]of Object.entries({collateralAmount:input.quantity,principal:input.principal,repayment:input.repayment,duration:input.duration,offerExpiry:input.expiry,allowRenewal:input.renewal,deliveryMode:input.delivery==='usdt'?1:0,slippageBps:input.delivery==='usdt'?input.slippage:0}))eq(t[k],v);}
   if(d.name==='buyAndRedeem'){const t=d.args[0];eq(t.minerId,input.id);eq(symbol(plan,t.quoteAsset),input.asset);eq(t.maxQuote,input.maximumQuote);eq(d.args[1].length,input.fills.length);for(let i=0;i<input.fills.length;i++){eq(d.args[1][i].orderId,input.fills[i].id);eq(d.args[1][i].quantity,input.fills[i].quantity);}eq(t.deadline,q.expiresAt);}
   const deadlineIndex=d.fragment.inputs.findIndex(p=>p.name==='deadline');if(deadlineIndex>=0)eq(d.args[deadlineIndex],q.expiresAt);
  }
  need(d&&q.method===d.name&&same(iface.encodeFunctionData(d.name,[...d.args]),r.data),'H 调用数据不完整或含额外数据');
  return{decoded:d,dynamicVault,rows:describe(plan,d,E,r,approval)};
 }
 async function validateVault(q,{plan,artifacts,account,wallet,E}){
  const iface=new E.Interface(artifacts.PolicyP2PLending.abi),data=iface.encodeFunctionData('loan',[q.input.id]),raw=await wallet.request({method:'eth_call',params:[{to:plan.addresses.PolicyP2PLending,data},'latest']}),l=iface.decodeFunctionResult('loan',raw)[0];need(same(l.vault,q.request.to)&&same(l.borrower,account)&&same(l.terms.collateralToken,plan.addresses.BscPooledH),'H 抵押金库归属无法核验');
 }
 const shareReview=(q,c,set,clear)=>(root.HashpoolOwnedPicker||require('./hashpool-owned-picker.js')).shareReview(q,{...c,assets:{LEDGER,TAPE,BEHEMOTH}},set,clear);
 async function validateRelated(q,config){
  const{plan,artifacts,account,wallet,E}=config,a=plan.addresses;
  const call=async(name,method,args,address=a[name],abi=artifacts[name]?.abi)=>{const i=new E.Interface(abi),raw=await wallet.request({method:'eth_call',params:[{to:address,data:i.encodeFunctionData(method,args)},'latest']});return i.decodeFunctionResult(method,raw);};
  const allowanceCheck=(key,amount)=>{const i=new E.Interface(erc20),d=i.parseTransaction({data:q.request.data});need(same(q.request.to,key)&&d&&(d.args[1]===0n||d.args[1]===amount),'H 授权与原订单不一致');};
  let rows=[];
  if(q.stage==='approval'&&['requestLoan','createOffer'].includes(q.action)){
   const u=q.input,asset=k=>k==='H'?a.BscPooledH:k==='BEM'?BEM:USDT,t={collateralToken:asset(u.collateral),loanToken:asset(u.asset),collateralAmount:u.quantity,principal:u.principal,repayment:u.repayment,duration:u.duration,offerExpiry:u.expiry,expectedLossEpoch:0,allowRenewal:u.renewal,deliveryMode:u.delivery==='usdt'?1:0,slippageBps:u.delivery==='usdt'?u.slippage:0},i=new E.Interface(artifacts.PolicyP2PLending.abi),d=i.parseTransaction({data:i.encodeFunctionData('request',[t])});rows=describe(plan,d,E,{...q.request,value:'0'},null).filter(x=>!x.label.startsWith('参数')&&!['钱包','网络','目标合约','调用','本笔 BNB 付款','nonce','最高网络费'].includes(x.label));
  }
  if(['fundLoan','takeOffer','repay','renew','claimCollateralIncome','withdrawPartial','addCollateral','withdrawCollateral','foreclose','priceDelivery','cancelRequest'].includes(q.action)){
   const offer=q.action==='takeOffer',l=(await call('PolicyP2PLending',offer?'offer':'loan',[q.input.id]))[0],t=l.terms;
   const fake=new E.Interface(artifacts.PolicyP2PLending.abi),d=fake.parseTransaction({data:fake.encodeFunctionData('request',[t])});rows=describe(plan,d,E,{...q.request,value:'0'},null).filter(x=>!x.label.startsWith('参数')&&!['钱包','网络','目标合约','调用','本笔 BNB 付款','nonce','最高网络费'].includes(x.label));
   if(!offer){const collateral=symbol(plan,t.collateralToken),current=(await call('PolicyP2PLending','collateralNow',[q.input.id]))[0];for(const row of rows)if(row.label==='抵押物')row.label='原约定抵押物';rows.push({label:'当前剩余抵押物',value:E.formatUnits(current,collateral==='BEM'?8:18)+' '+collateral},{label:'当前整笔应还总额',value:E.formatUnits(l.repayment,symbol(plan,t.loanToken)==='BEM'?8:18)+' '+symbol(plan,t.loanToken)});}
   if(['repay','renew','claimCollateralIncome','withdrawPartial','addCollateral','withdrawCollateral','cancelRequest'].includes(q.action))need(same(l.borrower,account),'H 原借款人身份不一致');
   if(q.action==='foreclose')need(same(l.lender,account),'H 原出借人身份不一致');
   if(q.stage==='approval'){
    if(q.action==='fundLoan')allowanceCheck(t.loanToken,t.principal);
    if(q.action==='repay')allowanceCheck(t.loanToken,l.repayment);
    if(q.action==='takeOffer')allowanceCheck(t.collateralToken,t.collateralAmount);
   }else{
    const decoded=new E.Interface(artifacts.PolicyP2PLending.abi).parseTransaction({data:q.request.data});
    if(['fundLoan','takeOffer'].includes(q.action))need(same(decoded.args[1],l.termsHash),'H 原借贷条款已变化');
    if(q.action==='fundLoan')need(decoded.args[2]===(await call('PolicyP2PLending','collateralNow',[q.input.id]))[0],'H 最低抵押数量与链上不一致');
    if(q.action==='takeOffer')need(decoded.args[2]===t.collateralAmount,'H 抵押数量上限与原订单不一致');
    if(q.action==='repay')need(decoded.args[1]===l.repayment,'H 应还金额已变化');
    if(q.action==='renew'){need(!l.renewed&&t.allowRenewal&&decoded.args[1]===l.originalDueAt+t.duration&&decoded.args[2]===t.repayment+(t.repayment-t.principal),'H 续期条款不一致');const asset=symbol(plan,t.loanToken),dp=asset==='BEM'?8:18;rows.push({label:'续期后整笔应还',value:E.formatUnits(decoded.args[2],dp)+' '+asset},{label:'本次增加一期原利息',value:E.formatUnits(t.repayment-t.principal,dp)+' '+asset},{label:'续期后到期时间',value:new Date(Number(decoded.args[1])*1000).toLocaleString()},{label:'续期风险规则',value:'不重置风险计时，不保证新到期日尚未逾期；只能续这一次。'});}
   }
   if(q.action==='claimCollateralIncome')await validateVault(q,config);
  }
  if(q.action==='fill'){
   const o=await call('HashrateMarket','orders',[q.input.id]),v=await call('HashrateMarket','quote',[q.input.id,q.input.quantity]);
   if(q.stage==='approval')allowanceCheck(o.bid?a.BscPooledH:BEM,o.bid?BigInt(q.input.quantity):v.buyerPays);
   else{const d=new E.Interface(artifacts.HashrateMarket.abi).parseTransaction({data:q.request.data});need(d.args[2]===o.price&&d.args[3]===v.buyerPays&&d.args[4]===v.sellerReceives,'H 成交限价或费用已变化');need(BigInt(q.request.value)===(!o.bid&&symbol(plan,o.asset)==='BNB'?v.buyerPays:0n),'H BNB 成交付款不一致');}
   rows.push({label:'链上原挂单单价',value:E.formatUnits(o.price,symbol(plan,o.asset)==='BEM'?8:18)+' '+symbol(plan,o.asset)+'/H'},{label:'买方合计',value:E.formatUnits(v.buyerPays,symbol(plan,o.asset)==='BEM'?8:18)+' '+symbol(plan,o.asset)},{label:'卖方待提',value:E.formatUnits(v.sellerReceives,symbol(plan,o.asset)==='BEM'?8:18)+' '+symbol(plan,o.asset)});
  }
  if(q.action==='topupRedeem'){
   const inv=await call('TopUpMinerRouter','inventory',[q.input.id]);
   rows.push({label:'本次领取的整机 NFT',value:inv.collection+' #'+inv.tokenId},{label:'整机当前所需 H',value:E.formatUnits(inv.requiredH,18)+' H'});
   if(q.stage==='approval'){
    if(same(q.request.to,a.BscPooledH)){const balance=(await call('BscPooledH','balanceOf',[account]))[0];allowanceCheck(a.BscPooledH,balance<inv.requiredH?balance:inv.requiredH);}
    else{let cost=0n;for(const f of q.input.fills)cost+=(await call('HashrateMarket','quote',[f.id,f.quantity])).buyerPays;allowanceCheck(BEM,cost);}
   }else{const d=new E.Interface(artifacts.TopUpMinerRouter.abi).parseTransaction({data:q.request.data}),v=await call('TopUpMinerRouter','preview',[account,d.args[0],d.args[1]]);need(v.requiredH===inv.requiredH&&BigInt(q.request.value)===(symbol(plan,d.args[0].quoteAsset)==='BNB'?v.cost:0n),'H 补齐付款或库存已变化');}
  }
  if(['claimEpochs','claimPrior','claimCollateralIncome'].includes(q.action)){
   let balance=0n;
   if(q.action==='claimPrior')balance=(await call('BscPooledH','priorIncomeCredit',[account]))[0];
   else{const holder=q.action==='claimCollateralIncome'?q.request.to:account,values=await Promise.all(q.input.ids.map(id=>call('BscPooledH','epochClaimable',[holder,id])));for(const v of values)balance+=v[0];}
   rows.push({label:'本批链上实际可领',value:E.formatUnits(balance,8)+' BEM'});
  }
  if(['withdrawMarket','withdrawLending'].includes(q.action)){const name=q.action==='withdrawMarket'?'HashrateMarket':'PolicyP2PLending',address=q.input.asset==='BEM'?BEM:q.input.asset==='USDT'?USDT:E.ZeroAddress,balance=(await call(name,'proceeds',[account,address]))[0];rows.push({label:'本次提取已到账款',value:E.formatUnits(balance,q.input.asset==='BEM'?8:18)+' '+q.input.asset});}
  rows.push(...await shareReview(q,config));return rows;
 }
 const api={validatePrepared,validateVault,validateRelated,shareReview,methods,symbol,BEM,USDT,LEDGER,TAPE,BEHEMOTH};if(typeof module==='object'&&module.exports)module.exports=api;else root.HashpoolNextCore=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
