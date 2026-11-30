'use strict';
(function(root){
  const units=(value,decimals)=>{const n=BigInt(value),b=10n**BigInt(decimals),f=(n%b).toString().padStart(decimals,'0').replace(/0+$/,'');return (n/b).toString()+(f?'.'+f:'');};
  function summarize(receipt,interfaces,options={}){
    if(receipt.status!==1)return {title:'交易未成功',status:receipt.status,confirmed:false,facts:[],payments:[],refunds:[],filled:[],shareTransfers:[]};
    const events=[];for(const log of receipt.logs||[]){const iface=interfaces[log.address.toLowerCase()];if(!iface)continue;try{const e=iface.parseLog(log);if(e)events.push({name:e.name,args:e.args,emitter:log.address.toLowerCase()});}catch{}}
    const facts=[],payments=[],refunds=[],nativePayments=[],settlements=events.filter(e=>e.name==='SettlementPayment').map(e=>({...e,args:e.args}));
    const match=(e,kind,id)=>settlements.find(p=>p.emitter===e.emitter&&Number(p.args.kind)===kind&&String(p.args.refId)===String(id));
    for(const e of events){const a=e.args;
      if(e.name==='Payment'){payments.push({emitter:e.emitter,series:String(a.series),to:a.to,amount:String(a.amount),delivered:a.delivered});}
      if(e.name==='CampaignCreated')facts.push('拼单 #'+a.id+' 已创建，固定 '+a.parts+' 份；尚未买入矿机');
      if(e.name==='Contributed')facts.push('拼单 #'+a.id+' 已认购 '+a.units+' 份；尚未保证采购成功或凭证到账');
      if(e.name==='Distribution')facts.push(`凭证 #${a.series}：实际收取 ${a.harvested} BEM 最小单位，分配 ${a.allocated}，舍入结余 ${a.dust}`);
      if(e.name==='BatchResult'&&!a.success)facts.push(`凭证 #${a.series} 本次未收取 / 跳过；不得视为已到账`);
      if(e.name==='StatusChanged')facts.push(({0:'募集状态已确认',1:'采购待确认',2:'采购成功，份额已发行',3:'采购失败或取消，进入退款；尚未等同本金已到账',4:events.some(p=>p.emitter===e.emitter&&p.name==='DirectPayment')?'募集本金退款完成，正常退款和预算已直接支付；异常付款以明细为准':'募集本金退款完成，发起人结余仍需提取'})[Number(a.state)]);
      if(e.name==='DirectPayment'){
        nativePayments.push({emitter:e.emitter,kind:Number(a.kind),campaign:String(a.campaign),to:a.to,amount:String(a.amount),delivered:a.delivered,wrapped:a.wrapped});
        const currency=(a.wrapped?'W':'')+(options.nativeSymbol||'BNB'),label=({0:'退出认购退款',1:'拼单退款',2:'平台手续费',3:'发起人预算退回',4:'退款 Gas 报销'})[Number(a.kind)]||'拼单付款';
        facts.push(`${label}：${units(a.amount,18)} ${currency}，${a.delivered?'已直接转入原收款账户':'转账未成功，保留原受益人应收款'} ${a.to}`);
      }
      if(e.name==='Refund'){refunds.push({to:a.to,amount:String(a.amount),delivered:a.delivered,wrapped:a.wrapped});}
      if(e.name==='Listed')facts.push(`挂单 #${a.order} 已创建，出售 ${a.quantity} 份；尚未成交、尚未收取成交服务费`);
      if(e.name==='Filled'){const p=match(e,0,a.order);facts.push(`挂单 #${a.order} 已成交 ${a.quantity} 份；${p?(p.args.delivered?'卖方成交款已直接到账':'卖方收款未成功，完整保留给原卖方提取'):'卖方款项是可提取成交款，不是挖矿收益'}`);}
      if(e.name==='BidCreated')facts.push(`出价 #${a.bid} 已锁款，尚未成交`);
      if(e.name==='BidClosed'){const p=match(e,4,a.bid);facts.push(`出价 #${a.bid} 已关闭；${p?(p.args.delivered?'未成交结余已直接退回原买家':'退回未成功，未成交结余仍由原买家提取'):BigInt(a.refunded)===0n?'没有未成交结余需要退回':'未成交结余转为原买家可提取款，尚未提取到钱包'}`);}
      if(e.name==='BidAccepted'){const p=match(e,2,a.bid);facts.push(`出价 #${a.bid} 成交 ${a.quantity} 份；${p?(p.args.delivered?'卖方成交款已直接到账':'卖方收款未成功，完整保留给原卖方提取'):'卖方款项可提取'}`);}
      if(e.name==='SettlementPayment'){const native=/^0x0{40}$/i.test(a.asset),currency=native?(options.nativeSymbol||'BNB'):'BEM',label=({0:'卖方成交款',1:'平台手续费',2:'卖方成交款',3:'平台手续费',4:'原买家未成交退款'})[Number(a.kind)]||'结算款';facts.push(`${label}：${units(a.amount,native?18:8)} ${currency}，${a.delivered?'已直接转入':'未送达，保留给原收款人提取'} ${a.recipient}`);}
      if(e.name==='CreditWithdrawn')facts.push('本人可提取款已执行提取，请核对对应币种到账');
      if(e.name==='SeriesCreated')facts.push(`矿机入库成功，发行固定份额凭证 #${a.series}`);
      if(e.name==='Redeemed')facts.push(`凭证 #${a.series} 全份额已销毁并返还完整矿机`);
      if(['EmergencyMoved','DisasterEvacuated'].includes(e.name))facts.push('矿机应急转移已确认；份额与债权未销毁，旧金库 BEM 要单独恢复');
      if(e.name==='EmergencyProposed')facts.push(`应急提案 #${a.proposal} 已提交，等待固定核对地址确认；矿机尚未转移，相关份额暂时隔离`);
      if(e.name==='EmergencyConfirmed')facts.push(`应急提案 #${a.proposal} 已由指定第二地址确认并执行`);
      if(e.name==='EmergencyProposalClosed')facts.push(`应急提案 #${a.proposal} 已${({3:'撤销',4:'拒绝',5:'过期关闭'})[Number(a.status)]||'关闭'}；未执行矿机转移`);
    }
    const failed=payments.filter(x=>!x.delivered).length,skipped=events.filter(e=>e.name==='BatchResult'&&!e.args.success).length;
    if(payments.length)facts.push(`BEM 收款：${payments.length-failed} 笔已送达，${failed} 笔仍保留原受益人债权`);
    if(refunds.length)facts.push(`退款：${refunds.filter(x=>x.delivered&&!x.wrapped).length} 笔 BNB，${refunds.filter(x=>x.delivered&&x.wrapped).length} 笔 WBNB，${refunds.filter(x=>!x.delivered).length} 笔仍待处理`);
    return {title:failed||skipped||refunds.some(x=>!x.delivered)||nativePayments.some(p=>!p.delivered)||settlements.some(p=>!p.args.delivered)?'交易确认；存在跳过或待到账项':'交易已确认，业务结果如下',confirmed:true,transactionFrom:receipt.from,transactionTo:receipt.to,campaignsCreated:events.filter(e=>e.name==='CampaignCreated').map(e=>({emitter:e.emitter,id:String(e.args.id),initiator:e.args.initiator,parts:Number(e.args.parts)})),contributions:events.filter(e=>e.name==='Contributed').map(e=>({emitter:e.emitter,id:String(e.args.id),who:e.args.who,units:Number(e.args.units),paid:String(e.args.paid)})),facts,payments,refunds,nativePayments,distributions:events.filter(e=>e.name==='Distribution').map(e=>({emitter:e.emitter,series:String(e.args.series),harvested:String(e.args.harvested),allocated:String(e.args.allocated),dust:String(e.args.dust)})),batchResults:events.filter(e=>e.name==='BatchResult').map(e=>({emitter:e.emitter,series:String(e.args.series),success:e.args.success})),bemTransfers:events.filter(e=>e.name==='Transfer').map(e=>({emitter:e.emitter,from:e.args.from,to:e.args.to,amount:String(e.args.value)})),officialClaims:events.filter(e=>e.name==='Claimed').map(e=>({emitter:e.emitter,key:e.args.key,to:e.args.to,amount:String(e.args.amount)})),filled:events.filter(e=>e.name==='Filled').map(e=>({emitter:e.emitter,order:String(e.args.order),buyer:e.args.buyer,quantity:String(e.args.quantity)})),shareTransfers:events.filter(e=>e.name==='TransferSingle').map(e=>({emitter:e.emitter,from:e.args.from,to:e.args.to,series:String(e.args.id),quantity:String(e.args.value)})),settlements:settlements.map(p=>({kind:Number(p.args.kind),refId:String(p.args.refId),to:p.args.recipient,asset:p.args.asset,amount:String(p.args.amount),delivered:p.args.delivered}))};
  }
  function purchaseSummary(result,metadata,context,approvalOnly=false){
    if(metadata?.kind!=='purchase'||approvalOnly)return null;
    const unknown={success:false,title:'购买结果待核验',message:'收到的份额暂未核验。请先查看交易详情，不要重复购买。',toast:'购买结果待核验，请勿重复购买。'},same=(a,b)=>typeof a==='string'&&typeof b==='string'&&/^0x[0-9a-f]{40}$/i.test(a)&&a.toLowerCase()===b.toLowerCase(),id=x=>typeof x==='string'&&/^[1-9]\d*$/.test(x);
    if(result?.confirmed===false)return {success:false,title:'购买未成功',message:'这笔交易未成功，未确认收到份额。请查看交易详情。',toast:'购买未成功，请查看交易详情。'};
    if(!result?.confirmed||!id(metadata.series)||!id(metadata.order)||!/^\d+$/.test(metadata.tokenId)||!Number.isSafeInteger(metadata.quantity)||!Number.isSafeInteger(metadata.total)||metadata.quantity<1||metadata.quantity>metadata.total||metadata.total>20||!same(metadata.buyer,context?.account))return unknown;
    if(!Array.isArray(result.filled)||!Array.isArray(result.shareTransfers))return unknown;
    const fill=result.filled.find(f=>same(f.emitter,context.exchangeAddress)&&f.order===metadata.order&&f.quantity===String(metadata.quantity)&&same(f.buyer,metadata.buyer));
    const transfers=(result.shareTransfers||[]).filter(t=>same(t.emitter,context.sharesAddress)&&same(t.from,metadata.seller)&&same(t.to,metadata.buyer)&&t.series===metadata.series);
    if(!fill||!transfers.length||transfers.some(t=>!/^\d+$/.test(t.quantity))||transfers.reduce((sum,t)=>sum+BigInt(t.quantity),0n)!==BigInt(metadata.quantity))return unknown;
    const name=['TapeOut','Behemoth'].includes(metadata.minerName)?metadata.minerName+' ':'';
    return {success:true,title:'购买成功',message:`已获得 ${name}矿机 #${metadata.tokenId} 的 ${metadata.quantity} 份（整机共 ${metadata.total} 份）。`,toast:`购买成功：${name}矿机 #${metadata.tokenId} · ${metadata.quantity} 份`,warning:(result.settlements||[]).some(p=>!p.delivered)?'份额已收到；本笔结算还有待处理项，详见交易详情。':''};
  }
  function harvestSummary(result,metadata,context,options={}){
    const legacy={'收取并向当前持有人分发 BEM':'claim','一键分发实际 BEM':'batch','重试原受益人 BEM 到账':'retry'},mode=metadata?.kind==='harvest'?metadata.mode:!metadata?legacy[options.title]:null;
    if(!mode||options.approvalOnly)return null;
    const unknown={success:false,title:'收取结果待核验',message:'到账数量暂未核验。请查看原交易，不要重复收取。',tone:'orange',amount:null,warning:'',action:'#my'},same=(a,b)=>typeof a==='string'&&typeof b==='string'&&/^0x[0-9a-f]{40}$/i.test(a)&&a.toLowerCase()===b.toLowerCase(),id=x=>typeof x==='string'&&/^[1-9]\d*$/.test(x),value=x=>typeof x==='string'&&/^\d+$/.test(x);
    if(result?.status===0)return {...unknown,title:'收取未成功',message:'链上交易已回滚，本次没有完成收取。已消耗的 Gas 不会退回。'};
    if(!['claim','batch','retry'].includes(mode)||!result?.confirmed||!same(result.transactionFrom,context?.account)||!same(result.transactionTo,context?.sharesAddress)||!same(context?.bemAddress,context?.bemAddress))return unknown;
    if(!['payments','distributions','batchResults','bemTransfers'].every(k=>Array.isArray(result[k])))return unknown;
    const payments=result.payments.filter(p=>same(p.emitter,context.sharesAddress)),distributions=result.distributions.filter(d=>same(d.emitter,context.sharesAddress)),batch=result.batchResults.filter(b=>same(b.emitter,context.sharesAddress));
    const ids=metadata?.series||[...new Set((mode==='retry'?payments:distributions.concat(batch)).map(e=>e.series))];
    if(!Array.isArray(ids)||!ids.length||ids.length>4||mode!=='batch'&&ids.length!==1||ids.some(s=>!id(s))||new Set(ids).size!==ids.length||payments.some(p=>!ids.includes(p.series)||!value(p.amount)||BigInt(p.amount)===0n||typeof p.delivered!=='boolean')||distributions.some(d=>!ids.includes(d.series)))return unknown;
    const skipped=mode==='batch'?batch.filter(b=>!b.success).length:0;
    if(mode==='batch'&&(batch.length!==ids.length||ids.some(s=>batch.filter(b=>b.series===s).length!==1)||batch.some(b=>typeof b.success!=='boolean')))return unknown;
    const distributed=mode==='batch'?batch.filter(b=>b.success).map(b=>b.series):mode==='claim'?ids:[];
    if(distributed.some(s=>distributions.filter(d=>d.series===s).length!==1)||distributions.some(d=>!distributed.includes(d.series)))return unknown;
    if(mode==='batch'&&payments.some(p=>!distributed.includes(p.series)))return unknown;
    // Only a matched official BEM Transfer can turn a delivered Payment into an amount shown as received.
    const transfers=result.bemTransfers.filter(t=>same(t.emitter,context.bemAddress)&&same(t.from,context.sharesAddress)),totals=new Map();
    for(const p of payments.filter(p=>p.delivered)){if(!same(p.to,p.to))return unknown;const key=p.to.toLowerCase();totals.set(key,(totals.get(key)||0n)+BigInt(p.amount));}
    if(transfers.some(t=>!same(t.to,t.to)||!value(t.amount)||!totals.has(t.to.toLowerCase())))return unknown;
    for(const [to,total] of totals)if(transfers.filter(t=>same(t.to,to)).reduce((n,t)=>n+BigInt(t.amount),0n)!==total)return unknown;
    const personal=payments.filter(p=>same(p.to,context.account)),received=personal.filter(p=>p.delivered).reduce((n,p)=>n+BigInt(p.amount),0n),pending=personal.filter(p=>!p.delivered).reduce((n,p)=>n+BigInt(p.amount),0n),failed=payments.some(p=>!p.delivered),warning=failed?'有持有人的 BEM 尚未转账成功，已保留原受益人权益，可重试到账。':skipped?'部分矿机本次未收取，请查看详情。':'';
    if(received>0n)return {success:!failed&&!skipped,title:failed||skipped?'BEM 已到账，部分待处理':'收取成功',message:'你已收到 '+units(received,8)+' BEM。',tone:failed||skipped?'orange':'green',amount:units(received,8),warning,action:'#my'};
    if(pending>0n)return {success:false,title:'BEM 待到账',message:'本次分配给你的 '+units(pending,8)+' BEM 转账未成功，权益已保留。请重试到账，不要重复收取。',tone:'orange',amount:null,warning,action:'#my'};
    if(skipped===ids.length||mode==='retry'&&!payments.length)return {success:false,title:'本次未收取',message:mode==='retry'?'本次没有待重试的 BEM。':'所选矿机本次均未收取或被跳过，没有新增 BEM 到账。',tone:'orange',amount:null,warning,action:'#my'};
    return unknown;
  }
  const api={summarize,purchaseSummary,harvestSummary};if(typeof module==='object'&&module.exports)module.exports=api;else root.MinerBusinessResults=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
