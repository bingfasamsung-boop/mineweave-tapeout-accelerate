'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const sha=body=>crypto.createHash('sha256').update(body).digest('hex');
function build(family){
  assert(['fab','rig'].includes(family));
  const name=family==='fab'?'NamedFabHashratePool':'NamedRigHashratePool',file=name+'.sol',source='zz/'+file;
  const extraSources={[source]:{content:fs.readFileSync(path.join(__dirname,file),'utf8')}};
  const before=fs.readFileSync(path.join(__dirname,family==='fab'?'../build/contracts.json':'../rig-h/artifacts.json'));
  const frozen=JSON.parse(before).artifacts;
  const compiled=family==='fab'?require('../build.cjs').build('fab',{extraSources,write:false}).artifacts:
    require('../rig-h/build.cjs').build({extraSources,extraContracts:[[name,source]],write:false});
  for(const key of Object.keys(frozen))if(compiled[key])assert.equal(compiled[key].bytecode,frozen[key].bytecode,'Existing creation code changed: '+family+'/'+key);
  const loan=fs.readFileSync(path.join(__dirname,'../loan-deploy/h-loan-artifacts.json'));
  assert.equal(sha(loan),'48e5504992cd65b104d706838d247cadac6b15f4ccb1311bd8591b570ec50832');
  const chosen=[name,'LegacyShareBridge',family==='fab'?'FabHSpotMarket':'HSpotMarket'];
  const artifacts=Object.fromEntries(chosen.map(key=>[key,compiled[key]]));
  Object.assign(artifacts,JSON.parse(loan).artifacts);
  const data={schema:'mineweave-named-h-build-v1',family,baseHash:sha(before),loanHash:sha(loan),sourceHash:sha(extraSources[source].content),metadataOnly:true,artifacts};
  fs.writeFileSync(path.join(__dirname,family+'-artifacts.json'),JSON.stringify(data)+'\n');
  console.log(JSON.stringify({family,artifacts:chosen,baseCreationCodeUnchanged:true,runtimeBytes:artifacts[name].runtimeBytes}));
  return data;
}
if(require.main===module)build(process.argv[2]||'fab');
module.exports={build};
