/* First-paint presentation only: no wallet, storage, network or transactions. */
(()=>{'use strict';
 const titles={market:'份额交易',campaigns:'拼单广场',my:'我的矿机',p2p:'P2P 借贷',hashpool:'算力交易',earnings:'BEM 收益记录',trades:'份额交易查询'};
 const route=()=>Object.hasOwn(titles,location.hash.slice(1))?location.hash.slice(1):'market';
 document.documentElement.dataset.phkRoute=route();
 function paint(){
  if(!document.querySelector('#content [data-phk-initial]'))return;
  const name=route();document.documentElement.dataset.phkRoute=name;
  const title=document.getElementById('page-title');if(title)title.textContent=titles[name];
  for(const link of document.querySelectorAll('.sidebar>nav a')){const active=link.hash==='#'+name;link.classList.toggle('active',active);if(active)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');}
  document.body?.classList.toggle('hashpool-page',name==='hashpool'||name==='p2p');
 }
 document.addEventListener('DOMContentLoaded',paint,{once:true});
 window.addEventListener('hashchange',paint);
})();
