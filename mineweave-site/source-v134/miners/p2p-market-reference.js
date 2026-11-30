(function(global){
 'use strict';
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function number(value){if(typeof value!=='string'||!/^\d+$/.test(value)||value.length>78||BigInt(value)<=0n)return'—';const n=BigInt(value),unit=10n**18n,whole=n/unit,places=whole>=1000n?2:whole>=1n?4:8,part=String(n%unit).padStart(18,'0').slice(0,places).replace(/0+$/,'');return whole===0n&&!part?'< 0.00000001':String(whole)+(part?'.'+part:'');}
 function render(data,now,icon=()=>'',coin=()=> ''){
  const valid=data?.schema==='h-market-reference-v1'&&data.chainId===56&&Number.isSafeInteger(data.timestamp)&&data.timestamp<=now+15&&now-data.timestamp<=90;
  const fresh=x=>valid&&x?.available===true&&Number.isSafeInteger(x.observedAt)&&x.observedAt<=now&&now-x.observedAt<=300;
  const h=fresh(data?.perH)?data.perH:null,usdt=h&&data.fx?.available&&data.fx.observedAt<=now&&now-data.fx.observedAt<=3600?h.usdt:null;
  const value=(n,unit)=>'<strong>'+esc(number(n))+' <small>'+unit+'</small></strong>';
  const floor=name=>{const x=fresh(data?.floors?.[name])?data.floors[name]:null;return'<div class="hn-reference-floor"><span>'+icon('miner')+name+' 地板参考</span>'+value(x?.bnb,'BNB')+'<small>'+(x?esc(x.samples)+' 台已核验样本':'暂无有效样本')+'</small></div>';};
  return'<div class="hn-reference-main"><span class="hn-reference-icon" aria-hidden="true">'+coin('H')+'</span><div><span class="hn-reference-label">每 H 约合 <em>地板参考</em></span><div class="hn-reference-price">'+coin('USDT')+value(usdt,'USDT')+'<span class="hn-reference-equals">≈</span>'+coin('BNB')+value(h?.bnb,'BNB')+'</div></div></div><div class="hn-reference-floors" aria-label="当前矿机地板价">'+floor('TapeOut')+floor('Behemoth')+'</div><div class="hn-reference-note">'+(h?'Firsto 已核验普通矿机挂牌 ÷ 实际算力':'正在核验行情；样本不足或过期时显示 —，不是零价值')+' · 非 H 成交价／兑换保证 · '+(usdt?'按 BNB/USD ÷ USDT/USD 换算':'USDT 换算未核验时不显示估值')+'<details><summary>来源与更新时间</summary><p>'+esc(data?.source||'Firsto 已核验挂牌样本')+'；'+esc(data?.scope||'有界候选样本，不保证全市场最低价')+'。每 H 折算需至少 3 台矿机、3 个卖家地址；不同地址不等于独立卖家。不参与借贷额度或交割。</p><p>挂牌核验：'+(h?esc(new Date(h.observedAt*1000).toLocaleString()):'—')+'；换算报价：'+(usdt?esc(new Date(data.fx.observedAt*1000).toLocaleString()):'—')+'。</p></details></div>';
 }
 function create({api,clock=Date.now,icon,coin,set=setTimeout,clear=clearTimeout,visible=()=>!global.document?.hidden}={}){
  let target=null,data=null,timer=null,reading=false,stopped=false,attempt=0;
  const paint=()=>{if(target?.isConnected){const expanded=target.querySelector?.('details')?.open;target.innerHTML=render(data,Math.floor(clock()/1000),icon,coin);if(expanded)target.querySelector('details').open=true;}};
  async function load(){if(stopped||reading)return;reading=true;try{if(visible()){const next=await api('/api/hashpool-next/app/market-reference');if(!stopped)data=next;}}catch{if(!stopped)data=null;}finally{reading=false;if(!stopped){paint();timer=set(()=>{timer=null;void load();},attempt++<8?8000:30000);}}}
  return{paint(node){target=node;paint();if(!reading&&!timer&&!stopped)void load();},dispose(){stopped=true;target=null;if(timer)clear(timer);timer=null;}};
 }
 const api={number,render,create};if(typeof module==='object'&&module.exports)module.exports=api;else global.P2PMarketReference=Object.freeze(api);
})(typeof globalThis==='object'?globalThis:this);
