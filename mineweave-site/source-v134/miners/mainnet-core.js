'use strict';
(function(root){
  const manager='0x382e86E61b8C3aD6c32b8EEfdF81C5E9819703e6';
  const emergencyApprover='0x16d2869103597df844f3704a32c6600658de1b59';
  const protocols={
    56:{chainId:56,name:'BSC',nativeSymbol:'BNB',bem:'0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a',wrapped:'0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',tapeOut:'0xb1024b89886B9a34Aa4ff5F31C411D708b20a14C',behemoth:'0x1F5Cb4aeaE1807Bf60c3b9C0D8aDBCC14e91f12C',mining:'0x7E2E0DC66a3bD9103E69b766afA62d9f7b697b46',lens:'0x2243Eaf4Dd308AeA7E243C06d7b95265a90b0134',market:'0x6feEbbEbC07BcB90bd1Ac8b0CF9BaA4f0fF2B46f',rpcs:['https://bsc-dataseed.bnbchain.org','https://tapeout.net/rpc'],confirmations:12},
    196:{chainId:196,name:'X Layer',nativeSymbol:'OKB',bem:'0x60e62Efa9405d6873C5deaBD4E6CC91c25363952',wrapped:'0xe538905cf8410324e03A5A23C1c177a474D59b2b',voucher:'0x9cfc959cd42B2e1d39a0d850c528210E818AE520',sourceVault:'0x48D43345656f0f9510dC3c06CBa99dFf597617C2',voucherImplementationHash:'0x975b6b5bde5fa9c47db9d317563855d775953631fc1f976141229c83a75a3b69',rpcs:['https://rpc.xlayer.tech','https://xlayerrpc.okx.com'],confirmations:12}
  };
  const productionNames=['TapeOutMiningAdapter','XLayerRigAdapter','VaultFactory','DualMinerRescueController','MinerShares','MinerCampaigns','NativeRigMarket','MinerShareExchange'];
  const enabledTransactionChains=Object.freeze([56]); // User deferred ALL X Layer deployment and transactions.
  const devAddresses=['0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266','0x70997970c51812dc3a010c7d01b50e0d17dc79c8','0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc','0x90f79bf6eb2c4f870365e785982e1f101e93b906','0x15d34aaf54267db7d7c367839aaf71a00a2c6a65','0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc','0x976ea74026e726554db657fa54763abd0c3a0aa9'];
  function parseUnits(text,decimals){const value=String(text).trim();if(!/^(0|[1-9]\d*)(\.\d+)?$/.test(value))throw Error('请输入非负普通数字，不支持指数记法');const [a,b='']=value.split('.');if(b.length>decimals)throw Error('最多 '+decimals+' 位小数');return BigInt(a)*10n**BigInt(decimals)+BigInt(b.padEnd(decimals,'0')||0);}
  function formatUnits(value,decimals,places=8){const n=BigInt(value||0),base=10n**BigInt(decimals);const f=(n%base).toString().padStart(decimals,'0').slice(0,places).replace(/0+$/,'');return (n/base).toLocaleString('en-US')+(f?'.'+f:'');}
  function assertMainnet(chain){if(!protocols[Number(chain)])throw Error('只允许真实 BSC 或 X Layer');return protocols[Number(chain)];}
  function assertRealWallet(address){if(typeof address!=='string'||!/^0x[0-9a-fA-F]{40}$/.test(address)||/^0x0{40}$/i.test(address)||devAddresses.includes(address.toLowerCase()))throw Error('禁止使用公开开发账户或无效钱包进行主网操作');return address;}
  function baseManifest(){return {schema:'tapeflow-miner-mainnet-v1',published:false,policy:{platform:manager,emergency:manager,emergencyApprover,emergencyMode:'fixed-pair-proposer-recipient',treasury:manager,attestor:manager,executor:'0xb4e65c8c767186c456401f7079b4a894324dec76',primarySellerBps:100,crowdBps:100,secondaryBuyerBps:50,secondarySellerBps:50,giftsSecondary:true,adjustableFees:false},networks:{56:{chainId:56,records:{},configuration:{}},196:{chainId:196,records:{},configuration:{}}}};}
  function plan(chain,manifest){const p=assertMainnet(chain),a=manifest.policy,n=manifest.networks[chain],r=n.records,get=k=>{if(!r[k]?.address)throw Error('请先部署 '+k);return r[k].address;};
    const fresh=Number(chain)===56&&n.release==='issued-market-v3';
    const rows=[{key:'adapter',name:Number(chain)===56?'TapeOutMiningAdapter':'XLayerRigAdapter',args:()=>Number(chain)===56?[p.tapeOut,p.behemoth,p.mining,p.lens]:[p.voucher,protocols[56].tapeOut,protocols[56].behemoth,a.attestor,false]},
      {key:'factory',name:'VaultFactory',args:()=>[a.platform,p.bem,get('adapter')]},{key:'rescue',name:'DualMinerRescueController',args:()=>[a.platform,get('factory'),a.emergencyApprover]},
      {key:'shares',name:fresh?'MinerSharesV2':'MinerShares',args:()=>[a.platform,p.bem,get('adapter'),get('factory'),get('rescue')]}];
    if(Number(chain)===196)rows.push({key:'whole',name:'NativeRigMarket',args:()=>[p.voucher,get('adapter'),get('shares')]});
    rows.push({key:'campaigns',name:fresh?'MinerCampaignsV2':'MinerCampaigns',args:()=>[a.platform,a.treasury,Number(chain)===56?p.market:get('whole'),get('adapter'),get('shares'),get('factory'),p.wrapped,a.crowdBps]},
      {key:'exchange',name:fresh?'MinerShareExchangeV3':'MinerShareExchange',embedded:fresh,args:()=>[get('shares'),p.bem,a.treasury]},
      {key:'configureExecutor',name:fresh?'MinerCampaignsV2':'MinerCampaigns',to:()=>get('campaigns'),method:'configureExecutor',args:()=>[a.executor]},
      {key:'configureFactory',name:'VaultFactory',to:()=>get('factory'),method:'configure',args:()=>[get('shares'),get('rescue'),get('campaigns')]},
      {key:'configureShares',name:fresh?'MinerSharesV2':'MinerShares',to:()=>get('shares'),method:'configureCampaign',args:()=>[get('campaigns')]});return rows;
  }
  function validatePolicy(policy){for(const field of ['platform','emergency','emergencyApprover','treasury','attestor','executor'])assertRealWallet(policy[field]);if(policy.platform.toLowerCase()!==manager.toLowerCase()||policy.emergencyApprover.toLowerCase()!==emergencyApprover||policy.emergencyMode!=='fixed-pair-proposer-recipient')throw Error('必须由已确认的两个固定地址分别发起与确认应急转移');if(policy.primarySellerBps!==100||policy.crowdBps!==100||policy.secondaryBuyerBps!==50||policy.secondarySellerBps!==50||policy.giftsSecondary!==true||policy.adjustableFees!==false)throw Error('配置与已确认费率或权限不一致');return true;}
  function assertTransactionChain(chain){assertMainnet(chain);if(!enabledTransactionChains.includes(Number(chain)))throw Error('X Layer 暂缓部署和交易；当前仅启用 BSC');}
  function exchangeRecord(net){const r=net.exchangeUpgrade?.active===true?net.exchangeUpgrade:net.records.exchange;if(net.release==='issued-market-v3'&&(net.exchangeUpgrade||r?.name!=='MinerShareExchangeV3'||net.records.shares?.name!=='MinerSharesV2'))throw Error('正式份额市场版本不符');if(net.exchangeUpgrade?.active===true&&r.name!=='MinerShareExchangeV2')throw Error('直接到账交易合约版本不符');return r?{...r,name:r.name||'MinerShareExchange'}:undefined;}
  function assertIssuedState(state,manifest,chain){
    if(!state?.ready)return true;assertTransactionChain(chain);const p=assertMainnet(chain),net=manifest?.networks?.[chain],ledger=net?.records?.shares,market=net&&exchangeRecord(net),same=(a,b)=>typeof a==='string'&&typeof b==='string'&&/^0x[0-9a-f]{40}$/i.test(a)&&a.toLowerCase()===b.toLowerCase();
    const fresh=net?.release==='issued-market-v3';
    if(state.chainId!==Number(chain)||ledger?.name!==(fresh?'MinerSharesV2':'MinerShares')||/^0x0{40}$/i.test(ledger?.address)||/^0x0{40}$/i.test(market?.address)||!(fresh?['MinerShareExchangeV3']:['MinerShareExchange','MinerShareExchangeV2']).includes(market?.name)||!same(state.contracts?.shares,ledger?.address)||!same(state.contracts?.exchange,market?.address)||!Array.isArray(state.series)||!Array.isArray(state.orders))throw Error('份额来源不属于本系统登记的发行及市场合约，已停止显示和交易');
    for(const s of [...state.series,...state.orders])if(![p.tapeOut,p.behemoth].some(a=>same(s.collection,a))||!/^\d{1,20}$/.test(String(s.tokenId))||BigInt(s.tokenId)>=(1n<<64n)||!Number.isSafeInteger(s.total)||s.total<1||s.total>20||!Number.isSafeInteger(s.series??s.id)||(s.series??s.id)<1)throw Error('发现非本系统发行或矿机身份不符的份额，已停止显示和交易');return true;
  }
  function loadFailureMessage(error,manifest,chain){
    const n=manifest?.networks?.[chain],steps=n?plan(chain,manifest):[],registered=steps.filter(s=>s.method?n.configuration?.[s.key]:n.records?.[s.key]).length;
    return {title:error?.stage==='state-read'?'主网数据暂时无法读取':'本地页面初始化失败',registered,total:steps.length,
      summary:n?`本地已登记 ${registered} / ${steps.length} 个部署步骤，记录未被删除。此时不能据读取失败判断链上部署失败，也不会显示零余额。`:'尚未读取到本地部署记录，请重试。',
      detail:String(error?.message||'读取服务暂不可用'),warning:'先重试读取，不要重新部署或重复提交交易。'};
  }
  const api={protocols,productionNames,devAddresses,enabledTransactionChains,parseUnits,formatUnits,assertMainnet,assertTransactionChain,assertRealWallet,baseManifest,plan,validatePolicy,loadFailureMessage,exchangeRecord,assertIssuedState};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.MainnetCore=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
