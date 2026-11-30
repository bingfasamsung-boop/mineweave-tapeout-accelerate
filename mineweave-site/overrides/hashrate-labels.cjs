'use strict';
const assert=require('node:assert/strict');
const methods={
  'hashpool-next-ui.js':{root:'global',sync:['paint','open']},
  'hashpool-spot-ui.js':{root:'global',sync:['paintForm','paintBook','paintOrders','modal']},
  'hashpool-transfer-ui.js':{root:'root',sync:['paintEntry','say','clearPreview','showProgress'],async:['loadBalance','preview','open']}
};
function transform(name,source){
  const config=methods[name];assert(config,name);
  if(name==='hashpool-transfer-ui.js'){
    const from="const label=p?'查看转账进度':'H 转账',span=";
    assert.equal(source.split(from).length,2,'HASHRATE_TRANSFER_ENTRY_LABEL');
    source=source.replace(from,"const label=root.MineWeaveHashrateLabels?.copy(p?'查看转账进度':'H 转账','bsc')||(p?'查看转账进度':'H 转账'),span=");
  }
  for(const async of [false,true])for(const method of config[async?'async':'sync']||[]){
    const head=(async?'async ':'')+'function '+method+'(';
    assert.equal(source.split(head).length,2,'HASHRATE_LABEL_BOUNDARY: '+name+'/'+method);
    const raw='unlabelled_'+method,apply=config.root+'.MineWeaveHashrateLabels?.apply(host,\'bsc\');';
    const wrapper=(async?'async ':'')+'function '+method+'(){try{return '+(async?'await ':'')+raw+'.apply(this,arguments);}finally{'+apply+'}}\n  ';
    source=source.replace(head,wrapper+(async?'async ':'')+'function '+raw+'(');
  }
  return source;
}
module.exports={modules:Object.keys(methods),transform};
