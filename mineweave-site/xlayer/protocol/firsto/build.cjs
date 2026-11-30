'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {root,solc,projectRequire}=require('../../../../tapeflow-site-source/dev/miner-coop/scripts/runtime.cjs');
const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
function build(extra={}) {
  const files=['contracts/MinerCustody.sol','contracts/MinerShares.sol','contracts/MinerCertificateMetadata.sol','firsto/FirstoOrderBook.sol','atomic/AtomicCampaignBase.sol'];
  const sources=Object.fromEntries(files.map(name=>[name,{content:fs.readFileSync(path.join(root,name),'utf8')}])) ;
  for(const name of ['XLayerFirstoOrderBook.sol','XLayerFirstoCampaigns.sol']) sources[name]={content:fs.readFileSync(path.join(__dirname,name),'utf8')};
  Object.assign(sources,extra);
  const oz=path.dirname(projectRequire.resolve('@openzeppelin/contracts/package.json'));
  const out=JSON.parse(solc.compile(JSON.stringify({language:'Solidity',sources,settings:{optimizer:{enabled:true,runs:100},viaIR:true,evmVersion:'paris',
    remappings:['MinerCustody.sol=contracts/MinerCustody.sol','MinerCertificateMetadata.sol=contracts/MinerCertificateMetadata.sol'],
    outputSelection:{'*':{'*':['abi','evm.bytecode.object','evm.deployedBytecode.object']}}}}),{import:name=>name.startsWith('@openzeppelin/contracts/')?
      {contents:fs.readFileSync(path.join(oz,name.slice('@openzeppelin/contracts/'.length)),'utf8')}:{error:name}}));
  for(const e of out.errors||[])if(e.severity==='error')throw Error(e.formattedMessage);
  const artifacts={};
  for(const file of Object.keys(sources))for(const [name,c] of Object.entries(out.contracts[file])) {
    if(!c.evm.bytecode.object)continue;
    const runtimeBytes=c.evm.deployedBytecode.object.length/2;
    if(runtimeBytes>24576||c.evm.bytecode.object.length/2>49152)throw Error('Contract size limit '+name);
    artifacts[name]={abi:c.abi,bytecode:'0x'+c.evm.bytecode.object,runtimeBytes};
  }
  return {compiler:solc.version(),sourceHashes:Object.fromEntries(Object.entries(sources).map(([k,v])=>[k,sha(v.content)])),artifacts};
}
if(require.main===module){
  const out=build();const bytes=JSON.stringify(out)+'\n';fs.writeFileSync(path.join(__dirname,'artifacts.json'),bytes);
  const abi=Object.fromEntries(['XLayerFirstoOrderBook','XLayerFirstoCampaigns'].map(name=>[name,out.artifacts[name].abi]));
  fs.writeFileSync(path.join(__dirname,'../../firsto-abi.js'),'window.MineWeaveFirstoAbi='+JSON.stringify(abi)+';\n');
  console.log(sha(bytes),Object.fromEntries(Object.entries(abi).map(([n])=>[n,out.artifacts[n].runtimeBytes])));
}
module.exports={build};
