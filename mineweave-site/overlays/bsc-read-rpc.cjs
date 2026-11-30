'use strict';

const assert = require('node:assert/strict');

const endpoints = Object.freeze(['https://bsc-dataseed.bnbchain.org', 'https://bsc-rpc.publicnode.com']);
const modules = ['mainnet-core.js', 'conversion-read-rpc.js', 'p2p-read-provider.js', 'spot-read-provider.js', 'bem-ltv-read.js'];

// A provider may lack historical state or be rate-limited with an HTTP 200 response.
// A contract revert, a mismatched envelope, or an incorrect chain is not an outage.
function unavailableRpc(body, id) {
  if (body?.jsonrpc !== '2.0' || body.id !== id || Object.hasOwn(body, 'result')) return false;
  const error = body.error;
  if (!error || !Number.isInteger(error.code) || error.code === 3 || error.data != null || typeof error.message !== 'string') return false;
  return /^(?:missing trie node\b|(?:historical|archive) (?:state|requests?|data)\b|state is not available\b|no state available\b|header not found$|(?:you reached (?:public endpoint )?|request )?rate limit\b|too many requests\b)/i.test(error.message);
}

// One additional connection round only when both initial probes hit their own deadline.
// Each probe uses the original reader's deadline and cancellation checks.
async function connectBemReader(probe) {
  for (let round = 0; round < 2; round++) {
    let primaryTimedOut;
    try {
      return await probe(0);
    } catch (error) {
      if (!error.readUnavailable) throw error;
      primaryTimedOut = error.timedOut;
    }
    try {
      return await probe(1);
    } catch (error) {
      if (round > 0 || !primaryTimedOut || !error.timedOut) throw error;
    }
  }
}

function staleBemQuote(body, id, encodedReason) {
  if (body?.jsonrpc !== '2.0' || body.id !== id || Object.hasOwn(body, 'result')) return false;
  const error = body.error;
  if (!error || !Number.isInteger(error.code)) return false;
  const message = 'execution reverted: POOL_ACTIVITY_STALE';
  if (error.data == null) return [3, -32000].includes(error.code) && error.message === message;
  if (error.data !== encodedReason) return false;
  return ['execution reverted', message, message + ': ' + encodedReason].includes(error.message);
}

function transform(name, source, once) {
  assert(modules.includes(name));
  const original = "['https://bsc-dataseed.bnbchain.org','https://tapeout.net/rpc']";
  let result = once(source, original, JSON.stringify(endpoints));
  if (name === 'mainnet-core.js') return result;

  result = once(result, ' const URLS=', ' ' + unavailableRpc.toString() + '\n const URLS=');
  result = once(result, "need(body?.jsonrpc==='2.0'", "if(unavailableRpc(body,id))throw unavailable();need(body?.jsonrpc==='2.0'");
  if (name === 'conversion-read-rpc.js') {
    result = once(result, 'controller.abort(),4000)', 'controller.abort(),Math.max(1,Math.min(7500,until-clock())))');
  } else {
    result = once(result, 'Math.min(4000,until-clock())', 'Math.min(7500,until-clock())');
  }
  if (name === 'bem-ltv-read.js') {
    result = once(result, 'until=clock()+20000', 'until=clock()+30000');
    result = once(result, 'if(unavailableRpc(body,id))',
      "if(method==='eth_call' && body?.error && staleBemQuote(body,id,oracle.encodeErrorResult('Error',['POOL_ACTIVITY_STALE'])))throw Error('BEM_LTV_ORACLE_STALE');if(unavailableRpc(body,id))");
    result = once(result, "unavailable=()=>Object.assign(Error('BEM_LTV_READ_UNAVAILABLE'),{readUnavailable:true})",
      "unavailable=(timedOut=false)=>Object.assign(Error('BEM_LTV_READ_UNAVAILABLE'),{readUnavailable:true,timedOut})");
    result = once(result, "live?unavailable():Error('BEM_LTV_READ_CLOSED')", "live?unavailable(true):Error('BEM_LTV_READ_CLOSED')");
    result = once(result, 'const start=()=>ready||(ready=(async()=>{try{return index=await probe(0);}catch(e){if(!e.readUnavailable)throw e;return index=await probe(1);}})());',
      staleBemQuote.toString() + '\n  ' + connectBemReader.toString() + '\n  const start=()=>ready||(ready=connectBemReader(probe).then(node=>index=node));');
  }
  return result;
}

function transformBemForm(source, once) {
  return once(source, "validity('BEM 可借额度暂未核验，请重新读取。');note.textContent=/超过|超出|不足/.test(e.message)?e.message:'BEM 额度暂未读全，已保留填写；请重新读取。';",
    "const stale=e.message==='BEM_LTV_ORACLE_STALE'?'抵押估价暂未更新，请稍后再试。':'';validity(stale||'BEM 可借额度暂未核验，请重新读取。');note.textContent=stale||(/超过|超出|不足/.test(e.message)?e.message:'BEM 额度暂未读全，已保留填写；请重新读取。');");
}

module.exports = {endpoints, modules, transform, transformBemForm};
