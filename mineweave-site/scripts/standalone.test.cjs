'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'dist');
const source = path.join(root, 'source-v134', 'miners');
const read = name => fs.readFileSync(path.join(output, name), 'utf8');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const manifest = () => JSON.parse(fs.readFileSync(path.join(root, 'release-manifest.json'), 'utf8'));
const html = read('index.html');

function release(href) {
  const scope = {location: new URL(href), URL, document: {addEventListener() {}}};
  vm.runInNewContext(read('miners/release-client.js'), scope);
  return scope.MinerRelease;
}

test('source is exact deployed v134; every business dependency is copied and verified', () => {
  const m = manifest();
  const baseline = JSON.parse(fs.readFileSync(path.join(root, 'source-v134', 'manifest.json'), 'utf8'));
  assert.equal(baseline.schema, 'mineweave-vendored-miner-source-v134');
  assert.equal(baseline.cloudVersion, 134);
  assert.equal(baseline.commit, m.sourceCommit);
  assert.equal(Object.keys(baseline.files).length, 82);
  for (const [name, row] of Object.entries(baseline.files)) {
    const bytes = fs.readFileSync(path.join(root, 'source-v134', name));
    assert.equal(sha(bytes), row.sha256, name);
    assert.equal(bytes.length, row.bytes, name);
  }
  assert.equal(m.sourceVersion, 134);
  assert.equal(m.sourceCommit, 'd372a5bcec614d0183d0ca9956a30ccfbb85fe91');
  assert.equal(m.sourceFileCount, 82);
  assert.equal(m.copiedBusinessFilesUnchanged, 70);
  assert.deepEqual(m.transformed, ['browser-boundary.js', 'conversion-read-rpc.js', 'first-paint.js', 'hashpool-next-ui.js', 'index.html', 'mainnet-app.js', 'mainnet-core.js', 'p2p-read-provider.js', 'release-client.js', 'spot-read-provider.js', 'wallet-guide.js', 'workspace-layout.css']);
  const overlayRoot = path.join(root, 'overlays/bem-ltv-v1');
  const overlay = JSON.parse(fs.readFileSync(path.join(overlayRoot, 'manifest.json'), 'utf8'));
  for (const [name, row] of Object.entries(overlay.files)) {
    assert.equal(sha(fs.readFileSync(path.join(overlayRoot, name))), row.sha256, name);
  }
  const compiledForm = fs.readFileSync(path.join(output, 'miners/bem-ltv-form.js'), 'utf8');
  const reviewedForm = fs.readFileSync(path.join(overlayRoot, 'bem-ltv-form.js'), 'utf8');
  assert.equal(compiledForm, require('../overlays/bsc-read-rpc.cjs').transformBemForm(reviewedForm, (src, from, to) => src.replace(from, to)));
  const endpoints = ['https://bsc-dataseed.bnbchain.org', 'https://bsc-rpc.publicnode.com'];
  assert.deepEqual(m.enhancements.bscReadRpc.endpoints, endpoints);
  for (const name of ['conversion-read-rpc.js', 'mainnet-core.js', 'p2p-read-provider.js', 'spot-read-provider.js', 'bem-ltv-read.js']) {
    const script = read('miners/' + name);
    assert(script.includes(JSON.stringify(endpoints)), name);
    assert(!script.includes('https://tapeout.net/rpc'), name);
  }
  for (const url of endpoints) assert(html.includes(`<link rel="preconnect" href="${url}" crossorigin>`));
  for (const [name, row] of Object.entries(m.files)) {
    const bytes = fs.readFileSync(path.join(output, name));
    assert.equal(sha(bytes), row.sha256, name);
    assert.equal(bytes.length, row.bytes, name);
    if (baseline.files[name] && name.startsWith('miners/') && !m.transformed.includes(name.slice(7))) {
      assert.deepEqual(bytes, fs.readFileSync(path.join(source, name.slice(7))), name);
    }
  }
});

