'use strict';
const fs=require('node:fs'),path=require('node:path');
const {root,solc,projectRequire}=require('../../../../tapeflow-site-source/dev/miner-coop/scripts/runtime.cjs');
const {hashrateSources}=require('../hashrate/sources.cjs');
const input=hashrateSources(root);
const sources={
  'hashpool/HashratePool.sol':{content:input['hashpool/HashratePool.sol'].content.replace('MineWeave FAB Hashrate','MineWeave RIG Hashrate')},
  'hashpool/LegacyShareBridge.sol':{content:input['hashpool/LegacyShareBridge.sol'].content.replace('MineWeave FAB share collateral','MineWeave RIG share collateral')},
  'RigHashrate.sol':{content:fs.readFileSync(path.join(__dirname,'RigHashrate.sol'),'utf8')},
  'spot-exchange/HSpotMarket.sol':{content:fs.readFileSync(path.join(root,'spot-exchange/HSpotMarket.sol'),'utf8').replace(/\r\n/g,'\n')}
};
const oz=path.dirname(projectRequire.resolve('@openzeppelin/contracts/package.json'));
const settings={optimizer:{enabled:true,runs:100},viaIR:true,evmVersion:'paris',
  outputSelection:{'*':{'*':['abi','evm.bytecode.object','evm.deployedBytecode.object','evm.deployedBytecode.immutableReferences']}}};
function build(options={}){
  const inputSources={...sources,...options.extraSources};
  for(const name of Object.keys(options.extraSources||{}))if(sources[name]||!name.startsWith('zz/'))throw Error('Invalid additional source');
  const out=JSON.parse(solc.compile(JSON.stringify({language:'Solidity',sources:inputSources,settings}),{import(name){
    return name.startsWith('@openzeppelin/contracts/')?{contents:fs.readFileSync(path.join(oz,name.slice('@openzeppelin/contracts/'.length)),'utf8')}:{error:'Unknown import '+name};
  }}));
  for(const e of out.errors||[])if(e.severity==='error')throw Error(e.formattedMessage);
  const artifacts={};
  const selection=[['RigHashrateSource','RigHashrate.sol'],['RigHashratePool','RigHashrate.sol'],['LegacyShareBridge','hashpool/LegacyShareBridge.sol'],['HSpotMarket','spot-exchange/HSpotMarket.sol'],...(options.extraContracts||[])];
  for(const [name,source] of selection){
    const c=out.contracts[source][name],evm=c.evm;
    const runtimeBytes=evm.deployedBytecode.object.length/2, argumentBytes=c.abi.find(x=>x.type==='constructor').inputs.length*32;
    if(runtimeBytes>24576 || evm.bytecode.object.length/2+argumentBytes>49152)throw Error(name+' exceeds EVM code limit');
    artifacts[name]={abi:c.abi,bytecode:'0x'+evm.bytecode.object,runtimeBytes};
  }
  if(options.write!==false)fs.writeFileSync(path.join(__dirname,'artifacts.json'),JSON.stringify({compiler:solc.version(),artifacts})+'\n');
  return artifacts;
}
if(require.main===module)console.log(Object.keys(build()).join(', '));
module.exports={build};
