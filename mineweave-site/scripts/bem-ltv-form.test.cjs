'use strict';
// Original numeric/lifecycle cases, with a dependency-free event fixture and pinned v134 integration.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const E=require('../source-v134/miners/ethers.js'),F=require('../dist/miners/bem-ltv-form.js'),T=require('../overlays/bem-ltv-v1/bem-ltv-transform.cjs');
const {createForm}=require('./fixtures/form-events.cjs'),tick=()=>new Promise(r=>setImmediate(r)),read=n=>fs.readFileSync(path.join(__dirname,'../source-v134/miners',n),'utf8');
function fixture({kind='BEM',principal='20',quantity='1',action='requestLoan',price=100n*10n**18n,cap=1000n*10n**18n}={}){
 const dom=createForm(),w=dom.window,form=dom.form,calls=[],stats={creates:0,disposes:0,submissions:0,walletRequests:0};
 const c={account:'0x'+'11'.repeat(20),chain:56,walletVersion:1,wallet:{request(){stats.walletRequests++;throw Error('TYPING_MUST_NEVER_REQUEST_WALLET');}}};let now=1000,job,work=null,fail=false;
 form.elements.collateral.value=kind;form.elements.principal.value=principal;form.elements.quantity.value=quantity;
 const api=F.mount({form,action,current:()=>({...c}),E,clock:()=>now,set:fn=>{job=fn;return 1;},clear:()=>{job=null;},reader:cfg=>{stats.creates++;return{quote:async q=>{cfg.assertCurrent();calls.push(q);if(work)await work;if(fail)throw Error(fail === true ? 'network' : fail);cfg.assertCurrent();const value=q*price/100000000n,max=value*6000n/10000n;return{quantity:q,value,maximum:max<cap?max:cap,readAt:now};},dispose(){stats.disposes++;}};}});
 form.addEventListener('submit',e=>{e.preventDefault();stats.submissions++;});
 const settle=async()=>{const f=job;job=null;f?.();for(let i=0;i<6;i++)await tick();},input=(name,value,type='input')=>{form.elements[name].value=value;form.elements[name].dispatchEvent(new w.Event(type,{bubbles:true}));},submit=()=>form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
 return{w,form,c,calls,stats,api,input,submit,settle,advance:ms=>{now+=ms;},failure:v=>{fail=v;},wait(){work=new Promise(r=>this.release=()=>{work=null;r();});},close(){api?.dispose();assert.equal(stats.walletRequests,0);w.close();}};
}

