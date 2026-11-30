(function(root){
  'use strict';
  const both=['fab','rig'],rows=[];
  const uint=(key,label,n)=>({key,label,type:'uint',default:n});
  const amount=(key,label,decimals)=>({key,label,type:'amount',decimals});
  const select=(key,label,options)=>({key,label,type:'select',options:options.map(([value,title,families])=>({value,label:title,families:families||both}))});
  const debt=select('asset','借款币种',[['USD₮0','USD₮0'],['FAB','FAB',['fab']],['FMM','FMM',['fab']],['BEM','X-BEM',['rig']]]);
  const collateral=select('kind','矿权类型',[['whole','整台矿机'],['shares','矿机份额']]);
  const specs=[debt,amount('principal','借款本金','asset'),amount('repayment','到期还款总额','asset'),uint('period','借款天数',30),
    uint('days','挂单有效天数',7),select('renewal','续期约定',[['no','不续期'],['yes','允许一次等期续借']])];
  const loanId=uint('id','借款单号'),offerId=uint('id','出借单号');
  for(const [prefix,subject,market,fields] of [
    ['rights','矿权','minerLending minerLoanAdapter shares',[collateral,uint('tokenId','矿机或份额系列编号'),uint('units','抵押数量（整机为 1）',1)]],
    ['hloan','H','hLending hashpool',[amount('collateral','抵押 H 数量',18)]]
  ]) {
    const add=(id,title,fields,notes='',families=both)=>rows.push({id:prefix+'.'+id,title,tab:'p2p',required:market,families,fields,notes,status:'pending',availableFamilies:[]});
    add('request','抵押'+subject+'借款',[...fields,...specs]);
    add('fund','为'+subject+'借款单出资',[loanId]);
    add('cancel','撤回'+subject+'借款申请',[loanId]);
    add('offer','指定'+subject+'发布出借单',[...fields,...specs],'本金存入本单独立资金库，成交时交付借款人。');
    add('take','用'+subject+'接受出借单',[offerId]);
    add('cancelOffer','撤回'+subject+'出借单',[offerId]);
    add('renew','续借'+subject+'贷款',[loanId]);
    add('repay','偿还'+subject+'借款',[loanId]);
    add('return','取回待返还的'+subject,[loanId]);
    add('foreclose','领取逾期的'+subject+'抵押物',[loanId]);
    add('proceeds','领取'+subject+'借贷待收款',[debt]);
    add('fundingIncome','领取'+subject+'出借单的 FAB 收益',[offerId],'仅适用于 FMM 出借单，收益支付到原出借钱包。',['fab']);
    if(prefix==='rights')add('income','领取抵押矿权收益',[loanId]);
    else add('income','领取抵押 H 收益',[loanId]);
  }
  const names={minerLending:'XLayerMinerCollateralLending',hLending:'XLayerHOnlyLending',minerLoanAdapter:'XLayerMinerCollateralAdapter'};
  root.MineWeaveLoanCatalog={rows,names};
})(globalThis);
/* Compiled lending ABI */
globalThis.MineWeaveLoanCatalog.abi = {
  "XLayerMinerCollateralAdapter": [
    "function collection() view returns (address)",
    "function ledger() view returns (address)",
    "function source() view returns (address)",
    "function bem() view returns (address)",
    "function inspect(uint8 kind, address token, uint256 id, uint256 amount) view returns (bytes32)",
    "function sourceHash() view returns (bytes32)",
    "function ledgerHash() view returns (bytes32)"
  ],
  "XLayerMinerCollateralLending": [
    "function adapter() view returns (address)",
    "function bem() view returns (address)",
    "function usdt() view returns (address)",
    "function collateralImplementation() view returns (address)",
    "function fundingImplementation() view returns (address)",
    "function request((uint8 kind, address collection, uint256 tokenId, uint256 quantity, bytes32 assetHash, address loanToken, uint256 principal, uint256 repayment, uint64 duration, uint64 offerExpiry, bool allowRenewal) t) returns (uint256 id)",
    "function offer(uint256 id) view returns ((address lender, address vault, (uint8 kind, address collection, uint256 tokenId, uint256 quantity, bytes32 assetHash, address loanToken, uint256 principal, uint256 repayment, uint64 duration, uint64 offerExpiry, bool allowRenewal) terms, bytes32 termsHash, uint8 status, uint256 loanId))",
    "function loan(uint256 id) view returns ((address borrower, address lender, address vault, (uint8 kind, address collection, uint256 tokenId, uint256 quantity, bytes32 assetHash, address loanToken, uint256 principal, uint256 repayment, uint64 duration, uint64 offerExpiry, bool allowRenewal) terms, bytes32 termsHash, uint256 repayment, uint64 originalDueAt, uint64 dueAt, uint8 status, bool renewed))",
    "function fund(uint256 id, bytes32 expectedTermsHash)",
    "function createLendOffer((uint8 kind, address collection, uint256 tokenId, uint256 quantity, bytes32 assetHash, address loanToken, uint256 principal, uint256 repayment, uint64 duration, uint64 offerExpiry, bool allowRenewal) t) returns (uint256 id)",
    "function takeOffer(uint256 id, bytes32 expectedTermsHash) returns (uint256 loanId)",
    "function cancelRequest(uint256 id)",
    "function cancelOffer(uint256 id)",
    "function renew(uint256 id, uint64 expectedDueAt, uint256 expectedRepayment)",
    "function repay(uint256 id, uint256 expectedRepayment)",
    "function foreclosureAt(uint256 id) view returns (uint256)",
    "function foreclose(uint256 id)",
    "function withdrawCollateral(uint256 id)",
    "function proceeds(address, address) view returns (uint256)",
    "function withdrawProceeds(address token) returns (uint256 amount)"
  ],
  "XLayerHOnlyLending": [
    "function h() view returns (address)",
    "function admissionOracle() view returns (address)",
    "function riskOracle() view returns (address)",
    "function swapAdapter() view returns (address)",
    "function maximumBemPrincipal() view returns (uint256)",
    "function validPair(address collateral, address token) view returns (bool)",
    "function collateralNow(uint256 id) view returns (uint256)",
    "function bem() view returns (address)",
    "function usdt() view returns (address)",
    "function collateralImplementation() view returns (address)",
    "function fundingImplementation() view returns (address)",
    "function request((address collateralToken, address loanToken, uint256 collateralAmount, uint256 principal, uint256 repayment, uint64 duration, uint64 offerExpiry, uint256 expectedLossEpoch, bool allowRenewal, uint8 deliveryMode, uint16 slippageBps) terms) returns (uint256 id)",
    "function offer(uint256 id) view returns ((address lender, address vault, (address collateralToken, address loanToken, uint256 collateralAmount, uint256 principal, uint256 repayment, uint64 duration, uint64 offerExpiry, uint256 expectedLossEpoch, bool allowRenewal, uint8 deliveryMode, uint16 slippageBps) terms, uint8 status, uint256 loanId, bytes32 termsHash))",
    "function loan(uint256 id) view returns ((address borrower, address lender, address vault, (address collateralToken, address loanToken, uint256 collateralAmount, uint256 principal, uint256 repayment, uint64 duration, uint64 offerExpiry, uint256 expectedLossEpoch, bool allowRenewal, uint8 deliveryMode, uint16 slippageBps) terms, uint256 repayment, uint64 originalDueAt, uint64 dueAt, uint8 status, bool renewed, bytes32 termsHash))",
    "function fund(uint256 id, bytes32 expectedTermsHash, uint256 minimumCollateral)",
    "function createLendOffer((address collateralToken, address loanToken, uint256 collateralAmount, uint256 principal, uint256 repayment, uint64 duration, uint64 offerExpiry, uint256 expectedLossEpoch, bool allowRenewal, uint8 deliveryMode, uint16 slippageBps) terms) returns (uint256 id)",
    "function takeOffer(uint256 id, bytes32 expectedTermsHash, uint256 maximumCollateral) returns (uint256 loanId)",
    "function cancelRequest(uint256 id)",
    "function cancelOffer(uint256 id)",
    "function renew(uint256 id, uint64 expectedDueAt, uint256 expectedRepayment)",
    "function repay(uint256 id, uint256 expectedRepayment)",
    "function foreclosureAt(uint256 id) view returns (uint256)",
    "function foreclose(uint256 id, uint256 minimumUsdt, uint256 deadline)",
    "function withdrawCollateral(uint256 id)",
    "function proceeds(address, address) view returns (uint256)",
    "function withdrawProceeds(address token, address recipient) returns (uint256 amount)"
  ]
};