test('root serves the full app, canonical metadata and own branding without redirect', () => {
  assert.equal(html, read('miners/index.html'));
  assert(html.includes('<title>拼好矿 · MineWeave</title>'));
  assert(html.includes('<link rel="canonical" href="https://mineweave.store/">'));
  assert(html.includes('<meta property="og:url" content="https://mineweave.store/">'));
  assert(!/http-equiv="refresh"|location\.(?:replace|assign)/i.test(html));
  assert(html.includes('id="brand-name">拼好矿</span>'));
  assert(html.includes('MineWeave · 按份收取 BEM'));
  assert(html.includes('href="https://tapeflow.world/?network=bsc#home"'));
  assert(html.includes('href="https://tapeflow.world/miners/?chain=56#my" target="_blank" rel="noopener noreferrer"'));
  assert(html.includes('>旧站操作记录</a>'));
  assert(!html.includes('href="/?network='));
  for (const route of ['market', 'campaigns', 'my', 'p2p', 'hashpool', 'earnings', 'trades']) {
    assert(html.includes('data-fp-route="' + route + '"'));
  }
  assert(html.includes('<a href="#campaigns">'), 'Business fundraising navigation remains available');
  assert(html.includes('data-fp-title="campaigns">拼单广场</span>'));
  for (const name of Object.keys(manifest().files).filter(n => n.endsWith('.html'))) {
    const document = read(name);
    assert(!/phk-event|一起体验，开团有礼|首批体验官|11 月 5 日截止|experience-activity\.css/.test(document), 'Expired promotion must be absent from served HTML: ' + name);
  }
  assert(html.includes('data-workspace="customer"'));
});

