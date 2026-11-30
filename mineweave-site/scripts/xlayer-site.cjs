'use strict';
const fs = require('node:fs');
const path = require('node:path');
const files = ['assets.json', 'site.css', 'desks-view.css', 'spot-view.css', 'business/markets.json', 'business/abi.js', 'business/catalog.js',
  'business/operations.js','business/loan-catalog.js','business/loan-operations.js','business/business.js',
  'xlayer.js', 'market-views.js','market-data.js','desks-view.js','spot-view.js','firsto-core.js','firsto.js','firsto-abi.js','workspace.js', 'index.html'];

function integrateApp(source, once) {
  let app = once(source, "const next=Number(e.target.value);try{C.assertTransactionChain(next);",
    "const next=Number(e.target.value);if(next===196){location.assign('/xlayer/'+location.hash);return;}try{C.assertTransactionChain(next);");
  app = once(app, "chain=params.has('chain')?Number(params.get('chain')):56;C.assertTransactionChain(chain);",
    "chain=params.has('chain')?Number(params.get('chain')):56;if(chain===196){location.replace('/xlayer/'+location.hash);return;}C.assertTransactionChain(chain);");
  return app;
}

function build(root, output, hash) {
  const source = path.join(root, 'xlayer'), destination = path.join(output, 'xlayer');
  fs.mkdirSync(destination, {recursive:true});
  const version = relative => '?release=mwx-' + hash(fs.readFileSync(path.join(output,relative))).slice(0,12);
  for (const name of files) {
    let body = fs.readFileSync(path.join(source,name),'utf8');
    if(name==='site.css')body+='\n'+fs.readFileSync(path.join(root,'overrides/language.css'),'utf8');
    fs.mkdirSync(path.dirname(path.join(destination, name)), {recursive:true});
    if (name === 'xlayer.js') body = body.replace("'/xlayer/assets.json'", "'/xlayer/assets.json" + version('xlayer/assets.json') + "'");
    if (name === 'index.html') {
      const bscHtml = fs.readFileSync(path.join(output,'index.html'),'utf8');
      const initial = bscHtml.match(/(<div class="fp-initial" data-phk-initial>[\s\S]*?<\/div>)\s*<\/main>/);
      if (!initial) throw Error('Shared first-paint layout missing');
      body = body.replace('<!-- X Layer uses the shared route-specific first paint. -->', initial[1].replaceAll('BEM','FAB').replace(/(^|[^A-Za-z0-9-])H(?![A-Za-z0-9-])/g,'$1FAB-H'));
      body = body.replace(/(src|href)="\/(xlayer\/[\w/.-]+\.(?:css|js)|miners\/(?:ethers|wallet-session|first-paint|hashpool-amount|hashrate-labels)\.js|miners\/startup\.css)"/g,
        (_,attr,relative) => attr+'="/'+relative+version(relative)+'"');
    }
    fs.writeFileSync(path.join(destination,name),body);
  }
}

module.exports = {files, integrateApp, build};
