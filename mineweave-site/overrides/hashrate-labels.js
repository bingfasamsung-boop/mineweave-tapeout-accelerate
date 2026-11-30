(function(root){
  'use strict';
  const names=Object.freeze({bsc:'H',fab:'FAB-H',rig:'X-BEM-H'});
  const unit=family=>{if(!Object.hasOwn(names,family))throw Error('Unknown hashrate family');return names[family];};
  const copy=(text,family)=>String(text??'').replace(/\bRIG H\b/g,unit(family)).replace(/(^|[^A-Za-z0-9-])H(?![A-Za-z0-9-])/g,(_,prefix)=>prefix+unit(family));
  // Run synchronously at presentation boundaries. Never change input values,
  // operation keys, addresses, data attributes or the reviewed transaction plan.
  function apply(host,family){
    if(!host)return;
    const doc=host.ownerDocument,walk=doc.createTreeWalker(host,4),texts=[];
    while(walk.nextNode())texts.push(walk.currentNode);
    for(const node of texts){
      const parent=node.parentElement;
      if(!parent||parent.closest('script,style,code,pre,textarea'))continue;
      const next=copy(node.data,family);if(next===node.data)continue;
      const option=parent.closest('option');
      if(option&&!option.hasAttribute('value'))option.setAttribute('value',option.value);
      node.data=next;
    }
    for(const el of host.querySelectorAll('[aria-label],[title],[placeholder]')){
      if(el.closest('script,style,code,pre,textarea'))continue;
      for(const name of ['aria-label','title','placeholder'])if(el.hasAttribute(name)){
        const old=el.getAttribute(name),next=copy(old,family);if(next!==old)el.setAttribute(name,next);
      }
    }
  }
  const api=Object.freeze({unit,copy,apply});
  if(typeof module==='object'&&module.exports)module.exports=api;else root.MineWeaveHashrateLabels=api;
})(typeof globalThis==='object'?globalThis:this);
