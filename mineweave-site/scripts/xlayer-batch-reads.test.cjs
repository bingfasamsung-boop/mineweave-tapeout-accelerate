'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const code=fs.readFileSync(path.join(__dirname,'../xlayer/xlayer.js'),'utf8');
const readerCode=code.slice(code.indexOf('  class EndpointError'),code.indexOf('  async function lookup('));
const block={number:'0x123',hash:'0x'+'ab'.repeat(32),timestamp:'0x6550'};
function fixture(answer=()=>undefined){
  const requests=[];
  const context=vm.createContext({AbortController,setTimeout,clearTimeout,Promise,Map,Set,BigInt,Error,endpoints:['primary','secondary'],rpcId:0,
    fetch:async(url,options)=>{
      const body=JSON.parse(options.body);requests.push({url,body});
      const special=await answer(url,body,options);
      if(special!==undefined)return Response.json(special);
      const result=r=>({jsonrpc:'2.0',id:r.id,result:r.method==='eth_chainId'?'0xc4':r.method==='eth_getBlockByNumber'?block:r.params[0]});
      return Response.json(Array.isArray(body)?body.map(result).reverse():result(body));
    }});
  vm.runInContext(readerCode,context);return {requests,read:(signal=new AbortController().signal,options={batch:true})=>context.blockReader(signal,options)};
}
test('batch display reads match reordered IDs, pin one block and split at the official ten-call limit',async()=>{
  const f=fixture(),reader=await f.read();
  const results=await Promise.all(Array.from({length:27},(_,i)=>reader.call('eth_getCode',['token'+i])));
  assert.deepEqual(Array.from(results),Array.from({length:27},(_,i)=>'token'+i));
  const batches=f.requests.filter(r=>r.body.some(x=>x.method==='eth_getCode'));
  assert.deepEqual(batches.map(r=>r.body.length),[10,10,7]);
  assert(batches.every(r=>r.body.every(x=>x.params.at(-1)===block.number)));
  const before=f.requests.length;await assert.rejects(reader.call('eth_sendTransaction',[{}]),/READ_ONLY_RPC/);assert.equal(f.requests.length,before);
});
test('a single contract revert rejects only its read and never triggers a network retry',async()=>{
  const f=fixture((url,rows)=>rows[0]?.method==='eth_getCode'?rows.map(r=>r.params[0]==='bad'?{jsonrpc:'2.0',id:r.id,error:{code:3,message:'execution reverted'}}:{jsonrpc:'2.0',id:r.id,result:'0x12'}):undefined);
  const r=await f.read(),results=await Promise.allSettled([r.call('eth_getCode',['bad']),r.call('eth_getCode',['good'])]);
  assert.equal(results[0].reason.message,'CONTRACT_REVERT');assert.equal(results[1].value,'0x12');assert.equal(f.requests.length,3);
});
test('malformed duplicate IDs retry only after the alternate node verifies the same pinned hash',async()=>{
  const f=fixture((url,rows)=>url==='primary'&&rows[0]?.method==='eth_getCode'?rows.map(()=>({jsonrpc:'2.0',id:rows[0].id,result:'0x'})):undefined);
  const r=await f.read();assert.deepEqual(Array.from(await Promise.all([r.call('eth_getCode',['a']),r.call('eth_getCode',['b'])])),['a','b']);
  const fallback=f.requests.filter(r=>r.url==='secondary');
  assert(fallback.some(r=>r.body[1]?.params[0]===block.number));assert.equal(fallback.at(-1).body[0].method,'eth_getCode');
});
test('fallback on a different block hash is rejected and never returns mixed-chain results',async()=>{
  const f=fixture((url,rows)=>{
    if(url==='primary'&&rows[0]?.method==='eth_getCode')throw Error('offline');
    if(url==='secondary'&&rows[1]?.params[0]===block.number)return rows.map(r=>({jsonrpc:'2.0',id:r.id,result:r.method==='eth_chainId'?'0xc4':{...block,hash:'0x'+'cd'.repeat(32)}}));
  });
  const r=await f.read();await assert.rejects(r.call('eth_getCode',['a']),/BLOCK_CHANGED/);
  assert(!f.requests.some(r=>r.url==='secondary'&&r.body[0]?.method==='eth_getCode'));
});
test('closing the picker cancels queued reads without sending them',async()=>{
  const f=fixture(),controller=new AbortController(),r=await f.read(controller.signal),pending=r.call('eth_getCode',['a']);
  controller.abort();await assert.rejects(pending,/abort/i);assert.equal(f.requests.length,2);
});
test('two unverifiable chain anchors cannot create a batch reader',async()=>{
  const f=fixture((url,rows)=>rows.map(r=>({jsonrpc:'2.0',id:r.id,result:r.method==='eth_chainId'?'0x38':block})));
  await assert.rejects(f.read(),/All promises were rejected/);
});
test('financial callers retain the original single-request reader by default',async()=>{
  const f=fixture(),r=await f.read(undefined,{});assert.equal(await r.call('eth_getCode',['contract']),'contract');
  assert(f.requests.every(r=>!Array.isArray(r.body)));
});
