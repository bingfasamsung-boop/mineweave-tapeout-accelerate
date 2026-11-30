/* Page-side fallback only: hosting response headers remain independently required. */
(()=>{'use strict';
let framed=true;
try{framed=window.self!==window.top;}catch{}
if(!framed)return;
try{window.stop();}catch{}
// A constant replacement aborts the original document parser; no URL or frame input is rendered.
document.open();
document.write('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1"><title>请直接打开拼好矿</title></head><body><main style="max-width:36rem;margin:12vh auto;padding:24px;font-family:system-ui,sans-serif;line-height:1.8"><h1>请直接打开拼好矿</h1><p>为保护你的钱包操作，此页面不在嵌入窗口中运行。</p><p><a href="https://tapeflow.world/miners/" target="_blank" rel="noopener noreferrer">在新标签页打开官方页面</a></p></main></body></html>');
document.close();
})();
