'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const source = path.join(root, 'source-v134', 'miners');
const baselineFile = path.join(root, 'source-v134', 'manifest.json');
const baseline = JSON.parse(fs.readFileSync(baselineFile, 'utf8'));
const output = path.join(root, 'dist');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const walk = (dir, prefix = '') => fs.readdirSync(dir, {withFileTypes: true}).flatMap(e => {
  assert(!e.isSymbolicLink(), 'SYMLINK_NOT_ALLOWED');
  return e.isDirectory() ? walk(path.join(dir, e.name), prefix + e.name + '/') : [prefix + e.name];
}).sort();
const once = (text, from, to) => {
  assert.equal(text.split(from).length, 2, 'EXACT_SOURCE_FRAGMENT_REQUIRED: ' + from.slice(0, 90));
  return text.replace(from, to);
};

assert.equal(baseline.schema, 'mineweave-vendored-miner-source-v134');
assert.equal(baseline.cloudVersion, 134);
assert.equal(baseline.commit, 'd372a5bcec614d0183d0ca9956a30ccfbb85fe91');
const names = walk(source);
const input = Object.fromEntries(names.map(name => {
  const bytes = fs.readFileSync(path.join(source, name));
  assert.equal(hash(bytes), baseline.files['miners/' + name]?.sha256, 'V134_SOURCE_HASH_CHANGED: ' + name);
  assert.equal(bytes.length, baseline.files['miners/' + name]?.bytes, 'V134_SOURCE_SIZE_CHANGED: ' + name);
  return [name, bytes];
}));
assert.equal(names.length, Object.keys(baseline.files).filter(n => n.startsWith('miners/')).length);
const bemOverlayRoot = path.join(root, 'overlays', 'bem-ltv-v1');
const bemOverlay = JSON.parse(fs.readFileSync(path.join(bemOverlayRoot, 'manifest.json'), 'utf8'));
assert.equal(bemOverlay.schema, 'mineweave-reviewed-bem-ltv-overlay-v1');
assert.equal(bemOverlay.bps, 6000);
for (const [name, row] of Object.entries(bemOverlay.files)) {
  const bytes = fs.readFileSync(path.join(bemOverlayRoot, name));
  assert.equal(hash(bytes), row.sha256, 'REVIEWED_BEM_OVERLAY_HASH_CHANGED: ' + name);
  assert.equal(bytes.length, row.bytes, 'REVIEWED_BEM_OVERLAY_SIZE_CHANGED: ' + name);
}
const mobileTicketFile = path.join(root, 'overrides', 'mobile-ticket-v1.css');
const mobileTicketCss = fs.readFileSync(mobileTicketFile);

// This generated directory is the only deletion target. It cannot resolve outside this project.
assert.equal(path.dirname(output), root);
if (fs.existsSync(output)) {
  assert(!fs.lstatSync(output).isSymbolicLink(), 'OUTPUT_MUST_NOT_BE_A_SYMLINK');
  assert.equal(fs.realpathSync(output), output, 'OUTPUT_RESOLVED_PATH_CHANGED');
  fs.rmSync(output, {recursive: true});
}
fs.mkdirSync(path.join(output, 'miners'), {recursive: true});
for (const name of names) {
  fs.mkdirSync(path.dirname(path.join(output, 'miners', name)), {recursive: true});
  fs.writeFileSync(path.join(output, 'miners', name), input[name]);
}
const read = name => input[name].toString('utf8');
const write = (name, text) => fs.writeFileSync(path.join(output, 'miners', name), text);
const rpc = require('../overlays/bsc-read-rpc.cjs');
const bemForm = fs.readFileSync(path.join(bemOverlayRoot, 'bem-ltv-form.js'), 'utf8');
write('bem-ltv-form.js', rpc.transformBemForm(bemForm, once));
for (const name of rpc.modules) {
  const original = name === 'bem-ltv-read.js' ? fs.readFileSync(path.join(bemOverlayRoot, name), 'utf8') : read(name);
  write(name, rpc.transform(name, original, once));
}
write('hashpool-next-ui.js', require(path.join(bemOverlayRoot, 'bem-ltv-transform.cjs')).transformUI(read('hashpool-next-ui.js')));
fs.writeFileSync(path.join(output, 'miners', 'mobile-ticket-v1.css'), mobileTicketCss);
write('workspace-layout.css', once(read('workspace-layout.css'),
  '.wl-trade-head h1 .coin-logo{width:40px;height:40px}',
  '.wl-trade-head h1 .coin-logo{width:40px;height:40px;background:transparent url("./h-token-v1.webp") center/contain no-repeat}'));