test('stale oracle prices retain the form and explain the wait without automatic retry', async () => {
  const f = fixture();
  try {
    f.failure('BEM_LTV_ORACLE_STALE');
    await f.settle();
    const message = '抵押估价暂未更新，请稍后再试。';
    assert.equal(f.form.querySelector('output[role="status"]').textContent, message);
    assert.equal(f.form.elements.principal.validationMessage, message);
    assert.equal(f.form.elements.quantity.value, '1');
    assert.equal(f.form.elements.principal.value, '20');
    assert.throws(() => f.api.assertReady(), /尚未核验/);
    assert.equal(f.calls.length, 1);
  } finally { f.close(); }
});
test('principal to BEM uses integer ceiling, never an undercollateralized decimal truncation',()=>{assert.equal(F.required(20n*10n**18n,100n*10n**18n),33333334n);assert.equal(F.required(60n*10n**18n,100n*10n**18n),100000000n);assert.equal(F.required(1n,100n*10n**18n),1n);assert.throws(()=>F.required(0n,1n));});
for(const [value,d]of [['-1',8],['1e3',18],['1,000',18],[' 1',8],['0',8],['0.123456789',8],['1.',8]])test('invalid amount '+value+' is not silently rounded',()=>assert.throws(()=>F.parse(value,d,E)));
test('collateral quantity shows the 60% maximum and keeps an already smaller user principal',async()=>{const f=fixture();try{await f.settle();assert.equal(f.form.elements.principal.value,'20');assert.equal(f.form.elements.quantity.value,'1');assert.match(f.form.querySelector('output[role="status"]').textContent,/60 USDT/);assert.equal(f.api.assertReady(),true);assert.deepEqual(f.calls,[100000000n]);}finally{f.close();}});
test('quantity update caps an excessive principal and never modifies repayment or duration',async()=>{const f=fixture({principal:'100'});try{await f.settle();assert.equal(f.form.elements.principal.value,'60');assert.equal(f.form.elements.repayment.value,'20.5');assert.equal(f.form.elements.durationDays.value,'30');assert.equal(f.api.assertReady(),true);}finally{f.close();}});
test('empty principal is filled from the conservative 60% maximum',async()=>{const f=fixture({principal:''});try{await f.settle();assert.equal(f.form.elements.principal.value,'60');assert.equal(f.api.assertReady(),true);}finally{f.close();}});
test('editing principal computes BEM upward then quotes that exact candidate before accepting',async()=>{const f=fixture();try{await f.settle();f.input('principal','20');await f.settle();assert.equal(f.form.elements.quantity.value,'0.33333334');assert.deepEqual(f.calls.slice(-2),[100000000n,33333334n]);assert.equal(f.form.elements.repayment.value,'20.5');assert.equal(f.api.assertReady(),true);f.submit();assert.equal(f.stats.submissions,1);}finally{f.close();}});
test('an absolute lending cap is respected and is not converted into a higher collateral promise',async()=>{const f=fixture({cap:10n*10n**18n});try{await f.settle();assert.equal(f.form.elements.principal.value,'10');f.input('principal','20');await f.settle();assert.equal(f.form.elements.quantity.value,'1');assert.throws(()=>f.api.assertReady(),/尚未核验/);assert.match(f.form.querySelector('output[role="status"]').textContent,/超过.*上限/);assert.equal(f.form.elements.repayment.value,'20.5');}finally{f.close();}});
test('typing is debounced and only the newest input is quoted',async()=>{const f=fixture();try{f.input('quantity','2');f.input('quantity','3');f.input('quantity','4');assert.equal(f.stats.creates,0);await f.settle();assert.deepEqual(f.calls,[400000000n]);assert.equal(f.form.elements.principal.value,'20');}finally{f.close();}});
test('submitting before quote completion cannot reach the original prepare handler',async()=>{const f=fixture();try{f.wait();f.submit();await tick();assert.equal(f.stats.submissions,0);f.release();await tick();await tick();assert.equal(f.api.assertReady(),true);f.submit();assert.equal(f.stats.submissions,1);}finally{f.close();}});
test('stale quote submits only a revalidation read, never silently continues to prepare',async()=>{const f=fixture();try{await f.settle();f.advance(30001);f.submit();assert.equal(f.stats.submissions,0);await tick();await tick();assert.equal(f.api.assertReady(),true);f.submit();assert.equal(f.stats.submissions,1);}finally{f.close();}});
test('network failure keeps original numbers, no fake zero or bypass, and explicit retry works',async()=>{const f=fixture();try{f.failure(true);await f.settle();assert.equal(f.form.elements.quantity.value,'1');assert.equal(f.form.elements.principal.value,'20');assert.throws(()=>f.api.assertReady(),/尚未核验/);assert.match(f.form.querySelector('output[role="status"]').textContent,/已保留填写/);assert.equal(f.form.querySelector('.bltv-retry').hidden,false);f.failure(false);f.form.querySelector('.bltv-retry').click();for(let i=0;i<6;i++)await tick();assert.equal(f.api.assertReady(),true);}finally{f.close();}});
test('late quote cannot overwrite a newer amount',async()=>{const f=fixture();try{f.wait();const pending=f.settle();await tick();f.input('quantity','2');f.release();await pending;assert.equal(f.form.elements.quantity.value,'2');assert.equal(f.form.elements.principal.value,'20');await f.settle();assert.equal(f.api.assertReady(),true);}finally{f.close();}});
test('wallet/network change cancels quote results and prevents unsigned form continuation',async()=>{const f=fixture();try{f.wait();const pending=f.settle();await tick();f.c.walletVersion++;f.release();await pending;assert.throws(()=>f.api.assertReady(),/钱包或表单/);assert.equal(f.form.elements.quantity.value,'1');f.submit();assert.equal(f.stats.submissions,0);}finally{f.close();}});
for(const kind of ['H','MINER','SHARES'])test(kind+' collateral has no new quote reads, amount writes or submit limitation',async()=>{const f=fixture({kind});try{f.input('principal','21');await f.settle();f.submit();assert.equal(f.stats.creates,0);assert.equal(f.form.elements.principal.value,'21');assert.equal(f.form.elements.quantity.value,'1');assert.equal(f.stats.submissions,1);assert.equal(f.form.querySelector('[data-bem-ltv]').hidden,true);}finally{f.close();}});
test('createOffer and other editors are completely unchanged',()=>{for(const action of ['createOffer','addCollateral','withdrawPartial']){const f=fixture({action});try{assert.equal(f.api,null);assert.equal(f.form.querySelector('[data-bem-ltv]'),null);assert.equal(f.stats.creates,0);}finally{f.close();}}});
test('switching away from BEM clears only this helper validation and aborts late writes',async()=>{const f=fixture();try{f.failure(true);await f.settle();assert(f.form.elements.principal.validationMessage);f.input('collateral','H','change');assert.equal(f.form.elements.principal.validationMessage,'');assert.equal(f.form.querySelector('[data-bem-ltv]').hidden,true);f.submit();assert.equal(f.stats.submissions,1);}finally{f.close();}});
test('native disabled locks are never re-enabled by the helper',async()=>{const f=fixture();try{f.form.elements.principal.disabled=true;f.form.elements.quantity.disabled=true;await f.settle();assert(f.form.elements.principal.disabled);assert(f.form.elements.quantity.disabled);}finally{f.close();}});
test('dispose removes listeners and prevents any queued quote activity',async()=>{const f=fixture();try{f.api.dispose();await f.settle();f.input('principal','30');await f.settle();assert.equal(f.stats.creates,0);assert.equal(f.form.querySelector('[data-bem-ltv]'),null);}finally{f.close();}});

test('reviewed transform changes only BEM form hooks and preserves original signing code',()=>{
 const before=read('hashpool-next-ui.js'),after=T.transformUI(before),tail=s=>{const start=s.indexOf('  async function sign('),end=s.indexOf('  async function verify(');assert(start>=0&&end>start);return s.slice(start,end);};
 new vm.Script(after);assert.equal(tail(after),tail(before));assert.throws(()=>T.transformUI(after),/BEM_LTV_ANCHOR_CHANGED/);
 assert.equal(fs.readFileSync(path.join(__dirname,'../dist/miners/hashpool-next-ui.js'),'utf8'),after);
 assert(after.includes("if(editor?.action==='requestLoan'&&form.elements.collateral.value==='BEM')"));
 for(const name of ['bem-ltv-form.js','bem-ltv-read.js'])assert.doesNotMatch(fs.readFileSync(path.join(__dirname,'../overlays/bem-ltv-v1',name),'utf8'),/eth_send|eth_sign|personal_sign|wallet_|ethereum|BrowserProvider|localStorage|sessionStorage|\.submit\(|requestSubmit/);
});
