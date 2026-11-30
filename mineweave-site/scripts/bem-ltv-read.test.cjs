// Adapted from the hash-pinned original suite; only independent dependency paths differ.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),E=require('../source-v134/miners/ethers.js'),R=require('../dist/miners/bem-ltv-read.js'),P=require('../dist/miners/p2p-read-provider.js');
const NOW=1793275200000,HASH='0x'+'ab'.repeat(32),OTHERHASH='0x'+'cd'.repeat(32),OTHER='0x1111111111111111111111111111111111111111',oracle=new E.Interface(R.ABI.oracle),lending=new E.Interface(R.ABI.lending);
function fixture(options={}){
 let now=NOW;const calls=[],config={E,clock:()=>now,fetch:async(url,request)=>{const b=JSON.parse(request.body),c={url,request,b};calls.push(c);const custom=await options.rpc?.(c);if(custom!==undefined)return custom;let result;if(b.method==='eth_chainId')result='0x38';else if(b.method==='eth_getBlockByNumber')result={hash:HASH,number:'0x64',timestamp:E.toQuantity(NOW/1000)};else if(b.method==='eth_call'){const i=b.params[0].to===R.ORACLE?oracle:lending,d=i.parseTransaction({data:b.params[0].data}),amount=d.args.length?d.args[0]:0n;const values={admissionOracle:[R.ORACLE],riskOracle:[R.ORACLE],INITIAL_BPS:[6000n],maximumBemPrincipal:[1000000000000000000000n],quote:[amount*10000000000n,BigInt(NOW/1000)],riskValues:[amount*9000000000n,amount*11000000000n]};result=i.encodeFunctionResult(d.name,options.value?.(d.name,[...d.args])||values[d.name]);}else throw Error('test_unexpected_method');return{ok:true,json:async()=>({jsonrpc:'2.0',id:b.id,result})};}};
 return{calls,config,build:extra=>R.create({...config,...extra}),time:n=>now=n};
}
async function using(f,fn,extra){const reader=f.build(extra);try{return await fn(reader);}finally{reader.dispose();}}
const response=(b,result)=>({ok:true,json:async()=>({jsonrpc:'2.0',id:b.id,result})});
test('browser and CommonJS module parse; RPCs match shared fixed BSC URLs',()=>{new vm.Script(fs.readFileSync(require.resolve('../dist/miners/bem-ltv-read.js'),'utf8'));assert.deepEqual(R.URLS,P.URLS);const env={};vm.runInNewContext(fs.readFileSync(require.resolve('../dist/miners/bem-ltv-read.js'),'utf8'),env);assert.equal(typeof env.HashpoolBemLtvRead.create,'function');assert.equal(env.HashpoolBemLtvRead.request,undefined);});
test('uses minimum admission/risk value, exact bigint 60%, fixed block and cap',async()=>{const f=fixture();await using(f,async r=>{const q=await r.quote(100000000n);assert.deepEqual(q,{quantity:100000000n,value:900000000000000000n,maximum:540000000000000000n,block:100,blockHash:HASH,readAt:NOW});assert(Object.isFrozen(q));});assert.deepEqual(f.calls.slice(0,2).map(c=>c.b.method),['eth_chainId','eth_getBlockByNumber']);assert.equal(f.calls[1].b.params[0],'latest');for(const c of f.calls.filter(c=>c.b.method==='eth_call')){assert.equal(c.b.params[1],'0x64');assert([R.ORACLE,R.LENDING].includes(c.b.params[0].to));assert.deepEqual(Object.keys(c.b.params[0]).sort(),['data','to']);}for(const c of f.calls){assert(R.URLS.includes(c.url));assert.equal(c.request.credentials,'omit');assert.equal(c.request.cache,'no-store');assert.equal(c.request.redirect,'error');assert(c.request.signal);}});
test('admission smaller than risk wins and integer division floors',async()=>{const f=fixture({value:n=>n==='quote'?[11n,BigInt(NOW/1000)]:n==='riskValues'?[13n,20n]:null});await using(f,async r=>{const q=await r.quote(1n);assert.equal(q.value,11n);assert.equal(q.maximum,6n);});});
test('per-platform principal cap limits 60% result',async()=>{const f=fixture({value:n=>n==='maximumBemPrincipal'?[2n]:null});await using(f,async r=>assert.equal((await r.quote(100000000n)).maximum,2n));});
test('sub-unit value can round maximum to zero without inventing credit',async()=>{const f=fixture({value:n=>n==='quote'?[1n,BigInt(NOW/1000)]:n==='riskValues'?[2n,2n]:null});await using(f,async r=>assert.equal((await r.quote(1n)).maximum,0n));});
test('same amount is cached and distinct amounts quote on the same anchored block',async()=>{const f=fixture();await using(f,async r=>{const [a,b]=await Promise.all([r.quote(100000000n),r.quote(100000000n)]);assert.equal(a,b);const count=f.calls.length;assert.equal(await r.quote(100000000n),a);assert.equal(f.calls.length,count);const c=await r.quote(123456789n);assert.equal(c.quantity,123456789n);assert.equal(c.blockHash,a.blockHash);assert.equal(c.block,a.block);});const parsed=f.calls.filter(c=>c.b.method==='eth_call').map(c=>(c.b.params[0].to===R.ORACLE?oracle:lending).parseTransaction({data:c.b.params[0].data}));assert.equal(parsed.filter(d=>d.name==='quote').length,2);assert.equal(parsed.filter(d=>d.name==='riskValues').length,2);assert.equal(parsed.filter(d=>d.name==='admissionOracle').length,1);});
for(const amount of [0n,-1n,1n<<128n,1,1.5,'100000000',null,undefined])test('rejects invalid BEM 8-decimal base amount '+String(amount)+' before reading',async()=>{const f=fixture();await using(f,r=>assert.rejects(r.quote(amount),/BEM_LTV_READ_AMOUNT/));assert.equal(f.calls.length,0);});
test('uint128 maximum stays bigint exact without Number conversion',async()=>{const f=fixture();await using(f,async r=>{const amount=(1n<<128n)-1n,q=await r.quote(amount);assert.equal(q.quantity,amount);assert.equal(q.value,amount*9000000000n);assert.equal(q.maximum,1000000000000000000000n);});});
for(const name of ['admissionOracle','riskOracle','INITIAL_BPS','maximumBemPrincipal'])test('rejects changed lending configuration '+name,async()=>{const f=fixture({value:n=>n===name?[name.endsWith('Oracle')?OTHER:name==='INITIAL_BPS'?5999n:0n]:null});await using(f,r=>assert.rejects(r.quote(1n),/BEM_LTV_READ_CONFIG/));assert(f.calls.every(c=>c.url===R.URLS[0]));});
test('wrong chain fails closed without fallback or contract reads',async()=>{const f=fixture({rpc:({b})=>b.method==='eth_chainId'?response(b,'0x1'):undefined});await using(f,r=>assert.rejects(r.quote(1n),/BEM_LTV_READ_CHAIN/));assert.equal(f.calls.length,1);});
for(const delta of [-121,16])test('stale/future latest block '+delta+' seconds is rejected',async()=>{const f=fixture({rpc:({b})=>b.method==='eth_getBlockByNumber'?response(b,{hash:HASH,number:'0x64',timestamp:E.toQuantity(NOW/1000+delta)}):undefined});await using(f,r=>assert.rejects(r.quote(1n),/BEM_LTV_READ_STALE/));assert(f.calls.every(c=>c.url===R.URLS[0]));});
for(const bad of [{hash:'bad'},{number:'0x064'},{timestamp:'123'},{number:E.toQuantity(BigInt(Number.MAX_SAFE_INTEGER)+1n)}])test('malformed latest block '+JSON.stringify(bad)+' fails closed',async()=>{const f=fixture({rpc:({b})=>b.method==='eth_getBlockByNumber'?response(b,{hash:HASH,number:'0x64',timestamp:E.toQuantity(NOW/1000),...bad}):undefined});await using(f,r=>assert.rejects(r.quote(1n),/BEM_LTV_READ_BLOCK/));});
test('block hash is rechecked after both value calls and reorg rejects quote',async()=>{let blocks=0;const f=fixture({rpc:({b})=>b.method==='eth_getBlockByNumber'&&++blocks===2?response(b,{hash:OTHERHASH,number:'0x64',timestamp:E.toQuantity(NOW/1000)}):undefined});await using(f,r=>assert.rejects(r.quote(1n),/BEM_LTV_READ_REORG/));assert.equal(blocks,2);});
for(const value of [[0n,BigInt(NOW/1000)],[1n,BigInt(NOW/1000+1)],[1n,BigInt(NOW/1000-301)]])test('invalid admission value/freshness '+value+' rejects quote',async()=>{const f=fixture({value:n=>n==='quote'?value:null});await using(f,r=>assert.rejects(r.quote(1n),/BEM_LTV_READ_PRICE/));});
for(const value of [[0n,1n],[2n,1n]])test('invalid risk range '+value+' rejects quote',async()=>{const f=fixture({value:n=>n==='riskValues'?value:null});await using(f,r=>assert.rejects(r.quote(1n),/BEM_LTV_READ_PRICE/));});
test('primary transport error uses second fixed endpoint and no arbitrary method',async()=>{const f=fixture({rpc:({url})=>{if(url===R.URLS[0])throw Error('Failed to fetch');}});await using(f,r=>r.quote(1n));assert.equal(f.calls[0].url,R.URLS[0]);assert(f.calls.slice(1).every(c=>c.url===R.URLS[1]));assert(f.calls.every(c=>['eth_chainId','eth_getBlockByNumber','eth_call'].includes(c.b.method)));});
test('concurrent primary quote failures share one failover probe and preserve original block hash',async()=>{let quotes=0;const f=fixture({rpc:({b,url})=>{if(url===R.URLS[0]&&b.method==='eth_call'){const i=b.params[0].to===R.ORACLE?oracle:lending,d=i.parseTransaction({data:b.params[0].data});if(['quote','riskValues'].includes(d.name)){quotes++;throw Error('network failed');}}}});await using(f,r=>r.quote(1n));assert.equal(quotes,2);assert.equal(f.calls.filter(c=>c.url===R.URLS[1]&&c.b.method==='eth_chainId').length,1);const probe=f.calls.find(c=>c.url===R.URLS[1]&&c.b.method==='eth_getBlockByNumber');assert.equal(probe.b.params[0],'0x64');});
test('fallback block identity mismatch never authorizes mixed-block estimate',async()=>{const f=fixture({rpc:({b,url})=>{if(url===R.URLS[0]&&b.method==='eth_call')throw Error('network failed');if(url===R.URLS[1]&&b.method==='eth_getBlockByNumber')return response(b,{hash:OTHERHASH,number:'0x64',timestamp:E.toQuantity(NOW/1000)});}});await using(f,r=>assert.rejects(r.quote(1n),/BEM_LTV_READ_REORG/));});
test('two unavailable nodes stop after one fixed failover',async()=>{const f=fixture({rpc:()=>{throw Error('Failed to fetch');}});await using(f,r=>assert.rejects(r.quote(1n),/BEM_LTV_READ_UNAVAILABLE/));assert.equal(f.calls.length,2);assert.deepEqual(f.calls.map(c=>c.url),R.URLS);});
for(const mode of ['id','jsonrpc','error','missing','garbage','trailing','403'])test('deterministic invalid RPC '+mode+' does not fallback',async()=>{const f=fixture({rpc:({b})=>{if(mode==='403')return{ok:false,status:403};if(mode==='id')return{ok:true,json:async()=>({jsonrpc:'2.0',id:b.id+1,result:'0x38'})};if(mode==='jsonrpc')return{ok:true,json:async()=>({jsonrpc:'1.0',id:b.id,result:'0x38'})};if(mode==='error')return{ok:true,json:async()=>({jsonrpc:'2.0',id:b.id,error:{code:3,message:'POOL_ACTIVITY_STALE'}})};if(mode==='missing')return{ok:true,json:async()=>({jsonrpc:'2.0',id:b.id})};if(b.method==='eth_call'&&['garbage','trailing'].includes(mode))return response(b,mode==='garbage'?'0x1234':lending.encodeFunctionResult('admissionOracle',[R.ORACLE])+'00');}});await using(f,r=>assert.rejects(r.quote(1n),/BEM_LTV_READ_RESPONSE/));assert(f.calls.every(c=>c.url===R.URLS[0]));});
test('current-context change before creation or before next read prevents RPC',async()=>{const f=fixture();assert.throws(()=>f.build({assertCurrent:()=>{throw Error('account changed');}}),/account changed/);assert.equal(f.calls.length,0);let valid=true;await using(f,async r=>{valid=false;await assert.rejects(r.quote(1n),/account changed/);},{assertCurrent:()=>assert(valid,'account changed')});assert.equal(f.calls.length,0);});
test('30-second reader lifetime also rejects cached quote without starting work',async()=>{const f=fixture();await using(f,async r=>{await r.quote(1n);const before=f.calls.length;f.time(NOW+30000);await assert.rejects(r.quote(1n),/BEM_LTV_READ_CLOSED/);assert.equal(f.calls.length,before);});});
test('dispose aborts active fetch and prevents late contract calls',async()=>{let entered;const began=new Promise(r=>entered=r),f=fixture({rpc:()=>{entered();return new Promise(()=>{});}}),r=f.build(),job=r.quote(1n);await began;r.dispose();await assert.rejects(job,/BEM_LTV_READ_CLOSED/);assert(f.calls[0].request.signal.aborted);await assert.rejects(r.quote(1n),/BEM_LTV_READ_CLOSED/);assert.equal(f.calls.length,1);});
test('response after context change cannot be accepted or cached',async()=>{let valid=true;const f=fixture({rpc:({b})=>{if(b.method==='eth_call')valid=false;}});await using(f,r=>assert.rejects(r.quote(1n),/account changed/),{assertCurrent:()=>assert(valid,'account changed')});});
test('unknown deterministic fetch exception never switches nodes',async()=>{const f=fixture({rpc:()=>{throw Error('policy denied');}});await using(f,r=>assert.rejects(r.quote(1n),/BEM_LTV_READ_RESPONSE/));assert.equal(f.calls.length,1);});
for (const message of ['missing trie node (pruned state)', 'You reached Public endpoint rate limit, please upgrade to paid plan']) {
  test('revalidates the pinned block on the second node for ' + message, async () => {
    const f = fixture({rpc: ({url, b}) => {
      if (url === R.URLS[0] && b.method === 'eth_call') {
        return {ok: true, json: async () => ({jsonrpc: '2.0', id: b.id, error: {code: -32000, message}})};
      }
    }});
    await using(f, async reader => assert.equal((await reader.quote(1n)).blockHash, HASH));
    const backup = f.calls.filter(c => c.url === R.URLS[1]).map(c => c.b);
    assert.deepEqual(backup.slice(0, 2).map(b => [b.method, b.params]), [['eth_chainId', []], ['eth_getBlockByNumber', ['0x64', false]]]);
    assert(backup.filter(b => b.method === 'eth_call').every(b => b.params[1] === '0x64'));
  });
}
test('contract reverts mentioning rate limits never fall back', async () => {
  const f = fixture({rpc: ({b}) => ({ok: true, json: async () => ({jsonrpc: '2.0', id: b.id, error: {code: 3, message: 'execution reverted: rate limit'}})})});
  await using(f, r => assert.rejects(r.quote(1n), /BEM_LTV_READ_RESPONSE/));
  assert(f.calls.every(c => c.url === R.URLS[0]));
});
test('bounded primary fetch hang aborts and falls back to fixed secondary node',async()=>{const f=fixture({rpc:({url})=>{if(url===R.URLS[0])return new Promise(()=>{});}});await using(f,r=>r.quote(1n));assert(f.calls[0].request.signal.aborted);assert.equal(f.calls.filter(c=>c.url===R.URLS[0]).length,1);assert(f.calls.slice(1).every(c=>c.url===R.URLS[1]));});

