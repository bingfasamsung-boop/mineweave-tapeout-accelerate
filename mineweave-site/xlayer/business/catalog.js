(function (root) {
  'use strict';
  const integer = (key, label, value) => ({key, label, type:'uint', ...(value === undefined ? {} : {default:value})});
  const amount = (key, label, decimals) => ({key, label, type:'amount', decimals});
  const currency = {key:'asset',label:'计价币',type:'select',options:[
    {value:'FAB',label:'FAB',families:['fab']},{value:'FMM',label:'FMM',families:['fab']},
    {value:'OKB',label:'OKB',families:['fab','rig']},{value:'BEM',label:'X-BEM',families:['rig']}]};
  const hCurrency = {...currency,options:currency.options.map(o=>o.value==='OKB'?{...o,families:['rig']}:o)};
  const mode={key:'mode',label:'订单方式',type:'select',default:'limit',options:[{value:'limit',label:'限价'},{value:'protected',label:'保护市价'}]};
  const collateral = {key:'asset',label:'抵押币种',type:'select',options:currency.options.filter(o=>o.value!=='OKB')};
  const nft = integer('id','矿机编号'), series = integer('id','份额系列编号');
  const order = integer('id','订单编号'), group = integer('id','拼单编号'), slot = integer('id','库存编号');
  const qty = integer('quantity','份数'), parts = integer('parts','总份数',10);
  const days = integer('days','有效天数',7), loan = integer('id','借款单号');
  const price = amount('price','每份价格','asset'), h = amount('quantity','H 数量',18);
  const receiver = {key:'recipient',label:'接收钱包',type:'address'};
  const both = ['fab','rig'];
  const rows = [];
  function add(tab, families, required, id, title, fields, notes='') {
    rows.push({id,title,tab,families,required,fields,notes,status:'pending',availableFamilies:[]});
  }
  const container='FAB 矿机转手时，其链上容器内的其他资产也会随矿机转移。';
  add('whole',both,'whole','whole.list','出售整机',[nft,amount('price','整机价格（OKB）',18),days],container);
  add('whole',both,'whole','whole.buy','购买整机',[order]);
  add('whole',both,'whole','whole.cancel','撤销整机挂单',[order]);
  add('whole',both,'whole','whole.withdraw','领取整机出售款',[]);
  add('shares',both,'shares','shares.lock','整机拆分份额',[nft,parts],container);
  add('shares',both,'shares','shares.redeem','集齐份额赎回整机',[series]);
  add('shares',both,'shares','shares.transfer','转让份额',[series,qty,receiver]);
  add('shares',both,'shares','shares.claim','领取份额收益',[series]);
  add('shares',both,'shares exchange','shares.list','卖出份额',[series,qty,currency,price,days]);
  add('shares',both,'shares exchange','shares.fill','买入挂售份额',[order,qty]);
  add('shares',both,'shares exchange','shares.cancel','撤销份额卖单',[order]);
  add('shares',both,'shares exchange','shares.bid','发布份额买单',[series,qty,currency,price,days]);
  add('shares',both,'shares exchange','shares.acceptBid','卖给份额买单',[order,qty]);
  add('shares',both,'shares exchange','shares.cancelBid','撤销份额买单',[order]);
  add('campaigns',both,'campaigns whole','campaign.create','发起拼单',[order,parts,days]);
  add('campaigns',both,'campaigns','campaign.join','参与拼单',[group,qty]);
  add('campaigns',both,'campaigns','campaign.complete','满员购机并分份额',[group]);
  add('campaigns',both,'campaigns','campaign.leave','退出筹款中的拼单',[group]);
  add('campaigns',both,'campaigns','campaign.end','结束失效拼单',[group]);
  add('campaigns',both,'campaigns','campaign.refund','退回拼单出资',[group]);
  add('hash',both,'hashpool adapter','hash.deposit','整机兑换 H',[nft],container+' 赎回时可选择池中合格库存。');
  add('hash',both,'hashpool bridge shares adapter','hash.depositShares','矿机份额兑换 H',[series,qty]);
  add('hash',both,'hashpool','hash.redeem','用 H 赎回整机',[slot]);
  add('hash',both,'hashpool bridge','hash.redeemShares','用 H 赎回份额',[slot,qty]);
  add('hash',both,'hashpool','hash.transfer','转出 H',[h,receiver]);
  add('hash',both,'hashpool','hash.claim','领取 H 收益',[]);
  add('spot',both,'spot hashpool','spot.buy','买入 H',[hCurrency,mode,h,amount('price','每 H 最高买入价','asset'),days]);
  add('spot',both,'spot hashpool','spot.sell','卖出 H',[hCurrency,mode,h,amount('price','每 H 最低卖出价','asset'),days]);
  add('spot',both,'spot hashpool','spot.cancel','撤销 H 委托',[order]);
  add('spot',both,'spot hashpool','spot.withdraw','领取 H 交易款',[hCurrency]);
  const tokenTerms=[collateral,amount('quantity','抵押数量','asset'),amount('principal','借款本金（USD₮0）',6),amount('repayment','到期还款总额（USD₮0）',6),integer('period','借款期限（天）',30),days];
  add('p2p',both,'loanMarket','loan.request','抵押借入 USD₮0',tokenTerms);
  add('p2p',both,'loanMarket','loan.offer','发布代币抵押出借单',tokenTerms);
  add('p2p',both,'loanMarket','loan.take','抵押并接受出借单',[collateral,integer('id','出借单号')]);
  add('p2p',both,'loanMarket','loan.cancelOffer','撤回代币出借单',[collateral,integer('id','出借单号')]);
  add('p2p',both,'loanMarket','loan.fund','为借款单出资',[collateral,loan]);
  add('p2p',both,'loanMarket','loan.cancel','撤回借款申请',[collateral,loan]);
  add('p2p',both,'loanMarket','loan.repay','偿还借款',[collateral,loan]);
  add('p2p',both,'loanMarket','loan.withdraw','取回抵押物',[collateral,loan]);
  add('p2p',both,'loanMarket','loan.proceeds','领取待到账的还款',[collateral]);
  add('p2p',['fab'],'loanMarket','loan.farm','领取 FMM 抵押收益',[{...collateral,options:collateral.options.filter(o=>o.value==='FMM')},loan]);
  const rigNotes={
    'whole.list':'成交时将 RIG 凭证转给买方，卖方可领取 OKB。',
    'shares.lock':'整张 RIG 凭证将存入本系列金库，集齐全部份额可取回该凭证。',
    'hash.deposit':'可用 H 赎回池内合格的 RIG 凭证或份额。',
    'spot.buy':'未成交的买单可撤回剩余出资。RIG H 的转移及赎回需要池内矿机算力证明有效。',
    'spot.sell':'成交时交付 RIG H。转移及赎回需要池内矿机算力证明有效。'
  };
  for(const row of rows)if(rigNotes[row.id])row.notesByFamily={fab:row.notes,rig:rigNotes[row.id]};
  root.MineWeaveBusinessCatalog=rows;
})(globalThis);