const policy = `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' ${rpc.endpoints.join(' ')}; object-src 'none'; base-uri 'none'; form-action 'self'; frame-src 'none'; upgrade-insecure-requests`;
let html = read('index.html');
const xlayer = require('./xlayer-site.cjs');
html = once(html, '<option value="196" disabled>X Layer · 后续启用</option>', '<option value="196">X Layer</option>');
// Ended promotional copy is removed before HTML is served; business fundraising routes remain.
const expiredActivity = html.match(/<!-- Experience activity: independent presentation only; no wallet or transaction handlers\. -->[\s\S]*?<!-- \/Experience activity -->/g);
assert.equal(expiredActivity?.length, 1, 'EXPIRED_ACTIVITY_BLOCK_MUST_BE_UNIQUE');
assert(expiredActivity[0].includes('一起体验，开团有礼') && expiredActivity[0].includes('11 月 5 日截止'), 'EXPIRED_ACTIVITY_IDENTITY_CHANGED');
assert(!/<script\b|\sdata-action=|\bid="(?:content|read-status|operation-status)"/.test(expiredActivity[0]), 'ACTIVITY_BLOCK_MUST_REMAIN_PRESENTATION_ONLY');
html = once(html, expiredActivity[0], '');
const expiredActivityStyle = html.match(/<link rel="stylesheet" href="\/miners\/experience-activity\.css\?release=[^"]+">/g);
assert.equal(expiredActivityStyle?.length, 1, 'EXPIRED_ACTIVITY_STYLESHEET_MUST_BE_UNIQUE');
html = once(html, expiredActivityStyle[0], '');
html = once(html, html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)[1], policy);
html = once(html, '<link rel="preconnect" href="https://api.tapeflow.world" crossorigin>', rpc.endpoints.map(url => `<link rel="preconnect" href="${url}" crossorigin>`).join(''));
html = html.replaceAll('拼好矿 · TapeFlow', '拼好矿 · MineWeave');
html = once(html, 'content="TapeFlow 矿机合伙：', 'content="MineWeave 拼好矿：');
html = once(html, '<meta property="og:site_name" content="TapeFlow">', '<meta property="og:site_name" content="MineWeave · 拼好矿">');
html = once(html, 'https://tapeflow.world/miners/?chain=56#campaigns', 'https://mineweave.store/');
html = html.replaceAll('https://tapeflow.world/miners/pinhaokuang-share-icon-v1.png', 'https://mineweave.store/miners/pinhaokuang-share-icon-v1.png');
html = once(html, '<title>拼好矿 · MineWeave</title>', '<title>拼好矿 · MineWeave</title><link rel="canonical" href="https://mineweave.store/">');
html = once(html, '<link rel="icon" href="/miners/assets/tapeflow-mark.svg">', '<link rel="icon" type="image/png" href="/miners/pinhaokuang-share-icon-v1.png">');
html = once(html, '<a class="brand" href="#market"><img src="/miners/assets/tapeflow-mark.svg" alt=""><span><span id="brand-name">TapeFlow</span><small>一起持有 · 按份收取 BEM</small>', '<a class="brand" href="/?chain=56#market"><img src="/miners/pinhaokuang-bem-icon-v3.webp" alt=""><span><span id="brand-name">拼好矿</span><small>MineWeave · 按份收取 BEM</small>');
html = once(html, 'href="/?network=bsc#home">返回 TapeFlow</a>', 'href="https://tapeflow.world/?network=bsc#home" target="_blank" rel="noopener noreferrer">TapeFlow 生态</a>');
html = once(html, '<a class="mobile-brand" href="/?network=bsc#home" aria-label="TapeFlow 首页"><img src="/miners/assets/tapeflow-mark.svg" width="24" height="28" alt=""><span>TapeFlow</span></a>', '<a class="mobile-brand" href="/?chain=56#market" aria-label="拼好矿 MineWeave 首页"><img src="/miners/pinhaokuang-bem-icon-v3.webp" width="28" height="28" alt=""><span>拼好矿</span></a>');
html = once(html, '<small>仅显示余额；交易仍需在钱包确认。</small></div></details>', '<small>仅显示余额；交易仍需在钱包确认。</small><a href="https://tapeflow.world/miners/?chain=56#my" target="_blank" rel="noopener noreferrer" title="旧站浏览器保存的草稿与待核验操作记录仍在旧站">旧站操作记录</a></div></details>');
html = once(html, '<footer><p>TapeFlow · 按份持有，共享矿机实际产出</p>', '<footer><p>拼好矿 · MineWeave · 按份持有，共享矿机实际产出</p>');
const bemScriptAnchor = html.match(/<script src="\/miners\/hashpool-next-ui\.js\?release=[^"]+" defer><\/script>/g);
assert.equal(bemScriptAnchor?.length, 1, 'BEM_SCRIPT_ANCHOR_MUST_BE_UNIQUE');
html = once(html, bemScriptAnchor[0], '<script src="/miners/bem-ltv-read.js?release=pending" defer></script><script src="/miners/bem-ltv-form.js?release=pending" defer></script>' + bemScriptAnchor[0]);
html = once(html, '</head>', '<link rel="stylesheet" href="/miners/mobile-ticket-v1.css?release=pending"></head>');