test('all executable dependencies retain order and resolve locally with correct fingerprints', () => {
  const sourceHtml = fs.readFileSync(path.join(source, 'index.html'), 'utf8');
  const scripts = text => [...text.matchAll(/<script src="([^"?]+)(?:\?[^" ]+)?"/g)].map(x => x[1]);
  const expected = scripts(sourceHtml);
  expected.splice(expected.indexOf('/miners/hashpool-next-ui.js'), 0, '/miners/bem-ltv-read.js', '/miners/bem-ltv-form.js');
  expected.splice(expected.indexOf('/miners/ethers.js'),0,'/miners/hashrate-labels.js');
  const groups = manifest().enhancements.startupAssets;
  const expand = name => groups[path.basename(name)]?.map(n => '/miners/'+n) || [name];
  assert.equal(scripts(html).length,7);
  assert(scripts(html).includes('/miners/mainnet-app.js'));
  assert.deepEqual(scripts(html).flatMap(expand), expected);
  for (const [bundle, modules] of Object.entries(groups)) {
    const original = modules.map(module => read('miners/'+module));
    assert.equal(read('miners/'+bundle),original.map(s=>bundle.endsWith('.js')?'(function(){\n'+s+'\n}).call(globalThis);\n':s+'\n').join('\n'));
  }
  const styles = [...html.matchAll(/<link rel="stylesheet" href="([^"?]+)(?:\?[^"]+)?">/g)].map(m => m[1]);
  assert.deepEqual(styles,['/miners/startup.css']);
  const expectedStyles = [...sourceHtml.matchAll(/<link rel="stylesheet" href="([^"?]+)(?:\?[^"]+)?">/g)].map(m => m[1])
    .filter(name => !name.endsWith('/experience-activity.css')).concat('/miners/mobile-ticket-v1.css','/miners/hashrate-labels.css','/miners/language.css');
  assert.deepEqual(styles.flatMap(expand), expectedStyles);
  for (const match of html.matchAll(/(?:src|href)="(\/[^"?#]*)(?:\?release=([^"&]+))?/g)) {
    const pathname = match[1];
    if (pathname === '/') continue;
    const file = path.join(output, pathname.slice(1));
    assert(fs.existsSync(file), 'MISSING_LOCAL_ASSET ' + pathname);
    if (match[2]) assert.equal(match[2], 'mw1-' + sha(fs.readFileSync(file)).slice(0, 12), pathname);
  }
  for (const name of Object.keys(manifest().files).filter(n => n.endsWith('.js'))) {
    new vm.Script(read(name), {filename: name});
  }
});

test('mobile ticket styling is restricted to the phone breakpoint and contains no desktop rules', () => {
  const css = read('miners/mobile-ticket-v1.css').replace(/\/\*[\s\S]*?\*\//g, '').trim();
  assert(css.startsWith('@media (max-width: 600px) {'));
  let depth = 0, end = -1;
  for (let i = css.indexOf('{'); i < css.length; i++) {
    if (css[i] === '{') depth++;
    if (css[i] === '}' && --depth === 0) {end = i; break;}
  }
  assert.equal(end, css.length - 1, 'Every override must stay inside the mobile media query');
  assert.equal(sha(fs.readFileSync(path.join(output, 'miners/mobile-ticket-v1.css'))), manifest().enhancements.mobileTicket.sha256);
});

test('API uses same-origin prefix for every accepted existing customer path', () => {
  const inheritedRoutes = new Set();
  for (const name of Object.keys(manifest().files).filter(n => n.endsWith('.js') && !n.endsWith('/ethers.js'))) {
    for (const match of read(name).matchAll(/['"`]((?:\/api\/)[a-z][a-z0-9/-]*)/g)) inheritedRoutes.add(match[1]);
  }
  assert(inheritedRoutes.has('/api/hashpool-next/app/'));
  assert(inheritedRoutes.has('/api/hashpool-next/app/recover'));
  for (const prefix of ['hashpool-next', 'h-spot', 'miner-collateral']) {
    for (const suffix of ['status', 'artifacts', 'prepare', 'verify', 'recover', 'transaction-status']) inheritedRoutes.add('/api/' + prefix + '/app/' + suffix);
  }
  for (const host of ['mineweave.store', 'www.mineweave.store']) {
    const r = release('https://' + host + '/?chain=56#hashpool');
    assert.equal(r.local, false);
    for (const route of ['/api/session', '/api/state?chain=56', '/api/hashpool-next/app/prepare', '/api/h-spot/app/verify', '/api/miner-collateral/app/snapshot?tab=p2p']) {
      assert.equal(r.api(route), '/api/miner-coop' + route);
    }
    for (const route of inheritedRoutes) assert.equal(r.api(route), '/api/miner-coop' + route);
    for (const route of ['https://evil.invalid/api/state', '//evil.invalid/api/state', '/api/state#evil', '/admin', '/api/../admin']) {
      assert.throws(() => r.api(route), /查询入口无效/);
    }
    assert.equal(r.link().href, 'https://mineweave.store/?chain=56#hashpool');
  }
  for (const href of ['https://evil.invalid/', 'http://mineweave.store/', 'https://mineweave.store:8443/']) {
    assert.throws(() => release(href).api('/api/state'), /官方入口/);
  }
  const local = release('http://127.0.0.1:8137/miners/?chain=56#my');
  assert.equal(local.local, true);
  assert.equal(local.api('/api/state'), '/api/miner-coop/api/state');
  assert.equal(local.link().href, 'http://127.0.0.1:8137/?chain=56#my');
  const invited = release('https://mineweave.store/miners/?chain=56&source=firsto&campaign=12&campaignContract=0x' + '1'.repeat(40) + '#campaigns').link();
  assert.equal(invited.pathname, '/');
  assert.equal(invited.searchParams.get('campaign'), '12');
  assert.equal(invited.searchParams.get('source'), 'firsto');
  assert.equal(invited.searchParams.get('campaignContract'), '0x' + '1'.repeat(40));
  assert.equal(invited.hash, '#campaigns');
});

test('valid original and Firsto invitation fields survive wallet handoff at canonical root', () => {
  const wallet = require(path.join(output, 'miners', 'wallet-guide.js'));
  const address = '0x' + '1'.repeat(40);
  for (const pathname of ['/', '/index.html', '/miners/', '/miners/index.html']) {
    const model = wallet.model('https://mineweave.store' + pathname + '?chain=56&campaign=12&campaignContract=' + address + '&source=firsto#campaigns', 'Android');
    assert.equal(model.trusted, true);
    assert.equal(model.mobile, true);
    const next = new URL(model.url);
    assert.equal(next.origin, 'https://mineweave.store');
    assert.equal(next.pathname, '/');
    assert.equal(next.searchParams.get('campaign'), '12');
    assert.equal(next.searchParams.get('campaignContract'), address);
    assert.equal(next.searchParams.get('source'), 'firsto');
    assert.equal(next.hash, '#campaigns');
    assert(model.metamask.startsWith('https://metamask.app.link/dapp/mineweave.store/'));
    assert(wallet.markup(model).includes('<strong>mineweave.store</strong>'));
  }
  assert.throws(() => wallet.model('https://mineweave.store/?chain=196'), /不是 BSC/);
  assert.throws(() => wallet.model('https://mineweave.store/?chain=56&campaign=1'), /不完整/);
  assert.throws(() => wallet.model('https://mineweave.store/?chain=56&campaign=1&campaign=2'), /重复/);
  const hostile = wallet.model('https://evil.invalid/?chain=56&campaign=12&campaignContract=' + address);
  assert.equal(hostile.trusted, false);
  assert.equal(new URL(hostile.url).searchParams.has('campaign'), false);
  assert.equal(new URL(hostile.url).origin, 'https://mineweave.store');
  assert(!fs.readFileSync(path.join(output, 'miners', 'wallet-guide.js'), 'utf8').includes('TapeFlow'));
});

test('clickjacking guard stops embedded runtime and offers constant canonical root', () => {
  const events = [], self = {};
  const execute = framed => {
    events.length = 0;
    vm.runInNewContext(read('miners/browser-boundary.js'), {
      window: {self, top: framed ? {} : self, stop() {events.push('stop');}},
      document: {open() {events.push('open');}, write(text) {events.push(text);}, close() {events.push('close');}}
    });
    return [...events];
  };
  assert.deepEqual(execute(false), []);
  const blocked = execute(true);
  assert.equal(blocked[0], 'stop');
  assert.equal(blocked[1], 'open');
  assert(blocked[2].includes('href="https://mineweave.store/"'));
  assert(!blocked[2].includes('<script'));
  assert.equal(blocked[3], 'close');
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  const responseCsp = manifest().headers['Content-Security-Policy'];
  assert.equal(responseCsp.replace("frame-ancestors 'none'; ", ''), csp);
  assert.equal(csp.split('; ').find(section => section.startsWith('connect-src')), "connect-src 'self' https://bsc-dataseed.bnbchain.org https://bsc-rpc.publicnode.com");
  assert(!csp.includes('api.tapeflow.world'));
  assert.equal(manifest().headers['X-Frame-Options'], 'DENY');
});

test('customer app matches reviewed branding and read path changes', () => {
  const original = fs.readFileSync(path.join(source, 'mainnet-app.js'), 'utf8');
  const expected = original.replace("$('#brand-name').textContent=chain===196?'TapeFlow X':'TapeFlow';", "$('#brand-name').textContent='拼好矿';")
    .replace('请在钱包内置浏览器打开 TapeFlow 官方页面', '请在钱包内置浏览器打开 MineWeave 官方页面');
  const patched = require('../overrides/customer-reads.cjs')(expected, (text, from, to) => {
    assert.equal(text.split(from).length, 2);
    return text.replace(from, to);
  });
  const withNetworks = require('./xlayer-site.cjs').integrateApp(patched, (text, from, to) => {
    assert.equal(text.split(from).length, 2);
    return text.replace(from, to);
  });
  assert.equal(read('miners/mainnet-app.js'), withNetworks);
  assert(read('miners/mainnet-app.js').includes('TapeFlow 成功拼单费'));
});

test('rebuilding produces identical output manifest and keeps canonical source untouched', () => {
  const before = fs.readFileSync(path.join(root, 'release-manifest.json'));
  execFileSync(process.execPath, [path.join(__dirname, 'build.cjs')], {windowsHide: true});
  assert.deepEqual(fs.readFileSync(path.join(root, 'release-manifest.json')), before);
});

test('independent copy outside the workspace rebuilds without npm or TapeFlow sibling folders', () => {
  const isolated = fs.mkdtempSync(path.join(os.tmpdir(), 'mineweave-portable-'));
  const resolved = fs.realpathSync(isolated);
  assert(!resolved.startsWith(path.dirname(root) + path.sep), 'COPY_MUST_BE_OUTSIDE_WORKSPACE');
  try {
    for (const name of ['package.json', 'scripts', 'source-v134', 'overlays', 'overrides']) {
      fs.cpSync(path.join(root, name), path.join(isolated, name), {recursive: true, errorOnExist: true, force: false});
    }
    fs.mkdirSync(path.join(isolated, 'xlayer'));
    for (const name of require('./xlayer-site.cjs').files) {
      fs.mkdirSync(path.dirname(path.join(isolated,'xlayer',name)),{recursive:true});
      fs.copyFileSync(path.join(root,'xlayer',name),path.join(isolated,'xlayer',name));
    }
    assert.deepEqual(fs.readdirSync(isolated).sort(), ['overlays', 'overrides', 'package.json', 'scripts', 'source-v134', 'xlayer']);
    execFileSync(process.execPath, [path.join(isolated, 'scripts', 'build.cjs')], {cwd: isolated, windowsHide: true});
    const standalone = fs.readFileSync(path.join(isolated, 'release-manifest.json'));
    assert.deepEqual(standalone, fs.readFileSync(path.join(root, 'release-manifest.json')));
    for (const [name, row] of Object.entries(manifest().files)) {
      assert.equal(sha(fs.readFileSync(path.join(isolated, 'dist', name))), row.sha256, name);
    }
  } finally {
    // The only cleanup target is the exact temporary directory created above.
    assert.equal(fs.realpathSync(isolated), resolved);
    assert.equal(path.dirname(resolved), fs.realpathSync(os.tmpdir()));
    assert(path.basename(resolved).startsWith('mineweave-portable-'));
    fs.rmSync(resolved, {recursive: true});
  }
});