const flushProbes = () => new Promise(resolve => setImmediate(resolve));
test('only the exact stale-price revert is shown as an oracle delay, without failover', async () => {
  const data = oracle.encodeErrorResult('Error', ['POOL_ACTIVITY_STALE']);
  const message = 'execution reverted: POOL_ACTIVITY_STALE';
  for (const [error, expected] of [
    [{code: -32000, data, message: message + ': ' + data}, /BEM_LTV_ORACLE_STALE/],
    [{code: 3, message}, /BEM_LTV_ORACLE_STALE/],
    [{code: 3, data: '0x1234', message}, /BEM_LTV_READ_RESPONSE/],
    [{code: 3, message: message + '_OTHER'}, /BEM_LTV_READ_RESPONSE/]
  ]) {
    const f = fixture({rpc: ({b}) => {
      if (b.method === 'eth_call' && b.params[0].to === R.ORACLE) {
        return {ok: true, json: async () => ({jsonrpc: '2.0', id: b.id, error})};
      }
    }});
    await using(f, r => assert.rejects(r.quote(100000000n), expected));
    assert(f.calls.every(c => c.url === R.URLS[0]));
  }
});
test('two initial connection timeouts recover automatically on the same quote', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  let probes = 0;
  const f = fixture({rpc: ({b}) => {
    if (b.method === 'eth_chainId' && ++probes <= 2) return new Promise(() => {});
  }});
  await using(f, async reader => {
    const quote = reader.quote(100000000n);
    for (let i = 1; i <= 2; i++) {
      await flushProbes();
      assert.equal(f.calls.length, i);
      f.time(NOW + i * 7500);
      t.mock.timers.tick(7500);
    }
    const result = await quote;
    assert.equal(result.maximum, 540000000000000000n);
    assert.equal(result.blockHash, HASH);
    assert.deepEqual(f.calls.filter(c => c.b.method === 'eth_chainId').map(c => c.url), [R.URLS[0], R.URLS[1], R.URLS[0]]);
    assert(f.calls.slice(0, 2).every(c => c.request.signal.aborted));
  });
});
test('a sustained timeout stops within the shared 30-second deadline', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const f = fixture({rpc: () => new Promise(() => {})});
  await using(f, async reader => {
    const failure = assert.rejects(reader.quote(1n), /BEM_LTV_READ_(UNAVAILABLE|CLOSED)/);
    for (let i = 1; i <= 4; i++) {
      await flushProbes();
      assert.equal(f.calls.length, i);
      f.time(NOW + i * 7500);
      t.mock.timers.tick(7500);
    }
    await failure;
    assert.deepEqual(f.calls.map(c => c.url), [...R.URLS, ...R.URLS]);
    assert(f.calls.every(c => c.request.signal.aborted && c.b.method === 'eth_chainId'));
  });
});
test('closing the form during the second initial probe prevents reconnect', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const f = fixture({rpc: () => new Promise(() => {})});
  const reader = f.build();
  const failure = assert.rejects(reader.quote(1n), /BEM_LTV_READ_CLOSED/);
  await flushProbes();
  t.mock.timers.tick(7500);
  await flushProbes();
  assert.equal(f.calls.length, 2);
  reader.dispose();
  await failure;
  assert.deepEqual(f.calls.map(c => c.url), R.URLS);
});