// Keep public API classification in the existing gateway. Never expose the management backend.
write('release-client.js', `/* MineWeave standalone, based on TapeFlow v134. Public URLs only; no wallet action. */
(()=>{'use strict';
const local=location.protocol==='http:'&&['127.0.0.1','localhost'].includes(location.hostname),live=location.protocol==='https:'&&['mineweave.store','www.mineweave.store'].includes(location.hostname)&&!location.port;
const api=url=>{if(!/^\\/api\\/[a-z][a-z0-9/-]*(?:\\?[^#]*)?$/.test(url))throw Error('查询入口无效');if(!local&&!live)throw Error('请通过 MineWeave 官方入口访问');return '/api/miner-coop'+url;};
const link=()=>{const u=new URL(location.href);u.pathname='/';if(live){u.protocol='https:';u.host='mineweave.store';}return u;};
const shareNote=local?'本地发布候选预览：此链接只能在本机打开，尚未发布。':'此链接绑定 BSC、拼单合约和编号。任何持有链接的人都可参与；私人拼单不在广场展示，但链上记录公开。';
globalThis.MinerRelease=Object.freeze({api,link,shareNote,local});
document.addEventListener('DOMContentLoaded',()=>{for(const el of document.querySelectorAll('.local-environment'))el.textContent=local?'发布候选 · 尚未上线':'BSC · 链上结果可核验';for(const el of document.querySelectorAll('.header-title>small'))el.textContent=local?'矿机合伙 · 发布候选预览':'矿机合伙 · BSC';for(const el of document.querySelectorAll('.live-marker'))el.textContent=local?'本地候选版':'BSC 主网';});
})();
`);
write('browser-boundary.js', once(read('browser-boundary.js'), 'https://tapeflow.world/miners/', 'https://mineweave.store/'));
let wallet = read('wallet-guide.js');
wallet = once(wallet, "['tapeflow.world','bsc.tapeflow.world','x.tapeflow.world'].includes(source.hostname)&&source.pathname==='/miners/'", "['mineweave.store','www.mineweave.store'].includes(source.hostname)&&['/','/index.html','/miners/','/miners/index.html'].includes(source.pathname)");
wallet = once(wallet, 'https://tapeflow.world/miners/?chain=56', 'https://mineweave.store/?chain=56');
wallet = once(wallet, '<strong>tapeflow.world</strong>', '<strong>mineweave.store</strong>');
wallet = once(wallet, "['#market','#campaigns','#my'].includes(source.hash)", "['#market','#campaigns','#my','#p2p','#hashpool','#earnings','#trades'].includes(source.hash)");
write('wallet-guide.js', wallet);
let app = read('mainnet-app.js');
app = once(app, "$('#brand-name').textContent=chain===196?'TapeFlow X':'TapeFlow';", "$('#brand-name').textContent='拼好矿';");
app = once(app, '请在钱包内置浏览器打开 TapeFlow 官方页面', '请在钱包内置浏览器打开 MineWeave 官方页面');
app = require('../overrides/customer-reads.cjs')(app, once);
app = xlayer.integrateApp(app, once);
write('mainnet-app.js', app);

