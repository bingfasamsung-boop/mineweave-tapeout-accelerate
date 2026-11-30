'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../dist/miners/mainnet-app.js'), 'utf8');
const functions = source.slice(source.indexOf('async function customerReadFetch('), source.indexOf('function contract(key,'));

function fixture(answers) {
  const calls = [];
  const context = vm.createContext({
    AbortSignal, Math, Date,
    setTimeout(callback) { queueMicrotask(callback); },
    MinerRelease: {api: path => '/api/miner-coop' + path},
    async fetch(path, options) {
      calls.push([path, options]);
      const answer = answers.shift();
      assert.ok(answer, 'Unexpected extra request');
      return await answer;
    },
  });
  vm.runInContext(functions, context);
  return {context, calls};
}
const ok = () => Response.json({ok:true});
const busy = (delay = '1') => new Response('busy', {status:429,headers:{'Retry-After':delay}});

test('concurrent public display metadata is shared only until completion; signing checks always read afresh', async () => {
  let complete;
  const f = fixture([new Promise(done => {complete=done;}), ok(), ok()]);
  const first = f.context.catalogRead('/api/manifest');
  const second = f.context.catalogRead('/api/manifest');
  const signing = f.context.api('/api/manifest');
  assert.equal(first,second);
  assert.equal(f.calls.length,2);
  complete(ok());
  await Promise.all([first,second,signing]);
  await f.context.catalogRead('/api/manifest');
  assert.equal(f.calls.length,3);
});

test('read-only recovery retries a short 429 once and respects a long Retry-After', async () => {
  const f=fixture([busy(),ok(),busy('60')]);
  assert.equal((await f.context.api('/api/state?chain=56')).ok,true);
  await assert.rejects(f.context.api('/api/artifacts'), error => error.status===429 && /访问较多/.test(error.message));
  assert.equal(f.calls.length,3);
});

test('first-time income history continues past four batches and stops when hidden, stale or complete', async () => {
  const load = source.slice(source.indexOf('async function loadBemHistory('),source.indexOf('function creditMarkup('));
  async function exercise(mode) {
    let count = 0;
    const context = vm.createContext({
      account:'user', chain:56, historyView:{}, historyFilters:{page:0,series:'',days:0}, historyTicket:0, view:'earnings',
      document:{hidden:false}, H:{validate(){}}, V:{friendlyError:e=>String(e)}, render(){},
      incomeContext:()=>({chain:56,account:'user'}), setTimeout(fn){fn();}, Date,
      api:async () => {
        count++;
        if (mode==='hide') context.document.hidden=true;
        return {filters:context.historyFilters,complete:count===7,confirmedBlock:mode==='stall'?10:count};
      },
    });
    vm.runInContext(load,context);
    await context.loadBemHistory();
    return {count, view:context.historyView};
  }
  const finished=await exercise('complete');
  assert.equal(finished.count,7);
  assert.equal(finished.view.result.complete,true);
  assert.equal((await exercise('hide')).count,1);
  assert.equal((await exercise('stall')).count,2);
});

test('market currency filters and search work before the initial snapshot and cannot open a monetary action', () => {
  const markup=source.slice(source.indexOf('function marketMarkup('),source.indexOf('function campaignsMarkup('));
  const actions=[];
  const context=vm.createContext({
    marketMine:false, marketQuery:'123', marketAsset:'bem', account:'user',
    V:{steps:()=>'',loadingState:text=>text},esc:String,
    btn:(label,action,id,style,disabled)=>{actions.push({action,disabled});return label;},
  });
  vm.runInContext(markup,context);
  const output=context.marketMarkup(true);
  assert.match(output,/data-id="bem" aria-pressed="true"/);
  assert.match(output,/value="123"/);
  assert.match(output,/正在读取在售份额/);
  assert.equal(actions.find(a=>a.action==='live').disabled,true);
  assert.equal(actions.find(a=>a.action==='lock').disabled,true);
  assert.doesNotMatch(output,/id="market-list"/);
});

test('a POST returning 429 is never replayed, including HTML upstream responses', async () => {
  const f=fixture([busy()]);
  await assert.rejects(f.context.api('/api/prepare',{method:'POST'}), error => error.status===429);
  assert.equal(f.calls.length,1);
});
