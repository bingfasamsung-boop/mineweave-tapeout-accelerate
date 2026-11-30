'use strict';
// Uses only local fixture contracts and local site files. Wallet binding supports identity reads only.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const site=path.resolve(__dirname,'../..');
async function verify({manifest,account,rpc,fullFmm=false}){
  const cases=[];
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  try{
    for(const width of [390,1440]){
      const ctx=await browser.newContext({viewport:{width,height:900},isMobile:width===390,hasTouch:width===390});
      const errors=[],walletCalls=new Set();
      try{
        await ctx.exposeBinding('localIdentity',(_,method)=>{
          walletCalls.add(method);
          if(method==='eth_accounts')return [account];if(method==='eth_chainId')return '0xc4';
          throw Error('Wallet identity reads only');
        });
        await ctx.addInitScript(()=>{window.ethereum={on(){},removeListener(){},request:({method})=>window.localIdentity(method)};});
        await ctx.route('**/*',async route=>{
          const req=route.request(),url=new URL(req.url());
          if(['rpc.xlayer.tech','xlayerrpc.okx.com'].includes(url.hostname)&&req.method()==='POST'){
            const {id,method,params}=req.postDataJSON();
            assert(/^(eth_call|eth_getCode|eth_getStorageAt|eth_getBlockByNumber|eth_getBalance|eth_gasPrice|eth_estimateGas|eth_chainId|eth_blockNumber)$/.test(method),method);
            let result,error;
            try{result=await rpc(method,params);}catch(e){error={code:e.code||-32000,message:e.message};}
            return route.fulfill({json:{id,jsonrpc:'2.0',...(error?{error}:{result})}});
          }
          if(url.origin!=='https://mineweave.store')return route.abort();
          if(url.pathname==='/xlayer/business/markets.json')return route.fulfill({json:manifest});
          const prefix=url.pathname.startsWith('/xlayer/')?site:path.join(site,'dist');
          const file=path.join(prefix,url.pathname,url.pathname.endsWith('/')?'index.html':'');
          return fs.existsSync(file)?route.fulfill({path:file}):route.fulfill({status:404,body:''});
        });
        const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
        await page.goto('https://mineweave.store/xlayer/#p2p');
        await page.waitForFunction(()=>window.MineWeaveWallet?.snapshot().status==='connected');
        for(const [family,asset] of (fullFmm?[['fab','FMM']]:[['fab','FAB'],['fab','FMM'],['rig','BEM']])){
          await page.locator('[data-family="'+family+'"]:visible').first().click();
          await page.locator('[data-xd="action"][data-xv="rights.request"]:visible').first().click();
          await page.locator('#loan-collateral option[value="'+asset+'"]:not(:disabled)').waitFor({state:'attached'});
          await page.locator('#loan-collateral').selectOption(asset);
          await page.locator('#trade-quantity').fill('1');await page.locator('#trade-repayment').fill('0.61');
          if(fullFmm){
            await page.waitForFunction(()=>document.querySelector('.xl-loan-limit [role=status]')?.textContent.includes('可借额度已用完'));
            assert(await page.locator('.xl-loan-limit button').isHidden());
            await page.locator('#trade-principal').fill('0.000001');
            assert(!await page.locator('#business-form').evaluate(f=>f.checkValidity()));
            await page.locator('#business-next').click();assert(!await page.locator('#business-review').isVisible());
            continue;
          }
          await page.waitForFunction(()=>document.querySelector('.xl-loan-limit [role=status]')?.textContent.includes('最高可借 0.6 USD₮0'));
          await page.locator('#trade-principal').fill('0.600001');
          assert.equal(await page.locator('#business-form').evaluate(f=>f.checkValidity()),false);
          await page.locator('#business-next').click();assert(!await page.locator('#business-review').isVisible());
          await page.locator('.xl-loan-limit button').click();assert.equal(await page.locator('#trade-principal').inputValue(),'0.6');
          await page.locator('#business-next').click();await page.locator('#business-review').waitFor({state:'visible'});
          const review=await page.locator('#review-lines').innerText();
          assert(review.includes('60%')&&review.includes('0.6 USD₮0')&&review.includes(asset));
          await page.locator('#review-back').click();await page.locator('#desk-close').click();
          assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
          cases.push({width,family,asset,maximum:'0.6 USD₮0',aboveLimitBlocked:true,fillMaximum:true,review:true});
        }
        assert.deepEqual([...walletCalls].sort(),['eth_accounts','eth_chainId']);assert.deepEqual(errors,[]);
      }finally{await ctx.close();}
    }
  }finally{await browser.close();}
  return cases;
}
module.exports={verify};
