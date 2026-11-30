const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { root, solc, projectRequire } = require('../../../tapeflow-site-source/dev/miner-coop/scripts/runtime.cjs');

const originalFiles = [
  'contracts/MinerCustody.sol', 'contracts/MinerCertificateMetadata.sol',
  'contracts/MinerShares.sol', 'contracts/DualMinerRescueController.sol',
  'contracts/NativeRigMarket.sol', 'contracts/XLayerRigAdapter.sol',
  'fresh-v2/MinerSharesV2.sol', 'fresh-v2/MinerShareExchangeV3.sol',
  'fresh-v2/MinerCampaignsV2.sol', 'spot-exchange/HSpotMarket.sol',
  'lending-direct/DirectPolicyP2PLending.sol', 'hashpool-next/HashrateP2PLending.sol',
  'hashpool-next/P2PSettlementMath.sol',
];
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const compiledFile = path.join(__dirname, 'build', 'contracts.json');

function build(family = 'fab', options = {}) {
  if (!['fab', 'rig'].includes(family)) throw Error('Unknown miner family');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mineweave-fab-solc-'));
  try {
    const files = family === 'fab' ? originalFiles : originalFiles.filter(
      name => name.startsWith('contracts/') || name.startsWith('fresh-v2/'));
    for (const name of files) {
      const source = fs.readFileSync(path.join(root, name), 'utf8').replace(/\r\n/g, '\n');
      fs.mkdirSync(path.dirname(path.join(work, name)), { recursive: true });
      fs.writeFileSync(path.join(work, name), source);
    }
    if (family === 'fab') {
      for (const patch of ['fab-markets.patch','fmm-wallet-bids.patch'])
        execFileSync('git', ['apply', '--whitespace=nowarn', path.join(__dirname, patch)], { cwd: work });
    }
    const sources = Object.fromEntries(files.map(name =>
      [name, { content: fs.readFileSync(path.join(work, name), 'utf8') }]));
    if (family === 'fab') {
      sources['FabMiningSource.sol'] = { content: fs.readFileSync(path.join(__dirname, 'contracts/FabMiningSource.sol'), 'utf8') };
      Object.assign(sources, require('./hashrate/sources.cjs').hashrateSources(root));
    }
    for (const [name,value] of Object.entries(options.extraSources || {})) {
      if (sources[name] || !name.startsWith('zz/')) throw Error('Invalid additional source');
      sources[name]=value;
    }
    const settings = { optimizer: { enabled: true, runs: 100 }, viaIR: true, evmVersion: 'paris',
      remappings: ['MinerCustody.sol=contracts/MinerCustody.sol','MinerCertificateMetadata.sol=contracts/MinerCertificateMetadata.sol'],
      outputSelection: { '*': { '*': ['abi','evm.bytecode.object','evm.deployedBytecode.object'] } } };
    const deps = path.dirname(projectRequire.resolve('@openzeppelin/contracts/package.json'));
    const compiled = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources, settings }), { import(name) {
      return name.startsWith('@openzeppelin/contracts/')
        ? { contents: fs.readFileSync(path.join(deps, name.slice('@openzeppelin/contracts/'.length)), 'utf8') }
        : { error: 'Missing dependency ' + name };
    }}));
    for (const e of compiled.errors || []) if (e.severity === 'error') throw Error(e.formattedMessage);
    const artifacts = {};
    for (const [source, entries] of Object.entries(compiled.contracts)) {
      if (!sources[source]) continue;
      for (const [name, c] of Object.entries(entries)) {
        if (!c.evm.bytecode.object) continue;
        const size = c.evm.deployedBytecode.object.length / 2;
        const initSize = c.evm.bytecode.object.length / 2;
        if (size > 24576 || initSize > 49152) throw Error(`${name}: runtime ${size}/24576, init ${initSize}/49152 bytes`);
        artifacts[name] = { source, abi: c.abi, bytecode: '0x'+c.evm.bytecode.object, runtimeBytes: size };
      }
    }
    const out = { compiler: solc.version(), sources: Object.fromEntries(Object.entries(sources).map(([k,v]) => [k, digest(v.content)])), artifacts };
    fs.mkdirSync(path.dirname(compiledFile), { recursive: true });
    const target = family === 'fab' ? compiledFile : path.join(path.dirname(compiledFile), 'rig-contracts.json');
    if (options.write !== false) fs.writeFileSync(target, JSON.stringify(out)+'\n');
    return out;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
if (require.main === module) console.log(Object.keys(build(process.argv[2]).artifacts).join(', '));
module.exports = { build, compiledFile };
