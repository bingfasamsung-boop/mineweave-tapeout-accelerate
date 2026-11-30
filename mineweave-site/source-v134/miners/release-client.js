/* Public URLs only. No secrets. No automatic wallet action. */
(()=>{'use strict';const local=location.protocol==='http:'&&['127.0.0.1','localhost'].includes(location.hostname),live=location.protocol==='https:'&&['tapeflow.world','bsc.tapeflow.world','x.tapeflow.world'].includes(location.hostname);
const api=url=>{if(!/^\/api\/[a-z][a-z0-9/-]*(?:\?[^#]*)?$/.test(url))throw Error('查询入口无效');if(!local&&!live)throw Error('请通过 TapeFlow 官方入口访问');return (local?'/miners':'https://api.tapeflow.world/miner-coop')+url;};
const link=()=>{const u=new URL(location.href);if(live){u.protocol='https:';u.host='tapeflow.world';u.pathname='/miners/';}return u;};
const shareNote=local?'本地发布候选预览：此链接只能在本机打开，尚未发布。':'此链接绑定 BSC、拼单合约和编号。任何持有链接的人都可参与；私人拼单不在广场展示，但链上记录公开。';
globalThis.MinerRelease=Object.freeze({api,link,shareNote,local});
document.addEventListener('DOMContentLoaded',()=>{for(const el of document.querySelectorAll('.local-environment'))el.textContent=local?'发布候选 · 尚未上线':'BSC · 链上结果可核验';for(const el of document.querySelectorAll('.header-title>small'))el.textContent=local?'矿机合伙 · 发布候选预览':'矿机合伙 · BSC';for(const el of document.querySelectorAll('.live-marker'))el.textContent=local?'本地候选版':'BSC 主网';});
})();
