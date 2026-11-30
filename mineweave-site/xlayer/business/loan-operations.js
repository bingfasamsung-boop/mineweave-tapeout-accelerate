(function(root){
  'use strict';
  const {rows,names,abi}=root.MineWeaveLoanCatalog;
  const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
  function ensure(condition,message){if(!condition)throw Error(message);}
  const vaultAbi=['function parent() view returns(address)','function lending() view returns(address)','function borrower() view returns(address)',
    'function lender() view returns(address)','function token() view returns(address)','function collectFmmFarmFab() returns(uint256)',
    'function collateral() view returns(address)','function claimIncome() returns(uint256)'];
  async function resolveVault(plan,{E,read,rawRead,codeAt,contract}){
    const v=plan.vault;
    ensure(v&&E.isAddress(v.address)&&!equal(v.address,E.ZeroAddress),'未查到这笔业务的独立资金库。');
    const implementation=E.getAddress(await read(plan.target,v.implGetter));
    const expected='0x363d3d373d3d3d363d73'+implementation.slice(2)+'5af43d82803e903d91602b57fd5bf3';
    ensure(equal(await codeAt(v.address),expected),'资金库与该市场的登记版本不一致。');
    const iface=new E.Interface(vaultAbi);
    const [parent,beneficiary]=await Promise.all([
      rawRead(v.address,iface,v.parentGetter||(plan.target==='hLending'?'lending':'parent')),rawRead(v.address,iface,v.beneficiaryGetter)]);
    ensure(equal(parent,contract(plan.target))&&equal(beneficiary,v.beneficiary),'资金库归属已变化。');
    if(v.token)ensure(equal(await rawRead(v.address,iface,v.tokenGetter||'token'),v.token),'资金库币种不一致。');
    return {to:E.getAddress(v.address),data:iface.encodeFunctionData(plan.method,plan.args)};
  }
  async function build(ctx,action,input,anchor){
    const {E,read,contract,account,family}=ctx;
    const {fixed,collections}=root.MineWeaveBusinessOperations;
    const [flow,op]=action.id.split('.');
    ensure((flow==='rights'||flow==='hloan')&&['fab','rig'].includes(family),'请选择有效借贷市场。');
    const miner=flow==='rights',target=miner?'minerLending':'hLending';
    const checks=[],summary=[],plan={target,checks,summary,args:[],value:0n};
    const note=(label,value)=>summary.push({label,value:String(value)});
    const supported=family==='fab'?['USD₮0','FAB','FMM']:['USD₮0','BEM'];
    const id=BigInt(input.id||0),isOffer=['take','cancelOffer','fundingIncome'].includes(op);
    const fmt=(symbol,amount)=>E.formatUnits(amount,symbol==='H'?18:fixed[symbol][1])+' '+(symbol==='BEM'?'X-BEM':symbol);
    const check20=(symbol,n)=>checks.push({type:'erc20',symbol,token:symbol==='H'?contract('hashpool'):fixed[symbol][0],spender:contract(target),amount:n});
    const use=(method,args=[])=>Object.assign(plan,{method,args});
    function debtSymbol(a){
      const s=supported.find(symbol=>equal(a,fixed[symbol][0]));
      ensure(s,'该借贷系列不支持此币种。');return s;
    }
    function describe(t,repayment){
      const symbol=debtSymbol(t.loanToken);
      if(miner){
        const isWhole=BigInt(t.kind)===0n;
        ensure((isWhole || BigInt(t.kind)===1n)&&equal(t.collection,isWhole?collections[family]:contract('shares'))
          &&t.quantity>0n&&(isWhole?t.quantity===1n:t.quantity<=20n),'矿权系列或抵押数量不匹配。');
        note(isWhole?'整机编号':'份额系列',t.tokenId);note('抵押数量',String(t.quantity)+(isWhole?' 台':' 份'));
      }else{
        ensure(equal(t.collateralToken,contract('hashpool'))&&t.deliveryMode==0&&t.slippageBps==0,'该订单不属于本系列 H 直接交割市场。');
        note('抵押算力',fmt('H',t.collateralAmount));
      }
      note('本金',fmt(symbol,t.principal));note('到期还款总额',fmt(symbol,repayment??t.repayment));
      note('借款期限',String(t.duration/86400n)+' 天'+(t.duration%86400n?' '+String(t.duration%86400n)+' 秒':''));
      note('续期',t.allowRenewal?'可续一次，每期利息相同':'不续期');
      return symbol;
    }
    async function inspect(t){
      if(!miner){
        ensure(await read(target,'validPair',[t.collateralToken,t.loanToken]),'本市场不支持此借贷组合。');
        ensure(BigInt(await read('hashpool','lossEpoch'))===BigInt(t.expectedLossEpoch),'H 状态已变化，请重新约定本单。');
        return;
      }
      const proof=await read('minerLoanAdapter','inspect',[t.kind,t.collection,t.tokenId,t.quantity]);
      ensure(E.isHexString(proof,32)&&!equal(proof,E.ZeroHash)&&(!t.assetHash||equal(proof,t.assetHash)),'矿权已变化，请重新核对。');
      return proof;
    }
    function checkCollateral(t){
      if(!miner)return check20('H',t.collateralAmount);
      checks.push({type:t.kind==0?'erc721':'erc1155',token:t.collection,spender:contract(target),id:t.tokenId,amount:t.quantity});
    }
    if(op==='proceeds'){
      ensure(supported.includes(input.asset),'请选择本系列支持的借款币种。');
      const token=fixed[input.asset][0],amount=await read(target,'proceeds',[account,token]);
      ensure(amount>0n,'当前没有待领取款项。');note('本次可领取',fmt(input.asset,amount));
      return use('withdrawProceeds',miner?[token]:[token,account]);
    }
    if(op==='request'||op==='offer'){
      ensure(supported.includes(input.asset),'请选择本系列支持的借款币种。');
      const [loanToken,places]=fixed[input.asset],principal=E.parseUnits(String(input.principal),places),repayment=E.parseUnits(String(input.repayment),places);
      const duration=BigInt(input.period)*86400n,life=BigInt(input.days)*86400n;
      ensure(duration>0n&&duration<=365n*86400n&&life>0n&&life<=90n*86400n&&principal>0n&&repayment>=principal,'请核对本金、还款总额及期限。');
      const t={loanToken,principal,repayment,duration,offerExpiry:BigInt(anchor)+life,allowRenewal:input.renewal==='yes'};
      if(miner){
        ensure(['whole','shares'].includes(input.kind),'请选择抵押矿权类型。');
        const kind=input.kind==='whole'?0:1;
        Object.assign(t,{kind,collection:kind?contract('shares'):collections[family],tokenId:BigInt(input.tokenId),quantity:BigInt(input.units)});
        ensure(t.quantity>0n&&(kind?t.quantity<=20n:t.quantity===1n),'整机抵押数量为 1，份额数量最多为 20。');
        t.assetHash=await inspect(t);
      }else{
        Object.assign(t,{collateralToken:contract('hashpool'),collateralAmount:E.parseUnits(String(input.collateral),18),
          expectedLossEpoch:await read('hashpool','lossEpoch'),deliveryMode:0,slippageBps:0});
        ensure(t.collateralAmount>0n,'请输入抵押 H 数量。');
        ensure(await read(target,'validPair',[t.collateralToken,loanToken]),'所选市场暂未开放。');
      }
      describe(t);note('挂单截止',new Date(Number(t.offerExpiry)*1000).toISOString());
      if(op==='offer')check20(input.asset,principal);else checkCollateral(t);
      return use(op==='offer'?'createLendOffer':'request',[t]);
    }
    const item=await read(target,isOffer?'offer':'loan',[id]);
    ensure(item.status>0n,'未找到这笔订单。');note(isOffer?'出借单号':'借款单号',id);
    const t=item.terms,symbol=describe(t,isOffer?undefined:item.repayment);
    const isBorrower=equal(item.borrower,account),isLender=equal(item.lender,account);
    const open=status=>ensure(item.status===BigInt(status),'当前订单状态不支持此操作。');
    if(op==='fundingIncome'){
      ensure(isLender&&symbol==='FMM'&&family==='fab','请选择本人发布的 FMM 出借单。');
      plan.vault={address:item.vault,implGetter:'fundingImplementation',beneficiaryGetter:'lender',beneficiary:account,token:fixed.FMM[0]};
      note('收益到账钱包',account);return use('collectFmmFarmFab');
    }
    if(op==='income'){
      ensure(isBorrower,'收益属于这笔订单的原借款人。');
      plan.vault={address:item.vault,implGetter:'collateralImplementation',beneficiaryGetter:'borrower',beneficiary:account};
      note('收益到账钱包',account);return use('claimIncome');
    }
    if(op==='cancelOffer'){open(1);ensure(isLender,'只能撤回自己的出借单。');return use('cancelOffer',[id]);}
    if(op==='take'||op==='fund'){
      open(1);ensure((op==='take'?!isLender:!isBorrower)&&t.offerExpiry>BigInt(anchor),'请核对订单归属和有效期。');
      await inspect(t);
      if(op==='take')checkCollateral(t);else check20(symbol,t.principal);
      return use(op==='take'?'takeOffer':'fund',miner?[id,item.termsHash]:[id,item.termsHash,t.collateralAmount]);
    }
    if(op==='cancel'){open(1);ensure(isBorrower,'只能撤回自己的借款申请。');return use('cancelRequest',[id]);}
    if(op==='return'){open(3);ensure(isBorrower,'抵押物归原借款人。');return use('withdrawCollateral',[id]);}
    open(2);
    if(op==='foreclose'){
      ensure(isLender&&BigInt(anchor)>=await read(target,'foreclosureAt',[id]),'出借人可在宽限期结束后领取抵押物。');
      note('抵押物领取人',account);return use('foreclose',miner?[id]:[id,0n,0n]);
    }
    ensure(isBorrower,'请使用借款钱包操作。');
    if(op==='renew'){
      ensure(t.allowRenewal&&!item.renewed,'本单未约定续期或已续期。');
      const due=BigInt(item.originalDueAt)+t.duration,total=t.repayment+(t.repayment-t.principal);
      note('续期后到期总额',fmt(symbol,total));note('续期后到期日',new Date(Number(due)*1000).toISOString());return use('renew',[id,due,total]);
    }
    ensure(op==='repay','该操作暂未支持。');check20(symbol,item.repayment);return use('repay',[id,item.repayment]);
  }
  function bindings(family,fixed,collections){
    const reward=fixed[family==='fab'?'FAB':'BEM'][0],stable=fixed['USD₮0'][0],zero='0x0000000000000000000000000000000000000000';
    return {
      minerLoanAdapter:[['collection',collections[family]],['source','@adapter'],['ledger','@shares'],['bem',reward]],
      minerLending:[['adapter','@minerLoanAdapter'],['bem',reward],['usdt',stable]],
      hLending:[['h','@hashpool'],['bem',reward],['usdt',stable],['admissionOracle',zero],['riskOracle',zero],['swapAdapter',zero],['maximumBemPrincipal','0']]
    };
  }
  root.MineWeaveLoanOperations={rows,names,abi,bindings,build,resolveVault};
})(globalThis);