write('hashrate-labels.js',fs.readFileSync(path.join(root,'overrides/hashrate-labels.js'),'utf8'));
write('hashrate-labels.css',fs.readFileSync(path.join(root,'overrides/hashrate-labels.css'),'utf8'));
const languages={...require('../overrides/language-en.json'),...require('../overrides/language-copy.json')};
const languageCode=fs.readFileSync(path.join(root,'overrides/language-runtime.js'),'utf8');
assert.equal(languageCode.split('/* MINEWEAVE_ENGLISH */').length,2,'LANGUAGE_DICTIONARY_ANCHOR');
write('first-paint.js',languageCode.replace('/* MINEWEAVE_ENGLISH */',JSON.stringify(languages))+'\n'+read('first-paint.js'));
write('language.css',fs.readFileSync(path.join(root,'overrides/language.css'),'utf8'));
const labelsAnchor=html.match(/<script src="\/miners\/ethers\.js\?release=[^"]+" defer><\/script>/)[0];
html=once(html,labelsAnchor,'<script src="/miners/hashrate-labels.js?release=pending" defer></script>'+labelsAnchor);
html=once(html,'</head>','<link rel="stylesheet" href="/miners/hashrate-labels.css?release=pending"></head>');
html=once(html,'</head>','<link rel="stylesheet" href="/miners/language.css?release=pending"></head>');

// Fingerprints follow output bytes, including transformed runtime adapters.
const startup = require('./startup-assets.cjs')(html, name => fs.readFileSync(path.join(output,'miners',name),'utf8'), write);
html = startup.html;
html = html.replace(/((?:src|href)="\/miners\/)([^"?]+)\?release=[^"&]+/g, (all, prefix, name) => {
  const file = path.join(output, 'miners', name);
  assert(fs.existsSync(file), 'HTML_ASSET_MISSING: ' + name);
  return prefix + name + '?release=mw1-' + hash(fs.readFileSync(file)).slice(0, 12);
});
write('index.html', html);
fs.writeFileSync(path.join(output, 'index.html'), html);
xlayer.build(root, output, hash);
fs.writeFileSync(path.join(output, 'robots.txt'), 'User-agent: *\nAllow: /\nSitemap: https://mineweave.store/sitemap.xml\n');
fs.writeFileSync(path.join(output, 'sitemap.xml'), '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://mineweave.store/</loc></url><url><loc>https://mineweave.store/xlayer/</loc></url></urlset>\n');
const headers = {
  'Content-Security-Policy': policy.replace("frame-src 'none'", "frame-ancestors 'none'; frame-src 'none'"),
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Strict-Transport-Security': 'max-age=31536000'
};
fs.writeFileSync(path.join(output, '_headers'), '/*\n' + Object.entries(headers).map(([k, v]) => '  ' + k + ': ' + v).join('\n') + '\n');
const files = Object.fromEntries(walk(output).map(name => {const bytes = fs.readFileSync(path.join(output, name));return [name, {sha256: hash(bytes), bytes: bytes.length}];}));
const changed = names.filter(name => files['miners/' + name].sha256 !== baseline.files['miners/' + name].sha256);
const manifest = {
  schema: 'mineweave-standalone-v1', sourceVersion: 134, sourceCommit: baseline.commit,
  canonical: 'https://mineweave.store/', apiPrefix: '/api/miner-coop', upstreamPrefix: '/miner-coop',
  sourceFileCount: names.length, copiedBusinessFilesUnchanged: names.length - changed.length,
  transformed: changed,
  enhancements: {
    startupAssets: startup.groups,
    languages: {supported:['zh','en'],storageKey:'mineweave.language',dictionaryEntries:Object.keys(languages).length,presentationOnly:true},
    bscReadRpc: {endpoints: rpc.endpoints},
    bemLtv: {version: 'bem-ltv-v1', bps: 6000, sourceManifestSha256: hash(fs.readFileSync(path.join(bemOverlayRoot, 'manifest.json'))), scope: bemOverlay.scope, typingRequestsWallet: false, contractAndBackendUnchanged: true},
    mobileTicket: {version: 'mobile-ticket-v1', maximumViewportWidth: 600, sha256: hash(mobileTicketCss)}
  },
  headers, files
};
fs.writeFileSync(path.join(root, 'release-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({ok: true, sourceVersion: 134, files: Object.keys(files).length, sourceFileCount: names.length, transformed: changed, output}));
