'use strict';
const assert=require('node:assert/strict');
function once(s,a,b){assert.equal(s.split(a).length,2,'BEM_LTV_ANCHOR_CHANGED '+a.slice(0,80));return s.replace(a,b);}
function transformUI(s){
 s=once(s,'  function open(title,html){','  let bemLtvForm;\n  function open(title,html){bemLtvForm?.dispose();bemLtvForm=null;');
 s=once(s,"product.bindTerms(modalBody.querySelector('form'),E);","product.bindTerms(modalBody.querySelector('form'),E);if(action==='requestLoan')bemLtvForm=global.HashpoolBemLtv?.mount({form:modalBody.querySelector('form'),action,current:ctx,E});");
 s=once(s,'function formInput(form){const v=',"function formInput(form){if(editor?.action==='requestLoan'&&form.elements.collateral.value==='BEM'){if(!global.HashpoolBemLtv)throw Error('BEM 60% 额度尚未连接，请刷新页面。');global.HashpoolBemLtv.assertReady(form);}const v=");
 s=once(s,'dispose(){preparation?.dispose();','dispose(){bemLtvForm?.dispose();preparation?.dispose();');
 return s;
}
module.exports={transformUI};
