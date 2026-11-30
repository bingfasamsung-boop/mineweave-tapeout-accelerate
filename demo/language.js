'use strict';
const button=document.getElementById('language');
function language(lang){document.documentElement.lang=lang==='zh'?'zh-CN':'en';document.querySelectorAll('[data-en][data-zh]').forEach(el=>el.textContent=el.dataset[lang]);button.textContent=lang==='zh'?'English':'中文';try{localStorage.setItem('mineweave.demo.language',lang);}catch{}}
button.addEventListener('click',()=>language(document.documentElement.lang==='en'?'zh':'en'));
try{language(localStorage.getItem('mineweave.demo.language')==='zh'?'zh':'en');}catch{}
