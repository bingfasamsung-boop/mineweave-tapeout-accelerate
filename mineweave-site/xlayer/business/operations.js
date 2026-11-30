(function(root) {
  'use strict';
  const fixed = {
    FAB:['0x72F349B1Eee7833B26f8C81a8410775A4e231ed2',8],
    FMM:['0x5fdcd2c722df3e42702a2de13384fe02c32ceeee',18],
    BEM:['0x60e62Efa9405d6873C5deaBD4E6CC91c25363952',8],
    'USD₮0':['0x779Ded0c9e1022225f8E0630b35a9b54bE713736',6],
    OKB:['0x0000000000000000000000000000000000000000',18]
  };
  const collections={fab:'0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6',rig:'0x9cfc959cd42B2e1d39a0d850c528210E818AE520'};
  const collateralMarkets={FAB:'lendingFab',FMM:'lendingFmm',BEM:'lendingBem'};
  const equal=(a,b)=>String(a).toLowerCase()===String(b).toLowerCase();
  function ensure(ok,message){if(!ok)throw Error(message);}
  function symbolOf(address) {
    const entry=Object.entries(fixed).find(([,v])=>equal(address,v[0]));
    ensure(entry,'订单的结算币种未核验。'); return entry[0];
  }
  async function tokenLoanLimit({E,read,rawRead,now},asset,amount){
    const market=collateralMarkets[asset], collateral=fixed[asset]?.[0], stable=fixed['USD₮0'][0];
    ensure(market&&amount>0n,'请填写抵押数量。');
    const [admission,risk,rate,cap,active,age,pair]=await Promise.all([
      read(market,'admissionOracle'),read(market,'riskOracle'),read(market,'INITIAL_BPS'),read(market,'maximumBemPrincipal'),read(market,'activeBemPrincipal'),read(market,'PRICE_MAX_AGE'),read(market,'validPair',[collateral,stable])]);
    ensure(pair&&rate===6000n&&cap>0n&&age>0n&&!equal(admission,E.ZeroAddress)&&!equal(risk,E.ZeroAddress)&&!equal(admission,risk),'抵押市场的估价配置暂未通过核验。');
    const remaining=active<cap?cap-active:0n;
    if(remaining===0n)return {maximum:0n,valuation:null,remaining};
    const iface=new E.Interface(['function bem() view returns(address)','function usdt() view returns(address)','function quote(uint256) view returns(uint256,uint64)']);
    const bindings=await Promise.all([admission,risk].map(async address=>{
      const [base,quote]=await Promise.all([rawRead(address,iface,'bem',[]),rawRead(address,iface,'usdt',[])]);
      return equal(base,collateral)&&equal(quote,stable);
    }));
    ensure(bindings.every(Boolean),'抵押估价币种与所选市场不符。');
    const [range,[price,asOf]]=await Promise.all([read(market,'riskValues',[amount]),rawRead(admission,iface,'quote',[amount])]);
    ensure(range[0]>0n&&price>0n&&asOf<=BigInt(now)&&BigInt(now)-asOf<=age,'抵押估价暂未更新，请稍后再试。');
    const valuation=range[0]<price?range[0]:price, limit=valuation*rate/10000n;
    return {maximum:limit<remaining?limit:remaining,valuation,remaining};
  }
  async function build(ctx, action, input, anchor) {
    const {E,read,contract,account,family,familyData}=ctx;
    const summary=[],checks=[];
    const note=(label,value)=>summary.push({label,value:String(value)});
    const name=action.id, asset=input.asset;
    const collection=collections[family], id=input.id===undefined ? 0n : BigInt(input.id);
    const unit=x=>fixed[x][1], token=x=>fixed[x][0];
    const fmt=(v,s)=>E.formatUnits(v,s==='H'?18:unit(s))+' '+s;
    const days=Number(input.days||7);
    const expires=BigInt(anchor+days*86400);
    const qty=()=>BigInt(input.quantity), decimal=(key,places)=>E.parseUnits(String(input[key]),places);
    const showAsset=(label,n,s)=>note(label,fmt(n,s));
    const erc20=(s,spender,n)=>checks.push({type:'erc20',symbol:s,token:s==='H'?contract('hashpool'):token(s),spender:contract(spender),amount:n});
    const approval721=key=>checks.push({type:'erc721',token:collection,spender:contract(key),id});
    const approval1155=(key,series,n)=>checks.push({type:'erc1155',token:contract('shares'),spender:contract(key),id:series,amount:n});
    let target,method,args=[],value=0n,vault;
    const call=(to,fn,parameters=[],amount=0n)=>{target=to;method=fn;args=parameters;value=amount;};
    const pay=(s,spender,n)=>{if(s==='OKB')return n;erc20(s,spender,n);return 0n;};
    const future=()=>{ensure(days>0&&days<=90,'请选择有效期。');note('有效期截止',new Date(Number(expires)*1000).toISOString());};
    const quoted=async assetAddress=>{
      const s=symbolOf(assetAddress);
      ensure((family==='fab'?['FAB','FMM','OKB']:['BEM','OKB']).includes(s),'该矿机系列不支持这种结算币。');
      return s;
    };
    async function bidFunding(s,market,amount){
      if(s!=='FMM')return pay(s,market,amount);
      ensure(familyData.fmmWalletBids===true&&await read(market,'fmmWalletBids'),'该市场的 FMM 钱包挂单尚待启用。');
      const prior=await read(market,'fmmReserved',[account]);erc20(s,market,prior+amount);
      note('扣款方式','FMM 留在钱包，成交时在已授权范围内扣款；撤单释放挂单预算。');
      showAsset('本单最高预算',amount,s);return 0n;
    }
    if(input.id!==undefined)note(action.fields.find(f=>f.key==='id').label,id);
    if(input.quantity!==undefined)note(action.fields.find(f=>f.key==='quantity').label,input.quantity);
    if(action.tab==='whole'){
      if(name==='whole.list'){
        future();const n=decimal('price',18);showAsset('挂牌价格',n,'OKB');approval721('whole');call('whole','list',[id,n,expires]);
      }else if(name==='whole.buy'){
        const q=await read('whole','listingView',[id]);ensure(q.valid&&equal(q.collection,collection),'这台矿机当前无法购买。');
        note('矿机编号',q.tokenId);showAsset('应付',q.price,'OKB');call('whole','buy',[id,q.price],q.price);
      }else if(name==='whole.withdraw'){
        showAsset('可领取',await read('whole','credit',[account]),'OKB');call('whole','withdrawCredit');
      }else{call('whole','cancel',[id]);}
    }else if(action.tab==='shares'){
      if(name==='shares.lock'){
        note('生成份额',input.parts);approval721('shares');call('shares','lockMiner',[collection,id,BigInt(input.parts)]);
      }else if(name==='shares.redeem'){
        const info=await read('shares','seriesInfo',[id]);ensure(equal(info.collection,collection)&&!info.redeemed,'该系列已失效。');
        note('取回矿机',info.tokenId);note('所需全部份额',info.total);call('shares','redeem',[id]);
      }else if(name==='shares.claim'){
        const due=await read('shares','expected',[id,account]);showAsset('预计收益',due,family==='fab'?'FAB':'BEM');call('shares','claim',[id]);
      }else if(name==='shares.transfer'){
        note('收款地址',input.recipient);call('shares','safeTransferFrom',[account,input.recipient,id,qty(),'0x']);
      }else if(name==='shares.bid'||name==='shares.list'){
        future();await quoted(token(asset));ensure(await read('exchange','tradeable',[id]),'该份额系列当前不可交易。');const n=decimal('price',unit(asset));showAsset('每份限价',n,asset);
        if(name==='shares.list'){
          approval1155('exchange',id,qty());call('exchange','list',[id,qty(),token(asset),n,expires]);
        }else{
          const total=await read('exchange','bidFunding',[qty(),n]);if(asset!=='FMM')showAsset('预付总额',total,asset);
          call('exchange','createBid',[id,qty(),token(asset),n,expires],await bidFunding(asset,'exchange',total));
        }
      }else if(name==='shares.fill'){
        const [o,q]=await Promise.all([read('exchange','orders',[id]),read('exchange','quoteOrder',[id,qty()])]);
        const s=await quoted(o.asset);note('份额系列',o.series);showAsset('每份价格',o.unitPrice,s);showAsset('含手续费共付',q.payment,s);
        call('exchange','fill',[id,qty(),o.unitPrice,q.payment],pay(s,'exchange',q.payment));
      }else if(name==='shares.acceptBid'){
        const o=await read('exchange','bids',[id]), s=await quoted(o.asset);
        const q=await read('exchange','saleQuote',[o.series,account,qty(),o.unitPrice]);note('份额系列',o.series);
        showAsset('扣费后应收',q.sellerReceives,s);approval1155('exchange',o.series,qty());call('exchange','acceptBid',[id,qty(),o.unitPrice]);
      }else{call('exchange',name==='shares.cancel'?'cancel':'cancelBid',[id]);}
    }else if(action.tab==='campaigns'){
      if(name==='campaign.create'){
        const [q,fee]=await Promise.all([read('whole','listingView',[id]),read('campaigns','feeBps')]);
        ensure(q.valid&&equal(q.collection,collection),'原整机挂单已经变化。');future();note('总份数',input.parts);note('矿机编号',q.tokenId);
        showAsset('整机及拼单服务费',q.price+q.price*fee/10000n,'OKB');
        const reserve=E.parseEther('0.001');showAsset('退款准备金',reserve,'OKB');call('campaigns','create',[id,BigInt(input.parts),expires,true],reserve);
      }else if(name==='campaign.join'){
        const cost=await read('campaigns','quote',[id,qty()]);showAsset('本次出资',cost,'OKB');call('campaigns','contribute',[id,qty()],cost);
      }else if(name==='campaign.refund'){
        call('campaigns','refund',[id,0,20]);
      }else{
        if(name==='campaign.complete'){
          const [campaign,operator,executor]=await Promise.all([read('campaigns','campaigns',[id]),read('campaigns','platform'),read('campaigns','executor')]);
          ensure([campaign.initiator,operator,executor].some(x=>equal(x,account)),'满员后由发起人或指定执行人完成购机。');
          ensure(campaign.sold===campaign.parts,'本拼单尚未满员。');note('矿机编号',campaign.tokenId);showAsset('购机支出',campaign.price,'OKB');
        }
        if(name==='campaign.leave')showAsset('已出资',await read('campaigns','paidIn',[id,account]),'OKB');
        call('campaigns',{'campaign.leave':'withdrawContribution','campaign.complete':'fulfill','campaign.end':'terminate'}[name],[id]);
      }
    }else if(action.tab==='hash'){
      if(name==='hash.deposit'||name==='hash.depositShares'){
        let underlying=id, total=1n;
        if(name==='hash.depositShares'){
          const info=await read('shares','seriesInfo',[id]);ensure(!info.redeemed&&equal(info.collection,collection),'份额与本系列矿机不一致。');
          underlying=info.tokenId;total=info.total;ensure(total>0n,'该份额不存在。');
        }
        const [power,valid]=await read(family==='fab'?'adapter':'hashSource','inspect',[collection,underlying]);ensure(valid&&power>0n,'矿机当前未获可转移的有效基础算力。');
        const expected=power*10n**18n/total*(name==='hash.deposit'?1n:qty());showAsset('预计获得',expected,'H');ensure(expected>0n,'可转换算力不足。');
        if(name==='hash.deposit'){approval721('hashpool');call('hashpool','deposit',[collection,id,expected]);}
        else{approval1155('bridge',id,qty());call('hashpool','depositShares',[id,qty(),expected]);}
      }else if(name==='hash.redeem'||name==='hash.redeemShares'){
        const m=await read('hashpool','miner',[id]);ensure(m.active&&!m.quarantined&&!m.writtenOff,'该库存暂不可赎回。');
        if(name==='hash.redeem'){
          ensure(equal(m.collection,collection),'请选择整机库存。');note('取回矿机',m.tokenId);showAsset('支付算力',m.power,'H');call('hashpool','redeem',[id]);
        }else{
          ensure(equal(m.collection,contract('bridge')),'请选择份额库存。');const pos=await read('bridge','positionTerms',[m.tokenId]);
          ensure(qty()<=pos[1],'可兑换份额不足。');note('取回份额系列',pos[0]);showAsset('支付算力',pos[2]*qty(),'H');call('hashpool','redeemShares',[id,qty()]);
        }
      }else if(name==='hash.transfer'){
        note('收款地址',input.recipient);call('hashpool','transfer',[input.recipient,decimal('quantity',18)]);
      }else{
        const due=await read('hashpool','fundedClaim',[account]);showAsset('当前已到账可领',due,family==='fab'?'FAB':'BEM');call('hashpool','claim');
      }
    }else if(action.tab==='spot'){
      if(name==='spot.buy'||name==='spot.sell'){
        const buy=name==='spot.buy',n=decimal('quantity',18),p=decimal('price',unit(asset));future();
        const [epoch,q,hint]=await Promise.all([read('hashpool','lossEpoch'),read('spot','quoteReserve',[n,p]),read('spot','findHint',[token(asset),buy,p,0,256])]);
        ensure(hint.complete,'订单簿正在更新，请稍后重新报价。');showAsset('每 H 限价',p,asset);
        note('订单方式',input.mode==='protected'?'保护市价，未成交部分按保护价继续挂单。':'限价，未成交部分继续挂单。');
        let okb=0n;
        if(buy){if(asset!=='FMM')showAsset('含手续费预付上限',q.total,asset);okb=await bidFunding(asset,'spot',q.total);}
        else{const outstanding=await read('spot','reservedH',[account]);erc20('H','spot',outstanding+n);showAsset('按限价完全成交预计实收',q.gross-q.fee,asset);}
        call('spot','place',[token(asset),buy,input.mode==='protected',n,p,expires,epoch,hint.previous,8],okb);
      }else if(name==='spot.cancel'){call('spot','cancel',[id]);}
      else{const due=await read('spot','credits',[account,token(asset)]);showAsset('可领取',due,asset);call('spot','withdrawCredit',[token(asset),account]);}
    }else if(action.tab==='p2p'){
      const lender=collateralMarkets[asset], stable='USD₮0';
      ensure(lender,'请选择本系列支持的抵押币种。');
      if(name==='loan.request'||name==='loan.offer'){
        future();const n=decimal('quantity',unit(asset)),principal=decimal('principal',6),repayment=decimal('repayment',6);
        ensure(repayment>=principal&&Number(input.period)<=365,'请核对本金、还款总额与期限。');
        const {maximum}=await tokenLoanLimit(ctx,asset,n);
        ensure(principal<=maximum,'本金超过本次可借额度 '+fmt(maximum,stable)+'。');
        showAsset('抵押',n,asset);showAsset('最高可借（60%）',maximum,stable);showAsset(name==='loan.offer'?'出借本金':'借入',principal,stable);showAsset('到期总还款',repayment,stable);note('期限',input.period+' 天');
        const lending=name==='loan.offer';
        erc20(lending?stable:asset,lender,lending?principal:n);call(lender,lending?'createLendOffer':'request',[[token(asset),token(stable),n,principal,repayment,BigInt(input.period)*86400n,expires,0,false,0,0]]);
      }else if(name==='loan.take'||name==='loan.cancelOffer'){
        const offer=await read(lender,'offer',[id]), t=offer.terms;
        ensure(offer.status===1n&&equal(t.collateralToken,token(asset))&&equal(t.loanToken,token(stable)),'出借单状态或币种已变化。');
        showAsset('抵押',t.collateralAmount,asset);showAsset('本金',t.principal,stable);showAsset('到期总还款',t.repayment,stable);
        note('期限',String(t.duration/86400n)+' 天');
        if(name==='loan.cancelOffer'){ensure(equal(offer.lender,account),'仅发布人可撤回出借单。');call(lender,'cancelOffer',[id]);}
        else{
          ensure(!equal(offer.lender,account)&&BigInt(ctx.now)<t.offerExpiry,'出借单当前不能接受。');
          const {maximum}=await tokenLoanLimit(ctx,asset,t.collateralAmount);
          ensure(t.principal<=maximum,'当前抵押或市场额度不足。');
          erc20(asset,lender,t.collateralAmount);call(lender,'takeOffer',[id,offer.termsHash,t.collateralAmount]);
        }
      }else if(name==='loan.proceeds'){
        const credit=await read(lender,'proceeds',[account,token(stable)]);
        ensure(credit>0n,'当前没有待领取的还款。');showAsset('可领取还款',credit,stable);
        call(lender,'withdrawProceeds',[token(stable),account]);
      }else{
        const item=await read(lender,'loan',[id]);ensure(equal(item.terms.collateralToken,token(asset))&&equal(item.terms.loanToken,token(stable)),'借款单与所选市场不一致。');
        const borrower=equal(item.borrower,account);
        showAsset('抵押品',item.terms.collateralAmount,asset);showAsset('借款本金',item.terms.principal,stable);showAsset('还款总额',item.repayment||item.terms.repayment,stable);
        note('期限',String(item.terms.duration/86400n)+' 天');
        if(name==='loan.fund'){
          ensure(item.status===1n&&!borrower&&BigInt(ctx.now)<item.terms.offerExpiry,'该借款单当前无法出资。');
          const balance=await read(lender,'collateralNow',[id]),{maximum}=await tokenLoanLimit(ctx,asset,balance);
          ensure(balance>=item.terms.collateralAmount&&item.terms.principal<=maximum,'当前抵押额度已不足，暂不能出资。');
          erc20(stable,lender,item.terms.principal);call(lender,'fund',[id,item.termsHash,balance]);
        }else if(name==='loan.repay'){
          ensure(borrower&&item.status===2n,'仅借款人可偿还进行中的借款。');
          erc20(stable,lender,item.repayment);call(lender,'repay',[id,item.repayment]);
        }else if(name==='loan.cancel'){
          ensure(borrower&&item.status===1n,'仅借款人可撤回待出资的申请。');call(lender,'cancelRequest',[id]);
        }else if(name==='loan.withdraw'){
          ensure(borrower&&item.status===3n,'请先完成还款，再取回抵押物。');
          const remaining=await read(lender,'collateralNow',[id]);ensure(remaining>0n,'抵押物已返还至钱包。');showAsset('待取回',remaining,asset);
          call(lender,'withdrawCollateral',[id]);
        }else if(name==='loan.farm'){
          ensure(asset==='FMM'&&borrower,'仅原借款人可领取本笔 FMM 抵押收益。');
          const [owed,received]=await Promise.all([
            ctx.rawRead('0x60237d39e8A753719a09D3b36E57ee5A97399Cb7',new E.Interface(['function claimable(address) view returns(uint256)']),'claimable',[item.vault]),
            ctx.rawRead(token('FAB'),new E.Interface(['function balanceOf(address) view returns(uint256)']),'balanceOf',[item.vault])]);
          const pending=owed+received;
          ensure(pending>0n,'当前没有可领取的 FAB 收益。');showAsset('本笔可领取',pending,'FAB');
          vault={address:item.vault,implGetter:'collateralImplementation',parentGetter:'lending',beneficiaryGetter:'borrower',beneficiary:account,tokenGetter:'collateral',token:token('FMM')};
          call(lender,'collectFmmFarmFab',[]);
        }
      }
    }
    ensure(target&&method,'此操作尚未配置。');return {target,method,args,value,checks,summary,...(vault?{vault}:{})};
  }
  root.MineWeaveBusinessOperations={build,fixed,collections,collateralMarkets,tokenLoanLimit};
})(globalThis);
